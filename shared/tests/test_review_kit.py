"""Reviewing a finished game is one shared thing (`shared/review.jsx`), in every game.

The kit owns the result's buttons, the bar over the board and the step controls. Forgetting a
piece renders a perfectly normal screen, so the roster comes from the tree and each game must
wire all of it. `gameReview` in webapp/test/screens.mjs walks the real thing in a browser.
"""
from pathlib import Path
import re

import pytest

ROOT = Path(__file__).resolve().parents[2]
# Every game with a waiting room is a game two people can finish and look back at.
GAMES = sorted(p for p in (ROOT / "games").glob("*/*.jsx") if "<WaitingRoom" in p.read_text(encoding="utf-8"))
# Where Wolf? keeps no History list.
NO_HISTORY = {"wherewolf"}


def _source(shell: Path) -> str:
    return "\n".join(p.read_text(encoding="utf-8") for p in sorted(shell.parent.glob("*.jsx")))


def test_the_roster_is_real():
    assert len(GAMES) == 12, [p.parent.name for p in GAMES]
    assert NO_HISTORY <= {p.parent.name for p in GAMES}


@pytest.mark.parametrize("shell", GAMES, ids=lambda p: p.parent.name)
def test_every_game_wires_the_whole_kit(shell):
    src = _source(shell)
    for piece in ("useReview(", "<ReviewHeader", "<ResultActions"):
        assert piece in src, f"{shell.parent.name} does not use {piece} from shared/review.jsx"
    assert "review.on" in src or "reviewing = review.on" in src
    if shell.parent.name not in NO_HISTORY:
        assert re.search(r'"Review"\}?\s*</LobbyAction>|>Review</LobbyAction>', src), f"{shell.parent.name}: no Review on a History row"
        assert "review.fromHistory(" in src, f"{shell.parent.name}: a History review must open on the board"


@pytest.mark.parametrize("shell", GAMES, ids=lambda p: p.parent.name)
def test_no_game_words_its_own_review(shell):
    src = _source(shell)
    for own in ("— Review", ">Review game<", ">View board<", ">View the table<"):
        assert own not in src, f"{shell.parent.name} writes {own!r} itself; shared/review.jsx owns those words"


def test_the_two_games_that_step_share_the_controls():
    stepping = {p.parent.name for p in GAMES if "<ReviewSteps" in _source(p)}
    assert stepping == {"spender", "spender_duel"}
