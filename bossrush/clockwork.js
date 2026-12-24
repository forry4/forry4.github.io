/* THE CLOCKWORK TRIO: the Clockhand, the Duelist and the Hourglass (redesigned
 * 2026-12-22, owner: "end game Darza's Dominion and end game RotMG in mind ... mild
 * mechanics while it being a bullet hell"). The rules both trios keep:
 * - THE PATTERN IS THE FIGHT. Two or three layers overlap nearly all the time: a slow one
 *   that shapes where you can stand, and a faster one aimed at you.
 * - THE BOSS CAN ALWAYS BE HURT. No shields, nothing turned back, no "hold your fire".
 * - ONE LIGHT RULE each, which changes how you move and never locks you out.
 * - Three levels: phase one, phase two, and enraged for the last fifth (motion.js).
 *
 * They plug into crypt.js: `act(st, art, e, t, kit)` on a cycle, and optional hooks.
 * Every number is part of the co-op lockstep: `art.dsin`/`art.dcos`, `Math.sqrt` and plain
 * arithmetic only. All state is on `st.crypt`, so the fingerprint and films carry it. */
import { HIT_DY, HIT_R } from "./hurtbox.js";
import { hold, levelOf, ring, shot, volley } from "./motion.js";

const TAU = 6.283185307179586;
const sq = (v) => v * v;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/* ── the Clockhand ────────────────────────────────────────────────────────────
 * Its hands are arms of shots that turn: walk round with them. Tick-tock volleys come
 * left of you, then right, and hour rings roll out behind. THE RULE: every ten seconds
 * the clock STOPS. Every shot hangs where it is, then runs backwards into the clock, and
 * the hands start again the other way. Phase two: hands both ways at once. */
export const CLOCK = {
	run: 420, warn: 60, stop: 50, cycle: 600,
	arms: [4, 3, 3], every: [8, 11, 10], turn: [0.075, 0.095, 0.105], speed: [4.6, 5.4, 5.6], dmg: 12,
	beat: [48, 42, 34], hour: [110, 84, 66], hourN: [20, 20, 22], back: 1.25, home: 110,
};

const pendulum = {
	hp: 3200,
	cycle: [CLOCK.cycle, CLOCK.cycle],
	act(st, art, e, t) {
		const c = st.crypt, k = c.clock ??= { a: art.rand(st) * TAU, b: 0, dir: 1, tock: 0, stopAt: 0, stopped: 0 };
		const lv = levelOf(st, e), i = lv - 1;
		if (t === 0) k.stopAt = st.tick + CLOCK.run;
		if (t < CLOCK.run) {
			if (t % CLOCK.every[i] === 0) {
				k.a += k.dir * CLOCK.turn[i];
				ring(st, art, "crypt:hand", e, CLOCK.arms[i], k.a, CLOCK.speed[i], CLOCK.dmg);
				if (lv > 1) {                                              // the second pair of hands
					k.b -= k.dir * CLOCK.turn[i] * 0.8;
					ring(st, art, "crypt:hand2", e, CLOCK.arms[i], k.b, CLOCK.speed[i], CLOCK.dmg);
				}
			}
			if (t % CLOCK.beat[i] === 30) {
				k.tock = 1 - k.tock;
				const p = art.target(st, e), [ux, uy] = art.aimFrom(e, p), side = k.tock ? 1.1 : -1.1;
				volley(st, art, "crypt:tick", e, { x: p.x - uy * side, y: p.y + HIT_DY + ux * side }, 3, 0.15, 6.6, 13);
			}
			if (t % CLOCK.hour[i] === 50) ring(st, art, "crypt:chime", e, CLOCK.hourN[i], art.rand(st) * TAU, 3, 16, { r: 0.24, life: 420 });
		}
		if (t === CLOCK.run) {                                             // it stops, and then time runs back
			k.stopped = st.tick; k.dir = -k.dir;
			for (const b of st.bullets) {
				if (b.owner !== "e") continue;
				// Back a quarter faster than it came, and home before the hands start again.
				const far = Math.sqrt(sq(b.x - e.x) + sq(b.y - e.y)), speed = Math.sqrt(sq(b.vx) + sq(b.vy)) || 1;
				const k = Math.max(CLOCK.back, far / speed * 60 / CLOCK.home);
				hold(b, CLOCK.stop, -b.vx * k, -b.vy * k);
				Object.assign(b, { home: 1, hx: e.x, hy: e.y, life: 400 });
			}
		}
	},
	hint(st) {
		const k = st.crypt.clock, left = k ? k.stopAt - st.tick : 1e9;
		if (left > 0 && left <= CLOCK.warn) return "The clock is about to stop";
		return left <= 0 && left > -CLOCK.stop - 100 ? "Its shots run backwards" : null;
	},
};

