"""The instructions live in CLAUDE.md files only, and their links resolve.

AGENTS.md was a second full copy of the root manual. It fell months behind and kept
telling its readers things that were no longer true.
"""
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def _tracked(name):
    out = subprocess.run(["git", "ls-files", "--cached", "--others", "--exclude-standard", name, f"**/{name}"],
                         cwd=ROOT, capture_output=True, text=True, check=True).stdout
    return sorted({ROOT / line for line in out.splitlines() if (ROOT / line).exists()})


def test_agents_md_is_only_a_pointer():
    assert _tracked("AGENTS.md") == [ROOT / "AGENTS.md"]
    text = (ROOT / "AGENTS.md").read_text(encoding="utf-8")
    assert "(CLAUDE.md)" in text and len(text.splitlines()) < 20


def test_every_link_in_a_manual_resolves():
    manuals = _tracked("CLAUDE.md")
    assert ROOT / "CLAUDE.md" in manuals and len(manuals) > 20
    dead = []
    for doc in manuals:
        for target in re.findall(r"\]\(([^)#\s]+)(?:#[^)]*)?\)", doc.read_text(encoding="utf-8")):
            if "://" not in target and not (doc.parent / target).exists():
                dead.append(f"{doc.relative_to(ROOT)}: {target}")
    assert not dead, dead


def test_the_root_manual_lists_every_area_manual():
    text = (ROOT / "CLAUDE.md").read_text(encoding="utf-8")
    missing = [d.relative_to(ROOT).as_posix() for d in _tracked("CLAUDE.md")
               if d.parent != ROOT and f"({d.relative_to(ROOT).as_posix()})" not in text]
    assert not missing, missing
