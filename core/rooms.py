"""Shared room-server primitives.

Every game's ``main.py`` reimplements the same scaffolding around an in-memory
``ROOMS`` dict. Most of that is genuinely game-specific (persistence columns,
broadcast redaction, bot scheduling), but a handful of pieces were BYTE-IDENTICAL
across all four games, and one of them encodes a footgun that has already cost a
production outage. Those live here.

WHY THIS MATTERS more than tidiness: a cross-cutting fix currently has to be
applied four times by hand, with no compiler help, and history shows that is not
what happens. The hidden-info broadcast leak had to be found and fixed three
separate times because three copies of ``mk_room_state`` each leaked differently,
and the WebSocket identity binding shipped in Where Wolf? months before the other
three games got it. One definition, four callers, is the point.

This module sits in ``core/`` and therefore imports NO game (the layering rule:
core -> features -> app). It knows about sockets and rooms in the abstract; it
does not know what a game is.
"""
from __future__ import annotations

import asyncio
import base64
import contextlib
import hashlib
import hmac
import json
import os
import random
import time
import zlib
from collections import deque
from typing import Any, Callable

from core import alerts
from core.auth import gen_token
from core.db import get_db_conn
from core.ratelimit import SlidingWindowLimiter

# The room dict shape every game shares:
#   {"players": {pid: name}, "sockets": {pid: ws}, "status": "open"|"playing"|"over",
#    "host": pid, "game": {...}|None, "meta": {pid: {"token": str, ...}}}
Room = dict[str, Any]
Rooms = dict[str, Room]


def normalize_room(rid: str) -> str:
    """Room codes are case-insensitive; the upper form is canonical (it is the dict
    key, the DB id, and the URL segment)."""
    return (rid or "").upper()


def gen_room_token(n: int = 12) -> str:
    """Per-seat reconnect token. Delegates to core.auth.gen_token, which is CSPRNG
    backed (`secrets`, never `random`) — these are credentials."""
    return gen_token(n)


def db_conn():
    """The shared dual sqlite/Turso connection. Not pooled: callers close it."""
    return get_db_conn()


# ── state_json codec (shared by all five games' save/load) ───────────────────
# Every game stores its whole room state as one JSON string in a `state_json`
# TEXT column, re-written on EVERY move. Those blobs are hugely repetitive (the
# verbose move log, plus the undo stack's near-duplicate snapshots), so they
# compress ~8-10x — measured on full Dontminion games: ~111 KB plain JSON ->
# ~11 KB zlib, and the log+undo that dominate the raw size all but vanish once
# compressed. This is pure at-rest encoding: player_view still ships plain JSON
# over the WebSocket, so nothing on the wire or in the client changes.
#
# base64-in-TEXT rather than a raw BLOB column keeps it DRIVER-AGNOSTIC — the
# dual sqlite/libsql wrapper can't be trusted to bind/return bytes identically
# (libsql can't be tested on this box), and base64 survives a plain SELECT and
# the libSQL HTTP JSON protocol unchanged. The ~33% base64 overhead still nets
# ~7-8x. The "z:" prefix is outside the base64 alphabet AND can't begin a JSON
# object ("{"), so decode_state can tell a compressed blob from a legacy one.
_STATE_PREFIX = "z:"


def encode_state(state: dict) -> str:
    """Serialize a room's full state for the `state_json` column: compact JSON,
    zlib-compressed, base64'd, and prefixed. Inverse of decode_state."""
    raw = json.dumps(state, separators=(",", ":")).encode("utf-8")
    return _STATE_PREFIX + base64.b64encode(zlib.compress(raw, 6)).decode("ascii")


def decode_state(blob) -> dict:
    """Inverse of encode_state, BACKWARD-COMPATIBLE with legacy plain-JSON blobs
    (which start with "{") so existing prod rows load with no migration — they
    re-encode compressed the next time the game saves. Empty/None -> {} (the
    `... or "{}"` read sites relied on that). A genuinely corrupt blob raises,
    exactly as json.loads did, so the try/except already around these reads
    still catches it."""
    if not blob:
        return {}
    if isinstance(blob, (bytes, bytearray)):
        blob = blob.decode("utf-8")
    if blob.startswith(_STATE_PREFIX):
        return json.loads(zlib.decompress(base64.b64decode(blob[len(_STATE_PREFIX):])))
    return json.loads(blob)


