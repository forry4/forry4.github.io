"""An encrypted copy of the whole database, collected once a day by a private repository.

Accounts, notes, rankings, saved lists and results live in Turso and nowhere else, so a
deleted database or a bad migration would have been the end of them. The schedule and the
stored copies are in the PRIVATE repo named in BACKUP_REPO; its workflow is
`docs/backup/backup.yml` here, and restoring is `python -m core.backup restore` (see
docs/backup/README.md).

  * THE SERVER ENCRYPTS, so no database credential leaves Render. The file is encrypted to
    a PUBLIC key (core/backup_public.pem); the private half is the owner's alone and is on
    no server. Someone who got every token on the site could fetch only ciphertext.
  * NO SHARED SECRET. The caller sends the identity token GitHub signs for each workflow
    run; `verify_github_token` checks GitHub's signature, and that the run belongs to the
    backup repo's main branch.
  * IT RUNS ON A THREAD, in pages, with a pause between them: the free instance has one
    small CPU and live games share it. The caller polls, because a request that sends
    nothing for ~100s is cut off by Render's proxy.
  * NOT A SNAPSHOT: tables are read one after another, so a game saved mid-copy may be a
    move newer than its neighbours. Turso ends a transaction after a few seconds, so one
    read transaction over everything is not available.

A backup that stops happening is an owner alert (`check_backup_age`): the workflow reports
each stored copy back, and silence for two days is what trips it.
"""
from __future__ import annotations

import base64
import gzip
import hashlib
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from pathlib import Path
from typing import Any

from core import alerts
from core.db import get_db_conn

BACKUP_REPO = os.environ.get("BACKUP_REPO") or "forry4/forrestgames-backups"
AUDIENCE = "forrestgames-backup"
ISSUER = "https://token.actions.githubusercontent.com"
PUBLIC_KEY = Path(__file__).with_name("backup_public.pem")
MAX_AGE = 50 * 3600
PAGE_ROWS = 200
PAGE_BYTES = 2_000_000
PAUSE = 0.02
# Short-lived sign-in material: useless in a restore, and better not kept anywhere else.
# The tables are still created, empty.
NO_ROWS = {"reconnect_tokens", "user_sessions"}


def init_schema(conn) -> None:
    conn.execute("CREATE TABLE IF NOT EXISTS site_backups (sha256 TEXT PRIMARY KEY, "
                 "stored_at REAL NOT NULL, bytes INTEGER, row_count INTEGER)")


# ── who is asking ────────────────────────────────────────────────────────────
_jwks: dict[str, Any] = {"at": 0.0, "keys": {}}


def _b64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _github_keys(refresh: bool) -> dict:
    if refresh or time.time() - _jwks["at"] > 3600:
        with urllib.request.urlopen(f"{ISSUER}/.well-known/jwks", timeout=15) as r:  # noqa: S310
            _jwks.update(at=time.time(), keys={k["kid"]: k for k in json.load(r)["keys"]})
    return _jwks["keys"]


def verify_github_token(token: str, keys=_github_keys, now: float | None = None) -> bool:
    """True for a token GitHub signed for a run on the backup repo's main branch.

    RS256 by hand, because the server has no crypto package: the signature is opened with
    the public key and must equal the ONE correct padded block, compared whole. (Parsing
    the padding instead is where hand-written verifiers go wrong.)"""
    try:
        head_s, body_s, sig_s = token.split(".")
        head = json.loads(_b64(head_s))
        if head.get("alg") != "RS256":
            return False
        key = keys(False).get(head.get("kid")) or keys(True).get(head.get("kid"))
        n, e = (int.from_bytes(_b64(key[x]), "big") for x in ("n", "e"))
        size = (n.bit_length() + 7) // 8
        sig = _b64(sig_s)
        if len(sig) != size or size < 256:
            return False
        digest = (bytes.fromhex("3031300d060960864801650304020105000420")
                  + hashlib.sha256(f"{head_s}.{body_s}".encode()).digest())
        want = b"\x00\x01" + b"\xff" * (size - len(digest) - 3) + b"\x00" + digest
        if pow(int.from_bytes(sig, "big"), e, n).to_bytes(size, "big") != want:
            return False
        c = json.loads(_b64(body_s))
        now = time.time() if now is None else now
        return (c.get("iss") == ISSUER and c.get("aud") == AUDIENCE
                and c.get("repository") == BACKUP_REPO and c.get("ref") == "refs/heads/main"
                and c.get("exp", 0) > now and c.get("nbf", 0) <= now + 60)
    except Exception:  # noqa: BLE001 - anything malformed is simply not a valid token
        return False


