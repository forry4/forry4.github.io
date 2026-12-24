"""One connection for every game: `shared/useGameSocket.js` + `shared/useAutoReconnect.js`.

Each game used to carry its own copy of the socket hook, and the copies drifted: three
nudged on tab focus and one did not, one let a replaced socket mark the live one
disconnected, two never retried in the waiting room, one gave up after six tries. This
keeps it one copy. The behaviour itself is driven in a browser by `socketDrops` in
webapp/test/screens (every game's socket is cut and must come back); this file reads text.
"""

from __future__ import annotations

import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parents[2]
SOCKET = ROOT / "shared" / "useGameSocket.js"
RETRY = ROOT / "shared" / "useAutoReconnect.js"


def _screens() -> dict[str, str]:
    """Each game's screen: the .jsx that takes `{ myId, authUser, onExit }`."""
    out = {}
    for main in sorted((ROOT / "games").glob("*/main.py")):
        pages = [p for p in main.parent.glob("[A-Z]*.jsx")
                 if re.search(r"export default function \w+\(\{ myId, authUser, onExit",
                              p.read_text(encoding="utf-8"))]
        assert len(pages) == 1, f"{main.parent.name}: {pages}"
        out[pages[0].name] = pages[0].read_text(encoding="utf-8")
    assert len(out) >= 12, sorted(out)
    return out


def test_every_game_connects_through_the_shared_hook():
    for name, src in _screens().items():
        assert "useGameSocket(" in src or "useSeatSocket(" in src, (
            f"{name}: connect through shared/useGameSocket.js")
        for own in ("openSocket(", "new WebSocket", ".onclose", "attemptReconnect", "reconnTries"):
            assert own not in src, f"{name} manages its own socket again ({own})"


def test_every_game_retries_a_dropped_socket_in_the_waiting_room_too():
    assert "useAutoReconnect({ enabled: live" in SOCKET.read_text(encoding="utf-8")
    for name, src in _screens().items():
        if "useSeatSocket(" in src:             # its "game" screen includes the waiting room
            assert re.search(r"\blive: ", src), f"{name}: pass `live`"
            continue
        assert "useAutoReconnect({" in src, f"{name} never retries a dropped socket"
        call = src[src.index("useAutoReconnect({"):][:400]
        policy = call + "".join(re.findall(r"const inLiveGame = .*?;", src, re.S))
        assert '"waiting"' in policy, f"{name}: a host waiting for a friend must reconnect too"


def test_a_replaced_socket_is_dead():
    """`connect()` closes the old socket first, and that socket's `onclose` can land after
    the new one opened. Unguarded it marks a live connection dropped."""
    src = SOCKET.read_text(encoding="utf-8")
    handlers = re.findall(r"ws\.(on\w+) = \([^)]*\) => \{\n\s*([^\n]*)", src)
    assert {h for h, _ in handlers} == {"onopen", "onclose", "onmessage"}
    for name, first in handlers:
        assert first == "if (wsRef.current !== ws) return;", f"{name}: {first}"


def test_the_focus_nudge_does_not_trust_a_stale_connected_flag():
    """The visibility handler exists for the socket iOS killed silently, which
    leaves `connected` true. Returning early on `connected` makes it a no-op in
    precisely that case; it must consult the socket's readyState instead."""
    src = RETRY.read_text(encoding="utf-8")
    m = re.search(r"const onVis = \(\) => \{(.*?)\n    \};", src, re.S)
    assert m, "could not find the hook's visibility handler; this test is stale"
    body = m.group(1)
    assert "|| connected ||" not in body and "|| connected)" not in body, body
    assert "readyRef.current()" in body, body


def test_a_connection_that_died_without_closing_is_noticed():
    """The timing is webapp/test/unit/heartbeat.test.mjs; this holds both sockets to using it."""
    for path in (SOCKET, ROOT / "bossrush" / "Coop.jsx"):
        src = path.read_text(encoding="utf-8")
        for part in ("createHeartbeat({", "checkOnReturn(beat.current)", "beat.current.heard()",
                     "beat.current.start()", "beat.current.stop()"):
            assert part in src, f"{path.name}: {part}"
