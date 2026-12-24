"""The WebSocket half of a game server: one connection handler for every game.

Each game's `main.py` used to carry its own copy of the same loop (accept, throttle,
parse, dispatch, clean up) and of the same four ways into a seat. The seat rules in
those copies ARE the site's security, and every hole found in them had to be found once
per game: the connect-time registration that handed out a victim's private view, the
bot seat that matched a missing token, the reconnect token good for somebody else's
seat. They live here once now.

WHAT THIS OWNS. The rule that a socket must PROVE it owns the player id in its path
(which is client-supplied, and broadcast to everyone at the table) before it can act as
that seat or receive that seat's view. `authed` turns true only through:
  * `create`          the creator mints the seat;
  * `join`            a brand-new seat, or your own with a matching account session;
                      (for both of these, an account's id also needs that account's session)
  * `reconnect`       the seat's own room token;
  * `auth_reconnect`  an account session, or a server-issued token (`consume_token`).
Nothing is registered in `room["sockets"]` before that, because `broadcast` sends each
registered socket its seat's private view.

WHAT A GAME KEEPS. Its rules, its bots, and every action after the handshake (`actions`).
It passes callables, as lambdas over its own module's names, so a test that patches
`m.save_game` or `m.get_user_by_session` is still honoured.

Like the rest of `core/`, this imports no game.
"""
from __future__ import annotations

import asyncio
import json
import logging
from typing import Any, Awaitable, Callable

from fastapi import WebSocketDisconnect

from core import auth as _auth
from core import rooms as _rooms

LOG = logging.getLogger("core.seats")

Room = dict[str, Any]


ACCOUNT_SEAT = "That player is signed in. Refresh the page, or sign in again, to take this seat."

# Every game's SeatServer by the key its page stores room tokens under
# (`<key>_token_<ROOM>...` in localStorage). core/seat_claims.py reaches the games here.
SERVERS: dict[str, "SeatServer"] = {}


def renamed(value, old: str, new: str, old_name: str | None, new_name: str):
    """A copy of plain saved data with one player's id (and exact display name) replaced,
    as dict keys and as values. Dict order is kept: in several games it is seat order.
    Anything that is not plain data (a socket, a task) is passed through."""
    def text(s):
        return new if s == old else new_name if old_name and s == old_name else s

    def walk(v):
        if isinstance(v, str):
            return text(v)
        if isinstance(v, dict):
            return {(new if k == old else k): walk(x) for k, x in v.items()}
        if type(v) in (list, tuple, set):
            return type(v)(walk(x) for x in v)
        return v
    return walk(value)


def player_name(msg: dict) -> str:
    """The display name in a create/join message, bounded. A client can send any
    JSON value here, so it is stringified rather than assumed to be text."""
    return str(msg.get("name") or "Player").strip()[:24] or "Player"