# ── rng_state packing (used by every game's persist.py) ──────────────────────
# `random.getstate()` is (version, 625 words, gauss_next). Stored as a JSON list of
# ints that is ~6.7 KB of pure noise — zlib cannot touch it, so it survives the ~8x
# compression around it and ends up dominating the row: 27-34% of a Dontminion blob,
# 90% of a Where Wolf one (WW's answer was to stop persisting it — nothing read it).
# Packed little-endian into base64 it is ~3.3 KB. The words are 32-bit (624 state + 1
# index), so this is exact.
#
# THE RULE, learned the expensive way — PACK EVERY COPY IN THE BLOB OR NONE OF THEM.
# A game and its undo snapshot(s) hold near-identical rng_states, and zlib was already
# collapsing the duplicates to almost nothing. Packing only the live copy destroys that
# dedup, and the blob comes out BIGGER than if you had done nothing: measured on Duel,
# packing both copies is -15.2% and packing only the live one is **+49.5%**. Each
# game's persist.py must therefore reach every snapshot too (Duel `turn_undo`,
# Dontminion every entry of `undo_stack`).

def pack_rng(st):
    """[version, [625 ints], gauss] -> [version, {"b64": ...}, gauss]. Returns `st`
    unchanged if it is not the expected shape (already packed, None, legacy)."""
    if not (isinstance(st, list) and len(st) >= 2 and isinstance(st[1], list)):
        return st
    try:
        blob = b"".join(int(w).to_bytes(4, "little") for w in st[1])
    except (OverflowError, ValueError, TypeError):
        return st                       # not 32-bit words -> leave it verbatim
    return [st[0], {"b64": base64.b64encode(blob).decode("ascii")}] + list(st[2:])


def unpack_rng(st):
    """Inverse of pack_rng; passes an unpacked (legacy) value straight through."""
    if not (isinstance(st, list) and len(st) >= 2
            and isinstance(st[1], dict) and "b64" in st[1]):
        return st
    blob = base64.b64decode(st[1]["b64"])
    words = [int.from_bytes(blob[i:i + 4], "little") for i in range(0, len(blob), 4)]
    return [st[0], words] + list(st[2:])


# ── Reproducible deals, for the render gate only ─────────────────────────────
# Games deal from an unseeded RNG. That is correct in production and it was the
# single largest cause of failed Pages deploys: 11 of the 15 failures in the 500
# runs to 2026-08-28 were the `screens` gate, and the ones that turned out to be
# the HARNESS rather than the product were all one bug wearing four hats — an
# assertion that holds on SOME deals, written green locally and drawn red in CI.
# `807155f` says it outright ("an assertion that holds on SOME deals"); `d1bdc1e`
# is the Double prompt that only fires when the bot wins the auction ("real, just
# rare -- CI simply drew the rare deal twice"); `408bf9e` is a price row that
# populates depending on which seat opened; `8726c31a` is a regex that collided
# with the one fighter whose honest output happened to look like the bug. Four of
# those went red->green with the app code BYTE-IDENTICAL and only the harness
# changed, which is the tell: the gate was measuring the dice, not the product.
#
# `GAMES_DEAL_SEED` makes a deal a pure function of who is at the table, so the
# gate replays the same hand on every run and a check that passes locally cannot
# be drawn red later. Read PER CALL, never captured at import, so a test can set
# it around a single deal.
#
# The key is the sorted player ids plus the mode. Deliberately NOT the room id
# (generated per room, so it would feed the randomness straight back in) and
# deliberately NOT a global counter: screens.mjs runs its blocks in TWO LANES, so
# a global counter is handed out in interleaving order and the same block draws a
# different hand every run — precisely the property this exists to remove. Every
# screens block seeds its own stable guest id (`skat-harness`, `hard-harness`,
# ...), so keying on identity gives each block its own reproducible deal whatever
# lane it lands in. The per-key counter that rides along is what lets one block
# play two games and get two different — still reproducible — hands; it is
# per-key rather than global so that one block's second deal cannot depend on
# whether another block happened to run first.
#
# UNSET IN PRODUCTION. The unset path returns `random.Random()`, which is the
# expression each caller used before. This must never become client-settable: a
# seat that can pin the deal in a hidden-info game knows the deal.
_DEAL_COUNTERS: dict[str, int] = {}


def deal_rng(players=(), *, mode: str = "") -> random.Random:
    """The RNG a game deals from. Unseeded unless `GAMES_DEAL_SEED` is set."""
    seed = os.environ.get("GAMES_DEAL_SEED")
    if not seed:
        return random.Random()
    key = "|".join([seed, mode, *sorted(str(p) for p in players)])
    n = _DEAL_COUNTERS[key] = _DEAL_COUNTERS.get(key, -1) + 1
    return random.Random(
        int.from_bytes(hashlib.sha256(f"{key}|{n}".encode()).digest()[:8], "big"))