/* ── the Duelist ──────────────────────────────────────────────────────────────
 * It stalks you. A flurry of fans, odd then even: step off the line, then stand on it.
 * A circle of knives drawn round it that leave one after another, each at you. A ring of
 * knives that curves out and comes back. And the lunge, along a marked line,
 * which leaves knives hanging in its wake that fly out to both sides. THE RULE: a lunge
 * that hits nobody leaves it off balance, and it takes half as much again. Phase two:
 * three lunges in a chain, and two rings of knives that cross. */
export const DUEL = {
	warn: 48, chainWarn: 34, dash: 14, past: 2, dmg: 22, pad: 1.3, chain: [1, 3, 3],
	stagger: 100, takes: 1.5, walk: 1.7, near: 3.6,
	wakeEvery: 2, wakeHang: 26, wakeSpeed: 5, wakeDmg: 12,
	flurry: [16, 14, 12], knives: [16, 14, 16], knifeSpeed: 8, knifeTurns: 23, knifeSpin: 0.067,
	drawn: [10, 12, 14], drawHalt: 18, drawHang: 40, drawGap: 5, pulse: [76, 64, 52], pulseN: [13, 14, 15],
};

function planLunge(st, art, e, warn) {
	const b = st.crypt.bounds, p = art.target(st, e), [ux, uy] = art.aimFrom(e, p);
	const d = Math.sqrt(sq(p.x - e.x) + sq(p.y - e.y)) + DUEL.past;
	st.crypt.duel.lunge = { fromX: e.x, fromY: e.y, warnFrom: st.tick, at: st.tick + warn,
		toX: clamp(e.x + ux * d, b.x0 + DUEL.pad, b.x1 - DUEL.pad), toY: clamp(e.y + uy * d, b.y0 + DUEL.pad, b.y1 - DUEL.pad) };
}

/* Knives thrown all round that slow, stop and come back to where they were thrown. */
function boomerang(st, art, e, n, a, spin) {
	const k = 2 * DUEL.knifeSpeed / DUEL.knifeTurns;
	st.src = "crypt:knife";
	for (let i = 0; i < n; i++) {
		const dir = a + i * TAU / n;
		// Pulled back along its own line; `spin` bends the whole path.
		shot(st, art, "crypt:knife", e.x, e.y, dir, DUEL.knifeSpeed, 13,
			{ gx: -art.dcos(dir) * k, gy: -art.dsin(dir) * k, spin, turns: DUEL.knifeTurns, home: 1, hx: e.x, hy: e.y, life: 170 });
	}
}

/* A circle of knives drawn round it: they hang, then leave one by one, each at you. */
function draw(st, art, e, n) {
	const a = art.rand(st) * TAU;
	for (let i = 0; i < n; i++) shot(st, art, "crypt:drawn", e.x, e.y, a + i * TAU / n, 7, 12,
		{ halt: DUEL.drawHalt, hang: DUEL.drawHang + i * DUEL.drawGap, nx: 0, ny: 0, life: 230 });
}
/* Each drawn knife takes its aim as it leaves. */
function aimDrawn(st, art) {
	for (const b of st.bullets) {
		if (b.src !== "crypt:drawn" || !(b.hang > 0) || b.hang > 1) continue;
		const p = art.target(st, b), [ux, uy] = art.aimFrom(b, { x: p.x, y: p.y + HIT_DY });
		b.nx = ux * 7.5; b.ny = uy * 7.5;
	}
}

