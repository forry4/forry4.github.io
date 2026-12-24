import assert from "node:assert/strict";
import test from "node:test";
import { CHARACTERS } from "../../../bossrush/loadouts.js";
import { TPS, createSim, fingerprint, step } from "../../../bossrush/sim.js";
import { FightPrediction } from "../../../bossrush/prediction.js";
import { Lockstep } from "../../../bossrush/lockstep.js";
import { CLOCK, beatAt, DUEL, FALLS, SAND } from "../../../bossrush/clockwork.js";
import { GLASS, STONES, SUN, images, moonsOf } from "../../../bossrush/eclipse.js";
import { ring } from "../../../bossrush/motion.js";

// THE CLOCKWORK AND ECLIPSE TRIOS (redesigned 2026-12-22): bullet hell first. Every boss
// can always be hurt, keeps the room full of shots, and has one light rule of its own.
const KINDS = ["pendulum", "duelist", "hourglass", "eclipse", "mirror", "collector"];
const MATH = { dsin: Math.sin, dcos: Math.cos };
const border = "#".repeat(24);

function fight(kind, { dmg = 0, cls = "ranger", at = { x: 6, y: 8.5 }, partner = null } = {}) {
	const st = createSim({ id: kind, boss_kind: kind, seed: "trios", width: 24, height: 17,
		tiles: [border, ...Array(15).fill("#" + ".".repeat(22) + "#"), border], rooms: [{ kind: "boss", x0: 1, x1: 23 }], start: at,
		enemies: { boss: { type: "boss", room: 0, x: 11.5, y: 8.5 } }, drops: {}, pickups: [], objectives: [], scale: { dmg } },
	CHARACTERS[cls].gear, { classId: cls }, partner);
	const boss = st.enemies[0];
	step(st, {});
	while (st.tick <= boss.startsAt + 1) step(st, {});         // the seal, and the first beat of its schedule
	return { st, boss };
}
const hold = (st, ticks, input = () => ({})) => { for (let i = 0; i < ticks && st.status === "play"; i++) step(st, input()); };
const until = (st, done, limit = 1500) => { for (let i = 0; i < limit; i++) { if (done()) return; step(st, {}); } assert.fail("never happened"); };
const toAge = (st, age) => until(st, () => st.crypt.age === age);
const shot = (st, x, y, tx, ty, dmg = 50) => {
	const dx = tx - x, dy = ty - y, d = Math.sqrt(dx * dx + dy * dy);
	st.bullets.push({ owner: "p", x, y, vx: dx / d * 20, vy: dy / d * 20, dmg, r: 0.15, life: 60, pierce: 0, hit: [] });
};
const foes = (st, src) => st.bullets.filter((b) => b.owner === "e" && (!src || b.src === src));
const phaseTwo = (kind) => {
	const f = fight(kind);
	f.boss.hp = f.boss.maxHp / 2;
	until(f.st, () => f.st.crypt.phase2);
	return f;
};

test("every new boss runs the same twice, and reaches its second phase", () => {
	for (const kind of KINDS) {
		const run = () => {
			const { st, boss } = fight(kind);
			hold(st, TPS * 20, () => ({ fire: true, ax: boss.x - st.p.x, ay: boss.y - st.p.y, my: st.tick % 80 < 40 ? 0.6 : -0.6 }));
			return fingerprint(st);
		};
		assert.equal(run(), run(), `${kind} is deterministic`);
		assert.equal(phaseTwo(kind).boss.phase, 2, `${kind} reaches phase two`);
	}
});

test("it is bullet hell: the room is seldom empty, and each level is thicker than the last", () => {
	for (const kind of KINDS) {
		const perTick = ({ st, boss }, hp) => {
			let sum = 0, thin = 0;
			hold(st, 120);
			for (let i = 0; i < 1200; i++) {
				boss.hp = boss.maxHp * hp;
				step(st, {});
				sum += foes(st).length;
				if (foes(st).length < 10) thin++;
			}
			assert(thin < 1200 * 0.12, `${kind}: under ten shots for ${thin} of 1200 ticks`);
			return sum / 1200;
		};
		const one = perTick(fight(kind), 1), two = perTick(phaseTwo(kind), 0.5), rage = perTick(phaseTwo(kind), 0.15);
		assert(one > 35, `${kind}: ${one.toFixed(0)} shots on average`);
		assert(two > one * 0.85 && rage > two, `${kind}: ${one.toFixed(0)}, ${two.toFixed(0)}, ${rage.toFixed(0)}`);
	}
});

