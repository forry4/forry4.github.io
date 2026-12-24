"""Draw the Clockwork and Eclipse Trios' sprites: 32 px bosses, the 32 px moon and 15 px stones.

The same manner as the other bosses (chunky_art.py): a few flat colors in two or three
steps, lit from the upper left, no smoothing, and a black outline one pixel thick. Each
sprite is a stack of shapes tested at every pixel's centre, later ones on top, with the
origin at the middle of the frame, x right and y down, in art pixels.

    python bossrush/tools/trio_art.py            # writes webapp/public/art/bossrush/*.png
    python bossrush/tools/trio_art.py --zoom DIR # also writes a gridded 16x view of each

A sprite in HAND_EDITED was retouched in a pixel editor: its PNG is the source then, and
this tool leaves it alone unless told --force.
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from chunky_art import OUT, hexrgb, outline, zoom  # noqa: E402

HAND_EDITED: set[str] = set()
GOLD, GOLD_L, GOLD_D = "#e0a63a", "#ffe08a", "#9a6424"
INK = "#0a060e"


class Sprite:
    def __init__(self, n: int):
        self.n = n
        c = np.arange(n) + 0.5 - n / 2
        self.x, self.y = np.meshgrid(c, c)
        self.px = np.zeros((n, n, 4), np.uint8)

    def put(self, mask, color):
        if color is None:
            self.px[mask] = 0
        else:
            self.px[mask] = hexrgb(color) + [255]

    def lit(self, mask, light, mid, dark, hi=5.0, lo=-5.0):
        """A shape in three steps by how far it leans toward the upper left."""
        lean = -(self.x * 0.7 + self.y)
        self.put(mask, mid)
        self.put(mask & (lean > hi), light)
        self.put(mask & (lean < lo), dark)

    def dots(self, points, color):
        """Single pixels, by column and row of the frame."""
        for col, row in points:
            self.px[row, col] = hexrgb(color) + [255]

    def done(self) -> np.ndarray:
        return outline(self.px)


def disc(s, r, cx=0.0, cy=0.0, ry=None):
    return ((s.x - cx) / r) ** 2 + ((s.y - cy) / (ry or r)) ** 2 < 1


def bar(s, x0, y0, x1, y1, w0, w1=None):
    """A straight bar from one point to another, tapering: (mask, signed side of it)."""
    dx, dy = x1 - x0, y1 - y0
    length = np.hypot(dx, dy)
    t = ((s.x - x0) * dx + (s.y - y0) * dy) / length ** 2
    side = ((s.x - x0) * dy - (s.y - y0) * dx) / length
    w = w0 + ((w0 if w1 is None else w1) - w0) * np.clip(t, 0, 1)
    return (t >= 0) & (t <= 1) & (np.abs(side) <= w), side


def clock(hands: bool) -> np.ndarray:
    """The Clockhand: a steel gear round a dark dial. In the fight the hands are drawn live."""
    s = Sprite(32)
    r, a = np.hypot(s.x, s.y), np.arctan2(s.y, s.x)
    s.lit(r < np.where(np.cos(8 * a) > 0.05, 13.2, 11.1), "#c9d4e6", "#8593b0", "#4d5873")
    s.put(r < 9.1, "#39425a")
    s.put(r < 8.2, "#171c2b")
    s.put((r < 8.2) & (s.x * 0.7 + s.y > 5.2), "#222a40")
    for k in range(12):
        t = k * np.pi / 6
        s.put((np.abs(s.x - np.cos(t) * 6.7) < 0.75) & (np.abs(s.y - np.sin(t) * 6.7) < 0.75), GOLD_L if k % 3 == 0 else "#6d7a99")
    if hands:
        s.put(bar(s, 0, 0, 5, -5, 0.8)[0], "#8fb8ff")
        s.put(bar(s, 0, 0, -4.6, -2.8, 0.9)[0], GOLD)
    s.put(disc(s, 2.3), GOLD)
    s.put(disc(s, 1.2), GOLD_L)
    return s.done()


def duelist() -> np.ndarray:
    """The Duelist: a crimson fencer's mask before two crossed sabres."""
    s = Sprite(32)
    for m in (-1, 1):
        ends = (-8 * m, 7.5, 13.6 * m, -13.6)
        s.put(bar(s, -7 * m, 6.5, -12.6 * m, 12.1, 2.3)[0], INK)
        blade, side = bar(s, *ends, 1.6, 0.8)
        s.put(blade, "#e6ecf7")
        s.put(blade & (side < 0), "#8b98b4")
        s.put(bar(s, -8 * m, 7.5, -12 * m, 11.5, 1.0)[0], "#8a5530")
        s.put(bar(s, -10.6 * m, 4.6, -4.8 * m, 10.4, 1.2)[0], GOLD)
        s.put(disc(s, 1.5, -12 * m, 12), GOLD_L)
    ax = np.abs(s.x)

    def mask(g):
        side = (6.4 + g) * np.where(s.y < 1, 1, np.sqrt(np.clip(1 - ((s.y - 1) / (11.4 + g)) ** 2, 0, 1)))
        return (ax < side) & (s.y > -7.6 - g + ax * 0.45)
    s.put(mask(1), INK)
    s.lit(mask(0), "#ff9480", "#d8433f", "#8c2233", 5.0, -4.5)
    s.put(mask(0) & (ax < 1) & (s.y > 3.2), "#5e1526")
    brow = mask(0) & (s.y < -4.4 + ax * 0.45)
    s.put(brow, GOLD)
    s.put(brow & (s.x < 0), GOLD_L)
    slit = (ax > 0.9) & (ax < 5.2) & (np.abs(s.y - 1.6 + ax * 0.55) < 1.15)
    s.put(slit, "#2a0a16")
    s.put(slit & (ax > 1.9) & (ax < 4.1) & (s.y - 1.6 + ax * 0.55 > -0.5), "#ffd98a")
    return s.done()