def bot_seed(*parts) -> int:
    """The seed a bot's move draws from. Random unless `GAMES_DEAL_SEED` is set.

    Pinning the DEAL is only half of a reproducible game: every bot move draws
    its own `random.randrange(2 ** 31)`, so a seeded deal still branches the
    moment the bot chooses. That is not a hypothetical — `d1bdc1e` is exactly
    it: "the Double prompt only fires when the bot wins the auction ... real,
    just rare", two Pages deploys red on a decision no deal seed would have
    fixed.

    Pass the POSITION the move is computed from (each game already builds a
    `_position_key` for its stale-move guard). Seeding off the position rather
    than a move counter means a re-entered scheduler for the same position asks
    the same question and gets the same answer — the reproducibility survives
    the retries and reconnects that make a move counter drift.

    Unset in production, where the bot must stay unpredictable: a bot that
    answers every identical position identically is a bot you can learn by rote.
    """
    seed = os.environ.get("GAMES_DEAL_SEED")
    if not seed:
        return random.randrange(2 ** 31)
    key = "|".join([seed, *(str(p) for p in parts)])
    return int.from_bytes(hashlib.sha256(key.encode()).digest()[:4], "big")


# ── room loading ──────────────────────────────────────────────────────────────
#
# THE FIRST TOUCH OF A ROOM AFTER A RESTART IS A DATABASE READ, and it used to run
# on the event loop under the game's ROOM_LOCK: every game's handlers called a
# synchronous `_ensure_room_loaded(room_id)` as the first statement inside
# `async with ROOM_LOCK:`. On Turso that is a network round trip, so a cold room
# paused every socket on the site for it, and a stalled one (the 20s
# TURSO_HTTP_TIMEOUT) froze the loop outright. A `to_thread` wrap alone was not
# the fix, because the two obvious placements are each wrong:
#   * read on a thread WHILE HOLDING the lock: the loop runs, but that game's
#     other tables queue behind one cold room;
#   * read on a thread BEFORE taking the lock and install the result: a second
#     touch of the same room, or a create that lands meanwhile, makes the room
#     live while the read is in flight, a move mutates it, and the stale DB copy
#     then overwrites the live room.
# So the read runs on a thread with the lock RELEASED, concurrent first touches of
# one room share a single in-flight read, and the result is installed only after
# a RE-CHECK under the lock: a room that is already live wins, always.
#
# A game hands in a `read(room_id) -> room dict | None` that does the DB read and
# builds the room WITHOUT touching ROOMS (it runs on a worker thread), and enters
# `locked_room(...)` where it used to write `async with ROOM_LOCK:` + load.
# The lock is passed per call, never captured: the root conftest gives every test
# a fresh ROOM_LOCK, and a captured one would be bound to a closed loop.

# (loop, rooms dict, room id) -> the one in-flight load. The loop is part of the
# key because a Task belongs to its loop; tests run a loop per `asyncio.run`.
_LOADS: dict[tuple[int, int, str], "asyncio.Task[bool]"] = {}
_LOCKED_ROOM_ATTEMPTS = 3


def load_into(rooms: Rooms, room_id: str, read: Callable[[str], Room | None]) -> bool:
    """SYNCHRONOUS hydrate, for tests and offline tools only. True if the DB had it.

    Never call this from an `async def` in a game server — that is the blocking
    read this module exists to keep off the loop, and
    `core/tests/test_routes_off_event_loop.py` refuses it there.
    """
    room = read(room_id)
    if room is None:
        return False
    rooms[room_id] = room
    return True


async def _load_once(rooms: Rooms, lock, room_id: str,
                     read: Callable[[str], Room | None]) -> bool:
    room = await asyncio.to_thread(read, room_id)
    async with lock:
        # THE RE-CHECK. The read ran without the lock, so the room may have gone
        # live meanwhile (a create, a load on another path) and been played on.
        # The live room wins; the copy just read is older by construction.
        if room_id in rooms:
            return True
        if room is None:
            return False
        rooms[room_id] = room
        return True


async def load_room(rooms: Rooms, lock, room_id: str,
                    read: Callable[[str], Room | None]) -> bool:
    """Make `room_id` live in `rooms` if the DB has it. Call WITHOUT the lock held.

    True if the room was live when the load finished. Concurrent callers for one
    room share one read. The read itself is shielded: a caller cancelled mid-load
    (its socket closed) leaves the load running for everyone else waiting on it.
    """
    if room_id in rooms:
        return True
    key = (id(asyncio.get_running_loop()), id(rooms), room_id)
    task = _LOADS.get(key)
    if task is None:
        task = asyncio.ensure_future(_load_once(rooms, lock, room_id, read))
        _LOADS[key] = task

        def _forget(done, key=key):
            if _LOADS.get(key) is done:
                del _LOADS[key]
        task.add_done_callback(_forget)
    return await asyncio.shield(task)


