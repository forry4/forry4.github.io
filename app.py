"""Composition root — the real FastAPI app for the whole site.

This is the TOP layer: it creates the FastAPI app, applies middleware, and wires
together the feature packages. It depends on the features; the features do not
depend on it. Nothing here is owned by a single game — that was the point of
extracting it out of ``games/spender/main.py`` (which now only exposes a router).

Layering (bottom → top):
    core/ (db + auth)  →  features (games.spender, games.castles_of_crimson, books, notes)  →  app.py

The deploy entrypoint ``games/spender/app.py`` re-exports the ``app`` defined here,
so Procfile/Dockerfile/render.yaml keep their historical ``games.spender.app:app``
target unchanged.
"""
import time as _time

# Boot timing (core.build_info): stamped BEFORE any feature import, so the gap to
# the mark at the bottom of this file is the import cost of our own code.
_IMPORT_STARTED = _time.time()

import logging
import sys

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from core.db import get_db_conn
from core.auth import get_user_by_session
from core.config import cors_allowed_origins
from core.limits import BodyLimitMiddleware
from core.monitor import ErrorAlertMiddleware, register_gauge, setup_site_health
from core.results import setup_profile
from core.seat_claims import setup_seat_claims
from games.spender.main import router as spender_router, bearer_token
from books.api import setup_books

LOG = logging.getLogger("app")


class SecurityHeadersMiddleware:
    """Pure-ASGI middleware that adds hardening headers to every HTTP response.
    Implemented at the ASGI layer (not BaseHTTPMiddleware) so it threads `send`
    down into the mounted /coc sub-app — its responses get the headers too — and
    cleanly ignores WebSocket scopes. Only sets a header if not already present."""

    # Security-relevant response headers. No Content-Security-Policy here: the API
    # serves JSON (CSP guards HTML documents — that belongs on the GitHub Pages
    # frontend) and a strict policy would break FastAPI's /docs (Swagger UI).
    _HEADERS = {
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY",
        "referrer-policy": "strict-origin-when-cross-origin",
        "strict-transport-security": "max-age=63072000; includeSubDomains",
        "permissions-policy": "geolocation=(), microphone=(), camera=()",
    }

    def __init__(self, app):
        self.app = app
        self._encoded = [(k.encode(), v.encode()) for k, v in self._HEADERS.items()]

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_wrapper(message):
            if message["type"] == "http.response.start":
                headers = message.setdefault("headers", [])
                present = {k.lower() for k, _ in headers}
                headers.extend((k, v) for k, v in self._encoded if k not in present)
            await send(message)

        await self.app(scope, receive, send_wrapper)


app = FastAPI(title="Forrest Games API")

# Innermost, so a refused body still carries the CORS headers the page needs to read it.
app.add_middleware(BodyLimitMiddleware)

# CORS: pinned to the known frontend origins (not "*"). Auth is token-based (no
# cookies), so credentials stay off. Only the headers/methods the frontend uses
# are allowed. Covers /coc too — the parent CORS layer wraps the mounted sub-app.
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_allowed_origins(),
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    # X-Halcyon-*: a Halcyon Rift guest roster proves itself with these two
    # (halcyon/api.py) — without them every guest request dies at the preflight.
    allow_headers=["Authorization", "Content-Type", "X-Room-Token", "X-Halcyon-Owner", "X-Halcyon-Secret"],
)
app.add_middleware(SecurityHeadersMiddleware)
# Owner alerts on 5xx responses, and the switch that starts the site-health monitor
# (the event-loop watchdog + periodic checks) on the first ASGI call — see core.monitor.
app.add_middleware(ErrorAlertMiddleware)

# Spender's HTTP + WebSocket routes (auth, games, /ws, /health) at the site root.
app.include_router(spender_router)

# Books — public read + owner write. Deps are injected (from core) so books never
# imports a game module (no cycle). bearer_token lets Books accept the same
# Authorization: Bearer header (with ?token= fallback) as the Spender routes.
setup_books(app, get_db_conn, get_user_by_session, bearer_token)

# Notes — the owner's private notebook (folders, notes, screenshots). Owner-only on
# every route, reads included; same injected deps as Books. Defensive like the game
# mounts below: its boot-time schema migration (the body_text column) cannot be
# exercised against Turso locally, and a failure there must cost Notes, not the site.
try:
    from notes.api import setup_notes
    setup_notes(app, get_db_conn, get_user_by_session, bearer_token)
    LOG.info("wired Notes routes (/notes)")