const duelist = {
	hp: 3200,
	cycle: [500, 560],
	act(st, art, e, t) {
		const c = st.crypt, d = c.duel ??= { lunge: null, dash: null, left: 0, missed: true, staggerUntil: 0, cd: [], fans: 0 };
		const lv = levelOf(st, e), i = lv - 1, start = lv === 1 ? 130 : 0, flurry = lv === 1 ? 250 : 270;
		if (t === start || (lv === 1 && t === 380)) { d.left = DUEL.chain[i]; d.missed = true; planLunge(st, art, e, DUEL.warn); }
		if ((t < flurry + 110 && t >= flurry) || (lv === 1 && t < 110 && t >= 20)) {
			if (t % DUEL.flurry[i] === 0) volley(st, art, "crypt:flurry", e, art.target(st, e), 5 + (d.fans++ % 2), 0.23, 7, 12);
		}
		if (t === (lv === 1 ? 0 : 200) || t === (lv === 1 ? 300 : 480)) draw(st, art, e, DUEL.drawn[i]);
		if (t % DUEL.pulse[i] === 12) ring(st, art, "crypt:pulse", e, DUEL.pulseN[i], art.rand(st) * TAU, 3.4, 12, { r: 0.2 });
		if (t === (lv === 1 ? 225 : 400)) boomerang(st, art, e, DUEL.knives[i], art.rand(st) * TAU, DUEL.knifeSpin);
		if (lv > 1 && t === 435) boomerang(st, art, e, DUEL.knives[i], art.rand(st) * TAU, -DUEL.knifeSpin);
	},
	hazards(st, art, e) {
		const c = st.crypt, d = c.duel;
		if (!d) return;
		aimDrawn(st, art);
		if (d.lunge && st.tick >= d.lunge.at) { d.dash = { ...d.lunge, start: st.tick }; d.lunge = null; }
		const s = d.dash;
		if (!s) {                                                         // between lunges it closes in
			const p = art.target(st, e), dx = p.x - e.x, dy = p.y - e.y, r = Math.sqrt(dx * dx + dy * dy);
			if (d.lunge || d.staggerUntil > st.tick || r <= DUEL.near) return;
			e.x += dx / r * DUEL.walk / 60; e.y += dy / r * DUEL.walk / 60;
			return;
		}
		const step = st.tick - s.start + 1, k = Math.min(1, step / DUEL.dash);
		const dx = s.toX - s.fromX, dy = s.toY - s.fromY, len = Math.sqrt(dx * dx + dy * dy) || 1;
		e.x = s.fromX + dx * k; e.y = s.fromY + dy * k;
		if (step % DUEL.wakeEvery === 0) for (const side of [1, -1]) {   // knives left hanging in its wake
			st.src = "crypt:wake";
			art.shoot(st, "e", e.x, e.y, 0, 0, DUEL.wakeDmg, 0.16, 260);
			hold(st.bullets[st.bullets.length - 1], DUEL.wakeHang + DUEL.dash - step,
				-dy / len * side * DUEL.wakeSpeed, dx / len * side * DUEL.wakeSpeed);
		}
		const was = st.active;
		for (const i of art.livingIdx(st)) {
			art.useHero(st, i);
			if (st.tick - (d.cd[i] ?? -1e9) <= DUEL.dash || sq(st.p.x - e.x) + sq(st.p.y + HIT_DY - e.y) >= sq(e.r + HIT_R)) continue;
			d.cd[i] = st.tick; d.missed = false;
			art.hurtPlayer(st, DUEL.dmg, "crypt:lunge");
		}
		art.useHero(st, was);
		if (k < 1) return;
		d.dash = null;
		if (--d.left > 0) planLunge(st, art, e, DUEL.chainWarn);
		else if (d.missed) d.staggerUntil = st.tick + DUEL.stagger;
	},
	takes(st) { return st.crypt.duel?.staggerUntil > st.tick ? DUEL.takes : 1; },
	onTransition(st) {
		if (st.crypt.duel) Object.assign(st.crypt.duel, { lunge: null, dash: null, left: 0, staggerUntil: 0 });
	},
	hint(st) {
		return st.crypt.duel?.staggerUntil > st.tick ? "Off balance · x1.5 damage" : "Dodge the lunge and it loses its balance";
	},
};

/* ── the Hourglass ────────────────────────────────────────────────────────────
 * Everything falls. Sand drizzles across the whole room in a loose grid, then pours in
 * thick curtains with one winding way through, and the boss throws fountains that arc up
 * and come down. THE RULE: the glass turns over. Three quarters of a second of warning,
 * the sand in the air hangs, and then all of it falls the other way. Phase two turns it a
 * quarter at a time, so the sand can come from any wall. */
export const SAND = {
	cycle: [640, 560], drizzle: [330, 270], turnAt: [580, 500], warn: 60, hang: 40,
	grid: [1.7, 1.6, 1.5], gridEvery: [32, 30, 27], speed: [3.2, 3.5, 3.8], dmg: 12,
	slot: 0.72, gap: [4, 4, 4], curtainEvery: [40, 38, 35], wander: 2, reach: 4.5,
	jet: [64, 60, 46], jetN: [5, 7, 7], pull: 0.45, aim: [70, 62, 50],
};
/* Which way sand falls: down, left, up, right. One quarter turn is (x, y) -> (-y, x). */
export const FALLS = [[0, 1], [-1, 0], [0, -1], [1, 0]];
function quarter(x, y, n) { for (; n > 0; n--) [x, y] = [-y, x]; return [x, y]; }