test("every boss can be hurt at any moment of its cycle", () => {
	for (const kind of KINDS) for (const make of [fight, phaseTwo]) {
		const { st, boss } = make(kind);
		for (let i = 0; i < 14; i++) {
			hold(st, 47);
			boss.hp = boss.maxHp * (st.crypt.phase2 ? 0.45 : 0.9);
			const before = boss.hp;
			shot(st, boss.x - 1, boss.y, boss.x, boss.y, 10);
			hold(st, 4);
			assert(before - boss.hp >= 10, `${kind} took a shot at ${st.crypt.age}`);
		}
	}
});

test("the Clockhand's rewind: rings come in and thin out early, and each one home knocks a burst out", () => {
	const { st, boss } = fight("pendulum"), dist = (b) => Math.hypot(b.x - boss.x, b.y - boss.y);
	const inward = (b) => b.vx * (boss.x - b.x) + b.vy * (boss.y - b.y) > 0;
	toAge(st, CLOCK.run - 1);
	step(st, {});
	const air = foes(st), was = air.map((b) => [b.x, b.y]), hands = air.filter((b) => b.src === "crypt:hand");
	assert(hands.length > 20 && air.length > hands.length);
	hold(st, CLOCK.stop - 5);
	assert(air.every((b, i) => b.x === was[i][0] && b.y === was[i][1]), "everything in the air hangs");
	hold(st, 8);
	const left = air.filter((b) => st.bullets.includes(b));
	assert(left.length > 10 && left.every((b) => b.src === "crypt:hand" && inward(b)), "the hands run back and the rest fades");

	const at = (w) => toAge(st, CLOCK.run + w), n = CLOCK.rings[0], beats = CLOCK.ringAt.map((_, i) => beatAt(i));
	at(CLOCK.ringAt[1]);
	const ring2 = st.bullets.filter((b) => b.hang > 0 && b.src === "crypt:rewind"), worn = st.bullets.filter((b) => b.hang > 0 && b.src === "crypt:worn");
	assert.deepEqual([ring2.length, worn.length], [n, n * CLOCK.filler], "a ring is mostly filler at the wall");
	const out = ring2.map(dist);
	at(CLOCK.ringAt[1] + CLOCK.ringHang + Math.ceil(CLOCK.ringTicks * CLOCK.wear) + 2);
	assert(!worn.some((b) => st.bullets.includes(b)), "which wears away");
	const kept = ring2.filter((b) => st.bullets.includes(b));
	assert(kept.length >= n - 1 && ring2.every((b, i) => !kept.includes(b) || dist(b) > out[i] * 0.6), "while the ring is still well out");

	for (const [i, beat] of beats.entries()) {
		at(beat - 1);
		const old = new Set(st.bullets);
		step(st, {});
		assert.equal(st.bullets.filter((b) => !old.has(b) && b.src === "crypt:burst").length, CLOCK.burst[0], `beat ${i + 1}: a burst goes out`);
		if (i && i < beats.length - 1) {
			assert(foes(st, "crypt:burst").some((b) => dist(b) > 2 && !inward(b)) && foes(st, "crypt:rewind").some((b) => dist(b) > 2 && inward(b)), "shots go in and out at once");
		}
	}
	assert.equal(foes(st, "crypt:rewind").length, 0, "the last ring is home");
	assert(CLOCK.run + beats.at(-1) < CLOCK.cycle);
});

test("a Duelist lunge that misses leaves it off balance; one that hits does not", () => {
	for (const dodge of [false, true]) {
		const { st, boss } = fight("duelist", { dmg: 0.01 });
		const d = () => st.crypt.duel;
		until(st, () => d().lunge);
		const l = d().lunge, nx = -(l.toY - l.fromY), ny = l.toX - l.fromX, n = Math.hypot(nx, ny);
		if (dodge) Object.assign(st.p, { x: l.fromX + nx / n * 4, y: l.fromY + ny / n * 4 });
		hold(st, DUEL.warn + 4);
		assert(foes(st, "crypt:wake").some((b) => b.hang > 0), "knives hang in its wake");
		const sides = foes(st, "crypt:side"), lx = l.toX - l.fromX, ly = l.toY - l.fromY;
		assert(sides.length >= 2 && sides.every((b) => Math.abs(b.vx * lx + b.vy * ly) < 1e-6), "and more fly square off its line while it dashes");
		hold(st, DUEL.dash);
		assert.equal(d().staggerUntil > st.tick, dodge);
		const before = boss.hp;
		shot(st, boss.x - 1, boss.y, boss.x, boss.y, 40);
		hold(st, 3);
		assert.equal(before - boss.hp, dodge ? 40 * DUEL.takes : 40);
	}
});

