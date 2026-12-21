"""Anime Filter — each account's saved shows, the page's one piece of server state.

Everything else on the page is a static file. The list is per ACCOUNT so it follows a
reader from phone to laptop; a guest keeps it in the browser only, and the page hands it
over the first time they sign in. Steam Filter's saved games (steamfilter/api.py) are
the model, less "not interested".

  GET  /animefilter/saved               -> {"saved": [[show id, at], ...]}
  POST /animefilter/saved {"save", "unsave": [...]}  -> the same, after

A show is keyed by its payload `id` — the AniList id of its first season, which is
stable across harvests. ONE write route, for a single tap and for a batch alike, and
every answer is the whole list, so the page never reconciles a partial reply. Saving
twice keeps the first time; within one batch a removal beats an addition.

The handlers are plain `def`, so their DB round-trips run in FastAPI's threadpool
rather than on the event loop the game sockets share.
"""
from __future__ import annotations

import time

from fastapi import Depends, HTTPException, Query
from pydantic import BaseModel, Field

from core import alerts
from core.ratelimit import SlidingWindowLimiter

MAX_SAVED = 1000          # the list holds the top 1000 shows
MAX_BATCH = 500
MAX_SHOW_ID = 10 ** 8     # AniList ids are under 300,000 today

_writes_minute = SlidingWindowLimiter(max_hits=120, window_seconds=60)


class SavedIn(BaseModel):
    save: list[int] = Field(default_factory=list, max_length=MAX_BATCH)
    unsave: list[int] = Field(default_factory=list, max_length=MAX_BATCH)


def init_saved_db(conn) -> None:
    conn.cursor().execute("""
    CREATE TABLE IF NOT EXISTS anime_saved (
        user_id TEXT NOT NULL,
        show_id INTEGER NOT NULL,
        saved_at REAL NOT NULL,
        PRIMARY KEY (user_id, show_id)
    )""")
    conn.commit()


def saved(conn, user_id: str) -> dict:
    """{"saved": [[show id, at], ...]}, newest first."""
    cur = conn.cursor()
    cur.execute("SELECT show_id, saved_at FROM anime_saved WHERE user_id=? "
                "ORDER BY saved_at DESC, show_id", (user_id,))
    return {"saved": [[int(r[0]), float(r[1])] for r in cur.fetchall()]}


def apply_changes(conn, user_id: str, save=(), unsave=(), now: float | None = None) -> dict:
    """Applies one batch and returns the whole list. Refuses (ValueError) a batch that
    would take the list past its cap, before writing anything."""
    bad = [a for a in [*save, *unsave] if not (1 <= a < MAX_SHOW_ID)]
    if bad:
        raise ValueError(f"not a show id: {bad[0]}")
    now = time.time() if now is None else now
    gone = set(unsave)
    have = {a for a, _ in saved(conn, user_id)["saved"]}
    new = [a for a in dict.fromkeys(save) if a not in gone and a not in have]
    if len(have - gone) + len(new) > MAX_SAVED:
        raise ValueError(f"the saved list holds at most {MAX_SAVED:,} shows")
    cur = conn.cursor()
    for a in gone & have:
        cur.execute("DELETE FROM anime_saved WHERE user_id=? AND show_id=?", (user_id, a))
    for a in new:
        cur.execute("INSERT OR IGNORE INTO anime_saved (user_id, show_id, saved_at) VALUES (?, ?, ?)",
                    (user_id, a, now))
    conn.commit()
    return saved(conn, user_id)


def _default_token_resolver(token: str | None = Query(default=None)) -> str | None:
    return token


def setup_anime_saved(app, get_db_conn, get_user_by_session, token_resolver=None) -> None:
    """Create the table and register the /animefilter routes. Dependencies are injected
    from the composition root (the Books/Notes pattern)."""
    conn = get_db_conn()
    try:
        init_saved_db(conn)
    finally:
        conn.close()

    resolve_token = token_resolver or _default_token_resolver

    def run(fn):
        conn = get_db_conn()
        try:
            return fn(conn)
        finally:
            conn.close()

    def member(token: str | None = Depends(resolve_token)) -> dict:
        user = get_user_by_session(token) if token else None
        if not user or not user.get("id"):
            raise HTTPException(status_code=401, detail="Sign in to save shows to your account.")
        return user

    @app.get("/animefilter/saved")
    def anime_saved(user: dict = Depends(member)):
        return run(lambda c: saved(c, user["id"]))

    @app.post("/animefilter/saved")
    def anime_save(payload: SavedIn, user: dict = Depends(member)):
        uid = user["id"]
        if _writes_minute.exceeded(uid):
            alerts.alert("animefilter-rate", f"{user.get('name') or uid} is saving Anime Filter shows "
                         "faster than the limit; requests are refused.", key=f"animefilter-rate:{uid}")
            raise HTTPException(status_code=429, detail="Too many saves. Wait a minute and try again.")
        _writes_minute.record(uid)

        def go(c):
            try:
                return apply_changes(c, uid, payload.save, payload.unsave)
            except ValueError as e:
                raise HTTPException(status_code=400, detail=str(e))
        return run(go)