# ── making one ───────────────────────────────────────────────────────────────
def copy_database(src, dest: str, pause: float = PAUSE) -> dict[str, int]:
    """Copy every table of `src` into a new sqlite file; {table: rows}."""
    out = sqlite3.connect(dest)
    counts: dict[str, int] = {}
    try:
        rows = src.execute("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL "
                           "AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_litestream%' "
                           "AND name NOT LIKE 'libsql_%' AND name <> '_selftest'").fetchall()
        schema = [(r[0], r[1], r[2]) for r in rows]
        for kind, name, sql in schema:
            if kind != "table":
                continue
            out.execute(sql)
            counts[name] = 0
            if name in NO_ROWS:
                continue
            q = '"' + name.replace('"', '""') + '"'
            cols = [d[1] for d in out.execute(f"PRAGMA table_info({q})")]
            quoted = ['"' + c.replace('"', '""') + '"' for c in cols]
            size = "+".join(f"COALESCE(LENGTH(CAST({c} AS BLOB)),0)" for c in quoted)
            insert = f"INSERT INTO {q} (rowid,{','.join(quoted)}) VALUES (?{',?' * len(cols)})"
            last = -(2 ** 63)
            while True:
                # Sizes first: a page of 200 pictures would not fit in the server's memory.
                sizes = src.execute(f"SELECT rowid, {size} FROM {q} WHERE rowid > ? "
                                    f"ORDER BY rowid LIMIT {PAGE_ROWS}", (last,)).fetchall()
                if not sizes:
                    break
                total, upto = 0, None
                for r in sizes:
                    total += r[1]
                    if upto is not None and total > PAGE_BYTES:
                        break
                    upto = r[0]
                page = src.execute(f"SELECT rowid, {','.join(quoted)} FROM {q} WHERE rowid > ? AND rowid <= ? "
                                   "ORDER BY rowid", (last, upto)).fetchall()
                out.executemany(insert, [tuple(r) for r in page])
                counts[name] += len(page)
                last = upto
                time.sleep(pause)
        for kind, _name, sql in schema:          # indexes and triggers after the rows
            if kind != "table":
                out.execute(sql)
        out.commit()
        if out.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise RuntimeError("the copied database failed its integrity check")
    finally:
        out.close()
    return counts


def encrypt(src: str, dest: str, public_key: str | Path = PUBLIC_KEY) -> None:
    """AES-256 with a fresh key per file, that key sealed to the owner's public key."""
    subprocess.run(["openssl", "cms", "-encrypt", "-binary", "-stream", "-aes-256-cbc",
                    "-outform", "DER", "-in", src, "-out", dest,
                    "-recip", str(public_key), "-keyopt", "rsa_padding_mode:oaep"],
                   check=True, capture_output=True, timeout=600)


def make_backup(folder: str, connect=get_db_conn, public_key: str | Path = PUBLIC_KEY) -> dict:
    plain, packed = os.path.join(folder, "site.db"), os.path.join(folder, "site.db.gz")
    sealed = os.path.join(folder, "site.db.gz.cms")
    conn = connect()
    try:
        counts = copy_database(conn, plain)
    finally:
        conn.close()
    if not counts.get("users"):
        raise RuntimeError("no accounts in the copy: refusing to call that a backup")
    try:
        with open(plain, "rb") as f, gzip.open(packed, "wb", compresslevel=6) as g:
            shutil.copyfileobj(f, g, 1 << 16)
        os.remove(plain)
        encrypt(packed, sealed, public_key)
    finally:
        for p in (plain, packed):
            if os.path.exists(p):
                os.remove(p)
    with open(sealed, "rb") as f:
        sha = hashlib.file_digest(f, "sha256").hexdigest()
    return {"path": sealed, "sha256": sha, "bytes": os.path.getsize(sealed),
            "rows": sum(counts.values()), "tables": len(counts), "made_at": time.time()}