class SeatServer:
    """One game's sockets. Every argument after `rooms` is a callable.

    locked_room(room_id)      `async with` the room, ROOM_LOCK held (None if no such row)
    save(room_id)             persist the room
    view(room_id, pid)        the room as that seat may see it
    user_of(session_token)    the account behind a session, or None (runs on a thread)
    new_room(room, pid, msg)  finish a room being created: add the game's own keys, seat
                              bots, deal. Runs under the lock, before the save
    can_join(room)            why a NEW player may not sit down, or None
    actions                   {action: async fn(ws, room_id, pid, msg)}; seated sockets only
    seated(room, pid, msg)    optional, after a join takes or re-enters a seat
    wake(room_id)             optional: restart whatever plays without a message (a bot, a
                              timer). Called after every handshake, which is also what
                              unsticks a game whose scheduler died with a socket
    consume_token(tok, ok)    optional: this game's `auth_reconnect` redeems a server-issued
                              token (core.auth.consume_reconnect_token) instead of a session
    no_room                   the wording of "no such room", where a game's page matches on it
    quiet_rejoin              a reconnect tells only the socket that came back
    key, store                the page's token prefix and the game's GameStore (SERVERS above)
    broadcast(room_id)        optional: replaces the per-seat broadcast below
    release(room_id, pid, ws) optional: replaces core.rooms.release_socket
    """

    def __init__(self, rooms: dict[str, Room], *,
                 locked_room: Callable, save: Callable[[str], Any],
                 view: Callable[[str, str], dict], user_of: Callable[[str], dict | None],
                 new_room: Callable[[Room, str, dict], Any],
                 can_join: Callable[[Room], str | None],
                 actions: dict[str, Callable[..., Awaitable]],
                 seated: Callable[[Room, str, dict], Any] | None = None,
                 wake: Callable[[str], Any] | None = None,
                 consume_token: Callable | None = None,
                 broadcast: Callable[[str], Awaitable] | None = None,
                 release: Callable | None = None,
                 no_room: str = "no such room", quiet_rejoin: bool = False,
                 key: str | None = None, store=None):
        self.rooms, self.store = rooms, store
        if key:
            SERVERS[key] = self
        self._locked_room, self._save, self._view = locked_room, save, view
        self._user_of, self._new_room, self._can_join = user_of, new_room, can_join
        self._actions, self._seated = actions, seated
        self._wake = wake or (lambda room_id: None)
        self._consume_token = consume_token
        self._no_room, self._quiet_rejoin = no_room, quiet_rejoin
        self._tell_table = broadcast or self.broadcast
        self.release = release or (
            lambda room_id, pid, ws: _rooms.release_socket(self.rooms, room_id, pid, ws))
        self._handshakes = {"join": self.join, "reconnect": self.reconnect,
                            "auth_reconnect": self.auth_reconnect}

    # ── the connection ───────────────────────────────────────────────────────
    async def serve(self, websocket, room: str, player: str) -> None:
        """Run one socket until it closes. The whole body of a game's `/ws` route."""
        await websocket.accept()
        room_id, pid = _rooms.normalize_room(room), player
        if await _rooms.reject_if_connecting_too_fast(websocket):
            return
        throttle = _rooms.MessageThrottle()
        authed = False
        try:
            while True:
                raw = await websocket.receive_text()
                if not throttle.allow():
                    await websocket.close(code=1008)
                    return
                try:
                    msg = json.loads(raw)
                except Exception:
                    msg = None
                if not isinstance(msg, dict):
                    # Including valid JSON that is not an OBJECT ([], 1, "x", null):
                    # everything below reads it with .get().
                    await self._refuse(websocket, "bad message")
                    continue
                action = msg.get("action")
                if not isinstance(action, str):
                    action = None                # unhashable values reach the lookups below
                if action == "beat":             # the page asking whether we are still here
                    await _rooms.send_json(websocket, {"type": "beat"})
                elif action == "create":
                    if not await _rooms.reject_room_create(websocket):
                        authed = await self.create(websocket, room_id, pid, msg) or authed
                elif action in self._handshakes:
                    authed = await self._handshakes[action](websocket, room_id, pid, msg) or authed
                elif action in self._actions:
                    if not authed:
                        await self._refuse(websocket, "not authenticated for this seat")
                        continue
                    await self._actions[action](websocket, room_id, pid, msg)
                else:
                    await self._refuse(websocket, "unknown action")
        except WebSocketDisconnect:
            pass
        finally:
            self.release(room_id, pid, websocket)

    async def broadcast(self, room_id: str, mtype: str = "room_update") -> None:
        """Send every seated socket ITS OWN view of the room."""
        room = self.rooms.get(room_id)
        if not room:
            return
        out = []
        for pid, ws in list(room.get("sockets", {}).items()):
            try:
                out.append((ws, json.dumps({"type": mtype, "room": self._view(room_id, pid)})))
            except Exception:
                LOG.exception("could not build %s's view of %s", pid, room_id)
        await _rooms.fan_out(out)

    # ── the four ways into a seat: each returns True once the socket owns it ──
    async def create(self, ws, room_id: str, pid: str, msg: dict) -> bool:
        if await self._borrowed_id(pid, await self._session_user(msg)):
            return await self._refuse(ws, ACCOUNT_SEAT)
        async with self._locked_room(room_id) as existing:
            if existing:
                return await self._refuse(ws, "room already exists")
            room = {"players": {pid: player_name(msg)}, "sockets": {pid: ws}, "status": "open",
                    "host": pid, "game": None, "meta": {pid: {"token": _rooms.gen_room_token()}}}
            self._new_room(room, pid, msg)
            self.rooms[room_id] = room
            self._save(room_id)
        await self._welcome(ws, "created", room_id, pid)
        self._wake(room_id)
        return True

    async def join(self, ws, room_id: str, pid: str, msg: dict) -> bool:
        user = await self._session_user(msg)     # DB reads, so before the lock
        borrowed = await self._borrowed_id(pid, user)
        async with self._locked_room(room_id) as room:
            if not room:
                return await self._refuse(ws, self._no_room)
            if pid in room["players"]:
                # Re-entering a seat somebody already holds. `join` carries no room token
                # (that is `reconnect`), so an account session is the only proof here;
                # without it the reply would hand a stranger that seat's private view.
                if pid in _rooms.state_bot_ids(room) or not _rooms.seat_proof_matches(
                        room, pid, session_uid=(user or {}).get("id")):
                    return await self._refuse(ws, "seat already taken — reconnect to rejoin")
            elif borrowed:
                return await self._refuse(ws, ACCOUNT_SEAT)
            else:
                full = self._can_join(room)
                if full:
                    return await self._refuse(ws, full)
                room["players"][pid] = player_name(msg)
                room.setdefault("meta", {})[pid] = {"token": _rooms.gen_room_token()}
            if self._seated:
                self._seated(room, pid, msg)
            room.setdefault("sockets", {})[pid] = ws
            self._save(room_id)
        await self._welcome(ws, "joined", room_id, pid)
        await self._tell_table(room_id)
        self._wake(room_id)
        return True

    async def reconnect(self, ws, room_id: str, pid: str, msg: dict) -> bool:
        async with self._locked_room(room_id) as room:
            # Both sides of the token must be present: a bot seat has none, and must not
            # match a message that sent none (seat_proof_matches).
            if (not room or pid not in room.get("players", {})
                    or not _rooms.seat_proof_matches(room, pid, room_token=msg.get("token"))):
                return await self._refuse(ws, "invalid token")
            room.setdefault("sockets", {})[pid] = ws
        return await self._welcome_back(ws, room_id, pid)

    async def auth_reconnect(self, ws, room_id: str, pid: str, msg: dict) -> bool:
        if self._consume_token:
            _info, ok = await asyncio.to_thread(
                self._consume_token, msg.get("token"),
                lambda info: _rooms.reconnect_token_matches(info, room_id, pid))
            if not ok:
                return await self._refuse(ws, "invalid token")
        else:
            user = await self._session_user(msg)
            if not user or user.get("id") != pid:
                return await self._refuse(ws, "bad session")
        async with self._locked_room(room_id) as room:
            if not room or pid not in room.get("players", {}):
                return await self._refuse(ws, "no such seat")
            room.setdefault("sockets", {})[pid] = ws
            if self._consume_token:              # the token was single-use: issue the seat a new one
                room.setdefault("meta", {}).setdefault(pid, {})["token"] = _rooms.gen_room_token()
                self._save(room_id)
        return await self._welcome_back(ws, room_id, pid)

    async def claim(self, room_id: str, old: str, new: str, name: str, token: str) -> bool:
        """Hand a guest's seat to the account the guest just became.

        `token` is the seat's own room token, the same proof `reconnect` takes; the caller
        (core/seat_claims.py) has proved `new` from an account session. The id is on every
        layer of a game (hands, turn, logs), so the whole room is rewritten, then the
        row's seat columns, which an ordinary save leaves alone for the host's seat."""
        loaded = room_id in self.rooms
        async with self._locked_room(room_id) as room:
            moved = await self._move_seat(room, room_id, old, new, name, token)
            if room and not loaded and not room.get("sockets"):
                self.rooms.pop(room_id, None)    # nobody is in it: leave memory as we found it
        if moved and room_id in self.rooms:
            await self._tell_table(room_id)
            self._wake(room_id)
        return moved

    async def _move_seat(self, room, room_id, old, new, name, token) -> bool:
        players = (room or {}).get("players") or {}
        game = (room or {}).get("game")
        if (not isinstance(token, str) or old not in players or new in players
                or not _rooms.seat_proof_matches(room, old, room_token=token)
                # A guest id is made by the browser. One that is also a field name
                # would rewrite the game's structure, not the player.
                or old in room or (isinstance(game, dict) and old in game)):
            return False
        before = await asyncio.to_thread(self.store.row, room_id, "updated_at")
        sockets = room.get("sockets") or {}
        sockets.pop(old, None)
        old_name = players[old]
        if list(players.values()).count(old_name) > 1:
            old_name = None
        for k in list(room):
            if k != "sockets":
                room[k] = renamed(room[k], old, new, old_name, name)
        room["players"][new] = name
        self._save(room_id)
        await asyncio.wrap_future(self.store.executor.submit(
            self.store.rename_seat, room_id, old, new, name,
            before["updated_at"] if before else None))
        return True

    # ── helpers ──────────────────────────────────────────────────────────────
    async def _session_user(self, msg: dict) -> dict | None:
        token = msg.get("session_token")
        return await asyncio.to_thread(self._user_of, token) if token else None

    async def _borrowed_id(self, pid: str, user: dict | None) -> bool:
        """Is `pid` an account's id, claimed without that account's session? Every pid is
        shown to the whole table, so without this anyone could take a new seat as somebody
        else: a loss on their profile, a game in their list (2026-12-24)."""
        if user and str(user.get("id")) == pid:
            return False
        return await asyncio.to_thread(_auth.is_account, pid)

    async def _refuse(self, ws, message: str) -> bool:
        await _rooms.send_json(ws, {"type": "error", "message": message})
        return False

    async def _welcome(self, ws, mtype: str, room_id: str, pid: str) -> None:
        await _rooms.send_json(ws, {"type": mtype, "room_id": room_id,
                                    "beat": True,    # we answer `beat` (shared/heartbeat.js)
                                    "room": self._view(room_id, pid)})

    async def _welcome_back(self, ws, room_id: str, pid: str) -> bool:
        # The pages of the games that redeem server-issued tokens expect "reconnected".
        await self._welcome(ws, "reconnected" if self._consume_token else "joined", room_id, pid)
        if not self._quiet_rejoin:
            await self._tell_table(room_id)
        self._wake(room_id)
        return True
