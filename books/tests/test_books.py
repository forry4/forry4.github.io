"""Unit tests for the books feature (books/api.py).

These exercise the pure functions against an in-memory SQLite connection, so no
web server or real users.db is touched. Owner gating via SITE_OWNER is tested by
monkeypatching the environment.
"""
import sqlite3

import pytest

from books import api as B


@pytest.fixture()
def conn():
    c = sqlite3.connect(":memory:")
    c.row_factory = sqlite3.Row  # mirror the app's _Conn: rows support name access
    B.init_books_db(c)
    yield c
    c.close()


ALICE = {"id": "u_alice", "name": "alice"}
BOB = {"id": "u_bob", "name": "bob"}


def _sample():
    return [
        {"title": "Dune", "author": "Herbert", "rating": 5, "note": "peak"},
        {"title": "Hyperion", "author": "Simmons", "rating": 5},
        {"title": "Foundation", "author": "Asimov", "rating": 4},
    ]


def test_unclaimed_permissions(conn):
    # anonymous can never edit; any authenticated user can edit an unclaimed list
    assert B.can_user_edit(conn, None) is False
    assert B.can_user_edit(conn, ALICE) is True
    assert B.can_user_edit(conn, BOB) is True


def test_first_save_claims_ownership(conn):
    ok, err = B.replace_books(conn, ALICE, _sample())
    assert ok and err is None
    # now alice owns it; bob is locked out
    assert B.can_user_edit(conn, ALICE) is True
    assert B.can_user_edit(conn, BOB) is False
    ok2, err2 = B.replace_books(conn, BOB, _sample())
    assert ok2 is False and err2 == "not the owner"


def test_anonymous_cannot_write(conn):
    ok, err = B.replace_books(conn, None, _sample())
    assert ok is False and err == "unauthenticated"


def test_grouping_and_within_rating_order(conn):
    B.replace_books(conn, ALICE, _sample())
    rows = B.fetch_books(conn)
    # rating 5 group comes first, in submitted order
    fives = [r for r in rows if r["rating"] == 5]
    assert [r["title"] for r in fives] == ["Dune", "Hyperion"]
    assert [r["sort_order"] for r in fives] == [0, 1]
    assert rows[0]["rating"] == 5 and rows[-1]["rating"] == 4


def test_blank_titles_skipped_and_rating_clamped(conn):
    items = [
        {"title": "   ", "rating": 3},
        {"title": "Snow Crash", "rating": 99},
        {"title": "Neuromancer", "rating": 0},
    ]
    B.replace_books(conn, ALICE, items)
    rows = B.fetch_books(conn)
    titles = {r["title"]: r["rating"] for r in rows}
    assert "   " not in titles  # blank skipped
    assert titles["Snow Crash"] == 5  # clamped high
    assert titles["Neuromancer"] == 1  # clamped low


def test_replace_is_wholesale(conn):
    B.replace_books(conn, ALICE, _sample())
    B.replace_books(conn, ALICE, [{"title": "Only One", "rating": 3}])
    rows = B.fetch_books(conn)
    assert [r["title"] for r in rows] == ["Only One"]


def test_env_owner_override(conn, monkeypatch):
    monkeypatch.setenv("SITE_OWNER", "alice")
    # alice matches the env username -> can edit even before any claim
    assert B.can_user_edit(conn, ALICE) is True
    assert B.can_user_edit(conn, BOB) is False
    ok, err = B.replace_books(conn, BOB, _sample())
    assert ok is False and err == "not the owner"
    ok2, err2 = B.replace_books(conn, ALICE, _sample())
    assert ok2 is True and err2 is None


# ── suggestions ──────────────────────────────────────────────────────────────
def test_is_owner_strict(conn, monkeypatch):
    # unclaimed list: nobody is the owner (unlike can_user_edit)
    assert B.is_owner(conn, ALICE) is False
    B.replace_books(conn, ALICE, _sample())  # alice claims by saving
    assert B.is_owner(conn, ALICE) is True
    assert B.is_owner(conn, BOB) is False
    assert B.is_owner(conn, None) is False


