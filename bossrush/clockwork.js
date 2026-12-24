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
import { hold, inWave, levelOf, newWave, ring, shot, volley } from "./motion.js";

const TAU = 6.283185307179586;
const sq = (v) => v * v;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

/* ── the Clockhand ────────────────────────────────────────────────────────────
 * Its hands are arms of shots that turn: walk round with them. Tick-tock volleys come
 * left of you, then right, and hour rings roll out behind. THE RULE: every seven seconds
 * the clock STOPS and time runs back, and you go IN, THEN OUT (owner, 2026-12-23: with every
 * shot weaving its own way home at once it "feels impossible to dodge"; before that it was
 * "a free damage phase"). In: the hands go back exactly the way they came (the rest fades),
 * and rings come off the walls, five of them. Most of a ring's shots wear away early on, so by the
 * time it reaches you its gaps are wide, and it sways as ONE, so they stay gaps. Out: ON THE
 * BEAT. Each ring that gets home knocks a burst straight back out while the next is still
 * coming in, so for two seconds shots go both ways at once (owner), and you back off through them. Phase two: hands both ways at once. */
export const CLOCK = {
	run: 420, warn: 60, stop: 34, cycle: 740,
	back: 1.35, backBy: 66,                             // how much faster than it came a hand goes back, and the longest it may take
	rings: [9, 11, 12], ringAt: [16, 50, 84, 118, 152], ringHang: 24, ringTicks: 96,   // off the walls: when each shows, how long it hangs, and its way home
	filler: 2, wear: 0.28,                              // shots in each gap that wear away, and how far in
	outAt: 40,                                          // this long before the first burst, it is time to back off
	weave: 0.35, sway: 5,                               // how far a ring's heading swings, and its half-swing in steps
	wind: [0, 46, 38],                                  // from phase two it ticks at you meanwhile
	burst: [12, 15, 17], burstSpeed: 5, last: 3.6,     // a ring out for each ring home, and from phase two a slower one behind the last
	arms: [4, 3, 3], every: [8, 11, 10], turn: [0.075, 0.095, 0.105], speed: [4.6, 5.4, 5.6], dmg: 12,
	beat: [48, 42, 34], hour: [110, 84, 66], hourN: [14, 14, 15],
};

/* When ring `n` gets home, counted from the stop: the beat its burst goes out on. */
export const beatAt = (n) => CLOCK.ringAt[n] + CLOCK.ringHang + CLOCK.ringTicks;

/* Send a shot home to the clock in `ticks`, swaying to the side `way` says first (0: straight). */
function rewind(st, art, b, e, hang, ticks, way) {
	const dx = e.x - b.x, dy = e.y - b.y, k = 60 / ticks / (way ? 0.96 : 1), a = way * CLOCK.weave, c = art.dcos(a), s = art.dsin(a);
	b.turns = 0;
	hold(b, hang, (dx * c - dy * s) * k, (dx * s + dy * c) * k);
	Object.assign(b, { home: 1, hx: e.x, hy: e.y, life: Math.ceil(ticks) });
	if (way) Object.assign(b, { air: 0, turns: 99, spin: -way * 2 * CLOCK.weave / CLOCK.sway, sway: CLOCK.sway, gx: 0, gy: 0 });
}

/* A short volley to one side of you, then the other. */
function tick(st, art, e, k) {
	k.tock = 1 - k.tock;
	const p = art.target(st, e), [ux, uy] = art.aimFrom(e, p), side = k.tock ? 1.1 : -1.1;
	volley(st, art, "crypt:tick", e, { x: p.x - uy * side, y: p.y + HIT_DY + ux * side }, 3, 0.15, 6.6, 13);
}

