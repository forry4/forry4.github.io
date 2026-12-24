"""A request body is refused while it arrives, before it fills the server's memory."""
import asyncio
from pathlib import Path

from fastapi import Body, FastAPI

from core.limits import DEFAULT_MAX, BodyLimitMiddleware, max_body

app = FastAPI()
app.add_middleware(BodyLimitMiddleware)
reached = []


@app.post("/auth/login")
def login(body: dict):
    reached.append("login")
    return body


@app.post("/bossrush/runs/{run_id}/film")
def film(run_id: str, data: bytes = Body(..., media_type="application/octet-stream")):
    return len(data)


def post(path, chunks, declared=None, kind=b"application/json"):
    """Status, and how many chunks the server took."""
    async def go():
        left, sent = list(chunks), []
        headers = [(b"content-type", kind)]
        if declared is not None:
            headers.append((b"content-length", str(declared).encode()))

        async def receive():
            return {"type": "http.request", "body": left.pop(0), "more_body": bool(left)}

        async def send(message):
            sent.append(message)
        await app({"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": "POST",
                   "scheme": "http", "path": path, "raw_path": path.encode(), "query_string": b"",
                   "root_path": "", "headers": headers, "client": ("1.2.3.4", 1), "server": ("x", 80)},
                  receive, send)
        return sent[0]["status"], len(chunks) - len(left)
    return asyncio.run(go())


def test_a_body_that_declares_too_much_is_never_read():
    assert post("/auth/login", [b"x"] * 5, declared=150_000_000) == (413, 0)


def test_a_body_with_no_length_is_cut_off_at_the_limit():
    status, taken = post("/auth/login", [b" " * 100_000] * 100)
    assert status == 413 and taken == DEFAULT_MAX // 100_000 + 1
    assert reached == []


def test_ordinary_bodies_and_the_large_uploads_still_arrive():
    assert post("/auth/login", [b'{"a":', b"1}"], declared=7) == (200, 2)
    film_body = [b"x" * 1_000_000] * 4
    assert post("/bossrush/runs/r1/film", film_body, declared=4_000_000,
                kind=b"application/octet-stream") == (200, 4)


def test_every_route_with_a_larger_limit_of_its_own_fits():
    from books import api as books
    from bossrush.api import FILM_MAX_BYTES
    from notes import api as notes
    assert max_body("/bossrush/runs/x/film") > FILM_MAX_BYTES
    assert max_body("/notes/image") > notes._IMAGE_B64 + 1000
    assert max_body("/notes/note/x") > notes._DOC
    assert max_body("/books") > 10 * books._COVER
    assert max_body("/auth/login") == DEFAULT_MAX


def test_the_site_and_its_sockets_use_the_limits():
    root = Path(__file__).resolve().parents[2]
    assert "add_middleware(BodyLimitMiddleware)" in (root / "app.py").read_text(encoding="utf-8")
    assert "--ws-max-size 262144" in (root / "games/spender/Dockerfile").read_text(encoding="utf-8")