test("the Duelist's drawn knives leave one at a time, each at you", () => {
	const { st } = fight("duelist", { at: { x: 4, y: 4 } });
	until(st, () => foes(st, "crypt:drawn").some((b) => b.hang > 0 && b.halt === 0));
	const knives = foes(st, "crypt:drawn");
	assert.equal(knives.length, DUEL.drawn[0]);
	until(st, () => knives[0].hang === 0 && knives[0].vx !== 0);
	assert(knives[1].hang > 0, "the next still waits");
	const dx = st.p.x - knives[0].x, dy = st.p.y + 0.1 - knives[0].y;
	assert(Math.abs(dx * knives[0].vy - dy * knives[0].vx) < 0.05 * Math.hypot(dx, dy) * 7.5 && dx * knives[0].vx + dy * knives[0].vy > 0);
});

test("no column is safe from the Hourglass: standing still is hit in the rain and in the pour", () => {
	for (const half of [0, 1]) for (const make of [fight, phaseTwo]) {
		for (let x = 3; x <= 21; x += 1.5) {
			const { st } = make("hourglass", { dmg: 1 }), two = st.crypt.phase2 ? 1 : 0;
			const spent = [0, 0];
			for (let i = 0; i < 3 * SAND.cycle[two]; i++) {
				st.p.x = x; st.p.y = 12.5; st.p.hp = st.stats.maxHp;
				step(st, {});
				spent[st.crypt.age < SAND.rain[two] ? 0 : 1] += st.events.filter((v) => v.type === "damage").length;
			}
			assert(spent[half] >= 3, `x ${x}, ${half ? "pour" : "rain"}, phase ${two + 1}: ${spent[half]} hits`);
		}
	}
});

test("a clod bursts at the height it was dropped at, and the glass turns all the sand", () => {
	for (const make of [fight, phaseTwo]) {
		const { st } = make("hourglass"), two = st.crypt.phase2 ? 1 : 0;
		until(st, () => foes(st, "crypt:clod").length > 0);
		const { x, y } = st.p, us = foes(st, "crypt:clod").map((o) => o.x);
		assert(Math.abs(us[0] - x) < 0.01, "on the hero's column");
		st.p.x = x < 6.5 ? x + 1.6 : x - 1.6;                         // step out from under it
		const [big] = foes(st, "crypt:clod");
		until(st, () => foes(st, "crypt:grit").length > 0);
		assert(big.dmg > 1.5 * foes(st, "crypt:grit")[0].dmg, "the clod hits harder than what it throws out");
		assert(foes(st, "crypt:grit").every((o) => Math.abs(o.y - y) < 0.6 && us.some((u) => Math.abs(o.x - u) < 0.6)));
		for (let cycle = 0; cycle < 3; cycle++) {
			until(st, () => st.crypt.age === SAND.turnAt[two] - 1);
			const from = st.crypt.sand.g, to = st.crypt.sand.to;
			assert.equal((to - from + 4) % 2, two, "over in phase one, a quarter turn in phase two");
			hold(st, SAND.hang + 3);
			const [fx, fy] = FALLS[to], sand = foes(st, "crypt:sand").filter((o) => !(o.hang > 0));
			assert(sand.length > 20 && sand.every((o) => o.vx * fx + o.vy * fy > 1), "all of it falls the new way");
		}
	}
});

test("the Eclipse's flare is a wall everywhere but in a moon's shadow", () => {
	for (const make of [fight, phaseTwo]) {
		const { st, boss } = make("eclipse");
		const spent = (shelter) => {
			toAge(st, SUN.flareAt - 1);
			let hits = 0;
			for (let i = 0; i < SUN.flares[0] * SUN.flareEvery + 30; i++) {
				const L = st.crypt.sun, a = moonsOf(MATH, boss, L)[0].a + (shelter ? 0 : Math.PI / 2);
				Object.assign(st.p, { x: boss.x + 5.5 * Math.cos(a), y: boss.y + 5.5 * Math.sin(a), hp: 100 });
				st.scale.dmg = 0.01;
				step(st, {});
				if (st.lastHit?.tick === st.tick && st.lastHit.src === "crypt:flare") hits++;
			}
			return hits;
		};
		assert.equal(spent(true), 0, "nothing reaches the shadow");
		assert(spent(false) >= 5, "and out of it, it hits again and again");
	}
});