@contextlib.asynccontextmanager
async def locked_room(rooms: Rooms, lock, room_id: str,
                      read: Callable[[str], Room | None]):
    """`async with locked_room(ROOMS, ROOM_LOCK, rid, read) as room:` — the room
    (or None if the DB has no such row), with the lock HELD for the block.

    Replaces `async with ROOM_LOCK: room = _ensure_room_loaded(rid)`. The read
    happens before the lock is taken, so between the load and the acquire another
    handler can drop the room from memory (Spender drops an empty room; a cancel
    pops it). The old code would simply have reloaded it under the lock, so this
    retries the load rather than answering "no such room" for a row that exists.
    A load that found NO row is not retried: that answer is authoritative.
    """
    for attempt in range(_LOCKED_ROOM_ATTEMPTS):
        found = await load_room(rooms, lock, room_id, read)
        await lock.acquire()
        if room_id in rooms or not found or attempt == _LOCKED_ROOM_ATTEMPTS - 1:
            break
        lock.release()
    try:
        yield rooms.get(room_id)
    finally:
        lock.release()


async def send_json(ws, payload: dict) -> None:
    await ws.send_text(json.dumps(payload))


# How long one player's connection may hold up a message before it is closed. A socket
# that has stopped reading blocks `send_text` until uvicorn's own ping gives up (~40 s).
SEND_TIMEOUT_S = 5


async def _send_or_close(ws, text: str) -> None:
    try:
        await asyncio.wait_for(ws.send_text(text), SEND_TIMEOUT_S)
    except TimeoutError:
        try:
            await asyncio.wait_for(ws.close(code=1011), 1)    # its page reconnects by itself
        except Exception:
            pass
    except Exception:
        pass                    # already closed: its own handler cleans up


async def fan_out(messages) -> None:
    """Send `(socket, text)` pairs at once, so one slow player never delays the others."""
    await asyncio.gather(*(_send_or_close(ws, text) for ws, text in messages))


def move_of(msg: dict) -> dict:
    """The `move` object of a `{"action": "move", "move": {...}}` message, or `{}`.

    Every engine's first act is `move.get("type")`. `msg.get("move") or {}` covered
    a MISSING move, but a truthy non-object one (`[1]`, `"x"`, `7`) went straight to
    the engine, raised AttributeError under ROOM_LOCK and dropped the sender's
    socket with a traceback instead of an "illegal move" reply."""
    move = msg.get("move")
    return move if isinstance(move, dict) else {}


def delete_open_game(table: str, host_col: str, game_id: str, user_id: str) -> bool:
    """Delete an OPEN game the user hosts (the lobby 'cancel'). True if a row went.

    SELECT-then-DELETE, never ``cursor.rowcount``. The driver-agnostic core.db
    wrapper does not expose rowcount, and on the prod Turso/libsql backend reading
    it RAISED — which 500'd the cancel endpoint in production. Every affected-row
    count in this codebase must be an existence SELECT for the same reason.

    `table` and `host_col` are interpolated into SQL, so they must be trusted
    literals from the calling module — never user input. Asserted below.
    """
    assert table.isidentifier() and host_col.isidentifier(), \
        "table/host_col are SQL identifiers, not user input"
    conn = db_conn()
    try:
        cur = conn.cursor()
        cur.execute(
            f"SELECT 1 FROM {table} WHERE id=? AND {host_col}=? AND status='open'",
            (game_id, user_id))
        existed = cur.fetchone() is not None
        if existed:
            conn.execute(
                f"DELETE FROM {table} WHERE id=? AND {host_col}=? AND status='open'",
                (game_id, user_id))
            conn.commit()
        return existed
    finally:
        conn.close()


def seat_proof_matches(room: Room, pid: str, *, room_token: str | None = None,
                       session_uid: str | None = None) -> bool:
    """Return whether a reconnect token or matching account owns ``pid``.

    BOTH SIDES OF THE TOKEN MUST BE PRESENT. A seat with no stored token (every
    bot seat: bots get no meta entry) is not a seat with the token ``None``, and
    comparing the two with ``!=`` let a `reconnect` that sent no token at all
    claim it. Compared as BYTES: `hmac.compare_digest` raises on a non-ASCII
    `str`, and the token arrives straight off the wire.
    """
    if not room or not pid:
        return False
    expected = ((room.get("meta") or {}).get(pid) or {}).get("token")
    token_ok = bool(room_token and expected and
                    hmac.compare_digest(str(room_token).encode("utf-8"),
                                        str(expected).encode("utf-8")))
    session_ok = bool(session_uid and session_uid == pid)
    return token_ok or session_ok


