/* HALCYON'S ART (halcyon/art.js): the slot list covers everything the game draws,
 * the manifest is held to the files on disk, frames are picked right, and a key
 * with no picture leaves the shape in place. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { SLOTS, MANIFEST, sheetOf, frameOf, override, drawSprite, drawTile, checkManifest, sprite, artPx } from "../../../halcyon/art.js";
import { ENEMY, BOSS_HP, CLASS_INFO, TPS } from "../../../halcyon/sim.js";
import { PALETTES, drawEnemyBody, drawPlayer, drawMap, drawShots, decorations, deepWall } from "../../../halcyon/render.js";
import { paletteFor, MASTER, isPlayerHue, isHotDanger } from "../../../halcyon/art.js";
import { enemyPose, hostileShot } from "../../../halcyon/effects.js";
import { createSceneMotion, gait, spriteFacing } from "../../../halcyon/motion.js";

const ART_DIR = new URL("../../public/art/halcyon/", import.meta.url);
/* A PNG's size, off its header; null when there is no such file. */
function pngSize(src) {
	const url = new URL(src, ART_DIR);
	if (!existsSync(url)) return null;
	const b = readFileSync(url);
	assert.equal(b.toString("latin1", 1, 4), "PNG", `${src} is not a PNG`);
	return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

/* A canvas that records what it was asked to do. */
function fakeG() {
	const calls = [];
	const g = new Proxy({ calls }, { get: (t, k) => (k in t ? t[k] : (...a) => calls.push([k, ...a])), set: (t, k, v) => { t[k] = v; return true; } });
	return g;
}

test("every thing the game draws has a slot", () => {
	for (const type of Object.keys(ENEMY)) if (type !== "boss") assert.ok(SLOTS[`enemy.${type}`], `enemy.${type}`);
	for (const kind of Object.keys(BOSS_HP)) assert.ok(SLOTS[`enemy.${kind}`], `enemy.${kind}`);
	for (const c of Object.keys(CLASS_INFO)) assert.ok(SLOTS[`player.${c}`], `player.${c}`);
	for (const rift of [...Object.keys(PALETTES), "town"])
		for (const part of ["floor", "wall", "wallTop", "rock"]) assert.ok(SLOTS[`tile.${rift}.${part}`], `tile.${rift}.${part}`);
	assert.ok(SLOTS["tile.shallows.water"] && SLOTS["tile.town.water"] && SLOTS["tile.fracture.void"]);
	for (const [key, s] of Object.entries(SLOTS)) assert.ok(s.w > 0 && s.h > 0 && s.label && s.group && (s.anchor ? s.anchor.length === 2 : s.tall > 0 && s.foot >= 0), key);
});

test("the manifest matches the files on disk", () => {
	assert.deepEqual(Object.keys(MANIFEST).sort(), Object.keys(SLOTS).sort());
	assert.deepEqual(checkManifest(MANIFEST, pngSize), []);
});

test("the manifest check catches a missing file, a wrong size and an unknown slot", () => {
	const sizes = { "a.png": [96, 72], "b.png": [24, 24] };
	const problems = checkManifest({
		"enemy.chaser": { src: "a.png", frames: 4, facings: 3 },     // right: 4x24 by 3x24
		"enemy.kiln": { src: "b.png", frames: 2 },                    // wrong: needs 48 wide
		"enemy.dragon": { src: "b.png" },                             // no such slot
		"shot.enemy": { src: "gone.png" },                            // missing
	}, (src) => sizes[src] || null);
	assert.equal(problems.length, 3, problems.join("\n"));
	assert.match(problems.join("\n"), /enemy\.kiln: b\.png is 24x24, the sheet needs 48x24/);
	assert.match(problems.join("\n"), /enemy\.dragon: no such slot/);
	assert.match(problems.join("\n"), /gone\.png is missing/);
});

test("a sheet's frame: facing picks the row, left mirrors the side row, the clock picks the column", () => {
	const s = sheetOf("enemy.chaser", { src: "x.png", frames: 4, fps: 6, facings: 3 });
	assert.deepEqual([s.w, s.h, s.frames, s.facings], [24, 24, 4, 3]);
	assert.deepEqual(frameOf(s, { facing: { x: 0, y: 1 } }), { sx: 0, sy: 0, flip: false });
	assert.deepEqual(frameOf(s, { facing: { x: 1, y: 0.2 } }), { sx: 0, sy: 24, flip: false });
	assert.deepEqual(frameOf(s, { facing: { x: -1, y: 0.2 } }), { sx: 0, sy: 24, flip: true });
	assert.deepEqual(frameOf(s, { facing: { x: 0.1, y: -1 } }), { sx: 0, sy: 48, flip: false });
	assert.equal(frameOf(s, { tick: 9 }).sx, 0);                      // 6 frames a second: 10 ticks each
	assert.equal(frameOf(s, { tick: 10 }).sx, 24);
	assert.equal(frameOf(s, { tick: 25 }).sx, 48);
	assert.equal(frameOf(s, { tick: 45 }).sx, 0);                     // and round again
	const one = sheetOf("enemy.chaser", { src: "x.png" });
	assert.deepEqual(frameOf(one, { facing: { x: -1, y: 0 }, tick: 99 }), { sx: 0, sy: 0, flip: false });   // a picture that never turns
	const tiles = sheetOf("tile.shallows.floor", { src: "f.png", variants: 3 });
	assert.deepEqual([0, 1, 2, 3, -1].map((seed) => frameOf(tiles, { seed }).sx), [0, 16, 32, 0, 32]);
});

test("no picture, no drawing — and the shape is drawn instead", () => {
	const g = fakeG();
	assert.equal(drawSprite(g, "enemy.chaser", 10, 10, 48), false);
	assert.equal(drawTile(g, "tile.shallows.floor", 0, 0, 48), false);
	assert.equal(g.calls.length, 0);
	drawEnemyBody(g, { tick: 0 }, { type: "chaser", r: ENEMY.chaser.r, flash: 0 }, 50, 50, 48, "#e8573f");
	assert.ok(g.calls.some(([k]) => k === "fillRect"), "the chaser's square");
	assert.ok(!g.calls.some(([k]) => k === "drawImage"));
});

test("a picture in place is drawn at art size, on its anchor, and mirrored facing left", () => {
	const img = { width: 72, height: 72 };
	override("enemy.chaser", img, { frames: 3, facings: 3 });
	try {
		assert.ok(sprite("enemy.chaser"));
		const g = fakeG();
		drawEnemyBody(g, { tick: 0 }, { type: "chaser", r: 0.4, flash: 0 }, 100, 200, 48, "#e8573f", false, { x: -1, y: 0 });
		const draw = g.calls.find(([k]) => k === "drawImage");
		// 48 screen px a tile at the density's art px a tile: a 24-pixel frame drawn
		// 24 * 48 / artPx wide, its feet (one row up from the bottom) `foot` tiles below
		// the position, whatever the density is.
		const k = 48 / artPx(), W = 24 * k, ay = 1 - (1 + SLOTS["enemy.chaser"].foot * artPx()) / 24;
		assert.deepEqual(draw.slice(1), [img, 0, 24, 24, 24, -0.5 * W, -ay * W, W, W]);
		assert.ok(Math.abs((1 - ay) * W - (1 / 24 * W + SLOTS["enemy.chaser"].foot * 48)) < 1e-9, "feet `foot` tiles below");
		assert.ok(g.calls.some(([k, x, y]) => k === "translate" && x === 100 && y === 200));
		assert.ok(g.calls.some(([k, x, y]) => k === "scale" && x === -1 && y === 1), "mirrored");
		assert.ok(!g.calls.some(([k]) => k === "fillRect"), "no shape under the picture");
	} finally { override("enemy.chaser", null); }
	assert.equal(sprite("enemy.chaser"), null);
});

test("native class sheets sample the full release frame without changing the player footprint", () => {
	for (const id of Object.keys(CLASS_INFO)) {
		const key = "player." + id, entry = MANIFEST[key];
		override(key, {}, entry);
		try {
			const g = fakeG(), frame = entry.frames - 1;
			drawSprite(g, key, 100, 200, artPx(), { frame, facing: { x: 0, y: -1 } });
			const call = g.calls.find(([op]) => op === "drawImage");
			assert.deepEqual(call.slice(2, 6), [frame * 28, 48, 28, 24], id);
			assert.deepEqual(call.slice(-2), [28, 24], id);
			assert.equal(call[6], -14, id);
			assert.ok(Math.abs(call[7] + 17.9) < 0.001, id);
		} finally { override(key, null); }
	}
});

test("walking lifts alternating boots from the selected facing row", () => {
	const key = "player.ranger";
	override(key, {}, { w: 28, h: 24, facings: 3 });
	try {
		const feet = (stride) => {
			const g = fakeG();
			drawSprite(g, key, 200, 200, artPx(), { stride, facing: { x: -1, y: 0 } });
			assert.ok(g.calls.some(([op, x, y]) => op === "scale" && x === -1 && y === 1));
			return g.calls.filter(([op]) => op === "drawImage");
		};
		const a = feet(1), b = feet(-1);
		assert.deepEqual(a.map((call) => call.slice(2, 6)), [[0, 44, 14, 4], [14, 44, 14, 4], [0, 24, 28, 20]]);
		assert.equal(a[0][7] - b[0][7], -1);
		assert.equal(a[1][7] - b[1][7], 1);
		assert.equal(feet(0).length, 1);
	} finally { override(key, null); }
});

test("walking, firing and casting share the same living player anchor", () => {
	const key = "player.paladin", img = {};
	override(key, img, { w: 28, h: 24, facings: 3 });
	try {
		const body = { pace: 1, travel: 0.5, facing: { x: 1, y: 0 } };
		const paint = (player, tick) => {
			const g = fakeG();
			g.globalAlpha = 1;
			drawPlayer(g, { r: 0.4, ...player }, 300, 250, 60, { x: 1, y: 0 }, "paladin", false, tick, body, true);
			return g.calls;
		};
		const walking = paint({}, 99);
		const firing = paint({ shotPose: { tick: 100, x: 1, y: 0, look: "slash" } }, 100);
		const casting = paint({ castPose: { tick: 100, x: 1, y: 0 } }, 106);
		for (const frame of [walking, firing, casting]) {
			assert.deepEqual(frame.filter(([op]) => op === "translate"), [["translate", 300, 250]]);
			assert.ok(!frame.some(([op]) => op === "scale"), "the body does not stretch when acting");
		}
		assert.equal(firing.filter(([op]) => op === "drawImage").length, 3, "footwork continues during the swing");
		assert.ok(firing.some(([op]) => op === "stroke"), "the swing still has a visual cue");
	} finally { override(key, null); }
});

function facingScene() {
	const p = { x: 0, y: 0, hp: 10, r: 0.4 }, st = { p, tick: 0 };
	const motion = createSceneMotion(st), body = motion.body(p);
	return ({ walk = 0, aim = null, firing = false, shot, cast, calm = false } = {}) => {
		st.tick++;
		p.x += walk * 0.08;
		if (shot) p.shotPose = { ...shot, tick: st.tick };
		if (cast) p.castPose = { ...cast, tick: st.tick };
		motion.advance();
		drawPlayer(fakeG(), p, 300, 250, 48, aim, "ranger", calm, st.tick, body, firing);
		return body.shownFacing;
	};
}

test("walking and stopping ignore a parked or moving pointer", () => {
	const frame = facingScene(), left = { x: -1, y: 0 }, right = { x: 1, y: 0 };
	assert.deepEqual(frame({ walk: 1, aim: left }), right);
	for (let i = 0; i < 8; i++) assert.deepEqual(frame({ aim: left }), right);
	assert.deepEqual(frame({ aim: { x: 0, y: -1 } }), right);
	assert.deepEqual(frame({ walk: -1, aim: right }), left);
	assert.deepEqual(frame(), left);
});

test("strafing holds fire direction between shots even with the pointer over the player", () => {
	const frame = facingScene(), left = { x: -1, y: 0 }, right = { x: 1, y: 0 };
	assert.deepEqual(frame({ walk: 1, firing: true, shot: left }), left);
	for (let i = 0; i < 12; i++) {
		assert.deepEqual(frame({ walk: 1, firing: true, aim: { x: -0.05, y: 0 } }), left);
	}
	assert.deepEqual(frame({ walk: 1, firing: true, aim: { x: 0, y: -1 } }), { x: 0, y: -1 });
	assert.deepEqual(frame({ walk: 1, firing: true }), { x: 0, y: -1 });
	assert.deepEqual(frame({ walk: 1 }), right);
});

test("stopping after firing or casting keeps the last facing through recovery", () => {
	const up = { x: 0, y: -1 }, right = { x: 1, y: 0 };
	for (const action of ["shot", "cast"]) {
		const frame = facingScene();
		assert.deepEqual(frame({ walk: 1, [action]: up, calm: true }), up);
		for (let i = 0; i < 18; i++) assert.deepEqual(frame({ aim: right, calm: true }), up);
		assert.deepEqual(frame({ walk: 1, calm: true }), right);
	}
});

test("an earlier cast cannot turn the player back when a newer shot ends", () => {
	const frame = facingScene(), up = { x: 0, y: -1 }, left = { x: -1, y: 0 };
	assert.deepEqual(frame({ cast: up }), up);
	assert.deepEqual(frame({ shot: left }), left);
	for (let i = 0; i < 8; i++) assert.deepEqual(frame({ walk: 1 }), left);
	// Stop on the last recovery frame, while the walk cycle is still slowing.
	for (let i = 0; i < 8; i++) assert.deepEqual(frame(), left);
});

test("diagonal shots to the left use the mirrored firing and recovery poses", () => {
	for (const classId of Object.keys(CLASS_INFO)) {
		const key = "player." + classId;
		override(key, {}, MANIFEST[key]);
		try {
			for (const y of [-1, 1]) {
				const aim = { x: -1, y };
				const p = { r: 0.4, shotPose: { ...aim, tick: 100 } };
				const body = { shownFacing: { x: 0, y } };
				const g = fakeG();
				const launch = drawPlayer(g, p, 300, 250, 48, aim, classId, false, 100, body, true);
				assert.ok(launch.x < 300, `${classId} should release left for aim y=${y}`);
				assert.ok(g.calls.some(([op, x, scaleY]) => op === "scale" && x === -1 && scaleY === 1),
					`${classId} should mirror the side row for aim y=${y}`);
				const recovery = fakeG();
				drawPlayer(recovery, p, 300, 250, 48, { x: 0, y }, classId, false, 105, body, true);
				assert.ok(recovery.calls.some(([op, x]) => op === "scale" && x === -1),
					`${classId} should finish the shot on the same side while the cursor moves`);
			}
		} finally { override(key, null); }
	}
});

test("leftward diagonal projectiles move forward from the muzzle through recovery", () => {
	const key = "shot.player";
	override(key, {}, MANIFEST[key]);
	try {
		for (const y of [-1, 1]) {
			const px = 60, speed = 15;
			const xDir = -Math.SQRT1_2, yDir = y * Math.SQRT1_2;
			const bullet = { owner: "p", launchedAt: 100, r: 0.16, vx: xDir * speed, vy: yDir * speed };
			const launch = { x: 300 - 42, y: 250 - 21, tick: 100 };
			let last;
			for (let age = 0; age <= 6; age++) {
				const g = fakeG(), distance = (age + 1) * speed * px / TPS;
				Object.assign(bullet, { x: 300 + xDir * distance, y: 250 + yDir * distance });
				drawShots(g, [bullet], (x) => x, (v) => v, px, (b) => b, false, 100 + age,
					{ launch: age < 4 ? launch : null });
				const [, x, screenY] = g.calls.find(([op]) => op === "translate");
				if (last) {
					assert.ok((x - last.x) * xDir + (screenY - last.y) * yDir >= 0,
						`the projectile moved backwards at age ${age} for aim y=${y}`);
					if (age === 4) assert.ok(y * (screenY - last.y) > 0, "recovery should continue the visible flight");
				}
				last = { x, y: screenY };
			}
		}
	} finally { override(key, null); }
});

test("facing holds around a diagonal and turns when the direction is clear", () => {
	let facing = spriteFacing({ x: 1, y: 0 });
	facing = spriteFacing({ x: 0.99, y: 1 }, facing);
	assert.deepEqual(facing, { x: 1, y: 0 });
	facing = spriteFacing({ x: 0.7, y: 1 }, facing);
	assert.deepEqual(facing, { x: 0, y: 1 });
	facing = spriteFacing({ x: 1.01, y: 1 }, facing);
	assert.deepEqual(facing, { x: 0, y: 1 });
	assert.deepEqual(spriteFacing({ x: -1, y: 0.65 }, facing), { x: -1, y: 0 });
});

test("drawing history follows actual walk distance and keeps visual transitions off the simulation", () => {
	const p = { x: 0, y: 0, hp: 10 }, foe = { x: 1, y: 0, hp: 10, tele: 2, active: true };
	const st = { p, enemies: [foe], tick: 0, sealed: -1 };
	const motion = createSceneMotion(st);
	p.x = 0.1; foe.tele = 0; st.tick = 1; st.sealed = 2;
	const snapshot = structuredClone(st);
	motion.advance();
	assert.deepEqual(st, snapshot);
	assert.equal(motion.body(foe).releasedAt, 1);
	assert.equal(gait(motion.body(p), 0.35), 1);
	assert.ok(motion.door(2, 1) > 0 && motion.door(2, 1) < 1);
	assert.equal(motion.door(2, 12), 1);
	p.x = 8; foe.hp = 0; st.tick = 12; st.sealed = -1;
	motion.advance();
	assert.equal(motion.body(p).travel, 0.1, "a blink does not count as walking");
	assert.equal(motion.body(foe).defeatedAt, 12);
	assert.ok(motion.door(2, 12) < 1);
	assert.equal(motion.door(2, 24), 0);
	for (let i = 0; i < 5; i++) motion.advance();
	assert.equal(gait(motion.body(p), 0.35), 0);
});

test("the map draws a floor picture in each cell, edge to edge", () => {
	const img = { width: 16, height: 16 };
	override("tile.ashen.floor", img);
	try {
		const g = fakeG(), st = { w: 3, h: 1, tiles: ["..."] };
		drawMap(g, st, 0, 0, 50, 150, 50, PALETTES.ashen);
		const cells = g.calls.filter(([k]) => k === "drawImage").map(([, , , , , , X, , W]) => [X, W]);
		assert.deepEqual(cells, [[0, 50], [50, 50], [100, 50]]);
		const other = fakeG();
		drawMap(other, st, 0, 0, 50, 150, 50, PALETTES.shallows);    // another rift: still its shapes
		assert.ok(!other.calls.some(([k]) => k === "drawImage"));
	} finally { override("tile.ashen.floor", null); }
});

test("every tile a dungeon or the town is built from has a slot", async () => {
	const { readdirSync } = await import("node:fs");
	const { createTown } = await import("../../../halcyon/town.js");
	const PART = { "#": "wall", ".": "floor", o: "rock", "~": "water", x: "void" };
	const dir = new URL("./fixtures/", import.meta.url);
	let seen = 0;
	for (const f of readdirSync(dir).filter((f) => /^halcyon-dungeon-.*\.json$/.test(f))) {
		const d = JSON.parse(readFileSync(new URL(f, dir)));
		const rift = f.includes("fracture") ? "fracture" : f.includes("ashen") ? "ashen" : "shallows";
		for (const row of d.tiles) for (const c of row) {
			assert.ok(PART[c], `${f}: tile ${c}`);
			assert.ok(SLOTS[`tile.${rift}.${PART[c]}`], `${f}: tile.${rift}.${PART[c]}`);
			seen++;
		}
	}
	assert.ok(seen > 1000, "the fixtures were read");
	for (const row of createTown().tiles) for (const c of row) assert.ok(SLOTS[`tile.town.${PART[c]}`], `town: ${c}`);
});

test("every slot is made in exactly one step of the prompt guide, and every prompt carries the style", async () => {
	const { BATCHES, promptFor, sizeLine, STYLE, TILE_STYLE, REFERENCE } = await import("../../../halcyon/artPrompts.js");
	const count = {};
	for (const b of BATCHES) for (const it of b.items) {
		for (const k of it.keys) { assert.ok(SLOTS[k], k); count[k] = (count[k] || 0) + 1; }
		const text = promptFor(it, b);
		assert.ok(text.startsWith(it.tile ? TILE_STYLE : STYLE), it.keys.join());
		assert.ok(text.includes(REFERENCE), `${it.keys.join()}: every prompt asks for the style board's look`);
		assert.equal(!!it.tile, it.keys.every((k) => k.startsWith("tile.")), it.keys.join());
		assert.ok(text.endsWith(sizeLine(it)), it.keys.join());
	}
	assert.deepEqual(Object.keys(SLOTS).filter((k) => count[k] !== 1), []);
});

test("every prompt asks for its size in game pixels, from the density", async () => {
	const { BATCHES, sizeLine } = await import("../../../halcyon/artPrompts.js");
	const item = (k) => BATCHES.flatMap((b) => b.items).find((it) => it.keys.includes(k));
	assert.match(sizeLine(item("player.ranger"), 20), /Each of the three figures is exactly 20 pixels tall/);
	assert.equal(sizeLine(item("player.ranger"), 16), sizeLine(item("player.ranger"), 30), "the Ranger SETS the density, so its size is fixed");
	assert.match(sizeLine(item("player.paladin"), 20), /exactly 25 pixels tall/);
	assert.match(sizeLine(item("enemy.tidewarden"), 20), /exactly 48 pixels tall/);
	assert.match(sizeLine(item("tile.ashen.floor"), 20), /exactly 20 by 20 pixels/);
	assert.match(sizeLine(item("enemy.shard"), 20), /left to right: \(1\) \d+ pixels tall, \(2\) \d+ pixels tall, \(3\) 12 pixels tall, \(4\)/);
	assert.match(sizeLine(item("shot.player"), 20), /\(1\) 15 pixels long/);
	assert.notEqual(sizeLine(item("player.paladin"), 16), sizeLine(item("player.paladin"), 24), "the size follows the density");
});

test("decorations: lights end each wall facing a room, nothing sits on a wall or in water, and a map is dressed the same every time", () => {
	const tiles = [
		"################",
		"################",
		"##............##",
		"##..~~........##",
		"##............##",
		"################",
	];
	const st = { w: 16, h: 6, tiles }, d = decorations(st);
	assert.equal(decorations({ ...st }), decorations({ ...st }), "cached per map");
	assert.deepEqual(decorations({ w: 16, h: 6, tiles: [...tiles] }), d, "the same map, the same dressing");
	const wallRow = d.filter((x) => x.part === "light" || x.part === "hang");
	assert.ok(wallRow.length >= 2 && wallRow.every((x) => x.y === 1), "on the wall facing the room, not the deep one above it");
	assert.ok(!deepWall(st, 3, 1) && deepWall(st, 3, 0));
	const xs = wallRow.map((x) => x.x).sort((a, b) => a - b);
	assert.deepEqual([wallRow.find((x) => x.x === xs[0]).part, wallRow.find((x) => x.x === xs.at(-1)).part], ["light", "light"]);
	assert.equal(xs[0], 3, "a light one tile in from the run's end");
	for (const x of d.filter((x) => x.part === "growth" || x.part === "scatter")) assert.equal(tiles[x.y][x.x], ".", `${x.part} at ${x.x},${x.y}`);
	for (const k of Object.keys(SLOTS).filter((k) => k.startsWith("deco."))) {
		const allowed = new Set(paletteFor(k));
		assert.ok(MASTER.every((c) => !(isPlayerHue(c) || isHotDanger(c)) || !allowed.has(c.hex)), `${k}: never the player's blues or the enemies' hottest reds`);
	}
});

test("special shots use their own art and hostile cores follow collision size", () => {
	const types = [
		["power", { owner: "p", power: true }],
		["gale", { owner: "p", look: "gale" }],
		["blade", { owner: "p", shard: 1 }],
		["enemyShard", { owner: "e", shard: true }],
		["enemyHeavy", { owner: "e", dmg: 30 }],
	];
	for (const [type, style] of types) {
		const key = `shot.${type}`, g = fakeG(), img = {};
		override(key, img, { w: 10, h: 10 });
		try {
			const b = { x: 0, y: 0, vx: 0, vy: 7, r: 0.2, ...style };
			drawShots(g, [b], (x) => x, (y) => y, 20, (o) => o);
			const draw = g.calls.find(([method]) => method === "drawImage");
			assert.equal(draw[1], img);
			assert.deepEqual(g.calls.find(([method]) => method === "rotate"), ["rotate", Math.PI / 2]);
			if (b.owner === "e") assert.ok(Math.abs(draw.at(-1) * 0.8 - 8) < 1e-9, "opaque core is two radii tall");
		} finally {
			override(key, null);
		}
	}
});

test("enemy poses track windup, release, recovery and boss phases", () => {
	const body = { releasedAt: 42 };
	assert.equal(enemyPose({ active: false }, body, 43), 0);
	assert.equal(enemyPose({ active: true, tele: 1 }, body, 43), 1);
	assert.equal(enemyPose({ active: true }, body, 50), 2);
	assert.equal(enemyPose({ active: true }, body, 51), 0);
	assert.deepEqual([0, 1, 2].map(phase => enemyPose({ type: "boss", phase }, body, 43)), [1, 0, 2]);
});

test("hostile projectiles keep distinct silhouettes, with shard and heavy warnings taking priority", () => {
	const shots = [{}, { vx: 8 }, { src: "boss:flame" }, { src: "flicker:ring" },
		{ src: "boss:flame", dmg: 30 }, { shard: true, dmg: 30 }];
	const keys = shots.map(b => hostileShot({ vx: 0, vy: 1, ...b }));
	assert.deepEqual(keys, ["enemy", "enemyFast", "enemyFire", "enemyMagic", "enemyHeavy", "enemyShard"]);
	for (const key of keys) assert.ok(SLOTS["shot." + key]);
});
