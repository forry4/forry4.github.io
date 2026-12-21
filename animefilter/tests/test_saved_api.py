"""Saved shows (animefilter/api.py).

Pure functions run on a real sqlite file through core.db's _Conn wrapper; routes are
called as their registered endpoints (the repo has no TestClient), like Steam Filter's.
"""
import sqlite3

import pytest
from fastapi import FastAPI, HTTPException
from pydantic import ValidationError

from animefilter import api as A
from core.db import _Conn

ALICE = {"id": "u_alice", "name": "alice"}
BOB = {"id": "u_bob", "name": "bob"}


@pytest.fixture(autouse=True)
def _fresh_limits():
    A._writes_minute.reset()
    yield


@pytest.fixture()
def get_conn(tmp_path):
    path = str(tmp_path / "anime.db")
    return lambda: _Conn(sqlite3.connect(path, check_same_thread=False))


@pytest.fixture()
def conn(get_conn):
    c = get_conn()
    A.init_saved_db(c)
    yield c
    c.close()


@pytest.fixture()
def app(get_conn):
    a = FastAPI()
    users = {"tok_alice": ALICE, "tok_bob": BOB}
    A.setup_anime_saved(a, get_conn, users.get)
    return a


def _endpoint(app, method: str, path: str):
    for r in app.routes:
        if getattr(r, "path", None) == path and method in getattr(r, "methods", ()):
            return r.endpoint
    raise AssertionError(f"no route {method} {path}")


def ids(r):
    return [a for a, _ in r["saved"]]


def test_save_unsave_and_newest_first(conn):
    assert A.apply_changes(conn, "u_alice", [5114], now=10) == {"saved": [[5114, 10.0]]}
    assert A.apply_changes(conn, "u_alice", [16498, 9253], now=20)["saved"] == [
        [9253, 20.0], [16498, 20.0], [5114, 10.0]]
    assert ids(A.apply_changes(conn, "u_alice", [], [16498, 999])) == [9253, 5114]
    assert A.saved(conn, "u_bob") == {"saved": []}


def test_saving_again_keeps_the_first_time(conn):
    A.apply_changes(conn, "u_alice", [5114], now=10)
    assert A.apply_changes(conn, "u_alice", [5114, 5114], now=99)["saved"] == [[5114, 10.0]]


def test_a_removal_beats_an_addition_in_one_batch(conn):
    A.apply_changes(conn, "u_alice", [5114], now=10)
    assert A.apply_changes(conn, "u_alice", [5114, 7], [5114], now=20)["saved"] == [[7, 20.0]]


def test_the_list_is_capped_and_a_refused_batch_writes_nothing(conn, monkeypatch):
    monkeypatch.setattr(A, "MAX_SAVED", 3)
    A.apply_changes(conn, "u_alice", [1, 2, 3])
    with pytest.raises(ValueError):
        A.apply_changes(conn, "u_alice", [4, 5], [1])
    assert sorted(ids(A.saved(conn, "u_alice"))) == [1, 2, 3]
    # ...but a batch that frees room first fits.
    assert sorted(ids(A.apply_changes(conn, "u_alice", [4], [1]))) == [2, 3, 4]


def test_ids_must_be_show_ids(conn):
    for bad in (0, -5, A.MAX_SHOW_ID):
        with pytest.raises(ValueError):
            A.apply_changes(conn, "u_alice", [bad])
        with pytest.raises(ValueError):
            A.apply_changes(conn, "u_alice", [], [bad])


def test_both_routes_need_an_account(app):
    for method in ("GET", "POST"):
        route = next(r for r in app.routes if getattr(r, "path", "") == "/animefilter/saved"
                     and method in r.methods)
        member = route.dependant.dependencies[-1].call
        for token in (None, "tok_nobody"):
            with pytest.raises(HTTPException) as e:
                member(token)
            assert e.value.status_code == 401


def test_round_trip_per_account(app):
    get = _endpoint(app, "GET", "/animefilter/saved")
    post = _endpoint(app, "POST", "/animefilter/saved")
    assert set(ids(post(A.SavedIn(save=[5114, 9253]), user=ALICE))) == {5114, 9253}
    assert ids(post(A.SavedIn(unsave=[5114]), user=ALICE)) == [9253]
    assert ids(get(user=ALICE)) == [9253]
    assert get(user=BOB) == {"saved": []}


def test_bad_input_maps_to_400_and_batches_are_bounded(app):
    post = _endpoint(app, "POST", "/animefilter/saved")
    with pytest.raises(HTTPException) as e:
        post(A.SavedIn(save=[0]), user=ALICE)
    assert e.value.status_code == 400
    with pytest.raises(ValidationError):
        A.SavedIn(save=list(range(1, A.MAX_BATCH + 2)))


def test_writes_are_rate_limited_per_account(app, monkeypatch):
    from core import alerts
    raised = []
    monkeypatch.setattr(alerts, "alert", lambda *a, **k: raised.append(a))
    monkeypatch.setattr(A, "_writes_minute", A.SlidingWindowLimiter(max_hits=2, window_seconds=60))
    post = _endpoint(app, "POST", "/animefilter/saved")
    post(A.SavedIn(save=[1]), user=ALICE)
    post(A.SavedIn(save=[2]), user=ALICE)
    with pytest.raises(HTTPException) as e:
        post(A.SavedIn(save=[3]), user=ALICE)
    assert e.value.status_code == 429 and raised
    post(A.SavedIn(save=[3]), user=BOB)   # someone else's budget is their own