/* One row of sand from the wall it falls from, at each `u` along that wall. */
function row(st, art, s, us, speed) {
	const b = st.crypt.bounds, [fx, fy] = FALLS[s.g];
	const life = Math.ceil((fx ? b.x1 - b.x0 : b.y1 - b.y0) / speed * 60) + 10;
	for (const u of us) {
		const x = fx ? (fx > 0 ? b.x0 : b.x1) + fx * 0.25 : u, y = fy ? (fy > 0 ? b.y0 : b.y1) + fy * 0.25 : u;
		st.src = "crypt:sand";
		art.shootAt(st, "e", x, y, x + fx, y + fy, speed, SAND.dmg, 0.16, life);
	}
}

const hourglass = {
	hp: 3200,
	cycle: SAND.cycle,
	act(st, art, e, t) {
		const c = st.crypt, s = c.sand ??= { g: 0, to: 0, turnAt: 0, from: 0, rows: 0, way: null };
		const lv = levelOf(st, e), i = lv - 1, ph = lv > 1 ? 1 : 0, b = c.bounds;
		const across = FALLS[s.g][1] !== 0, lo = across ? b.x0 : b.y0, hi = across ? b.x1 : b.y1, mid = across ? e.x : e.y;
		if (t < SAND.drizzle[ph]) {
			s.way = null;
			if (t % SAND.gridEvery[i] === 0) {                             // the drizzle: a loose grid, every row offset
				const us = [], g = SAND.grid[i];
				for (let u = lo + 0.3 + (s.rows++ % 2 ? g / 2 : 0); u < hi - 0.2; u += g) us.push(u);
				row(st, art, s, us, SAND.speed[i]);
			}
		} else if (t < SAND.turnAt[ph] - SAND.warn && (t - SAND.drizzle[ph]) % SAND.curtainEvery[i] === 0) {
			// The curtain: solid but for a way through that winds a step or two each row,
			// and never strays out of shooting range of the boss.
			const p = art.target(st, e), slots = Math.floor((hi - lo - 0.6) / SAND.slot) + 1, w = SAND.gap[i];
			const min = Math.max(0, Math.ceil((mid - SAND.reach - lo) / SAND.slot)), max = Math.min(slots - w, Math.floor((mid + SAND.reach - lo) / SAND.slot) - w);
			const near = s.way ?? Math.round(((across ? p.x : p.y) - lo - 0.3) / SAND.slot - (w - 1) / 2);
			const step = s.way === null ? 0 : Math.floor(art.rand(st) * (2 * SAND.wander + 1)) - SAND.wander;
			s.way = clamp(near + step, min, max);
			const us = [];
			for (let k = 0; k < slots; k++) if (k < s.way || k >= s.way + w) us.push(lo + 0.3 + k * SAND.slot);
			row(st, art, s, us, SAND.speed[i]);
		}
		if (t < SAND.turnAt[ph] - 20) {
			const [fx, fy] = FALLS[s.g];
			if (t % SAND.jet[i] === 20) {                                  // the fountain: up, over and down
				const n = SAND.jetN[i], g = SAND.pull;
				for (let k = 0; k < n; k++) {
					const wide = (k - (n - 1) / 2) * 1.5, up = 5.6;
					st.src = "crypt:jet";
					art.shootAt(st, "e", e.x, e.y, e.x - fx * up - fy * wide, e.y - fy * up + fx * wide, Math.sqrt(up * up + wide * wide), 13, 0.18, 300);
					Object.assign(st.bullets[st.bullets.length - 1], { fly: 1, air: 0, turns: 40, gx: fx * g, gy: fy * g });
				}
			}
			if (t % SAND.aim[i] === 45) volley(st, art, "crypt:needles", e, art.target(st, e), lv > 1 ? 3 : 2, 0.3, 6, 13);
		}
		if (t === SAND.turnAt[ph] - SAND.warn) {                           // which way next: over, or a quarter turn
			s.to = (s.g + (lv === 1 ? 2 : art.rand(st) < 0.5 ? 1 : 3)) % 4;
			s.from = st.tick; s.turnAt = st.tick + SAND.warn;
		}
		if (t === SAND.turnAt[ph]) {
			const n = (s.to - s.g + 4) % 4;
			s.g = s.to; s.way = null;
			for (const o of st.bullets) {
				if (o.owner !== "e" || (o.src !== "crypt:sand" && o.src !== "crypt:jet")) continue;
				const [x, y] = quarter(o.vx, o.vy, n), [gx, gy] = quarter(o.gx || 0, o.gy || 0, n);
				hold(o, SAND.hang, x, y);
				Object.assign(o, { life: 420 }, o.turns ? { gx, gy } : null);
			}
		}
	},
	hint(st) {
		const s = st.crypt.sand;
		return s && s.turnAt > st.tick ? "The glass is turning" : null;
	},
};

export const CLOCKWORK = { pendulum, duelist, hourglass };
