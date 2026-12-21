"""SecretNames room server, mounted by the composition root at ``/secretnames``.

The same scaffolding every game's `main.py` builds — in-memory ``ROOMS`` under a
single ``ROOM_LOCK``, save/load, per-recipient broadcast, the stale-socket guard
— with the generic half taken from ``core.rooms``.

TWO SEATS AND NO BOT, and both are deliberate rather than unfinished:

  * SecretNames is a COOPERATIVE two-player game. There is no third seat to add
    and no winner to award, so `abandon` ends the run rather than conceding it.
  * A bot would have to give and read semantic clues over an arbitrary 25-word
    board, which is a word-association model, not a search. Where Wolf? is the
    existing precedent for a game that ships without one, and the shared AI
    rosters (`shared/tests/test_ai_difficulty_memory.py`,
    `test_lobby_bot_tier.py`) derive themselves from the tree, so this game
    drops out of both on its own and joins them the day it gains a ladder.

THE BROADCAST IS PER-RECIPIENT AND THAT IS THE WHOLE GAME. `broadcast_state`
rebuilds the payload for every socket keyed on that socket's pid, because
`engine.player_view` ships only the viewer's own key side. A single shared
payload would hand both key cards to both players and the game would still look
completely normal from either seat.
"""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

from fastapi import Depends, FastAPI, Header, Query, WebSocket
from fastapi.middleware.cors import CORSMiddleware

from core import rooms as _rooms
from core.gamestore import GameStore
from core.seats import SeatServer
from core import results as _results
from core.auth import get_user_by_session
from core.build_info import build_info
from core.config import cors_allowed_origins
from core.db import cleanup_stale_games, maybe_cleanup_games

from . import engine, persist

LOG = logging.getLogger("secretnames")
TABLE = "secretnames_games"

secretnames_app = FastAPI(title="SecretNames API")
secretnames_app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_allowed_origins(),
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Room-Token"],
)

ROOMS: dict[str, dict] = {}
ROOM_LOCK = asyncio.Lock()
normalize_room = _rooms.normalize_room
_db = _rooms.db_conn
_send = _rooms.send_json


def _init_db() -> None:
    conn = _db()
    cur = conn.cursor()
    cur.execute(f"""CREATE TABLE IF NOT EXISTS {TABLE} (
        id TEXT PRIMARY KEY, status TEXT,
        player1_id TEXT, player1_name TEXT,
        player2_id TEXT, player2_name TEXT,
        host_id TEXT, state_json TEXT,
        created_at INTEGER, updated_at INTEGER)""")
    conn.commit()
    conn.close()


_init_db()
try:
    cleanup_stale_games(TABLE)
except Exception:  # pragma: no cover - defensive import-time cleanup
    LOG.warning("secretnames retention sweep skipped", exc_info=True)



def _encode_state(state: dict) -> str:
    return _rooms.encode_state(persist.compact_state(state))


def _decode_state(blob) -> dict:
    return persist.expand_state(_rooms.decode_state(blob))


# The table: one reused write connection on one thread, the state read and the
# lobby queries (core.gamestore). `_db`, `_decode_state` and the retention
# sweep are looked up when called, so tests can still patch them here.
STORE = GameStore(TABLE, seats=2, connect=lambda: _db(),
                  decode=lambda blob: _decode_state(blob), label="secretnames",
                  cleanup=lambda: maybe_cleanup_games(TABLE, background=True))
_DB_WRITE_EXEC = STORE.executor


def _persist_row(room_id: str, status: str, seats: list[tuple[str | None, str | None]],
                 host: str | None, state_json: str, now: int, created_at: int) -> None:
    """The row's columns; UPDATE rewrites both seats, never the host."""
    cols = {"status": status, **STORE.seat_columns(seats)}
    STORE.upsert(room_id, update={**cols, "state_json": state_json, "updated_at": now},
                 insert={**cols, "host_id": host, "state_json": state_json,
                         "created_at": created_at, "updated_at": now})


def save_game(room_id: str) -> None:
    room = ROOMS.get(room_id)
    if not room:
        return
    players = room.get("players", {})
    seats = list(players.items())[:2]
    seats += [(None, None)] * (2 - len(seats))
    state = {
        "players": players, "host": room.get("host"),
        "status": room.get("status", "open"), "game": room.get("game"),
        "meta": room.get("meta", {}), "turns": room.get("turns", engine.DEFAULT_TURNS),
        "created_at": room.get("created_at"),
    }
    now = int(time.time())
    created = int(room.get("created_at") or now)
    _DB_WRITE_EXEC.submit(_persist_row, room_id, room.get("status", "open"),
                          seats, room.get("host"), _encode_state(state), now, created)