except Exception as _notes_err:  # pragma: no cover - defensive
    LOG.warning("Notes not wired: %s", _notes_err)

# Box Puzzles — the boxes play in the browser; the server keeps the per-box
# leaderboard and replays every posted solve before it counts. Same injected deps.
try:
    from boxpuzzles.api import setup_box_puzzles
    setup_box_puzzles(app, get_db_conn, get_user_by_session, bearer_token)
    LOG.info("wired Box Puzzles routes (/boxpuzzles)")
except Exception as _box_err:  # pragma: no cover - defensive
    LOG.warning("Box Puzzles not wired: %s", _box_err)

# Halcyon Rift — the solo ARPG (in design). The fight runs in the browser; these
# routes keep the roster, the items and each run's dungeon (halcyon/CLAUDE.md).
try:
    from halcyon.api import setup_halcyon
    setup_halcyon(app, get_db_conn, get_user_by_session, bearer_token)
    LOG.info("wired Halcyon Rift routes (/halcyon)")
except Exception as _halcyon_err:  # pragma: no cover - defensive
    LOG.warning("Halcyon Rift not wired: %s", _halcyon_err)

try:
    from bossrush.api import setup_boss_rush
    setup_boss_rush(app, get_db_conn, get_user_by_session, bearer_token)
    LOG.info("wired Boss Rush routes (/bossrush)")
except Exception as _boss_rush_err:  # pragma: no cover - defensive
    LOG.warning("Boss Rush not wired: %s", _boss_rush_err)

# Steam Filter — the page is static files; its one server feature is each account's
# saved games (/steamfilter/saved). Same injected deps.
try:
    from steamfilter.api import setup_steam_saved
    setup_steam_saved(app, get_db_conn, get_user_by_session, bearer_token)
    LOG.info("wired Steam Filter routes (/steamfilter)")
except Exception as _steam_err:  # pragma: no cover - defensive
    LOG.warning("Steam Filter not wired: %s", _steam_err)

# Anime Filter — likewise static files plus each account's saved shows
# (/animefilter/saved). Same injected deps.
try:
    from animefilter.api import setup_anime_saved
    setup_anime_saved(app, get_db_conn, get_user_by_session, bearer_token)
    LOG.info("wired Anime Filter routes (/animefilter)")
except Exception as _anime_err:  # pragma: no cover - defensive
    LOG.warning("Anime Filter not wired: %s", _anime_err)

# Site health — the owner's alerts panel (/admin/alerts, /admin/health). Owner-only.
setup_site_health(app, get_user_by_session, bearer_token)

# Profile — the signed-in player's own results across every game (GET /profile).
# The data is core.results' game_results table, which each game feeds by
# registering a reader when its main.py is imported (below).
setup_profile(app, get_user_by_session, bearer_token)
setup_seat_claims(app, bearer_token)

# Puzzle mode — static, scripted Spender endgame puzzles. Public read-only content
# (the bank is committed JSON with embedded snapshots); no DB/auth/engine at serve
# time. Defensive: an import error must not take down the rest of the backend.
# (Bank: 6 generated + 3 affordability-chain Ladders + Red Ladder + N-verified Gold Reserve.)
try:
    from games.spender.puzzle.serve import setup_puzzles
    setup_puzzles(app)
    LOG.info("wired Puzzle mode routes (/puzzles)")
except Exception as _puz_err:  # pragma: no cover - optional package
    LOG.warning("Puzzle mode not wired: %s", _puz_err)

# Castles of Crimson — its self-contained sub-app mounted under /coc. Defensive:
# a CoC import error must NOT take down the core backend (an earlier unconditional
# import once crashed prod when the package was absent — reverted in fc6a2fa).
try:
    from games.castles_of_crimson.main import coc_app
    app.mount("/coc", coc_app)
    LOG.info("mounted Castles of Crimson at /coc")
except Exception as _coc_err:  # pragma: no cover - optional package
    LOG.warning("Castles of Crimson not mounted: %s", _coc_err)

# Where Wolf? — its self-contained sub-app mounted under /werewolf. Same defensive
# guard: an import error here must not take down the rest of the backend.
try:
    from games.wherewolf.main import werewolf_app
    app.mount("/werewolf", werewolf_app)
    LOG.info("mounted Where Wolf? at /werewolf")
except Exception as _ww_err:  # pragma: no cover - optional package
    LOG.warning("Where Wolf? not mounted: %s", _ww_err)

