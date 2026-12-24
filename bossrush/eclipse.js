/* THE ECLIPSE TRIO: the Eclipse, the Mirror and the Collector (redesigned 2026-12-22;
 * the rules both trios keep are at the top of clockwork.js, the shots in motion.js). */
import { inWave, levelOf, newWave, ring, shot, volley } from "./motion.js";

const TAU = 6.283185307179586;
const sq = (v) => v * v;

/* ── the Eclipse ──────────────────────────────────────────────────────────────
 * The sun throws petals: rings that curve one way, then the other, and cross. A moon goes
 * round it, firing at you from wherever it is, so shots come from two places. THE RULE:
 * the sun FLARES. A second of warning, then ring on ring too close to slip between, and
 * the only shelter is the moon's shadow, which keeps moving. Phase two: two moons, and
 * they turn back halfway through the flare. */
export const SUN = {
	orbit: 4.8, moonR: 1, turn: [0.005, 0.0055, 0.0065], half: 0.36,
	cycle: [600, 580], flareAt: 420, warn: 70, flares: [8, 9, 10], flareEvery: 14, rays: 44, raySpeed: 7, rayDmg: 11,
	petal: [40, 36, 30], petalN: [13, 15, 16], petalSpeed: 4.4, petalSpin: 0.075, petalTurns: 17,
	fan: [64, 76, 60], fanN: [5, 4, 5], burst: [150, 130, 100],
};

export function moonsOf(art, e, sun) {
	return Array.from({ length: sun.moons }, (_, i) => {
		const a = sun.a + i * TAU / sun.moons;
		return { a, x: e.x + SUN.orbit * art.dcos(a), y: e.y + SUN.orbit * art.dsin(a) };
	});
}

const eclipse = {
	hp: 3200,
	cycle: SUN.cycle,
	act(st, art, e, t) {
		const c = st.crypt, L = c.sun ??= { a: art.rand(st) * TAU, dir: 1, moons: 1, petals: 0, warnAt: 0, flareAt: 0, until: 0 };
		const lv = levelOf(st, e), i = lv - 1, flare = SUN.flareAt, end = flare + SUN.flares[i] * SUN.flareEvery;
		L.moons = lv > 1 ? 2 : 1;
		if (lv > 1 && t === flare + Math.floor(SUN.flares[i] / 2) * SUN.flareEvery) L.dir = -L.dir;
		L.a += L.dir * SUN.turn[i];
		const moons = moonsOf(art, e, L), p = () => art.target(st, e);
		if (t < flare - 30) {
			if (t % SUN.petal[i] === 0) {
				const spin = L.petals++ % 2 ? SUN.petalSpin : -SUN.petalSpin;
				ring(st, art, "crypt:corona", e, SUN.petalN[i], art.rand(st) * TAU, SUN.petalSpeed, 13, { spin, turns: SUN.petalTurns });
			}
			moons.forEach((m, k) => {
				if ((t + k * 38) % SUN.fan[i] === 40) volley(st, art, "crypt:moon", m, p(), SUN.fanN[i], 0.26, 6, 13);
				if ((t + k * 65) % SUN.burst[i] === 80) ring(st, art, "crypt:moon", m, 10, art.rand(st) * TAU, 3.4, 13, { r: 0.2 });
			});
		}
		if (t === flare - SUN.warn) { L.warnAt = st.tick; L.flareAt = st.tick + SUN.warn; L.until = L.flareAt + SUN.flares[i] * SUN.flareEvery; }
		if (t >= flare && t < end && (t - flare) % SUN.flareEvery === 0) {
			// A ray is stopped by the moon it will MEET, so the shadow lies behind the drawn moon.
			const a0 = art.rand(st) * TAU, lead = L.dir * SUN.turn[i] * SUN.orbit / SUN.raySpeed * 60, cosHalf = art.dcos(SUN.half), wave = newWave(st);
			for (let k = 0; k < SUN.rays; k++) {
				const a = a0 + k * TAU / SUN.rays;
				if (moons.some((m) => art.dcos(a - m.a - lead) > cosHalf)) continue;
				shot(st, art, "crypt:flare", e.x, e.y, a, SUN.raySpeed, SUN.rayDmg, { life: 200 });
				inWave(st, wave);
			}
		}
	},
	hint(st) {
		const L = st.crypt.sun;
		return L && L.until > st.tick ? "Get behind the moon" : null;
	},
};

/* ── the Mirror ───────────────────────────────────────────────────────────────
 * A kaleidoscope. The Mirror and its reflection stand on opposite sides of the room and
 * fire every pattern together, mirrored: turning arms, volleys that meet where you stand,
 * and rings that glance off the walls once. THE RULE: they look exactly alike and only one
 * is real (owner, 2026-12-23). A hit on a false one does nothing, shows a 0, and the glass
 * throws a shard back at whoever fired: try each, then stay on the one that bleeds. Every
 * eight or nine seconds they all shatter and the real one may be any of them, so you look
 * again. NOTHING DRAWN MAY TELL THEM APART (render.js): one sprite, shadow, light and
 * health bar for all. Phase two: three reflections. */