load_game_state = STORE.load_state     # the stored state through the codec, or None


def _read_room(room_id: str) -> dict | None:
    """Read and build a room from its saved row WITHOUT installing it in ROOMS
    (it runs on a worker thread; core.rooms.locked_room installs it). None if
    there is no playable row."""
    state = load_game_state(room_id)
    if not isinstance(state, dict):
        return None
    room = {
        "players": state.get("players", {}), "host": state.get("host"),
        "status": state.get("status", "open"), "game": state.get("game"),
        "meta": state.get("meta", {}),
        "turns": int(state.get("turns") or engine.DEFAULT_TURNS),
        "created_at": state.get("created_at"), "sockets": {},
    }
    return room


def load_game_to_memory(room_id: str) -> bool:
    """Synchronous hydrate, for tests and offline tools -- never from an async
    handler, which goes through `_locked_room` and reads off the event loop."""
    return _rooms.load_into(ROOMS, room_id, _read_room)


def _locked_room(room_id: str):
    """`async with _locked_room(rid) as room:` -- the room (None if no such row)
    with ROOM_LOCK held; on first touch it is read on a thread with the lock
    RELEASED and installed after a re-check (core.rooms.locked_room)."""
    return _rooms.locked_room(ROOMS, ROOM_LOCK, room_id, _read_room)


def _start_new_game(room: dict) -> None:
    seats = list(room["players"].keys())
    room["game"] = engine.new_game(
        seats, names=dict(room["players"]),
        rng=_rooms.deal_rng(seats, mode="secretnames"),
        turns=int(room.get("turns") or engine.DEFAULT_TURNS))
    room["status"] = "playing"


def mk_room_state(room_id: str, viewer_pid: str | None = None) -> dict[str, Any]:
    """The payload ONE socket receives. Rebuilt per recipient — see the module
    docstring; a shared payload here hands both key cards to both players."""
    room = ROOMS.get(room_id, {})
    meta = room.get("meta", {})
    return {
        "room_id": room_id, "players": room.get("players", {}),
        "host": room.get("host"), "status": room.get("status", "open"),
        "turns": room.get("turns", engine.DEFAULT_TURNS),
        "game": engine.player_view(room.get("game"), viewer_pid),
        # Per-recipient, never the whole map: the token is a credential that
        # replays as `{"action":"reconnect"}` for a full seat takeover.
        "reconnect_tokens": ({viewer_pid: meta.get(viewer_pid, {}).get("token")}
                             if viewer_pid in meta else {}),
    }


def _new_room(room: dict, pid: str, msg: dict) -> None:
    try:
        turns = int(msg.get("turns", engine.DEFAULT_TURNS))
    except (TypeError, ValueError):
        turns = engine.DEFAULT_TURNS
    room.update(turns=turns if turns in engine.TURN_OPTIONS else engine.DEFAULT_TURNS,
                created_at=int(time.time()))


def _can_join(room: dict) -> str | None:
    if room.get("status") != "open" or len(room["players"]) >= 2:
        return "this table is full"
    return None


# The connection, the ways into a seat and the per-seat broadcast are shared with
# every other game (core.seats); what follows is this game's own.
SEATS = SeatServer(
    ROOMS, key="secretnames", store=STORE,
    locked_room=lambda rid: _locked_room(rid), save=lambda rid: save_game(rid),
    view=lambda rid, pid: mk_room_state(rid, pid),
    user_of=lambda token: get_user_by_session(token),
    new_room=_new_room, can_join=_can_join,
    actions={
        "start": lambda ws, rid, pid, msg: _handle_start(ws, rid, pid),
        "move": lambda ws, rid, pid, msg: _handle_move(ws, rid, pid, msg),
        "abandon": lambda ws, rid, pid, msg: _handle_abandon(rid, pid),
    })
broadcast_state = SEATS.broadcast
_handle_create, _handle_join = SEATS.create, SEATS.join
_handle_reconnect, _handle_auth_reconnect = SEATS.reconnect, SEATS.auth_reconnect


