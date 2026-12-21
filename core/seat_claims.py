"""A guest's games follow them into the account they sign in to.

A guest is an id made by the browser, and every seat they hold is under it, so signing up
used to lose them every game they were in. The browser still holds each seat's room token
(what `reconnect` takes), so on sign-in it sends those here with the new session: the
token proves the seat, the session proves the account, and `SeatServer.claim` moves it.
A seat whose token does not match, or at a table the account already sits at, stays put.
"""
from __future__ import annotations

import logging

from fastapi import Depends, HTTPException, Query
from pydantic import BaseModel, Field

from core import rooms as _rooms
from core.auth import get_user_by_session
from core.ratelimit import SlidingWindowLimiter
from core.seats import SERVERS

LOG = logging.getLogger("seat_claims")
MAX_SEATS = 40
_limiter = SlidingWindowLimiter(10, 3600)


class Seat(BaseModel):
    game: str = Field(max_length=32)
    room: str = Field(max_length=_rooms.MAX_ID_LEN)
    token: str = Field(max_length=200)


class ClaimIn(BaseModel):
    guest_id: str = Field(min_length=1, max_length=_rooms.MAX_ID_LEN)
    seats: list[Seat] = Field(max_length=MAX_SEATS)


async def claim_seats(user: dict, body: ClaimIn) -> list[dict]:
    moved = []
    for seat in body.seats:
        server = SERVERS.get(seat.game)
        if server is None or body.guest_id == user["id"]:
            continue
        room_id = _rooms.normalize_room(seat.room)
        try:
            if await server.claim(room_id, body.guest_id, user["id"], user["name"], seat.token):
                moved.append({"game": seat.game, "room": room_id})
        except Exception:  # noqa: BLE001 - one unreadable game must not strand the others
            LOG.warning("could not move seat in %s/%s", seat.game, room_id, exc_info=True)
    return moved


def _default_token_resolver(token: str | None = Query(default=None)) -> str | None:
    return token


def setup_seat_claims(app, token_resolver=None) -> None:
    def member(token: str | None = Depends(token_resolver or _default_token_resolver)) -> dict:
        user = get_user_by_session(token) if token else None
        if not user:
            raise HTTPException(status_code=401, detail="Sign in first.")
        if _limiter.exceeded(user["id"]):
            raise HTTPException(status_code=429, detail="Too many requests.")
        _limiter.record(user["id"])
        return user

    # `async` because it takes each game's ROOM_LOCK; every DB call in it is on a thread.
    @app.post("/me/claim-seats")
    async def claim(body: ClaimIn, user: dict = Depends(member)):
        return {"ok": True, "moved": await claim_seats(user, body)}
