"""How large a request body may be.

FastAPI reads a whole body into memory before a route sees it, so a route's own length
check comes too late: one 150 MB sign-in took the server from 71 to 357 MB (2026-12-24),
and Render allows it 512. This refuses the body as it arrives. A socket message has the
same limit, set on uvicorn's command line in the Dockerfile (`--ws-max-size`).
"""
from __future__ import annotations

from starlette.exceptions import HTTPException

MB = 1_000_000
DEFAULT_MAX = 1 * MB
# Routes that take more, by path prefix: screenshots and long notes, the owner's book
# lists (covers), a run's film (bossrush/api.py FILM_MAX_BYTES, 4 MB).
LARGER = (("/notes/", 8 * MB), ("/books", 20 * MB), ("/bossrush/runs/", 4 * MB + 1000))


def max_body(path: str) -> int:
    return next((size for prefix, size in LARGER if path.startswith(prefix)), DEFAULT_MAX)


class BodyLimitMiddleware:
    """Pure ASGI, so it covers the mounted games too."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        limit = max_body(scope.get("path", ""))
        declared = dict(scope.get("headers") or []).get(b"content-length", b"")
        if declared.isdigit() and int(declared) > limit:
            body = b'{"detail":"That request is too large."}'
            await send({"type": "http.response.start", "status": 413, "headers": [
                (b"content-type", b"application/json"), (b"content-length", str(len(body)).encode()),
                (b"connection", b"close")]})
            await send({"type": "http.response.body", "body": body})
            return
        seen = 0

        async def counted():
            # A body sent in chunks declares no length, so it is counted as it comes.
            nonlocal seen
            message = await receive()
            seen += len(message.get("body") or b"")
            if seen > limit:
                raise HTTPException(413, "That request is too large.")
            return message
        await self.app(scope, counted, send)