const pendulum = {
	hp: 3200,
	cycle: [CLOCK.cycle, CLOCK.cycle],
	act(st, art, e, t) {
		const c = st.crypt, k = c.clock ??= { a: art.rand(st) * TAU, b: 0, dir: 1, tock: 0, stopAt: 0, stopped: 0, burstAt: 0 };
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
			if (t % CLOCK.beat[i] === 30) tick(st, art, e, k);
			if (t % CLOCK.hour[i] === 50) ring(st, art, "crypt:chime", e, CLOCK.hourN[i], art.rand(st) * TAU, 3, 16, { r: 0.24, life: 420 });
		}
		if (t === CLOCK.run) {                                             // it stops, and then time runs back
			k.stopped = st.tick; k.dir = -k.dir; k.burstAt = st.tick + beatAt(0);
			for (const b of st.bullets) {
				if (b.owner !== "e") continue;
				if (!b.src.startsWith("crypt:hand")) { hold(b, CLOCK.stop, 0, 0); b.life = 1; continue; }   // it fades where it hangs
				const far = Math.sqrt(sq(b.x - e.x) + sq(b.y - e.y)), speed = Math.sqrt(b.vx * b.vx + b.vy * b.vy) * CLOCK.back;
				rewind(st, art, b, e, CLOCK.stop, Math.max(10, Math.min(CLOCK.backBy, far / speed * 60)), 0);
			}
		}
		const w = t - CLOCK.run, nth = CLOCK.ringAt.indexOf(w);
		if (nth >= 0) {                                                    // and rings off the walls, each swaying as one
			const every = CLOCK.filler + 1, n = CLOCK.rings[i] * every, from = art.rand(st) * TAU, z = c.bounds, wave = newWave(st);
			for (let j = 0; j < n; j++) {
				const a = from + j * TAU / n, ux = art.dcos(a), uy = art.dsin(a);
				const far = Math.min(ux ? ((ux > 0 ? z.x1 : z.x0) - e.x) / ux : 1e9, uy ? ((uy > 0 ? z.y1 : z.y0) - e.y) / uy : 1e9) - 0.4;
				const lasts = j % every === 0;
				shot(st, art, lasts ? "crypt:rewind" : "crypt:worn", e.x + ux * far, e.y + uy * far, a, 1, CLOCK.dmg, lasts ? {} : { r: 0.13 });
				rewind(st, art, st.bullets[st.bullets.length - 1], e, CLOCK.ringHang, CLOCK.ringTicks, nth % 2 ? 1 : -1);
				if (!lasts) st.bullets[st.bullets.length - 1].life = Math.round(CLOCK.ringTicks * CLOCK.wear);
				inWave(st, wave);
			}
		}
		if (CLOCK.wind[i] && w > CLOCK.stop && w < beatAt(CLOCK.ringAt.length - 1) && (w - CLOCK.stop) % CLOCK.wind[i] === 0) tick(st, art, e, k);
		const beat = CLOCK.ringAt.findIndex((_, n) => beatAt(n) === w);
		if (beat >= 0) {                                                   // a ring is home: out it comes again
			ring(st, art, "crypt:burst", e, CLOCK.burst[i], art.rand(st) * TAU, CLOCK.burstSpeed, 14, { r: 0.18 });
			if (beat === CLOCK.ringAt.length - 1 && lv > 1) ring(st, art, "crypt:burst", e, CLOCK.burst[i], art.rand(st) * TAU, CLOCK.last, 14, { r: 0.18 });
			if (beat < CLOCK.ringAt.length - 1) k.burstAt = st.tick + beatAt(beat + 1) - beatAt(beat);
		}
	},
	hint(st) {
		const k = st.crypt.clock, left = k ? k.stopAt - st.tick : 1e9;
		if (left > 0 && left <= CLOCK.warn) return "The clock is about to stop";
		if (left > 0 || k.burstAt <= st.tick) return null;
		return st.tick - k.stopped < beatAt(0) - CLOCK.outAt ? "Get in close" : "Back away from the clock";
	},
};

/* ── the Duelist ──────────────────────────────────────────────────────────────
 * It stalks you. A flurry of fans, odd then even: step off the line, then stand on it.
 * A circle of knives drawn round it that leave one after another, each at you. A ring of
 * knives that curves out and comes back. And the lunge, along a marked line,
 * which throws knives square off both sides as it passes, from every notch on that line,
 * leaves more hanging between them that cross behind it, and lands in a ring of knives
 * (owner, 2026-12-23: the dash was "too easy to avoid"). THE RULE: a lunge
 * that hits nobody leaves it off balance, and it takes half as much again. Phase two:
 * three lunges in a chain, and two rings of knives that cross. */