def reconnect_token_matches(info: dict | None, room_id: str, pid: str) -> bool:
    """Whether a server-issued reconnect token (`core.auth`, minted by
    `POST /me/session-token`) proves ownership of seat ``pid`` in ``room_id``.

    Three things, and the third is the one that was missing: the token names this
    ROOM, it names this SEAT, and it was minted BY THE ACCOUNT THE SEAT BELONGS TO
    — a signed-in player's pid is their account id, so ``user_id`` must equal it.
    Without that last clause the token only recorded what the caller ASKED for:
    any signed-in account could mint one for another player's seat (every pid is
    public) and redeem it through ``auth_reconnect`` for that seat's private view
    and its moves, in all five games that accept these tokens. One definition
    because the five `matches` lambdas this replaces were five chances to leave
    the clause out again.
    """
    return bool(info and pid
                and normalize_room(info.get("room_id") or "") == normalize_room(room_id)
                and info.get("player_id") == pid
                and info.get("user_id") == pid)


def authorized_open_host(room: Room, pid: str, *, room_token: str | None = None,
                         session_uid: str | None = None) -> bool:
    """Return whether a proof authorizes ``pid`` to cancel its open room."""
    return bool(room and room.get("status") == "open" and
                room.get("host") == pid and
                seat_proof_matches(room, pid, room_token=room_token,
                                   session_uid=session_uid))


def remove_open_seat(room: Room, pid: str, *, room_token: str | None = None,
                     session_uid: str | None = None) -> tuple[bool, str | None]:
    """Release a non-host seat from a never-started room.

    Navigation is not abandonment: a disconnected seat remains reserved until its
    owner explicitly uses the lobby's Leave action.  The room token is the proof
    for guests; a matching account session is the fallback for registered players
    who lost local storage.  This is deliberately a pure in-memory mutation so
    each game can keep its own persistence and broadcast policy while sharing the
    authorization and seat-lifecycle rules.

    The function accepts ``status='open'`` rather than requiring ``game is None``.
    Spender creates a waiting-phase placeholder game before the second seat arrives;
    it is still an open lobby and must obey the same release rule.
    """
    if not room:
        return False, "table not found"
    if room.get("status") != "open":
        return False, "the game has already started"
    players = room.get("players") or {}
    if pid not in players:
        return False, "you are not seated at this table"
    if room.get("host") == pid:
        return False, "the host must cancel the table"

    if not seat_proof_matches(room, pid, room_token=room_token,
                              session_uid=session_uid):
        return False, "could not verify this seat"

    players.pop(pid, None)
    (room.get("meta") or {}).pop(pid, None)
    (room.get("sockets") or {}).pop(pid, None)

    # Most games keep optional per-seat setup maps (boards, choices, and similar)
    # at the room level. They are only relevant before the game starts and must not
    # leave a stale player's configuration behind after the seat is released.
    for key, value in room.items():
        if key in {"players", "meta", "sockets", "game"}:
            continue
        if isinstance(value, dict):
            value.pop(pid, None)

    # Spender's open room carries a waiting-phase game placeholder whose players
    # map is populated as seats arrive. Other games normally create the game only
    # at start, so this is harmless for them and keeps the helper game-agnostic.
    game = room.get("game")
    if isinstance(game, dict):
        for key, value in game.items():
            if isinstance(value, dict):
                value.pop(pid, None)

    return True, None


def release_socket(rooms: Rooms, room_id: str, pid: str, websocket,
                   *, disarm_client_ai: bool = False,
                   drop_empty_open_only: bool = True) -> bool:
    """The WebSocket `finally` cleanup. Returns True if the room was dropped.

    THE STALE-SOCKET GUARD IS LOAD-BEARING: only act if `websocket` is the exact
    object still registered for `pid`. During a reconnect race (WS1 dropping while
    WS2 is already live) the departing handler would otherwise remove the NEW
    socket and delete a room that is actively being played.

    Flags capture the deliberate per-game differences:
      - `disarm_client_ai`: clear the room's client-AI opt-in when the tab goes, so
        the bot's next decision takes the server path instead of waiting out the
        per-decision watchdog. A reconnecting client re-arms itself.
      - `drop_empty_open_only`: keep playing/over games resident when the last
        socket leaves (they are resumable); drop only never-started open lobbies.
        Spender passes False — it drops any empty room.

    PHANTOM ROOMS are collected regardless of who owned the socket. Spender's WS
    handler `setdefault`s a room shell on CONNECT so it has something to hold
    `meta`, but the socket is no longer registered until a handshake proves
    identity — so the ownership check below can never match for a client that
    connects and leaves without handshaking, and the empty shell would leak
    FOREVER. Unauthenticated and trivially repeatable: opening sockets to random
    room codes grew `ROOMS` without bound on a 512MB instance. A room with no
    sockets, no players and no game is unambiguously garbage whoever is leaving.
    """
    room = rooms.get(room_id)
    if not room:
        return False

    if room.get("sockets", {}).get(pid) is websocket:
        room["sockets"].pop(pid, None)
        if disarm_client_ai:
            room["client_ai"] = False

    if room.get("sockets"):
        return False
    if not room.get("players") and room.get("game") is None:
        rooms.pop(room_id, None)     # never-used shell — see PHANTOM ROOMS above
        return True
    if drop_empty_open_only and not (room.get("status") == "open" and room.get("game") is None):
        return False
    rooms.pop(room_id, None)
    return True


