"""core/seats.py: the one connection handler every game's socket runs through.

The seat rules themselves are driven per game (shared/tests/test_ws_seat_proof.py and
each game's test_ws_auth.py). This covers the loop: what a socket may do before it has
proved a seat, and what junk on the wire does to it.
"""
import asyncio
import contextlib
import json

import pytest
from fastapi import WebSocketDisconnect

from core import rooms as _rooms
from core.seats import SeatServer


@pytest.fixture(autouse=True)
def _fresh_limits():
    _rooms._ws_connect_limiter.reset()
    yield
    _rooms._ws_connect_limiter.reset()


class _WS:
    headers: dict = {}
    client = None

    def __init__(self, *inbox):
        self.inbox, self.sent = list(inbox), []

    async def accept(self):
        pass

    async def close(self, code=1000):
        self.closed = code

    async def send_text(self, text):
        self.sent.append(json.loads(text))

    async def receive_text(self):
        if not self.inbox:
            raise WebSocketDisconnect()
        msg = self.inbox.pop(0)
        return msg if isinstance(msg, str) else json.dumps(msg)

    def replies(self):
        return [m.get("message") or m["type"] for m in self.sent]


def _server(rooms, did, woke):
    lock = asyncio.Lock()

    @contextlib.asynccontextmanager
    async def locked_room(rid):
        async with lock:
            yield rooms.get(rid)

    async def act(ws, rid, pid, msg):
        did.append((pid, msg["action"]))

    return SeatServer(
        rooms, locked_room=locked_room, save=lambda rid: None,
        view=lambda rid, pid: {"for": pid, "token": rooms[rid]["meta"].get(pid, {}).get("token")},
        user_of=lambda token: {"id": token.removeprefix("session-")},
        new_room=lambda room, pid, msg: room["players"].update(bot="Bot") or room.update(ai_player="bot", game={}),
        can_join=lambda room: "room is full" if len(room["players"]) >= 3 else None,
        actions={"move": act}, wake=woke.append)


def test_nothing_but_a_handshake_works_before_a_seat_is_proved():
    rooms, did, woke = {}, [], []

    async def go():
        srv = _server(rooms, did, woke)
        host = _WS({"action": "move"}, {"action": "create", "name": 7}, {"action": "move"})
        await srv.serve(host, "r1", "host")
        assert host.replies() == ["not authenticated for this seat", "created"]
        assert did == [("host", "move")] and rooms["R1"]["players"]["host"] == "7"
        assert rooms["R1"]["sockets"] == {}, "the closed socket is still registered"

        rooms["R1"]["sockets"]["host"] = live = _WS()
        for claim in ({"action": "join"}, {"action": "join", "session_token": "session-mallory"},
                      {"action": "reconnect"}, {"action": "reconnect", "token": "wrong"},
                      {"action": "auth_reconnect"},
                      {"action": "auth_reconnect", "session_token": "session-mallory"}):
            for seat in ("host", "bot"):
                thief = _WS(claim, {"action": "move"})
                await srv.serve(thief, "r1", seat)
                assert len(thief.sent) == 2 and all(m["type"] == "error" for m in thief.sent), (claim, seat)
        assert rooms["R1"]["sockets"] == {"host": live} and len(did) == 1

        for proof in ({"action": "reconnect", "token": rooms["R1"]["meta"]["host"]["token"]},
                      {"action": "join", "session_token": "session-host"},
                      {"action": "auth_reconnect", "session_token": "session-host"}):
            owner = _WS(proof, {"action": "move"})
            await srv.serve(owner, "r1", "host")
            assert owner.replies()[0] == "joined", proof
        assert len(did) == 4 and len(woke) == 4
    asyncio.run(go())


def test_a_broadcast_sends_each_seat_only_its_own_view():
    rooms = {}

    async def go():
        srv = _server(rooms, [], [])
        a, b = _WS(), _WS()
        assert await srv.create(a, "R", "a", {}) and await srv.join(b, "R", "b", {})
        assert [m["room"]["for"] for m in a.sent] == ["a", "a"]
        assert [m["room"]["for"] for m in b.sent] == ["b", "b"]
        assert not await srv.join(_WS(), "R", "c", {}), "a full table took another player"
        assert not await srv.create(_WS(), "R", "c", {}), "a live room was created over"
    asyncio.run(go())


def test_junk_on_the_wire_is_answered_and_the_socket_survives():
    async def go():
        ws = _WS("{", "[]", "null", "7", {"action": ["move"]}, {"action": {"a": 1}}, {}, {"action": "nope"})
        await _server({}, [], []).serve(ws, "r", "p")
        assert ws.replies() == ["bad message"] * 4 + ["unknown action"] * 4
    asyncio.run(go())


def test_the_server_answers_a_beat_before_and_after_a_seat():
    async def go():
        ws = _WS({"action": "beat"}, {"action": "create"}, {"action": "beat"})
        await _server({}, [], []).serve(ws, "r", "p")
        assert ws.replies()[0] == "beat" and ws.replies()[-1] == "beat"
        assert next(m for m in ws.sent if m["type"] == "created")["beat"] is True
    asyncio.run(go())


def test_a_player_whose_connection_stalled_holds_up_nobody(monkeypatch):
    monkeypatch.setattr(_rooms, "SEND_TIMEOUT_S", 0.2)
    rooms = {}

    async def go():
        srv = _server(rooms, [], [])
        stuck, fine = _WS(), _WS()
        assert await srv.create(stuck, "R", "a", {}) and await srv.join(fine, "R", "b", {})
        stuck.send_text = lambda text: asyncio.Event().wait()
        before = len(fine.sent)
        sending = asyncio.create_task(srv.broadcast("R"))
        await asyncio.sleep(0.05)
        assert len(fine.sent) == before + 1, "the second player waited for the first"
        await asyncio.wait_for(sending, 2)
        assert stuck.closed == 1011
    asyncio.run(go())