export const DUEL = {
	warn: 48, chainWarn: 34, dash: 14, past: 2, dmg: 22, pad: 1.3, chain: [1, 3, 3],
	stagger: 100, takes: 1.5, walk: 1.7, near: 3.6,
	notch: 1.25, sideSpeed: 6.4, wakeHang: 20, wakeSpeed: 5, wakeLean: 0.3, wakeDmg: 12, land: [10, 12, 14],
	flurry: [16, 14, 12], knives: [16, 14, 16], knifeSpeed: 8, knifeTurns: 23, knifeSpin: 0.067,
	drawn: [10, 12, 14], drawHalt: 18, drawHang: 40, drawGap: 5, pulse: [76, 64, 52], pulseN: [13, 14, 15],
};

/* How far along a lunge its notches are: a knife goes out each side of every one. The
 * drawing marks them on the warned line, so you can see where to stand. */
export function notches(l) {
	const len = Math.sqrt(sq(l.toX - l.fromX) + sq(l.toY - l.fromY)), at = [];
	for (let d = DUEL.notch / 2; d < len; d += DUEL.notch) at.push(d);
	return at;
}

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
		const ux = dx / len, uy = dy / len, lean = levelOf(st, e) > 1 ? [DUEL.wakeLean, -DUEL.wakeLean] : [DUEL.wakeLean];
		for (const at of notches(s)) for (const side of [1, -1]) {
			const passed = (d) => d <= len * k && d > len * (step - 1) / DUEL.dash;
			const nx = -uy * side, ny = ux * side;
			if (passed(at)) {
				st.src = "crypt:side";
				const x = s.fromX + ux * at + nx * 0.4, y = s.fromY + uy * at + ny * 0.4;
				art.shootAt(st, "e", x, y, x + nx, y + ny, DUEL.sideSpeed, DUEL.wakeDmg, 0.16, 220);
			}
			const mid = at + DUEL.notch / 2;                               // between two notches: knives that wait, then cross
			if (passed(mid)) for (const q of lean) {
				const c1 = art.dcos(q), s1 = art.dsin(q);
				st.src = "crypt:wake";
				art.shoot(st, "e", s.fromX + ux * mid, s.fromY + uy * mid, 0, 0, DUEL.wakeDmg, 0.16, 260);
				hold(st.bullets[st.bullets.length - 1], DUEL.wakeHang + DUEL.dash - step,
					(nx * c1 - ny * s1) * DUEL.wakeSpeed, (nx * s1 + ny * c1) * DUEL.wakeSpeed);
			}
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
		ring(st, art, "crypt:side", e, DUEL.land[levelOf(st, e) - 1], art.rand(st) * TAU, 4.4, DUEL.wakeDmg);   // it lands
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
 * Everything falls, and nothing falls straight: NO COLUMN IS EVER SAFE (owner, 2026-12-23:
 * its curtain used to leave a way through that you could simply stand in). Sand rains in
 * rows that lean left and right by turns, so two slants weave across the room. Then it
 * pours from spouts that run back and forth along the wall, each laying a slanting string
 * of sand to slip through. All the while clods drop on the column you are in and burst at
 * your height, and the boss throws fountains that arc up and come down. THE RULE: the
 * glass turns over. A second of warning, the sand in the air hangs, and then all of it
 * falls the other way. Phase two turns it a quarter at a time, so from any wall. */
export const SAND = {
	cycle: [640, 560], rain: [330, 270], turnAt: [580, 500], warn: 60, hang: 40,
	grid: [1.8, 1.7, 1.6], gridEvery: [34, 32, 29], speed: [3.2, 3.5, 3.8], dmg: 12, lean: 0.38,
	spouts: [2, 3, 3], grainEvery: [15, 14, 12], run: [4.2, 4.6, 5],      // the spouts' own speed along the wall
	clodEvery: [100, 88, 70], clodN: [1, 2, 3], clodSpeed: 4.6, clodDmg: 22, burst: [7, 8, 8],
	jet: [64, 60, 46], jetN: [5, 7, 7], pull: 0.45, aim: [70, 62, 50],
};
/* Which way sand falls: down, left, up, right. One quarter turn is (x, y) -> (-y, x). */
export const FALLS = [[0, 1], [-1, 0], [0, -1], [1, 0]];
function quarter(x, y, n) { for (; n > 0; n--) [x, y] = [-y, x]; return [x, y]; }

/* One grain from the wall the sand falls from, at `u` along it, leaning `lean` sideways. */
function grain(st, art, s, u, lean, speed, src = "crypt:sand", r = 0.16, dmg = SAND.dmg) {
	const b = st.crypt.bounds, [fx, fy] = FALLS[s.g];
	const x = fx ? (fx > 0 ? b.x0 : b.x1) + fx * 0.25 : u, y = fy ? (fy > 0 ? b.y0 : b.y1) + fy * 0.25 : u;
	const life = Math.ceil((fx ? b.x1 - b.x0 : b.y1 - b.y0) * (1 + Math.abs(lean)) / speed * 60) + 10;
	st.src = src;
	art.shootAt(st, "e", x, y, x + fx + (fy ? lean : 0), y + fy + (fx ? lean : 0), speed, dmg, r, life);
	return st.bullets[st.bullets.length - 1];
}

const hourglass = {
	hp: 3200,
	cycle: SAND.cycle,
	act(st, art, e, t) {
		const c = st.crypt, s = c.sand ??= { g: 0, to: 0, turnAt: 0, from: 0, rows: 0, pour: 0 };
		const lv = levelOf(st, e), i = lv - 1, ph = lv > 1 ? 1 : 0, b = c.bounds;
		const across = FALLS[s.g][1] !== 0, lo = (across ? b.x0 : b.y0) + 0.3, hi = (across ? b.x1 : b.y1) - 0.3;
		const pouring = t < SAND.turnAt[ph] - SAND.warn;
		if (t < SAND.rain[ph]) {
			if (t % SAND.gridEvery[i] === 0) {                             // the rain: every other row leans the other way
				const g = SAND.grid[i], lean = s.rows++ % 2 ? SAND.lean : -SAND.lean;
				for (let u = lo + art.rand(st) * g; u < hi; u += g) grain(st, art, s, u, lean, SAND.speed[i]);
			}
			s.pour = 0;
		} else if (pouring && (t - SAND.rain[ph]) % SAND.grainEvery[i] === 0) {
			// The spouts, evenly spread and all running the same way, there and back again.
			const wide = hi - lo, n = SAND.spouts[i];
			if (!s.pour) s.pour = 1 + art.rand(st) * 2 * wide;
			s.pour += SAND.run[i] * SAND.grainEvery[i] / 60;
			for (let k = 0; k < n; k++) {
				const q = (s.pour + k * 2 * wide / n) % (2 * wide);
				grain(st, art, s, q < wide ? lo + q : hi - (q - wide), 0, SAND.speed[i] + 0.4);
			}
		}
		if (pouring && t % SAND.clodEvery[i] === 40) {                     // clods, on your column first, then beside it
			const p = art.target(st, e), [fx, fy] = FALLS[s.g], n = SAND.clodN[i];
			const depth = fx ? (fx > 0 ? p.x - b.x0 : b.x1 - p.x) : fy > 0 ? p.y - b.y0 : b.y1 - p.y;
			for (let k = 0; k < n; k++) {
				const u = clamp((across ? p.x : p.y) + [0, 3.2, -3.2][k], lo, hi);
				grain(st, art, s, u, 0, SAND.clodSpeed, "crypt:clod", 0.32, SAND.clodDmg).burstIn = Math.max(20, Math.round((depth - 0.25) / SAND.clodSpeed * 60));
			}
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
			s.g = s.to;
			for (const o of st.bullets) {
				if (o.owner !== "e" || !["crypt:sand", "crypt:jet", "crypt:clod"].includes(o.src)) continue;
				const [x, y] = quarter(o.vx, o.vy, n), [gx, gy] = quarter(o.gx || 0, o.gy || 0, n);
				hold(o, SAND.hang, x, y);
				Object.assign(o, { life: 420 }, o.turns ? { gx, gy } : null);
			}
		}
	},
	hazards(st, art, e) {                                               // a clod bursts when its time is up
		const n = SAND.burst[levelOf(st, e) - 1];
		for (const o of st.bullets.filter((o) => o.src === "crypt:clod" && !(o.hang > 0))) {
			if (--o.burstIn > 0) continue;
			o.life = 0;
			ring(st, art, "crypt:grit", o, n, art.rand(st) * TAU, 3.2, SAND.dmg, { r: 0.16, life: 130 });
		}
	},
	hint(st) {
		const s = st.crypt.sand;
		return s && s.turnAt > st.tick ? "The glass is turning" : null;
	},
};

export const CLOCKWORK = { pendulum, duelist, hourglass };