# ─── WebSocket abuse throttles ───────────────────────────────────────────────
# `core.ratelimit` protected login/register, but WebSockets were completely
# unthrottled: a client could open sockets and push messages as fast as it liked.
# Both are cheap to abuse and expensive to serve — every message takes ROOM_LOCK,
# and every connect allocates a room shell. In-memory and per-process, like the
# auth limiters: the site runs one uvicorn process, and losing counters on restart
# is fine for abuse prevention.
#
# Limits are far above real play (a turn is a handful of messages; the client's
# reconnect backoff is 2s) and are about cutting floods to a trickle, not policing
# users. Both close with 1008 (policy violation) rather than erroring, so an
# abusive peer stops consuming a connection slot.

# WS_CONNECTS_PER_MIN is an env knob for the render gate only, like ROOM_CREATES_PER_HOUR:
# all its browsers share one address. A refused socket closes without a message.
WS_CONNECTS_PER_MIN = int(os.environ.get("WS_CONNECTS_PER_MIN") or 60)
WS_MESSAGES_PER_MIN = 300

# How many finished games every game's `list_user_history` SQL may return. One
# definition, four callers — the four were independently 20/30/30/30, which is
# the exact drift this module exists to stop.
#
# **It is a CEILING that pairs with the client**, not a display count: the
# lobby's History list reveals `HISTORY_PAGE` (10) rows at a time as the reader
# scrolls to the end and stops at `HISTORY_MAX` in `shared/lobby.jsx`, which
# must equal this. Change one and change the other — they are the same number
# seen from the two ends, and the client can only ever page through what the
# query sent. Deploy order does not matter (an old cached bundle renders all 50
# at once; a new bundle against the old server just runs out of pages sooner),
# so this needs no expand/contract window.
HISTORY_LIMIT = 50

_ws_connect_limiter = SlidingWindowLimiter(max_hits=WS_CONNECTS_PER_MIN, window_seconds=60)


def client_ip(ws) -> str:
    """Best-effort peer IP for throttling. Render's proxy APPENDS the real peer to
    any client-supplied X-Forwarded-For, so the LAST hop is the trustworthy one —
    trusting the leftmost is the classic XFF bug (a peer rotating a spoofed header
    lands under a fresh key every time, defeating the throttle). Mirrors the HTTP
    `_client_ip` in games/spender/main.py."""
    xff = ws.headers.get("x-forwarded-for") if getattr(ws, "headers", None) else None
    if xff:
        parts = [p.strip() for p in xff.split(",") if p.strip()]
        if parts:
            return parts[-1]
    client = getattr(ws, "client", None)
    return getattr(client, "host", None) or "unknown"


# The room code and the player id are PATH SEGMENTS the client chooses, and both
# become dict keys, DB columns (the row id and the seat columns) and part of every
# broadcast and every lobby list. A real room code is 6 characters and an id about
# 10. Only Spender bounded them; the other eleven sockets took whatever the HTTP
# layer would carry (~16KB a segment), so one `create` could park a 32KB row in
# every player's Open list for 48 hours. Checked HERE — the one call every game
# already makes right after `accept()` — so no game has to remember it.
MAX_ID_LEN = 64


def _oversized_path_ids(ws) -> bool:
    params = getattr(ws, "path_params", None) or {}
    return any(isinstance(v, str) and len(v) > MAX_ID_LEN for v in params.values())


async def reject_if_connecting_too_fast(ws) -> bool:
    """The connect gate: refuse an absurd room/player id, then record this
    connection and, if the peer is over the limit, close it.

    Returns True when the caller should ABORT (the socket is closed). Call right
    after `accept()`, before touching ROOMS.
    """
    if _oversized_path_ids(ws):
        try:
            await ws.close(code=1008)
        except Exception:
            pass
        return True
    ip = client_ip(ws)
    if _ws_connect_limiter.exceeded(ip):
        alerts.alert("socket-flood", f"{ip} opened over {WS_CONNECTS_PER_MIN} game sockets in a "
                     "minute; the extras are being refused.", key=f"ws-connect:{ip}")
        try:
            await ws.close(code=1008)
        except Exception:
            pass
        return True
    _ws_connect_limiter.record(ip)
    return False