export const GLASS = {
	cycle: 540, breakAt: 480, warn: 55, x: 5.2, dx: 0.9, y: 2.9, dy: 0.8, drift: 0.011,
	arms: [3, 2, 2], every: [10, 13, 11], turn: [0.13, 0.15, 0.17], armSpeed: 4.4,
	fan: [3, 2, 2], bounce: [11, 7, 8], shards: [16, 9, 10],
	answer: [1, 2, 3], answerEvery: [30, 28, 24],        // what a false one throws back, and how often at most
};
const PLACES = [[1, 1], [-1, -1], [1, -1], [-1, 1]];

/* The Mirror and its reflections, the real one first. */
export function images(m) {
	const n = m.count, out = [];
	for (let i = 0; i < n; i++) {
		const [sx, sy] = PLACES[(m.real + i) % n];
		out.push({ k: (m.real + i) % n, x: m.cx + sx * m.ox, y: m.cy + sy * m.oy, sign: sx * sy });
	}
	return out;
}

const mirror = {
	hp: 3200,
	cycle: [GLASS.cycle, GLASS.cycle],
	act(st, art, e, t) {
		const c = st.crypt, b = c.bounds, lv = levelOf(st, e), i = lv - 1;
		const m = c.mirror ??= { cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, ox: GLASS.x, oy: GLASS.y, phi: 0, a: 0,
			real: art.rand(st) < 0.5 ? 1 : 0, count: 2, breakAt: 0, broke: -1e9, answerAt: 0, flash: [0, 0, 0, 0] };
		if (lv > 1 && m.count === 2) { m.count = 4; m.real = Math.floor(art.rand(st) * 4); }
		m.flash = m.flash.map((f) => Math.max(0, f - 1));
		m.phi += GLASS.drift;
		m.ox = GLASS.x + GLASS.dx * art.dcos(m.phi); m.oy = GLASS.y + GLASS.dy * art.dsin(m.phi * 1.4);
		if (t === 0) m.breakAt = st.tick + GLASS.breakAt;
		if (t === GLASS.breakAt) {                                         // shards where they stood; then anyone may be real
			for (const s of images(m)) ring(st, art, "crypt:shard", s, GLASS.shards[i], art.rand(st) * TAU, 3.8, 13);
			m.real = Math.floor(art.rand(st) * m.count); m.broke = st.tick; m.flash = [0, 0, 0, 0];
			e.flash = 0; e.burnUntil = 0;                                      // neither a flash nor a burning ring follows the real one
		}
		const all = images(m);
		e.x = all[0].x; e.y = all[0].y;
		const arms = lv === 1 ? t < 190 : t < 170 || (t >= 300 && t < 400);
		if (arms && t % GLASS.every[i] === 0) {
			m.a += GLASS.turn[i];
			for (const s of all) ring(st, art, "crypt:glass", s, GLASS.arms[i], s.sign * m.a, GLASS.armSpeed, 12);
		}
		if (t === 60 || t === 130 || t === 215 || t === 245 || t === 275 || (lv > 1 && t === 340) || (lv === 3 && t === 380))
			for (const s of all) volley(st, art, "crypt:needles", s, art.target(st, s), GLASS.fan[i], 0.24, 5.8, 13);
		if (t === 300 || t === (lv === 1 ? 370 : 420)) for (const s of all)
			ring(st, art, "crypt:shard", s, GLASS.bounce[i], art.rand(st) * TAU, 4.8, 13, { bounce: 1, life: 330 });
	},
	catchShot(st, bullet, art, e) {
		const m = st.crypt.mirror;
		if (!m || e.phase === 0) return false;
		const s = images(m).slice(1).find((o) => sq(bullet.x - o.x) + sq(bullet.y - o.y) < sq(e.r + bullet.r));
		if (!s) return false;
		m.flash[s.k] = 4;
		(st.damageNumbers ||= []).push({ x: s.x, y: s.y - e.r, amount: 0, until: st.tick + 36, foe: true });
		if (st.tick >= m.answerAt) {
			const i = levelOf(st, e) - 1;
			m.answerAt = st.tick + GLASS.answerEvery[i];
			volley(st, art, "crypt:answer", s, st.p.dead ? art.target(st, s) : st.p, GLASS.answer[i], 0.26, 6.2, 12);
		}
		return true;
	},
	hint(st) {
		const m = st.crypt.mirror;
		return m && m.breakAt > st.tick && m.breakAt - st.tick <= GLASS.warn ? "The glass is about to shatter" : "Only one is real · the others throw shards back";
	},
};