@secretnames_app.websocket("/ws/{room}/{player}")
async def ws_room_player(websocket: WebSocket, room: str, player: str):
    await SEATS.serve(websocket, room, player)


async def _handle_start(ws: WebSocket, room_id: str, pid: str) -> None:
    """THE HOST DEALS, rather than the second seat dealing by arriving.

    The first version auto-started the moment the table filled, on the reasoning
    that a two-seat co-op has no host decision left to make. It does have one:
    the shared `WaitingRoom` is where a player reads the invite link, watches
    their partner actually arrive, and only then commits — and skipping it
    dropped whoever was already looking at that screen straight onto a live
    board. It is also the shape every other game on the site has, which is the
    stronger of the two arguments.
    """
    room_id = normalize_room(room_id)
    async with _locked_room(room_id) as room:
        if not room:
            await _send(ws, {"type": "error", "message": "no such room"})
            return
        if room.get("host") != pid:
            await _send(ws, {"type": "error", "message": "only the host can start"})
            return
        if room.get("game"):
            await _send(ws, {"type": "error", "message": "already started"})
            return
        if len(room.get("players", {})) < 2:
            await _send(ws, {"type": "error", "message": "SecretNames needs two players"})
            return
        _start_new_game(room)
        save_game(room_id)
    await broadcast_state(room_id, "started")


async def _handle_move(ws: WebSocket, room_id: str, pid: str, msg: dict) -> None:
    room_id = normalize_room(room_id)
    async with _locked_room(room_id) as room:
        if not room or not room.get("game"):
            await _send(ws, {"type": "error", "message": "game not started"})
            return
        ok, error = engine.apply_move(room["game"], pid, _rooms.move_of(msg))
        if not ok:
            await _send(ws, {"type": "error", "message": error or "illegal move"})
            return
        if engine.is_over(room["game"]):
            room["status"] = "over"
        save_game(room_id)
    await broadcast_state(room_id, "move")


async def _handle_abandon(room_id: str, pid: str) -> None:
    room_id = normalize_room(room_id)
    async with ROOM_LOCK:
        room = ROOMS.get(room_id)
        if not room:
            return
        game = room.get("game")
        if isinstance(game, dict) and not engine.is_over(game):
            engine.abandon(game, pid)
        room["status"] = "over"
        save_game(room_id)
    await broadcast_state(room_id)


# ─── Lobby lists ─────────────────────────────────────────────────────────────
def _row_summary(state: dict) -> dict:
    game = state.get("game") if isinstance(state, dict) else None
    if not isinstance(game, dict):
        return {"outcome": "unfinished", "found": 0, "turns_used": 0,
                "turns_max": engine.DEFAULT_TURNS, "loss_reason": None}
    turns_max = int(game.get("turns_max") or engine.DEFAULT_TURNS)
    return {
        "outcome": "won" if game.get("phase") == "won" else "lost",
        "found": len(game.get("found") or []),
        "turns_used": turns_max - int(game.get("turns_remaining") or 0),
        "turns_max": turns_max,
        "loss_reason": game.get("loss_reason"),
    }


def _standings(state: dict) -> dict | None:
    """Who won a finished game, for the profile (core.results). COOPERATIVE: both
    seats win or both lose, and the score is the agents the pair found."""
    game = state.get("game") if isinstance(state, dict) else None
    if not isinstance(game, dict) or not engine.is_over(game) or not game.get("seats"):
        return None
    seats = list(game["seats"])
    found = len(game.get("found") or [])
    return _results.standings(state, seats, seats if game.get("phase") == "won" else [],
                              shared_win_is_a_draw=False, scores={p: found for p in seats})


_results.register("secretnames", TABLE, decode=_decode_state, standings=_standings)


def list_open_games() -> list[dict]:
    def row(r, state):
        return {"id": r["id"], "host_id": r["player1_id"],
                "player1_name": r["player1_name"],
                "player2_name": r["player2_name"],
                # WHO IS ALREADY SEATED, which is what lets the Open row say
                # "Return" to somebody who holds a seat in it rather than
                # "Join". A join onto an occupied seat is a takeover and the
                # WS rightly refuses it, so that row was otherwise the one
                # row that could not carry them back in.
                "player_ids": _rooms.state_seat_ids(state),
                # TWO SEATS, ALWAYS, stated rather than implied: the
                # frontend's "full" answer needs a cap to compare against.
                "max_players": 2,
                "turns": int(state.get("turns") or engine.DEFAULT_TURNS),
                "updated_at": r["updated_at"]}
    return STORE.open_games(
        "id, player1_id, player1_name, player2_name, state_json, updated_at", row)