def hourglass(turn: float = 0.0) -> np.ndarray:
    """The Hourglass, turned `turn` degrees: brass caps and posts, blue glass, gold sand."""
    s = Sprite(32)
    t = np.radians(turn)
    s.x, s.y = s.x * np.cos(t) + s.y * np.sin(t), -s.x * np.sin(t) + s.y * np.cos(t)
    ax, ay = np.abs(s.x), np.abs(s.y)
    inside = ay < 10
    s.put((ax < 9) & (ax > 7) & inside, "#8a5a26")
    s.put((s.x < -8) & (s.x > -9) & inside, GOLD)
    w = np.where(ay < 1, 1.6, 1.6 + 5.2 * np.sqrt(np.clip((ay - 1) / 6, 0, 1)))
    glass = (ax < w) & inside
    s.put((ax < w + 0.9) & inside, INK)
    s.put(glass, "#2c4356")
    s.put(glass & (s.x < -w + 1.3), "#a9dcec")
    s.put(glass & (s.x > w - 1.1), "#54809a")
    core = (ax < w - 1.1) & inside
    s.put(core & (s.y > -6) & (s.y < 0), "#f0c469")
    s.put(core & (s.y > -6) & (s.y < -4.8), "#fff0b8")
    s.put((ax < 0.8) & (s.y >= -1) & (s.y < 6), "#ffe09a")
    s.put(core & (s.y > 3.9 + ax * 0.55) & (s.y < 10), "#f0c469")
    s.put(core & (s.y > 3.9 + ax * 0.55) & (s.y < 5.4 + ax * 0.55), "#fff0b8")
    s.put(core & (s.y > 8) & (s.x > 0), "#c08a3a")
    cap = (ax < 11) & (ay >= 9.6) & (ay < 13)
    s.put(cap, GOLD)
    s.put(cap & (s.y < 0) & (s.y < -11.8), GOLD_L)
    s.put(cap & (s.y > 0) & (s.y < 10.9), GOLD_L)
    s.put(cap & ((s.x > 7) | (s.y > 11.9)), GOLD_D)
    return s.done()


def eclipse() -> np.ndarray:
    """The Eclipse: a black moon over the sun, its corona in points."""
    s = Sprite(32)
    r, a = np.hypot(s.x, s.y), np.arctan2(s.y, s.x)

    def rays(n, base, reach, off=0.0):
        k = np.abs(((a / (2 * np.pi) * n + off) % 1) - 0.5) * 2   # 1 on a point, 0 between two
        return r < base + reach * k ** 1.5
    s.put(rays(8, 9.4, 5.6, 0.5), "#e2702a")
    s.put(rays(8, 9.2, 3.4), "#e2702a")
    s.put(rays(8, 9.0, 3.6, 0.5), "#ffae3d")
    s.put(rays(8, 9.0, 1.6), "#ffae3d")
    s.put(r < 9.4, "#fff0b0")
    s.put(r < 8.0, "#120c22")
    s.put((r < 8.0) & ~disc(s, 8.0, 1.7, 1.9), "#8f7bd0")
    s.put((r < 8.0) & ~disc(s, 8.4, 0.9, 1.0), "#e9dcff")
    s.put(disc(s, 1.9, 2, -1.5) | disc(s, 1.4, -2, 3) | disc(s, 1.1, 4, 3.5), "#2a1f49")
    return s.done()


def mirror() -> np.ndarray:
    """The Mirror: a tall glass in a silver frame, a rose gem at its crest."""
    s = Sprite(32)
    frame = disc(s, 9.4, 0, 0.6, 12.2)
    crest = (np.abs(s.x) < 4.6 - (-s.y - 10) * 1.1) & (s.y < -9) & (s.y > -14.6)
    foot = (np.abs(s.x) < 5.4) & (s.y > 11) & (s.y < 14)
    wings = (np.abs(s.x) > 8) & (np.abs(s.x) < 11.8 - np.abs(s.y - 1) * 0.9)
    s.lit(frame | crest | foot | wings, "#eef1ff", "#a3abd6", "#5b629a", 5, -6)
    s.put(disc(s, 7.2, 0, 0.6, 10), "#262a52")
    glass = disc(s, 6.3, 0, 0.6, 9.1)
    s.put(glass, "#4fb9de")
    s.put(glass & (s.x * 0.8 + s.y > 5.2), "#2b7dad")
    band = s.x + s.y * 0.8
    s.put(glass & (band > -5.4) & (band < -2.2), "#e2fbff")
    s.put(glass & (band > -1.2) & (band < 0.2), "#a5ecfb")
    s.put(disc(s, 2.3, 0, -10.6), "#262a52")
    s.put(disc(s, 1.6, 0, -10.6), "#ff8fc6")
    s.dots([(15, 4)], "#ffe0f0")
    return s.done()


