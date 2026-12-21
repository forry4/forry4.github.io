"""The encrypted database backup: what goes in comes back out, and only the backup
repository's own workflow can ask for it."""
import asyncio
import base64
import hashlib
import json
import random
import shutil
import sqlite3
import subprocess
import time

import pytest

from core import alerts, backup


def _openssl(*args):
    subprocess.run(["openssl", *args], check=True, capture_output=True)


@pytest.fixture(scope="module")
def keys(tmp_path_factory):
    d = tmp_path_factory.mktemp("key")
    (d / "c.cnf").write_text("[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=test\n")
    _openssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-config", str(d / "c.cnf"),
             "-keyout", str(d / "key.pem"), "-out", str(d / "cert.pem"))
    return d


@pytest.fixture
def source(tmp_path):
    path = str(tmp_path / "live.db")
    db = sqlite3.connect(path)
    db.executescript("""
        CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT, n REAL);
        CREATE UNIQUE INDEX by_name ON users (name COLLATE NOCASE);
        CREATE TABLE note_images (id INTEGER PRIMARY KEY AUTOINCREMENT, data BLOB);
        CREATE TABLE "odd ""name" (a TEXT, "b c" INTEGER);
        CREATE TABLE user_sessions (token TEXT);
        CREATE TABLE empty_one (x TEXT);
    """)
    db.executemany("INSERT INTO users VALUES (?,?,?)", [(f"u{i}", f"Näme{i}", i / 3) for i in range(450)])
    db.execute("DELETE FROM users WHERE id='u7'")                    # a gap in the rowids
    db.executemany("INSERT INTO note_images (data) VALUES (?)", [(random.randbytes(900_000),) for _ in range(5)])
    db.executemany('INSERT INTO "odd ""name" VALUES (?,?)', [(None, 1), ("x", None)])
    db.execute("INSERT INTO user_sessions VALUES ('secret')")
    db.commit()
    db.close()
    return path


def _dump(path, table):
    db = sqlite3.connect(path)
    try:
        return db.execute(f'SELECT rowid, * FROM "{table}" ORDER BY rowid').fetchall()
    finally:
        db.close()


def test_a_backup_restores_to_the_same_rows(source, keys, tmp_path, monkeypatch):
    monkeypatch.setattr(backup, "PAUSE", 0)
    folder = tmp_path / "out"
    folder.mkdir()
    made = backup.make_backup(str(folder), connect=lambda: sqlite3.connect(source), public_key=keys / "cert.pem")
    assert [p.name for p in folder.iterdir()] == ["site.db.gz.cms"], "an unencrypted copy was left behind"
    with open(made["path"], "rb") as f:
        assert b"SQLite format" not in f.read()
    dest = str(tmp_path / "restored.db")
    counts = backup.restore(made["path"], str(keys / "key.pem"), dest)
    assert counts["users"] == 449 and counts["note_images"] == 5 and counts["user_sessions"] == 0
    for table in ("users", "note_images", 'odd ""name'):   # already quoted for SQL
        assert _dump(source, table) == _dump(dest, table)
    with pytest.raises(sqlite3.IntegrityError):                       # the index came too
        sqlite3.connect(dest).execute("INSERT INTO users SELECT 'z', name, 0 FROM users LIMIT 1")


def test_pages_are_bounded_by_bytes(source, tmp_path):
    real, biggest = sqlite3.connect(source), [0]

    class Spy:
        def execute(self, sql, params=()):
            rows = real.execute(sql, params).fetchall()
            if "note_images" in sql and "LENGTH" not in sql:
                biggest[0] = max(biggest[0], sum(len(r[2]) for r in rows))

            class R:
                fetchall = staticmethod(lambda: rows)
            return R

    assert backup.copy_database(Spy(), str(tmp_path / "c.db"), pause=0)["note_images"] == 5
    assert 0 < biggest[0] <= backup.PAGE_BYTES


def test_a_database_with_no_accounts_is_refused(tmp_path, keys):
    with pytest.raises(RuntimeError, match="no accounts"):
        backup.make_backup(str(tmp_path), connect=lambda: sqlite3.connect(":memory:"), public_key=keys / "cert.pem")


def test_the_committed_key_encrypts_and_is_only_the_public_half(tmp_path):
    text = backup.PUBLIC_KEY.read_text()
    assert "BEGIN CERTIFICATE" in text and "PRIVATE" not in text
    (tmp_path / "a").write_bytes(b"x")
    backup.encrypt(str(tmp_path / "a"), str(tmp_path / "b"))
    assert (tmp_path / "b").stat().st_size > 500


