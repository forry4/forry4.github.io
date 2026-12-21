"""Save one real Spender game, a few moves from its end, for the `spenderMoments` check.

Prints {user, token, room, reserved} as JSON. The game is played through engine.apply_move
from a real deal (so review can replay it), by two greedy seats, until YOU hold a reserved
card that is free to buy and completes TWO nobles, with 8-10 gems in hand: the next moves
are a discard, a choice of noble, and the win. Run by the screens harness against its own
throwaway database (SITE_DB_PATH), never by hand against a real one.
"""
import json
import os
import random
import sys

sys.path.insert(0, os.getcwd())
assert os.environ.get("SITE_DB_PATH"), "needs the harness's own database"

from core import auth                                            # noqa: E402
from core.db import get_db_conn, init_core_schema                # noqa: E402
from games.spender import engine, main as M                      # noqa: E402

WANT = {"black": 3, "green": 3, "blue": 3, "red": 2}             # then one more red
NOBLES = ("n6", "n9")
COLORS = ("white", "blue", "green", "red", "black")


def cost_left(card, seat):
    have = engine.bonuses_from(seat["purchased"])
    return {c: max(0, n - have.get(c, 0)) for c, n in card["cost"].items() if n > have.get(c, 0)}


def affordable(card, seat):
    left = cost_left(card, seat)
    return sum(max(0, n - seat["tokens"].get(c, 0)) for c, n in left.items()) <= seat["tokens"].get("gold", 0)


def step(g, pid, wanted):
    """Buy a wanted card, else take the gems the cheapest wanted one still needs."""
    seat = g["players"][pid]
    cards = [c for c in g["board"]["L1"] if c and wanted(c, seat)]
    for c in cards:
        if affordable(c, seat):
            return {"type": "buy", "card_id": c["id"]}
    need = {}
    if cards:
        best = min(cards, key=lambda c: sum(max(0, n - seat["tokens"].get(k, 0)) for k, n in cost_left(c, seat).items()))
        need = {k: n - seat["tokens"].get(k, 0) for k, n in cost_left(best, seat).items()}
    free = [c for c in COLORS if g["bank"].get(c, 0) > 0]
    free.sort(key=lambda c: (-need.get(c, 0), seat["tokens"].get(c, 0)))
    return {"type": "take_gems", "colors": free[:3], "keep": need} if free else None


def settle(g, pid, keep):
    seat = g["players"][pid]
    while g.get("pending_discard_pid") == pid:
        spare = max((c for c in COLORS if seat["tokens"].get(c, 0)),
                    key=lambda c: seat["tokens"][c] - 9 * (keep.get(c, 0) > 0))
        assert engine.apply_move(g, pid, {"type": "discard", "color": spare})[0]


def play(seed, me):
    random.seed(seed)
    room = {"players": {me["id"]: me["name"], "ai": "AI (A)"}, "host": me["id"], "status": "open",
            "ai_variant": "A", "max_players": 2, "sockets": {}, "meta": {me["id"]: {"token": M.gen_token(6)}}}
    room["game"] = g = {"bank": M._bank_for(2), "decks": M.build_deck(), "board": None, "nobles": None,
                        "players": {p: M._empty_seat() for p in room["players"]}, "turn": None, "order": [],
                        "phase": "waiting", "winner": None, "moves": [], "win_points": 3, "ai_player": "ai"}
    M._deal(room, nobles=3)
    g["order"], g["turn"] = ["ai", me["id"]], "ai"                # you play last, so your win ends it
    g["nobles"] = [n for n in M.ALL_NOBLES if n["id"] in (*NOBLES, "n3")]
    M._capture_setup(g)
    mine = g["players"][me["id"]]
    for _ in range(160):
        pid = g["turn"]
        seat = g["players"][pid]
        have = engine.bonuses_from(seat["purchased"])
        if pid == "ai":
            mv = step(g, pid, lambda c, s: c["bonus"] == "white" and not c["points"])
        else:
            ready = all(have.get(c, 0) == n for c, n in WANT.items())
            if ready and mine["reserved"] and 8 <= sum(mine["tokens"].values()) <= 10 \
                    and sum(g["bank"].get(c, 0) > 0 for c in COLORS) >= 3:
                return room if not cost_left(mine["reserved"][0], mine) else None
            free_red = [c for c in g["board"]["L1"] if c and c["bonus"] == "red" and not mine["reserved"]
                        and all(n <= WANT.get(k, 0) for k, n in c["cost"].items())]
            mv = ({"type": "reserve", "card_id": free_red[0]["id"]} if free_red else
                  step(g, pid, lambda c, s: not c["points"] and have.get(c["bonus"], 0) < WANT.get(c["bonus"], 0)))
        if mv is None:
            return None
        keep = mv.pop("keep", {})
        if not engine.apply_move(g, pid, mv)[0]:
            return None
        settle(g, pid, keep)
        if g["phase"] != "playing" or g.get("pending_noble_pid"):
            return None
    return None


conn = get_db_conn()
init_core_schema(conn)
conn.close()
name = f"Sp{random.randrange(10 ** 8)}"
auth.create_user(name, "screens1")
user = auth.authenticate_user(name, "screens1")
room = next(r for r in (play(s, user) for s in range(4000)) if r)
rid = "MOMENTS"
M.ROOMS[rid] = room
M.save_game(rid)
M.STORE.executor.submit(lambda: None).result()
print(json.dumps({"user": user, "token": room["meta"][user["id"]]["token"], "room": rid,
                  "reserved": room["game"]["players"][user["id"]]["reserved"][0]["id"],
                  "moves": len(room["game"]["moves"])}))