GEMS = {"ruby": ("#ffb3ba", "#f0475f", "#8f1f3c"), "sapphire": ("#b5dcff", "#4688ee", "#224494"),
        "emerald": ("#c0ffd4", "#38c776", "#17724b")}


def collector() -> np.ndarray:
    """The Collector: a round violet reliquary clawed in gold, three stones about a coin."""
    s = Sprite(32)
    r, a = np.hypot(s.x, s.y), np.arctan2(s.y, s.x)
    claw = np.abs(((a / (2 * np.pi) * 6 + 1.0) % 1) - 0.5) * 2      # 1 on a claw, 0 between two
    claws = r < 10.5 + 4.4 * np.clip(claw * 1.9 - 0.9, 0, 1)
    s.lit(claws, GOLD_L, GOLD, GOLD_D, 6, -5)
    s.put(claws & (r < 12.3), INK)
    s.lit(r < 11.3, "#b79bf5", "#7a57c9", "#472c86", 7.5, -4.5)
    # Ruby at the top, then clockwise, as the stones are numbered.
    for (x, y), (light, mid, dark) in zip([(0.0, -5.8), (5.4, 3.8), (-5.4, 3.8)], GEMS.values()):
        s.put(disc(s, 4.4, x, y), "#25164a")
        s.put(disc(s, 3.4, x, y), dark)
        s.put(disc(s, 3.4, x, y) & (s.x - x + s.y - y < 1.6), mid)
        s.put((np.abs(s.x - x + 1) < 1) & (np.abs(s.y - y + 1.2) < 1), light)
    s.put(disc(s, 3.2, 0, 1), "#25164a")
    s.put(disc(s, 2.3, 0, 1), GOLD)
    s.put(disc(s, 1.3, -0.5, 0.5), GOLD_L)
    return s.done()


def gem(name: str) -> np.ndarray:
    light, mid, dark = GEMS[name]
    s = Sprite(15)
    ax = np.abs(s.x)
    cut = (ax / 5.6 + np.abs(s.y) / 6.8) < 1
    s.put(cut, mid)
    s.put(cut & (s.y > 0) & (s.x > -0.6), dark)
    s.put(cut & (s.y < 0) & (s.x < 0.6), light)
    table = (ax / 2.9 + np.abs(s.y) / 3.6) < 1
    s.put(table, mid)
    s.dots([(6, 5), (6, 6), (5, 6)], "#ffffff")
    return s.done()


def moon() -> np.ndarray:
    """The Eclipse's moon, on a boss's frame: it is as wide as the boss."""
    s = Sprite(32)
    ball = disc(s, 12.8)
    s.put(ball, "#8d79cf")
    s.put(ball & ~disc(s, 13, -2.6, -3), "#4c3b86")
    s.put(ball & ~disc(s, 13, 1.6, 1.9), "#d3c5ff")
    for x, y, r in ((3.5, -4.5, 3.4), (-4.5, 2.5, 2.8), (3, 6, 2.2), (-3.5, -6.5, 1.6), (8, 1.5, 1.4)):
        s.put(disc(s, r, x, y), "#5a489c")
        s.put(disc(s, r, x, y) & ~disc(s, r, x - 0.9, y - 1), "#b3a1ec")   # the far lip catches the light
    return s.done()


ART = {
    "pendulum": lambda: clock(True), "pendulum-dial": lambda: clock(False), "duelist": duelist,
    "hourglass": hourglass, "eclipse": eclipse, "mirror": mirror, "collector": collector,
    # The glass on its way over: a quarter turn in three steps, side by side.
    "hourglass-turn": lambda: np.concatenate([hourglass(a) for a in (22.5, 45, 67.5)], axis=1),
    "moon": moon, "ruby": lambda: gem("ruby"), "sapphire": lambda: gem("sapphire"), "emerald": lambda: gem("emerald"),
}


def main(argv):
    zdir = Path(argv[argv.index("--zoom") + 1]) if "--zoom" in argv else None
    for name, make in ART.items():
        if name in HAND_EDITED and "--force" not in argv:
            print(f"{name:14s} hand-edited, left alone (--force to redraw)")
            continue
        s = make()
        Image.fromarray(s).save(OUT / f"{name}.png", optimize=True)
        if zdir and s.shape[0] == s.shape[1]:
            zoom(s).save(zdir / f"{name}-zoom.png")
        print(f"{name:14s} {s.shape[1]}x{s.shape[0]}, {len({tuple(c) for c in s[s[:, :, 3] > 0][:, :3]})} colors")


if __name__ == "__main__":
    main(sys.argv[1:])