_lock = threading.Lock()
_job: dict[str, Any] = {"state": "idle"}


def _run() -> None:
    folder = tempfile.mkdtemp(prefix="site-backup-")
    try:
        done = {"state": "ready", "folder": folder, **make_backup(folder)}
    except Exception as e:  # noqa: BLE001 - reported to the caller and the owner
        shutil.rmtree(folder, ignore_errors=True)
        detail = (getattr(e, "stderr", None) or b"").decode(errors="replace")[:300]
        alerts.alert("backup", f"The database backup failed: {type(e).__name__}: {e} {detail}".strip(),
                     severity="critical")
        done = {"state": "failed"}
    with _lock:
        _job.clear()
        _job.update(done)


def start() -> dict:
    with _lock:
        fresh = _job["state"] == "ready" and time.time() - _job["made_at"] < 600
        if _job["state"] != "running" and not fresh:
            if _job.get("folder"):
                shutil.rmtree(_job["folder"], ignore_errors=True)
            _job.clear()
            _job["state"] = "running"
            threading.Thread(target=_run, name="site-backup", daemon=True).start()
    return status()


def status() -> dict:
    with _lock:
        return {k: v for k, v in _job.items() if k not in ("path", "folder")}


def file_path() -> str | None:
    with _lock:
        return _job.get("path")


def stored(conn, sha256: str) -> bool:
    """The caller has the file safe. Remember when, and drop ours."""
    with _lock:
        if _job.get("sha256") != sha256:
            return False
        done = dict(_job)
        _job.clear()
        _job["state"] = "idle"
    conn.execute("INSERT OR REPLACE INTO site_backups (sha256, stored_at, bytes, row_count) VALUES (?,?,?,?)",
                 (sha256, time.time(), done["bytes"], done["rows"]))
    conn.execute("DELETE FROM site_backups WHERE stored_at < ?", (time.time() - 90 * 86400,))
    conn.commit()
    shutil.rmtree(done["folder"], ignore_errors=True)
    return True


def last_stored(conn) -> float | None:
    row = conn.execute("SELECT MAX(stored_at) FROM site_backups").fetchone()
    return row[0] if row else None


def check_backup_age(conn, now: float | None = None) -> None:
    init_schema(conn)
    at = last_stored(conn)
    now = time.time() if now is None else now
    if at is not None and now - at > MAX_AGE:
        alerts.alert("backup", f"The last stored database backup is {(now - at) / 3600:.0f} hours old. "
                     f"Check the Actions tab of {BACKUP_REPO}.", key="backup-age",
                     severity="critical", cooldown=12 * 3600)


# ── restoring (run by the owner, never by the server) ────────────────────────
def restore(sealed: str, private_key: str, dest: str) -> dict[str, int]:
    """Decrypt a backup into a sqlite file and count what is in it."""
    if os.path.exists(dest):
        raise SystemExit(f"{dest} already exists; choose a new name")
    packed = dest + ".gz"
    try:
        subprocess.run(["openssl", "cms", "-decrypt", "-binary", "-inform", "DER", "-in", sealed,
                        "-inkey", private_key, "-out", packed], check=True, timeout=600)
        with gzip.open(packed, "rb") as g, open(dest, "wb") as f:
            shutil.copyfileobj(g, f, 1 << 16)
    finally:
        if os.path.exists(packed):
            os.remove(packed)
    db = sqlite3.connect(dest)
    try:
        if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise SystemExit("the restored database failed its integrity check")
        names = [r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table' "
                                          "AND name NOT LIKE 'sqlite_%' ORDER BY name")]
        return {n: db.execute('SELECT COUNT(*) FROM "%s"' % n.replace('"', '""')).fetchone()[0] for n in names}
    finally:
        db.close()


if __name__ == "__main__":
    if len(sys.argv) != 5 or sys.argv[1] != "restore":
        raise SystemExit("python -m core.backup restore <file.cms> <private-key.pem> <new.db>")
    for table, n in restore(*sys.argv[2:]).items():
        print(f"{n:>8}  {table}")