# Spender Duel — its self-contained sub-app mounted under /duel. Same defensive
# guard: an import error here must not take down the rest of the backend.
try:
    from games.spender_duel.main import duel_app
    app.mount("/duel", duel_app)
    LOG.info("mounted Spender Duel at /duel")
except Exception as _duel_err:  # pragma: no cover - optional package
    LOG.warning("Spender Duel not mounted: %s", _duel_err)

# Dontminion — its self-contained sub-app mounted under /dontminion. Same
# defensive guard: an import error here must not take down the rest of the backend.
try:
    from games.dontminion.main import dontminion_app
    app.mount("/dontminion", dontminion_app)
    LOG.info("mounted Dontminion at /dontminion")
except Exception as _dm_err:  # pragma: no cover - optional package
    LOG.warning("Dontminion not mounted: %s", _dm_err)

# Dissonance — its self-contained sub-app mounted under /dissonance. Same defensive
# guard: an import error here must not take down the rest of the backend.
try:
    from games.dissonance.main import dissonance_app
    app.mount("/dissonance", dissonance_app)
    LOG.info("mounted Dissonance at /dissonance")
except Exception as _ot_err:  # pragma: no cover - optional package
    LOG.warning("Dissonance not mounted: %s", _ot_err)

# Rag Tag — its self-contained sub-app mounted under /ragtag. Same defensive
# guard: an import error here must not take down the rest of the backend.
try:
    from games.rag_tag.main import ragtag_app
    app.mount("/ragtag", ragtag_app)
    LOG.info("mounted Rag Tag at /ragtag")
except Exception as _rt_err:  # pragma: no cover - optional package
    LOG.warning("Rag Tag not mounted: %s", _rt_err)

# Orbit — faithful 1v1 Zenith with a random server opponent for the first
# release. Keep the defensive mount: one optional game must never take down the
# shared backend.
try:
    from games.orbit.main import orbit_app
    app.mount("/orbit", orbit_app)
    LOG.info("mounted Orbit at /orbit")
except Exception as _orbit_err:  # pragma: no cover - optional package
    LOG.warning("Orbit not mounted: %s", _orbit_err)

# Black Castle — base-game Himeji worker placement, mounted separately so its
# room protocol and persistence remain isolated from the shared site shell.
try:
    from games.black_castle.main import blackcastle_app
    app.mount("/blackcastle", blackcastle_app)
    LOG.info("mounted Black Castle at /blackcastle")
except Exception as _blackcastle_err:  # pragma: no cover - optional package
    LOG.warning("Black Castle not mounted: %s", _blackcastle_err)

# Pinch — two-player ring-and-marker abstract strategy, mounted separately so
# its room protocol and persistence remain isolated from every other game.
try:
    from games.pinch.main import pinch_app
    app.mount("/pinch", pinch_app)
    LOG.info("mounted Pinch at /pinch")
except Exception as _pinch_err:  # pragma: no cover - optional package
    LOG.warning("Pinch not mounted: %s", _pinch_err)

# SecretNames — the two-player cooperative word game (Codenames: Duet). Same
# defensive mount: one optional game must never take down the shared backend.
try:
    from games.secretnames.main import secretnames_app
    app.mount("/secretnames", secretnames_app)
    LOG.info("mounted SecretNames at /secretnames")
except Exception as _secretnames_err:  # pragma: no cover - optional package
    LOG.warning("SecretNames not mounted: %s", _secretnames_err)

# Pip Market — the 2-4 player dice auction. Same defensive mount.
try:
    from games.pipmarket.main import pipmarket_app
    app.mount("/pipmarket", pipmarket_app)
    LOG.info("mounted Pip Market at /pipmarket")
except Exception as _pipmarket_err:  # pragma: no cover - optional package
    LOG.warning("Pip Market not mounted: %s", _pipmarket_err)


def _rooms_in_memory() -> int:
    """Live rooms across every mounted game. Read from the game modules' own ROOMS
    dicts (a len() is safe from the monitor's thread), found by name so a new game
    is counted without being listed here."""
    return sum(len(getattr(mod, "ROOMS", None) or {}) for name, mod in list(sys.modules.items())
               if name.startswith("games.") and name.endswith(".main"))


register_gauge("rooms_in_memory", _rooms_in_memory)

# Every feature is imported and wired: the import phase of a cold start ends here.
from core import build_info as _build_info  # noqa: E402

_build_info.mark("app_import_started", _IMPORT_STARTED)
_build_info.mark("app_imported")