# ── GitHub's identity token ──────────────────────────────────────────────────
def _b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _token(keys, tmp_path, alg="RS256", **claims):
    now = time.time()
    body = {"iss": backup.ISSUER, "aud": backup.AUDIENCE, "repository": backup.BACKUP_REPO,
            "ref": "refs/heads/main", "exp": now + 300, "nbf": now - 5, **claims}
    signed = f"{_b64(json.dumps({'alg': alg, 'kid': 'k'}).encode())}.{_b64(json.dumps(body).encode())}"
    (tmp_path / "m").write_bytes(signed.encode())
    _openssl("dgst", "-sha256", "-sign", str(keys / "key.pem"), "-out", str(tmp_path / "s"), str(tmp_path / "m"))
    return f"{signed}.{_b64((tmp_path / 's').read_bytes())}"


@pytest.fixture
def jwks(keys):
    out = subprocess.run(["openssl", "x509", "-in", str(keys / "cert.pem"), "-noout", "-modulus"],
                         check=True, capture_output=True, text=True).stdout
    n = bytes.fromhex(out.strip().split("=")[1])
    return lambda refresh: {"k": {"n": _b64(n), "e": "AQAB"}}


def test_only_the_backup_repos_main_branch_is_let_in(keys, jwks, tmp_path):
    ok = _token(keys, tmp_path)
    assert backup.verify_github_token(ok, jwks)
    for bad in ({"repository": "someone/else"}, {"ref": "refs/heads/x"}, {"aud": "other"}, {"iss": "https://evil"},
                {"exp": time.time() - 1}, {"alg": "none"}, {"alg": "HS256"}):
        assert not backup.verify_github_token(_token(keys, tmp_path, **bad), jwks), bad
    head, body, sig = ok.split(".")
    forged = json.loads(base64.urlsafe_b64decode(body + "=="))
    assert not backup.verify_github_token(f"{head}.{_b64(json.dumps({**forged, 'x': 1}).encode())}.{sig}", jwks)
    for junk in ("", "a.b", "a.b.c", f"{head}.{body}.", f"{head}.{body}.{_b64(bytes(256))}"):
        assert not backup.verify_github_token(junk, jwks)
    assert not backup.verify_github_token(ok, lambda refresh: {})


def _status(method, path, headers):
    """One request through the whole ASGI app; the image has no HTTP test client."""
    import app
    sent = []

    async def go():
        async def receive():
            return {"type": "http.request", "body": b"", "more_body": False}

        async def send(m):
            sent.append(m)
        await app.app({"type": "http", "asgi": {"version": "3.0"}, "http_version": "1.1", "method": method,
                       "scheme": "http", "path": path, "raw_path": path.encode(), "query_string": b"",
                       "headers": headers, "client": ("t", 1), "server": ("t", 80)}, receive, send)
    asyncio.run(go())
    return sent[0]["status"]


def test_every_backup_route_refuses_a_stranger():
    for method, path in (("POST", "start"), ("GET", "status"), ("GET", "file"), ("POST", "stored/abc")):
        for headers in ([], [(b"authorization", b"Bearer a.b.c")]):
            assert _status(method, f"/ops/backup/{path}", headers) == 401


# ── the job, and the alert when it stops ─────────────────────────────────────
def test_a_stored_backup_is_recorded_and_silence_is_an_alert(source, keys, tmp_path, monkeypatch):
    monkeypatch.setattr(backup, "PAUSE", 0)
    monkeypatch.setattr(backup, "make_backup", lambda folder, _real=backup.make_backup: _real(
        folder, connect=lambda: sqlite3.connect(source), public_key=keys / "cert.pem"))
    raised = []
    monkeypatch.setattr(alerts, "alert", lambda kind, message, **k: raised.append((kind, message)))
    conn = sqlite3.connect(":memory:")
    backup.check_backup_age(conn)
    assert not raised, "nothing has ever been stored: that is set-up, not a failure"
    assert backup.start()["state"] in ("running", "ready")
    for _ in range(200):
        if backup.status()["state"] != "running":
            break
        time.sleep(0.05)
    st = backup.status()
    assert st["state"] == "ready" and "path" not in st
    with open(backup.file_path(), "rb") as f:
        assert hashlib.sha256(f.read()).hexdigest() == st["sha256"]
    assert not backup.stored(conn, "wrong")
    assert backup.stored(conn, st["sha256"]) and backup.file_path() is None
    backup.check_backup_age(conn)
    assert not raised
    backup.check_backup_age(conn, now=time.time() + backup.MAX_AGE + 60)
    assert raised and raised[0][0] == "backup"


def test_openssl_is_in_the_server_image():
    assert shutil.which("openssl")
    text = (backup.PUBLIC_KEY.parents[1] / "games" / "spender" / "Dockerfile").read_text(encoding="utf-8")
    assert "openssl" in text.split("AS builder")[1]