/* ── the Collector ────────────────────────────────────────────────────────────
 * Three stones circle it, and each is an attack: the ruby fires volleys at you, the
 * sapphire sends out rings, the emerald a whip of curving shots. THE RULE: break a stone
 * and its attack stops for eight seconds; what the stone took goes to the boss, so
 * shooting one is never wasted. Its own trick is the HOARD: rings of coins that stop and
 * hang all round you, then fly back to it. Phase two: they whirl away instead, and it
 * adds a spiral of its own. */
export const STONES = { n: 3, ring: 2.6, spin: [0.012, 0.016, 0.02], hp: 200, r: 0.42, back: 480, cycle: [480, 440],
	ruby: [66, 58, 46], sapphire: [84, 76, 60], emerald: [9, 8, 7], whip: 0.21, whipSpin: 0.075,
	hoardAt: 250, rows: [3, 3, 4], coins: [15, 16, 17], hang: 55, spiral: [0, 14, 11] };

const collector = {
	hp: 3200,
	cycle: STONES.cycle,
	act(st, art, e, t) {
		const c = st.crypt, lv = levelOf(st, e), i = lv - 1;
		const k = c.coll ??= { orbit: art.rand(st) * TAU, whip: 0, arm: 0, hoardAt: 0,
			stones: Array.from({ length: STONES.n }, (_, n) => ({ k: n, x: e.x, y: e.y, hp: STONES.hp, back: 0, flash: 0 })) };
		k.orbit += STONES.spin[i];
		for (const s of k.stones) {
			const a = k.orbit + s.k * TAU / STONES.n;
			s.x = e.x + STONES.ring * art.dcos(a); s.y = e.y + STONES.ring * art.dsin(a);
			if (s.flash > 0) s.flash--;
			if (s.hp <= 0 && st.tick >= s.back) s.hp = STONES.hp;
		}
		const [ruby, sapphire, emerald] = k.stones;
		if (ruby.hp > 0 && t % STONES.ruby[i] === 30) volley(st, art, "crypt:ruby", ruby, art.target(st, ruby), lv > 1 ? 4 : 3, 0.2, 6.4, 13);
		if (sapphire.hp > 0 && t % STONES.sapphire[i] === 50) ring(st, art, "crypt:sapphire", sapphire, 13, art.rand(st) * TAU, 3.5, 13, { r: 0.2 });
		if (emerald.hp > 0 && t % STONES.emerald[i] === 0) {
			k.whip += STONES.whip;
			ring(st, art, "crypt:emerald", emerald, 2, k.whip, 4.6, 12, { spin: STONES.whipSpin, turns: 15 });
		}
		if (STONES.spiral[i] && t % STONES.spiral[i] === 0) {
			k.arm -= 0.16;
			ring(st, art, "crypt:gold", e, 2, k.arm, 4.4, 12);
		}
		if (t === STONES.hoardAt - 40) k.hoardAt = st.tick + 40;
		if (t === STONES.hoardAt) {                                        // the hoard: coins thrown out to hang in rings
			const a0 = art.rand(st) * TAU, n = STONES.coins[i];
			for (let j = 0; j < STONES.rows[i]; j++) for (let q = 0, wave = newWave(st); q < n; q++) {
				const a = a0 + (q + j / 2) * TAU / n, away = lv > 1, turn = j % 2 ? 1 : -1;
				const out = away ? 4.2 : 4.6, dir = away ? a + turn * 1.1 : a + TAU / 2;
				shot(st, art, "crypt:gold", e.x, e.y, a, 6, 13, { halt: 26 + 17 * j, hang: STONES.hang + 8 * (STONES.rows[i] - j),
					nx: art.dcos(dir) * out, ny: art.dsin(dir) * out, life: 260, ...(away ? {} : { home: 1, hx: e.x, hy: e.y }) });
				inWave(st, wave);
			}
		}
	},
	catchShot(st, bullet, art, e) {
		const s = st.crypt.coll?.stones.find((o) => o.hp > 0 && sq(bullet.x - o.x) + sq(bullet.y - o.y) < sq(STONES.r + bullet.r));
		if (!s || e.phase === 0) return false;
		const dealt = Math.round(Math.min(bullet.dmg, s.hp));
		s.hp -= bullet.dmg; s.flash = 4;
		(st.damageNumbers ||= []).push({ x: s.x, y: s.y - STONES.r, amount: dealt, until: st.tick + 36, foe: true });
		if (s.hp <= 0) {
			s.hp = 0; s.back = st.tick + STONES.back;
			art.hurtEnemy(st, e, STONES.hp, 4);
		}
		return true;
	},
	hint(st) {
		const k = st.crypt.coll;
		return k?.stones.some((s) => s.hp <= 0) ? null : "Break a stone to stop its attack";
	},
};

export const ECLIPSE = { eclipse, mirror, collector };