def test_suggestions_require_auth(conn):
    ok, err = B.replace_user_suggestions(conn, None, [{"title": "X"}])
    assert ok is False and err == "unauthenticated"


def test_suggestions_per_user_and_order(conn):
    B.replace_user_suggestions(conn, BOB, [
        {"title": "Blindsight", "author": "Watts", "blurb": "you'll love it"},
        {"title": "The Road", "author": "McCarthy"},
    ])
    mine = B.fetch_user_suggestions(conn, BOB["id"])
    assert [s["title"] for s in mine] == ["Blindsight", "The Road"]
    assert mine[0]["sort_order"] == 0 and mine[1]["sort_order"] == 1
    assert mine[0]["blurb"] == "you'll love it"
    assert mine[0]["user_name"] == "bob"


def test_suggestions_isolated_between_users(conn):
    B.replace_user_suggestions(conn, ALICE, [{"title": "A1"}])
    B.replace_user_suggestions(conn, BOB, [{"title": "B1"}, {"title": "B2"}])
    # rewriting bob's list does not touch alice's
    B.replace_user_suggestions(conn, BOB, [{"title": "B-new"}])
    assert [s["title"] for s in B.fetch_user_suggestions(conn, ALICE["id"])] == ["A1"]
    assert [s["title"] for s in B.fetch_user_suggestions(conn, BOB["id"])] == ["B-new"]


def test_suggestions_capped_at_max(conn):
    items = [{"title": f"Book {i}"} for i in range(25)]
    B.replace_user_suggestions(conn, ALICE, items)
    mine = B.fetch_user_suggestions(conn, ALICE["id"])
    assert len(mine) == B.MAX_SUGGESTIONS


def test_fetch_all_suggestions_for_owner(conn):
    B.replace_user_suggestions(conn, ALICE, [{"title": "A1"}])
    B.replace_user_suggestions(conn, BOB, [{"title": "B1"}, {"title": "B2"}])
    everything = B.fetch_all_suggestions(conn)
    assert len(everything) == 3
    by_user = {s["user_name"] for s in everything}
    assert by_user == {"alice", "bob"}


def test_suggestion_blank_titles_skipped(conn):
    B.replace_user_suggestions(conn, ALICE, [{"title": "  "}, {"title": "Real"}])
    mine = B.fetch_user_suggestions(conn, ALICE["id"])
    assert [s["title"] for s in mine] == ["Real"]


def test_admin_has_owner_powers_regardless_of_site_owner(conn, monkeypatch):
    monkeypatch.setenv("SITE_OWNER", "alice")  # alice is the env owner
    admin = {"id": "u_carol", "name": "carol", "is_admin": True}  # not alice, but admin
    assert B.can_user_edit(conn, admin) is True
    assert B.is_owner(conn, admin) is True
    ok, err = B.replace_books(conn, admin, [{"title": "Admin Pick", "rating": 5}])
    assert ok is True and err is None
    assert [b["title"] for b in B.fetch_books(conn)] == ["Admin Pick"]
    # a non-admin, non-owner remains locked out
    assert B.can_user_edit(conn, {"id": "u_dan", "name": "dan"}) is False


def test_global_suggestion_cap(conn, monkeypatch):
    monkeypatch.setattr(B, "MAX_TOTAL_SUGGESTIONS", 3)  # small ceiling for the test
    a = {"id": "uA", "name": "a"}
    b = {"id": "uB", "name": "b"}
    c = {"id": "uC", "name": "c"}
    B.replace_user_suggestions(conn, a, [{"title": "a1"}, {"title": "a2"}])
    assert B.count_all_suggestions(conn) == 2
    # b submits 5 but only one global slot remains -> truncated to 1
    B.replace_user_suggestions(conn, b, [{"title": f"b{i}"} for i in range(5)])
    assert B.count_all_suggestions(conn) == 3
    assert len(B.fetch_user_suggestions(conn, "uB")) == 1
    # c can add nothing -> site is full
    B.replace_user_suggestions(conn, c, [{"title": "c1"}])
    assert B.count_all_suggestions(conn) == 3
    assert B.fetch_user_suggestions(conn, "uC") == []
    # an existing user can still re-save within their own share when full
    B.replace_user_suggestions(conn, a, [{"title": "a1x"}, {"title": "a2x"}])
    assert B.count_all_suggestions(conn) == 3
    assert [s["title"] for s in B.fetch_user_suggestions(conn, "uA")] == ["a1x", "a2x"]