# ─── Table-creation throttle (every game's `create` action) ──────────────────
# A `create` is the one WebSocket message that writes a NEW row: an open lobby
# that sits in the DB for 48h and in every lobby's Open list. The connect and
# message throttles above allow ~60 of those a minute from one address, which
# is a lobby flood, not play. A vs-bot game is one create per game, so the
# hourly budget is far above anyone actually playing — including a household
# behind one NAT. `core/seats.py` calls this first in its `create`
# branch; shared/tests/test_room_create_throttle.py fails a game that does not.
#
# ROOM_CREATES_PER_HOUR is an env knob for the render gate, whose harness
# creates dozens of tables from 127.0.0.1 in a minute (webapp/test/screens.mjs).
ROOM_CREATES_PER_HOUR = int(os.environ.get("ROOM_CREATES_PER_HOUR") or 40)
_room_create_limiter = SlidingWindowLimiter(max_hits=ROOM_CREATES_PER_HOUR, window_seconds=3600)
ROOM_CREATE_REFUSED = ("You're creating tables too quickly. Wait a few minutes, "
                       "or rejoin one of your open tables from the lobby.")


async def reject_room_create(ws) -> bool:
    """Record a table creation for this peer; if it is over the hourly budget,
    answer with an error (the socket stays open) and alert the owner.

    Returns True when the caller should SKIP the create."""
    ip = client_ip(ws)
    if _room_create_limiter.exceeded(ip):
        alerts.alert("lobby-flood", f"{ip} tried to create more than {ROOM_CREATES_PER_HOUR} "
                     "tables in an hour; further creates are refused.", key=f"create:{ip}")
        try:
            await send_json(ws, {"type": "error", "message": ROOM_CREATE_REFUSED})
        except Exception:
            pass
        return True
    _room_create_limiter.record(ip)
    return False


# ─── Public list throttle (Spender's and CoC's `/games/active`) ──────────────
# The only unauthenticated lists that decode saved games: up to 100 blobs per
# request (zlib + JSON each). A lobby fetches it on entry and on refresh, so the
# per-address budget is far above anyone browsing; it exists so one address in a
# loop cannot keep the thread pool and the database busy. An env knob for the
# render gate, like ROOM_CREATES_PER_HOUR, since its harness is one address.
PUBLIC_LISTS_PER_MIN = int(os.environ.get("PUBLIC_LISTS_PER_MIN") or 120)
_public_list_limiter = SlidingWindowLimiter(max_hits=PUBLIC_LISTS_PER_MIN, window_seconds=60)
PUBLIC_LIST_REFUSED = "Too many requests. Wait a moment and refresh."


def refuse_public_list(request) -> bool:
    """Record one public-list read for this peer. True when it is over budget and
    the caller should answer with an empty, `ok: False` list instead."""
    ip = client_ip(request)
    if _public_list_limiter.exceeded(ip):
        return True
    _public_list_limiter.record(ip)
    return False


class MessageThrottle:
    """Per-socket message budget. Deliberately per-INSTANCE (a plain deque, no
    shared dict) so it cannot leak: it dies with the connection."""

    def __init__(self, max_per_min: int = WS_MESSAGES_PER_MIN):
        self._max = max_per_min
        self._hits: deque[float] = deque()
        self._alerted = False

    def allow(self, now: float | None = None) -> bool:
        now = time.time() if now is None else now
        cutoff = now - 60.0
        while self._hits and self._hits[0] < cutoff:
            self._hits.popleft()
        if len(self._hits) >= self._max:
            if not self._alerted:
                self._alerted = True
                alerts.alert("socket-flood", f"A game socket sent over {self._max} messages "
                             "in a minute and was closed.", key="ws-messages")
            return False
        self._hits.append(now)
        return True