def list_user_games(user_id: str) -> list[dict]:
    def row(r, state):
        game = state.get("game")
        return {
            "id": r["id"], "status": r["status"], "host_id": r["player1_id"],
            "player1_name": r["player1_name"], "player2_name": r["player2_name"],
            "you_are_host": r["player1_id"] == user_id,
            "turns": int(state.get("turns") or engine.DEFAULT_TURNS),
            "found": len((game or {}).get("found") or []),
            "turns_remaining": (game or {}).get("turns_remaining"),
            "updated_at": r["updated_at"], "created_at": r["created_at"],
        }
    return STORE.user_games(
        user_id, "id, status, player1_id, player1_name, player2_name, state_json, "
        "created_at, updated_at", row, limit=50)


def list_user_history(user_id: str) -> list[dict]:
    def row(r, state):
        return {"id": r["id"], "status": r["status"],
                "player1_name": r["player1_name"],
                "player2_name": r["player2_name"],
                "updated_at": r["updated_at"], **_row_summary(state)}
    return STORE.user_history(
        user_id, "id, status, player1_name, player2_name, state_json, updated_at", row)


def delete_open_game(game_id: str, user_id: str) -> bool:
    return _rooms.delete_open_game(TABLE, "player1_id", normalize_room(game_id), user_id)


def _bearer_token(authorization: str | None = Header(default=None),
                  token: str | None = Query(default=None)) -> str | None:
    if authorization and authorization.lower().startswith("bearer "):
        return authorization[7:]
    return token


@secretnames_app.get("/health")
async def health():
    return {"ok": True, "game": "secretnames", **build_info()}


@secretnames_app.get("/games")
def games_open():
    return {"games": list_open_games()}


@secretnames_app.get("/games/mine")
def games_mine(token: str | None = Depends(_bearer_token),
               player_id: str | None = None):
    # A GUEST HAS NO SESSION, and Active is the only list a STARTED game lands
    # in — so a partner invited by link, who backed out to the lobby to wait,
    # would have no row anywhere once the host dealt. `lobby_viewer_id` carries
    # the reasoning and states exactly what the guest fallback exposes; a real
    # session always wins over the parameter.
    viewer = _rooms.lobby_viewer_id(get_user_by_session(token) if token else None, player_id)
    return {"games": list_user_games(viewer)} if viewer else {"games": []}


@secretnames_app.get("/games/history")
def games_history(token: str | None = Depends(_bearer_token)):
    user = get_user_by_session(token) if token else None
    return {"games": list_user_history(user["id"])} if user else {"games": []}


@secretnames_app.post("/games/{game_id}/leave")
async def games_leave(game_id: str, token: str | None = Depends(_bearer_token),
                      player_id: str | None = None,
                      room_token: str | None = Header(default=None, alias="X-Room-Token")):
    user = (await asyncio.to_thread(get_user_by_session, token)) if token else None
    room_id = normalize_room(game_id)
    async with _locked_room(room_id) as room:
        ok, message = _rooms.remove_open_seat(
            room or {}, player_id or "", room_token=room_token,
            session_uid=(user or {}).get("id"))
        if not ok:
            return {"ok": False, "message": message}
        save_game(room_id)
    await broadcast_state(room_id)
    return {"ok": True}


@secretnames_app.delete("/games/{game_id}")
async def games_cancel(game_id: str, token: str | None = Depends(_bearer_token),
                       player_id: str | None = None,
                       room_token: str | None = Header(default=None, alias="X-Room-Token")):
    user = (await asyncio.to_thread(get_user_by_session, token)) if token else None
    owner = (user or {}).get("id") or player_id
    if not owner:
        return {"ok": False, "message": "missing identity"}
    room_id = normalize_room(game_id)
    if not user:
        async with _locked_room(room_id) as room:
            if not _rooms.authorized_open_host(room or {}, owner, room_token=room_token):
                return {"ok": False, "message": "could not verify this seat"}
    ok = await asyncio.to_thread(delete_open_game, room_id, owner)
    if ok:
        ROOMS.pop(room_id, None)
    return {"ok": ok}
