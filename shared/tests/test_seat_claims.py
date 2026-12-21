"""Signing up keeps a guest's games, in every game (core/seat_claims.py).

Uses the real rooms frozen for the persistence test, through each game's own save, codec
and lobby lists: the claimed seat must be the account's everywhere, nothing else in the
game may change, and a wrong token must move nothing. The roster is the tree."""
import asyncio
import copy
import importlib
import json

import pytest

import core.db as coredb
from core import rooms as _rooms
from core import seat_claims
from core.seats import SERVERS
from shared.tests.test_persistence_characterization import (
    GAMES, ROOT, _flush, _frozen_rooms, _quiet, _reset_writer)

ME = {"id": "acct0123", "name": "Newname"}


def test_every_game_can_hand_over_a_seat():
    for game in GAMES:
        mod = importlib.import_module(f"games.{game}.main")
        keys = [k for k, s in SERVERS.items() if s is mod.SEATS]
        assert len(keys) == 1, f"{game}: SeatServer needs key= and store="
        assert mod.SEATS.store is mod.STORE
        pages = "".join(p.read_text(encoding="utf-8") for p in (ROOT / "games" / game).glob("*.jsx"))
        assert f"{keys[0]}_token_" in pages or f'"{keys[0]}"' in pages, \
            f"{game}: its page keeps tokens under another prefix than {keys[0]}"


@pytest.fixture
def table(tmp_path, monkeypatch):
    def make(game):
        mod = importlib.import_module(f"games.{game}.main")
        rooms = _frozen_rooms(game, mod, monkeypatch)
        real_save, real_read = mod.save_game, mod._read_room
        _quiet(mod, monkeypatch)                          # no bots, nobody signed in
        monkeypatch.setattr(mod, "save_game", real_save)
        monkeypatch.setattr(mod, "_read_room", real_read)
        monkeypatch.setattr(coredb, "DB_PATH", str(tmp_path / f"{game}.db"))
        conn = coredb.get_db_conn()
        coredb.init_core_schema(conn)
        conn.close()
        _reset_writer(mod)
        getattr(mod, GAMES[game])()
        for rid, room in rooms.items():
            room = copy.deepcopy(room)
            for pid in room["players"]:                   # a real id, not a word a game uses
                room.setdefault("meta", {}).setdefault(pid, {}).setdefault("token", f"tok-{pid}")
            mod.ROOMS[rid] = {**room, "sockets": {}}
            mod.save_game(rid)
        _flush(mod)
        mod.ROOMS.clear()
        for rid in rooms:                                 # one reload settles a game's defaults
            assert mod.load_game_to_memory(rid)
            mod.save_game(rid)
        _flush(mod)
        mod.ROOMS.clear()
        made.append(mod)
        return mod
    made = []
    yield make
    for mod in made:
        mod.ROOMS.clear()
        _reset_writer(mod)


def _claim(mod, guest, seats):
    key = next(k for k, s in SERVERS.items() if s is mod.SEATS)
    body = seat_claims.ClaimIn(guest_id=guest, seats=[{"game": key, "room": r, "token": t} for r, t in seats])
    return asyncio.run(seat_claims.claim_seats(ME, body))


def _stored(mod, rid):
    return _rooms.decode_state(mod.STORE.row(rid, "state_json")["state_json"])


@pytest.mark.parametrize("game", sorted(GAMES))
def test_a_claimed_seat_is_the_accounts_everywhere(game, table):
    mod = table(game)
    for rid in ("OPEN1", "PLAY1", "OVER1"):
        before = _stored(mod, rid)
        row = dict(zip(*_row(mod, rid)))
        token = before["meta"]["alice"]["token"]
        assert _claim(mod, "alice", [(rid, "wrong")]) == []
        assert _stored(mod, rid) == before, "a wrong token changed the game"

        assert len(_claim(mod, "alice", [(rid.lower(), token)])) == 1
        after = _stored(mod, rid)
        text = json.dumps(after)
        assert "alice" not in text, f"{rid}: the old id is still in the game: {text[text.index('alice') - 80:][:160]}"
        assert after["players"][ME["id"]] == ME["name"]
        assert list(after["players"]).index(ME["id"]) == list(before["players"]).index("alice"), "seat order moved"
        back = json.loads(text.replace(ME["id"], "alice").replace(ME["name"], "Alice"))
        assert back == json.loads(json.dumps(before)), f"{rid}: something besides the player changed"

        now = dict(zip(*_row(mod, rid)))
        changed = {c for c in now if now[c] != row[c]} - {"state_json"}
        assert "alice" not in [now[c] for c in now] and "alice" not in (now.get("player_ids") or "")
        assert changed <= {"player1_id", "player1_name", "player2_id", "player2_name", "player3_id",
                           "player3_name", "player4_id", "player4_name", "host_id", "host_name",
                           "player_ids"}, f"{rid}: {changed}"
        assert rid not in mod.ROOMS, "an empty table was left in memory"
        # and the account can now walk into it, as the page does after signing in
        assert mod.load_game_to_memory(rid) and ME["id"] in mod.ROOMS[rid]["players"]
        mod.mk_room_state(rid, ME["id"])
        mod.ROOMS.clear()
    assert {"OPEN1", "PLAY1"} <= {g["id"] for g in mod.list_user_games(ME["id"])}
    assert not mod.list_user_games("alice")


def _row(mod, rid):
    conn = coredb.get_db_conn()
    try:
        cur = conn.cursor()
        cur.execute(f"SELECT * FROM {mod.STORE.table} WHERE id=?", (rid,))
        r = cur.fetchone()
        cols = [d[0] for d in cur.description]
        return cols, [r[c] for c in cols]
    finally:
        conn.close()


def test_seats_that_must_not_move(table):
    mod = table("pinch")
    token = _stored(mod, "PLAY1")["meta"]["alice"]["token"]
    assert _claim(mod, "alice", [("NOPE", token)]) == []
    assert _claim(mod, "bob", [("PLAY1", token)]) == [], "one seat's token opened another"
    assert _claim(mod, "players", [("PLAY1", token)]) == []
    # the account already sits at this table: two seats must not become one
    bob = _stored(mod, "PLAY1")["meta"]["bob"]["token"]
    assert len(_claim(mod, "alice", [("PLAY1", token)])) == 1
    assert _claim(mod, "bob", [("PLAY1", bob)]) == []


def test_the_other_player_is_told_and_stays_seated(table):
    mod = table("pinch")
    sent = []

    class WS:
        async def send_text(self, t):
            sent.append(json.loads(t))
    ws = WS()
    assert mod.load_game_to_memory("PLAY1")
    room = mod.ROOMS["PLAY1"]
    room["sockets"] = {"bob": ws, "alice": WS()}
    assert len(_claim(mod, "alice", [("PLAY1", room["meta"]["alice"]["token"])])) == 1
    assert mod.ROOMS["PLAY1"]["sockets"] == {"bob": ws}
    assert ME["id"] in sent[-1]["room"]["players"] and "alice" not in json.dumps(sent[-1])