test("the Mirror: a false image takes nothing and throws a shard back, and fires everything the real one does", () => {
	for (const [make, count] of [[fight, 2], [phaseTwo, 4]]) {
		const { st, boss } = make("mirror");
		hold(st, 5);
		const m = st.crypt.mirror, all = images(m);
		assert.equal(all.length, count);
		assert(all[0].x === boss.x && all[0].y === boss.y, "the real one is first");
		const before = boss.hp;
		shot(st, all[1].x - 1, all[1].y, all[1].x, all[1].y);
		hold(st, 3);
		assert.equal(boss.hp, before);
		assert(!st.bullets.some((o) => o.owner === "p"), "it stops the shot");
		assert.equal(st.damageNumbers.at(-1).amount, 0);
		const back = foes(st, "crypt:answer"), answers = GLASS.answer[count === 2 ? 0 : 1];
		assert.equal(back.length, answers);
		assert(back.every((o) => o.vx * (st.p.x - all[1].x) + o.vy * (st.p.y - all[1].y) > 0), "back at whoever fired");
		shot(st, all[1].x - 1, all[1].y, all[1].x, all[1].y);
		hold(st, 3);
		assert.equal(foes(st, "crypt:answer").length, answers, "but not for every shot");
		until(st, () => foes(st, "crypt:needles").length > 0);
		assert.equal(foes(st, "crypt:needles").length, count * GLASS.fan[count === 2 ? 0 : 1]);
		const places = new Set();
		for (let i = 0; i < 12; i++) {
			toAge(st, GLASS.breakAt - 1); boss.burnUntil = st.tick + 500; boss.flash = 4;
			step(st, {}); assert(st.tick - m.broke <= 1, "it shattered on this tick"); places.add(m.real);
			assert(!(boss.burnUntil > st.tick) && !boss.flash, "no fire or flash follows the real one");
		}
		assert.equal(places.size, count, "after a shatter it may be any of them");
	}
});

test("a ring hurts you once as it goes past, even one fired from on top of you", () => {
	const { st, boss } = fight("duelist", { dmg: 1 });
	hold(st, 2);
	const art = { ...MATH, shoot: (s, owner, x, y, a, speed, dmg, r, life) => s.bullets.push({ owner, x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, dmg, r, life, src: s.src, hit: [] }) };
	const hits = (rings) => {
		st.bullets = []; st.p.hp = st.stats.maxHp; let n = 0;
		for (let i = 0; i < rings; i++) ring(st, art, "crypt:test", { x: st.p.x, y: st.p.y }, 16, i * 0.1, 4, 10);
		for (let i = 0; i < 12; i++) { step(st, {}); n += st.events.filter((o) => o.type === "damage" && st.lastHit.src === "crypt:test").length; st.p.hp = st.stats.maxHp; }
		return n;
	};
	assert(boss.active);
	assert.equal(hits(1), 1);
	assert.equal(hits(2), 2, "two rings are two hits");
});

test("the Collector: a broken stone stops its attack for a while, and the boss takes what it took", () => {
	const { st, boss } = fight("collector", { at: { x: 2, y: 2 } });
	hold(st, 2);
	const [ruby] = st.crypt.coll.stones, before = boss.hp;
	while (ruby.hp > 0) {
		const ux = (ruby.x - boss.x) / STONES.ring, uy = (ruby.y - boss.y) / STONES.ring;
		shot(st, ruby.x + ux * 0.7, ruby.y + uy * 0.7, ruby.x, ruby.y, 60);
		hold(st, 2);
	}
	assert.equal(before - boss.hp, STONES.hp);
	until(st, () => !foes(st, "crypt:ruby").length);
	let fired = 0;
	while (ruby.hp <= 0) { step(st, {}); fired += foes(st, "crypt:ruby").length; }
	assert.equal(fired, 0, "no volleys while it is broken");
	hold(st, STONES.ruby[0] + 5);
	assert(foes(st, "crypt:ruby").length, "and they start again");
});

test("a predicted co-op fight never moves the confirmed one's curving and hanging shots", () => {
	for (const kind of KINDS) {
		const partner = { gear: CHARACTERS.ninja.gear, classId: "ninja" };
		const { st } = fight(kind, { partner });
		hold(st, 330);
		const before = JSON.stringify(st.bullets), prediction = new FightPrediction(new Lockstep({ seat: 0 }));
		for (let i = 1; i < 12; i++) prediction.view(st, i);
		assert.equal(JSON.stringify(st.bullets), before, kind);
	}
});

test("every boss, stone and moon has its sprite file", async () => {
	const { bossArtUrl, SPRITE_FILES } = await import("../../../bossrush/bossSprites.js");
	const { existsSync } = await import("node:fs");
	const missing = SPRITE_FILES.filter((name) => !existsSync(new URL(`../../public/art/bossrush/${name}.png`, import.meta.url)));
	assert.deepEqual(missing, []);
	for (const arena of ["pendulum-hall", "dueling-floor", "sand-vault", "umbral-court", "glass-hall", "reliquary"]) assert.ok(bossArtUrl(arena), arena);
});
