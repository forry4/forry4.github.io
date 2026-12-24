/* HOW THE TRIOS' SHOTS MOVE (2026-12-22): curves, gravity, shots that hang in the air
 * and shots that come home. The Clockwork and Eclipse Trios are bullet hell, and a
 * straight shot at one speed only makes so many patterns.
 *
 * A moving shot (`fly`) is FLAT: every field is a number on the shot itself, because
 * co-op's prediction copies shots one level deep (prediction.js).
 *   air                  ticks flown so far
 *   spin, gx, gy, turns  every STEP ticks, `turns` times: turn by `spin`, add (gx, gy)
 *   sway                 with `spin`: turn the other way every `sway` steps, so it weaves
 *   halt, hang, nx, ny   after `halt` ticks stop, hang for `hang`, leave at (nx, ny)
 *   home, hx, hy         vanish on getting back to (hx, hy)
 * FILMS STAY SMALL because a film stores nothing for a number that keeps moving as it
 * did: a path bends every STEP ticks, not every tick, and `air` only counts up (a counter
 * that wrapped each step cost more than the shots themselves). A run's film may be 4 MB. Lockstep rules: sines come in as `art.dsin`/`art.dcos`. */
export const STEP = 6;
const TAU = 6.283185307179586;

/* One tick of a moving shot. True while it hangs: it does not move or age, but it still
 * hits. `travel` is under 1 in a Paladin's slowing field, which slows all of this too. */
export function steer(b, travel, dsin, dcos) {
	if (b.halt > 0) {
		if ((b.halt -= travel) <= 0) { b.halt = 0; b.vx = 0; b.vy = 0; }
	} else if (b.hang > 0 && (b.hang -= travel) <= 0) {
		b.hang = 0; b.vx = b.nx; b.vy = b.ny;
	}
	if (b.hang > 0 && !(b.halt > 0)) return true;
	if (!b.turns) return false;
	const steps = Math.floor(b.air / STEP);
	b.air += travel;
	if (steps < b.turns && Math.floor(b.air / STEP) > steps) {
		const spin = b.sway && Math.floor(steps / b.sway) % 2 ? -b.spin : b.spin;
		const c = spin ? dcos(spin) : 1, s = spin ? dsin(spin) : 0, { vx, vy } = b;
		b.vx = vx * c - vy * s + (b.gx || 0);
		b.vy = vx * s + vy * c + (b.gy || 0);
	}
	return false;
}

/* Has a shot on its way home arrived? Only while it moves toward home: it starts there. */
export function isHome(b) {
	const dx = b.hx - b.x, dy = b.hy - b.y;
	return b.home === 1 && dx * dx + dy * dy < 0.36 && dx * b.vx + dy * b.vy > 0;
}

/* Stop a shot where it is for `ticks`, then send it on at (nx, ny). */
export function hold(b, ticks, nx, ny) {
	Object.assign(b, { fly: 1, hang: ticks, nx, ny, vx: 0, vy: 0 });
	delete b.halt;
	if (b.turns) { b.turns = Math.max(0, b.turns - Math.floor(b.air / STEP)); b.air = 0; }   // what is left of its path
}

/* Give the shot just fired a motion. */
function set(st, motion) {
	if (motion) Object.assign(st.bullets[st.bullets.length - 1], { fly: 1 }, motion.turns ? { air: 0 } : null, motion);
}

export function shot(st, art, src, x, y, a, speed, dmg, { r = 0.16, life = 300, ...motion } = {}) {
	st.src = src;
	art.shoot(st, "e", x, y, a, speed, dmg, r, life);
	set(st, Object.keys(motion).length ? motion : null);
}

/* A new ring's number, and the shot just fired made part of it. */
export const newWave = (st) => (st.crypt.waves = (st.crypt.waves || 0) + 1);
export function inWave(st, wave) { st.bullets[st.bullets.length - 1].wave = wave; }

/* `n` shots evenly round a circle, from `a`. They share a `wave`: see `sameWave`. */
export function ring(st, art, src, o, n, a, speed, dmg, opts) {
	const wave = newWave(st);
	for (let i = 0; i < n; i++) {
		shot(st, art, src, o.x, o.y, a + i * TAU / n, speed, dmg, opts);
		inWave(st, wave);
	}
}

/* A RING HURTS YOU ONCE AS IT GOES PAST (owner, 2026-12-23: every character has a fair
 * fight). All of its shots start at one point, so a boss that fired one while standing on
 * you landed the whole ring in a tick: three health bars from the Duelist's landing. True
 * when hero `p` was just hit by this shot's ring, and the shot passes through. */
const WAVE_TICKS = 15;
export function sameWave(p, b, tick) {
	if (!b.wave) return false;
	p.waves = (p.waves || []).filter((w) => tick - w[1] < WAVE_TICKS);   // [ring, when]: several can cross at once
	if (p.waves.some((w) => w[0] === b.wave)) return true;
	p.waves.push([b.wave, tick]);
	return false;
}

/* `n` shots spread round the line from `o` to `p`. An even fan leaves that line open. */
export function volley(st, art, src, o, p, n, spread, speed, dmg, r = 0.16) {
	st.src = src;
	const [ux, uy] = art.aimFrom(o, p);
	for (let i = 0; i < n; i++) {
		const a = (i - (n - 1) / 2) * spread, c = art.dcos(a), s = art.dsin(a);
		art.shootAt(st, "e", o.x, o.y, o.x + ux * c - uy * s, o.y + ux * s + uy * c, speed, dmg, r, 260);
	}
}

/* 1 in phase one, 2 in phase two, 3 enraged: the last fifth of its health. */
export const RAGE = 0.2;
export const levelOf = (st, e) => (!st.crypt.phase2 ? 1 : e.hp <= e.maxHp * RAGE ? 3 : 2);