def test_per_user_cap_still_applies_under_high_global_cap(conn):
    items = [{"title": f"Book {i}"} for i in range(25)]
    B.replace_user_suggestions(conn, ALICE, items)
    assert len(B.fetch_user_suggestions(conn, ALICE["id"])) == B.MAX_SUGGESTIONS  # 10


def test_duplicate_or_foreign_suggestion_ids_are_reminted(conn):
    # The id is the primary key and comes from the page. A repeated id, or one
    # belonging to another user, used to fail the INSERT and 500 the save.
    B.replace_user_suggestions(conn, BOB, [{"title": "Bob's pick"}])
    bob_id = B.fetch_user_suggestions(conn, BOB["id"])[0]["id"]
    ok, err = B.replace_user_suggestions(conn, ALICE, [
        {"id": "dup", "title": "One"}, {"id": "dup", "title": "Two"}, {"id": bob_id, "title": "Three"},
    ])
    assert ok and err is None
    mine = B.fetch_user_suggestions(conn, ALICE["id"])
    assert [s["title"] for s in mine] == ["One", "Two", "Three"]
    assert len({s["id"] for s in mine}) == 3 and bob_id not in {s["id"] for s in mine}
    # Bob's row is untouched.
    assert [s["id"] for s in B.fetch_user_suggestions(conn, BOB["id"])] == [bob_id]


def test_own_suggestion_ids_survive_a_resave(conn):
    B.replace_user_suggestions(conn, ALICE, [{"title": "A"}, {"title": "B"}])
    before = B.fetch_user_suggestions(conn, ALICE["id"])
    B.replace_user_suggestions(conn, ALICE, list(reversed(before)))
    after = B.fetch_user_suggestions(conn, ALICE["id"])
    assert [(s["id"], s["title"]) for s in after] == [(s["id"], s["title"]) for s in reversed(before)]


def test_duplicate_book_ids_are_reminted(conn):
    ok, _ = B.replace_books(conn, ALICE, [
        {"id": "x", "title": "Dune", "rating": 5}, {"id": "x", "title": "Emma", "rating": 4},
    ])
    assert ok
    assert len({b["id"] for b in B.fetch_books(conn)}) == 2


def test_an_unchanged_list_is_answered_304_and_an_edit_is_not(tmp_path):
    from fastapi import FastAPI

    def connect():
        c = sqlite3.connect(tmp_path / "books.db")
        c.row_factory = sqlite3.Row
        return c

    app = FastAPI()
    B.setup_books(app, connect, lambda token: ALICE if token == "alice" else None)
    get = next(r.endpoint for r in app.routes if r.path == "/books" and "GET" in r.methods)
    c = connect()
    B.replace_books(c, ALICE, _sample())

    first = get(token=None, if_none_match=None)
    tag = first.headers["etag"]
    assert first.status_code == 200 and b"Dune" in first.body
    assert "no-cache" in first.headers["cache-control"] and "private" in first.headers["cache-control"]
    again = get(token=None, if_none_match=f'"other", {tag}')
    assert again.status_code == 304 and again.body == b"" and again.headers["etag"] == tag

    # The owner's answer says can_edit, so it can never be mistaken for the public one.
    owner = get(token="alice", if_none_match=tag)
    assert owner.status_code == 200 and b'"can_edit":true' in owner.body

    B.replace_books(c, ALICE, _sample()[:1])
    c.close()
    edited = get(token=None, if_none_match=tag)
    assert edited.status_code == 200 and b"Hyperion" not in edited.body