# ─────────────────────────────────────────────────────────────────────────────
# WHICH BOT A SAVED ROOM WAS PLAYING
# ─────────────────────────────────────────────────────────────────────────────
def state_ai_tier(state) -> str | None:
    """The bot tier a saved room was playing against, or ``None`` for a human table.

    Reads only the blob every game's ``save_game`` already writes, so it is
    usable from the `list_user_games` / `list_user_history` / `list_active_games`
    family without loading the room or the engine.

    IT IS TWO FACTS, NOT ONE, and conflating them is the bug this exists to
    make unwriteable: a tier is stored on EVERY room, bot or not (each game
    writes ``room.get("ai_difficulty", DEFAULT_DIFFICULTY)``, which defaults),
    so the seat is what decides whether a bot is at the table and the tier only
    says which one. Reading the tier alone labels every human game "Normal AI".

    Both spellings of each are accepted because both exist in the tree, and
    neither is a legacy shape to migrate: ``ai_players`` is Dontminion's
    multi-bot LIST (one tier, several seats), and ``ai_variant`` is Spender's
    variant code, whose seat lives inside ``game`` rather than beside it.
    """
    if not isinstance(state, dict):
        return None
    game = state.get("game") if isinstance(state.get("game"), dict) else {}
    seated = (state.get("ai_player") or state.get("ai_players")
              or game.get("ai_player") or game.get("ai_players"))
    if not seated:
        return None
    tier = state.get("ai_difficulty") or state.get("ai_variant")
    return str(tier) if tier else None


def state_bot_ids(state) -> list[str]:
    """The pids of the bot seats in a saved room — the SEAT half of
    ``state_ai_tier``, read from the same four places. A single ``ai_player`` is a
    pid; ``ai_players`` is a list of them (Dontminion, Black Castle)."""
    if not isinstance(state, dict):
        return []
    game = state.get("game") if isinstance(state.get("game"), dict) else {}
    seated = (state.get("ai_player") or state.get("ai_players")
              or game.get("ai_player") or game.get("ai_players"))
    if isinstance(seated, str):
        return [seated]
    if isinstance(seated, (list, tuple)):
        return [str(p) for p in seated if p]
    return []


# ─────────────────────────────────────────────────────────────────────────────
# WHO IS SITTING AT A SAVED ROOM
# ─────────────────────────────────────────────────────────────────────────────
def state_seat_ids(state) -> list[str]:
    """The player ids seated in a persisted room blob, in seat order.

    WHY THE OPEN-GAMES LIST NEEDS THIS. Every lobby's Open row asked one
    question of a room — ``host_id == myId`` — and branched Return/Cancel
    against Join. That is two of the four answers a row can have, and the
    missing one is the one that strands a player: somebody who joined a
    FRIEND'S table and then went back to the lobby was offered **Join**, on a
    seat they already held. The server is right to refuse that (a ``join`` onto
    an occupied seat with no proof of identity is a seat takeover, so it answers
    "seat already taken — reconnect to rejoin"), so the only row that could have
    carried them back in was the only row that could not.

    ``state["players"]`` is a ``{pid: name}`` dict in all nine games and JSON
    preserves its insertion order, so seat order comes for free — and it is the
    order the four ``playerN_id`` columns are written in, which is what makes
    this agree with them rather than merely coexist.

    Never raises: an unreadable blob is a lobby row, not a reason to 500 the
    list. An empty list is exactly what the frontend's fallback expects and
    lands it on the old host-only behaviour.
    """
    if not isinstance(state, dict):
        return []
    players = state.get("players")
    if not isinstance(players, dict):
        return []
    return [str(pid) for pid in players.keys() if pid]


def lobby_viewer_id(user: dict | None, player_id: str | None) -> str | None:
    """Whose games ``/games/mine`` should list: the session's user, else a guest.

    A GUEST HAS NO SESSION, so for as long as this endpoint read only the bearer
    token, every guest's Active column was empty in all nine games — and Active
    is the only list a started game appears in. The whole failure the invite
    flow was reported with ends here: a friend joins by link as a guest, backs
    out to the lobby to wait, the host deals, and the game leaves Open without
    ever arriving anywhere the guest can see it. It is not recoverable by
    reloading, because there is nothing to reload.

    A registered session always WINS over the parameter. Otherwise a logged-in
    player's own list would be steerable by a query string, which is the one way
    this could become an escalation rather than a lookup.

    WHAT IT EXPOSES, stated plainly. A guest id is a client-generated random
    (``uid()`` in each game screen, kept in ``localStorage``), and with one in
    hand this returns that player's in-progress room ids, their opponents' names
    and whose turn it is. That is the same shape Spender and Castles of Crimson
    already publish to ANYONE via their public ``/games/active`` lists, and it
    grants nothing: a WebSocket seat still needs the per-seat room token or a
    matching session, so knowing a pid does not let you sit in its chair. It is
    a lookup by an unguessable handle, which is what a guest identity is.
    """
    uid = (user or {}).get("id")
    if uid:
        return str(uid)
    pid = (player_id or "").strip()
    # Bounded on the way in: it lands straight in a SQL parameter, and the seat
    # columns hold ids of this size. A 4KB query string is not a player.
    return pid[:64] or None
