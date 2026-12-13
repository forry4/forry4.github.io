/* Halcyon Rift's canvas renderer. All lighting and scenery are cosmetic.
 * Keep combat signals (enemy red, friendly cyan, healing green and loot gold)
 * separate from the low-contrast playable floor. */
import { abyss, basalt, beachGrass, bridge, dressCourt, glow, noise, parapet, paving, ripples, skerry, surf } from "./scenery.js";
import { recoveryLimit, STARFALL_DELAY, TPS, ABILITY_COST, MORTAR, FAULT, VENT } from "./sim.js";
import { drawSprite, drawTile, artPx, artStamp, PALETTE, sprite } from "./art.js";
import { landmark, roomArt, harborLife, chimney } from "./realmArt.js";
import { burningGround, enemyPose, fragments, hostileShot, transport } from "./effects.js";
import { cachedLayer } from "../shared/mapCache.js";
import { clamp01, DEFEAT_TICKS, gait, spriteFacing } from "./motion.js";

/* ART (art.js): every thing below asks for its picture first and draws its shape
 * only when there is none, so art lands one picture at a time with nothing waiting. */

/* A loot bag wears the color of the best thing in it (design §19.1): a tier color, and
 * a unique's gold with a glow. The tier number in every slot is the non-color cue. */
// Tiers 6-10 (2026-11-19) come only from going deeper: hotter, then pale toward 10.
export const TIER_COLORS = { 0: "#8e8a80", 1: "#c9bfa6", 2: "#6fd36a", 3: "#5aa9ff", 4: "#b77cff", 5: "#ff9f43",
	6: "#ff5f57", 7: "#ff4fae", 8: "#3fe0d0", 9: "#f2ee6b", 10: "#fff7ec" };
export const UNIQUE_COLOR = "#ffd85e";

export const COLORS = {
	wall: "#3c4a45", wallTop: "#4a5a54", sand: "#a99e80", sandDark: "#a3987a",
	water: "#5f8f93", waterLight: "#6d9ea1", rock: "#7b7a70", rockTop: "#918f84",
	player: "#7fe3f0", playerCore: "#f4fdff", playerShot: "#c9f6ff",
	chaser: "#e8573f", shooter: "#ef8a3a", radial: "#c8458f", boss: "#d63a5a",
	// the Fracture's (design §14.4a): violet stone over a black void
	shard: "#7fd4ff", splitter: "#ff7a59", splinter: "#ffb199", flicker: "#e16bff", breach: "#9b6bff",
	void: "#0d0a14", voidSpeck: "#3a2a5c", seam: "rgba(185,150,255,.35)", seamHot: "#e7d8ff",
	// the Ashen Breach's: embers on charcoal. The player's own fire burns pale blue, so it
	// never reads as the enemy's orange.
	cinder: "#ffb347", kiln: "#c8553d", smolder: "#6b5a50", smolderLit: "#ff7a2e", pyre: "#ff6a2a", ash: "#8a7d72",
	enemyShot: "#ff5a4a", enemyShotHeavy: "#ff3d8b", tele: "rgba(255,90,74,.55)",
	heal: "#6fd36a", bag: "#e9c25a", portal: "#9fe7ff", dream: "#b9a7ff", deeper: "#ff9f5a",
	veil: "rgba(214,58,90,.22)", veilEdge: "rgba(255,138,150,.55)", bars: "#2a2f2d", ward: "#cfe3ff",
	paladin: "#f1c46b", diviner: "#c4a5ff", ninja: "#8fd6a4", shield: "rgba(241,196,107,.72)",
	slow: "rgba(241,196,107,.16)", damage: "#ff9b8d",
	hp: "#e2564e",
	// The town: cool flagstone, so the safe place never reads like a dungeon floor.
	stone: "#56605c", stoneDark: "#515b57", townWall: "#2e3836", townWallTop: "#3c4845",
	vault: "#6b4a2a", vaultTrim: "#e9c25a", forge: "#4a4f55", forgeFire: "#ef8a3a", realm: "#9d8ff2",
};

// `deep` is the dark past the walls: the inside of a wall no floor touches, and the
// world beyond the map, so a room reads as one shape cut out of the dark.
const SHALLOWS = { id: "shallows", floorA: COLORS.sand, floorB: COLORS.sandDark, wall: COLORS.wall, wallTop: COLORS.wallTop, deep: "#115778" };
const FRACTURE = { id: "fracture", floorA: "#3d3550", floorB: "#39324b", wall: "#2b2439", wallTop: "#3a3150", deep: "#0f0c16" };
const ASHEN = { id: "ashen", floorA: "#3b322d", floorB: "#372e29", wall: "#2e2520", wallTop: "#40332b", deep: "#120e0c" };
export const PALETTES = { shallows: SHALLOWS, fracture: FRACTURE, ashen: ASHEN };
export const TOWN = { id: "town", floorA: COLORS.stone, floorB: COLORS.stoneDark, wall: COLORS.townWall, wallTop: COLORS.townWallTop, deep: "#162e59" };

export function formatRiftTime(ticks) {
	const seconds = Math.max(0, Number(ticks) || 0) / 60;
	const minutes = Math.floor(seconds / 60);
	return `${minutes}:${(seconds - minutes * 60).toFixed(1).padStart(4, "0")}`;
}

/* The map. It used to be baked once into one canvas the size of the whole dungeon at
 * screen resolution; on a 150% display that canvas was ~20,500 x 2,800 pixels, and
 * copying it every frame halved the frame rate (measured: 33ms frames at
 * 2560x1440@1.5 against 16.7ms at 1080p). Then it was drawn tile by tile, for only
 * the tiles on screen, every frame — about 250 tile pictures. Now (2026-11-21) the
 * part that never moves (floor, walls, their edges, the masonry) is painted into a
 * canvas about the size of the VIEW and copied each frame (shared/mapCache.js), and
 * only what moves — the water's glints, the torches — is drawn each frame over it.
 * `drawMap` still draws both straight onto `g`, for the art gallery and the tests. */
export function drawMap(g, st, ox, oy, px, width, height, pal = SHALLOWS, tick = st.tick || 0, calm = false) {
	drawMapStill(g, st, ox, oy, px, width, height, pal);
	drawMapLive(g, st, ox, oy, px, width, height, pal, tick, calm);
}
function drawMapCached(g, st, ox, oy, px, width, height, pal, tick, calm) {
	// Include scenery beyond the map in the viewport cache. Map coordinates remain
	// unchanged so the player and collision edges align at fractional display scales.
	const scenery = pal === TOWN ? st.wallPath && sprite("tile.town.wall") : sprite(`tile.${pal.id}.floor`);
	const pad = scenery ? 20 : 0;
	cachedLayer(g, [st.tiles, pal, artStamp(), st.wallPath], {
		cols: st.w + pad * 2, rows: st.h + pad * 2, ox: ox - pad * px, oy: oy - pad * px, px, width, height,
	}, (c, x, y, p, w, h) => {
		const left = x + pad * p, top = y + pad * p;
		if (pad) drawSurroundings(c, st, left, top, p, w, h, pal);
		drawMapStill(c, st, left, top, p, w, h, pal);
	});
	drawMapLive(g, st, ox, oy, px, width, height, pal, tick, calm);
}
const viewTiles = (st, ox, oy, px, width, height) => ({
	x0: Math.max(0, Math.floor(-ox / px)), x1: Math.min(st.w - 1, Math.floor((width - ox) / px)),
	y0: Math.max(0, Math.floor(-oy / px)), y1: Math.min(st.h - 1, Math.floor((height - oy) / px)),
});
function drawMapLive(g, st, ox, oy, px, width, height, pal, tick, calm) {
	const view = viewTiles(st, ox, oy, px, width, height);
	// A sparse lattice in world space keeps sparkles fixed to water, stars or
	// lava as the camera moves. Nothing drifts onto a combat tile.
	if (!calm && sprite(`tile.${pal.id}.floor`)) {
		const sea = pal === TOWN || pal === SHALLOWS;
		const color = sea ? "#bcfff5" : pal === ASHEN ? "#ffbd6e" : "#d5bcff";
		g.save();
		for (let y = Math.floor(-oy / px); y < (height - oy) / px; y++) {
			const left = Math.floor(-ox / px);
			for (let x = left + ((y - left) & 3); x < (width - ox) / px; x += 4) {
				if (st.tiles[y]?.[x] !== undefined && !deepWall(st, x, y)) continue;
				const seed = noise(x, y, 42);
				const t = ((tick + seed * 180) % 180) / 180;
				if (t >= .5) continue;
				g.globalAlpha = .72 * Math.sin(t * Math.PI * 2);
				const X = ox + (x + seed + (sea ? t * .5 : 0)) * px;
				const Y = oy + (y + .7 - (pal === ASHEN ? t : 0)) * px;
				pixel(g, X, Y, px, color, sea ? 3 : 1);
			}
		}
		g.restore();
	}
	for (let y = view.y0; y <= view.y1; y++) {
		const row = st.tiles[y], Y = Math.floor(oy + y * px);
		for (let x = view.x0; x <= view.x1; x++) {
			const seed = x * 7 + y * 13;
			if (row[x] !== "~" || seed % 5 !== 0) continue;
			const t = calm ? 0.42 : ((tick + seed * 11) % 84) / 84;
			pixel(g, Math.floor(ox + x * px) + px * (0.12 + t * 0.57), Y + px * 0.38, px,
				"rgba(181,231,239," + (0.42 * Math.sin(Math.PI * t)).toFixed(3) + ")", 3);
		}
	}
	drawDecor(g, st, ox, oy, px, view, pal, tick, calm);
}
function drawMapStill(g, st, ox, oy, px, width, height, pal) {
	const x0 = Math.max(0, Math.floor(-ox / px)), x1 = Math.min(st.w - 1, Math.floor((width - ox) / px));
	const y0 = Math.max(0, Math.floor(-oy / px)), y1 = Math.min(st.h - 1, Math.floor((height - oy) / px));
	// Whole pixels, one tile wide plus a pixel, so neighbours never leave a seam.
	const P = Math.ceil(px) + 1, t0 = `tile.${pal.id}.`;
	const townMasonry = pal === TOWN && st.wallPath && sprite(t0 + "wall");
	const coastal = pal === SHALLOWS && !!sprite(t0 + "floor");
	for (let y = y0; y <= y1; y++) {
		const row = st.tiles[y], below = y + 1 < st.h ? st.tiles[y + 1] : null;
		const Y = Math.floor(oy + y * px), TH = Math.floor(oy + (y + 1) * px) - Y;
		for (let x = x0; x <= x1; x++) {
			const t = row[x], X = Math.floor(ox + x * px), TW = Math.floor(ox + (x + 1) * px) - X;
			const tileRect = () => pixelSpace(g, ox + x * px, oy + y * px, px);
			const seed = Math.floor(noise(x, y) * 65536);
			if (t === "#") {
				if (coastal) { paintCoastalWall(tileRect(), st, x, y); continue; }
				if (townMasonry) continue;
				if (deepWall(st, x, y)) {
					if (sprite(t0 + "floor") && (pal === ASHEN || pal === FRACTURE)) abyss(tileRect(), x, y, pal === ASHEN);
					else { g.fillStyle = pal.deep; g.fillRect(X, Y, P, P); }
					continue;
				}
				// A lit top edge where a wall meets floor below it: light comes from above.
				const edge = (below && below[x] !== "#") || (pal === FRACTURE && (!below || deepWall(st, x, y + 1)));
				if (edge && drawTile(g, t0 + "wallTop", X, Y, TW, TH, seed)) continue;
				if (!drawTile(g, t0 + "wall", X, Y, TW, TH, seed)) { g.fillStyle = edge ? pal.wallTop : pal.wall; g.fillRect(X, Y, P, P); }
			} else if (t === "x") {                       // torn floor: the void under the Rift
				if (drawTile(g, t0 + "void", X, Y, TW, TH, seed)) continue;
				g.fillStyle = COLORS.void; g.fillRect(X, Y, P, P);
				if (seed % 5 === 0) { g.fillStyle = COLORS.voidSpeck; g.fillRect(X + px * 0.3, Y + px * 0.55, px * 0.08, px * 0.08); }
			} else if (t === "~") {
				if (townMasonry) {
					const r = tileRect();
					r(0, 0, 16, 16, "#167e9d");
					ripples(r, x, y);
					continue;
				}
				if (coastal) {
					const rect = tileRect();
					if (st.rooms?.[0]?.feature === "Landfall" && x < st.rooms[0].x1) paintLandfallWater(rect, st, x, y);
					else { rect(0, 0, 16, 16, "#309d9e"); ripples(rect, x, y); }
					continue;
				}
				if (!drawTile(g, t0 + "water", X, Y, TW, TH, seed)) {
					g.fillStyle = COLORS.water; g.fillRect(X, Y, P, P);
				}
			} else {
				if (townMasonry) { paving(tileRect(), x, y); continue; }
				// The Fracture's broad flagstones span a 2×2 repeat.
				const edge = row[x - 1] !== "." || row[x + 1] !== "." || st.tiles[y - 1]?.[x] !== "." || below?.[x] !== ".";
				const floorSeed = pal === FRACTURE ? (x % 2) + 2 * (y % 2) : coastal && !edge && seed % 4 !== 0 ? 0 : seed;
				if (!drawTile(g, t0 + "floor", X, Y, TW, TH, floorSeed)) { g.fillStyle = (x + y) % 2 ? pal.floorA : pal.floorB; g.fillRect(X, Y, P, P); }
				if (coastal) paintCoastalSand(tileRect(), st, x, y, t, seed);
				if (t === "o") {
					if (coastal) continue;
					if (pal === ASHEN && sprite(t0 + "rock")) { basalt(tileRect(), x, y); continue; }
					if (!drawTile(g, t0 + "rock", X, Y, TW, TH, seed)) {
						g.fillStyle = COLORS.rock; g.fillRect(X + px * 0.06, Y + px * 0.12, px * 0.88, px * 0.84);
						g.fillStyle = COLORS.rockTop; g.fillRect(X + px * 0.06, Y + px * 0.12, px * 0.88, px * 0.22);
					}
				}
			}
		}
	}
	const fractureMasonry = pal === FRACTURE && sprite(t0 + "wall");
	if (!coastal) drawEdges(g, st, ox, oy, px, { x0, x1, y0, y1 }, fractureMasonry, townMasonry);
	if (townMasonry) drawTownWalls(g, st, ox, oy, px);
	if (fractureMasonry) drawFractureSupports(g, st, ox, oy, px, { x0, x1, y0, y1 });
	if ((pal === FRACTURE || pal === ASHEN) && sprite(t0 + "floor")) {
		const hot = pal === ASHEN;
		for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
			if (st.tiles[y][x] !== "#" || deepWall(st, x, y)) continue;
			const X = ox + x * px, Y = oy + y * px;
			const r = pixelSpace(g, X, Y, px);
			const north = st.tiles[y + 1]?.[x] === ".", south = st.tiles[y - 1]?.[x] === ".";
			if (!north && !south) continue;
			r(0, north ? 1 : 14, 16, 1, hot ? "#cd613d" : "#885dc8");
			if (!hasParapet(st, x, y)) continue;
			glow(g, X + px * .5, Y + px * .5, 3 * px, hot ? "#fc682988" : "#9251ff99");
			if (north) parapet(r, hot, x % 4 ? 1 : -1);
		}
		for (const d of decorations(st)) {
			if (d.part !== "light" || d.x < x0 - 3 || d.x > x1 + 3 || d.y < y0 - 3 || d.y > y1 + 3 || hasParapet(st, d.x, d.y)) continue;
			glow(g, ox + (d.x + .5) * px, oy + (d.y + .6) * px, px * 2.7, hot ? "#ff752981" : "#ffad634d");
		}
	}
	if (pal !== TOWN && sprite(t0 + "floor")) roomArt(g, st, ox, oy, px, pal.id, x0, x1);
	if (coastal) {
		drawShallowsBanks(g, st, ox, oy, px, x0, x1, y0, y1);
		drawShallowsCover(g, st, ox, oy, px, x0, x1, y0, y1);
		for (const room of st.rooms || []) {
			if (room.x1 < x0 - 3 || room.x0 > x1 + 3) continue;
			const mid = (room.x0 + room.x1) / 2;
			if (room.feature === "Broken Jetty") {
				landmark(g, 1, ox + mid * px, oy + (st.doorY - 2) * px, 3.4 * px);
				landmark(g, 2, ox + (mid - .5) * px, oy + (st.doorY + 4) * px, 2.35 * px);
				continue;
			}
			if (room.kind === "boss") {
				for (const x of [room.x0 + 6, room.x1 - 6]) for (const y of [st.doorY - 3, st.doorY + 6]) {
					if (st.tiles[y - 1]?.[x] === "o") landmark(g, 3, ox + x * px, oy + y * px, 2.7 * px);
				}
				continue;
			}
			const x = room.kind === "entrance" ? room.x0 : room.x0 + 3;
			for (const side of [-1, 1]) {
				const y = st.doorY + (room.kind === "entrance" ? side * 5 : side < 0 ? -8 : 9);
				const u = x + (side > 0 ? 2 : 0);
				if (st.tiles[y]?.[u] !== "#") continue;
				skerry(pixelSpace(g, ox + u * px, oy + y * px, px), side);
			}
		}
		drawShallowsLight(g, st, (x) => ox + x * px, (y) => oy + y * px, px, width, height);
	}
}

const COAST_DEPTH = ["#62cdbc", "#32b5af", "#189ba4", "#16849a", "#116d8c"];
function paintLandfallWater(rect, st, x, y) {
	rect(0, 0, 16, 16, SHALLOWS.deep);
	const room = st.rooms?.[0];
	if (room?.feature === "Landfall" && x < room.x1 + 4 && x >= room.x0 - 8 && Math.abs(y - st.doorY) <= 10) {
		// The near-shore palette follows distance from sand across both map and exterior tiles.
		const edges = [];
		for (let j = Math.max(0, y - 6); j < Math.min(st.h, y + 7); j++) {
			const bank = st.tiles[j].indexOf(".", room.x0);
			if (bank >= 0 && bank < room.x1) edges.push([bank, j]);
		}
		for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
			const a = x + (i + 0.5) / 4, b = y + (j + 0.5) / 4;
			let near = 36;
			for (const [bank, row] of edges) {
				const dx = Math.max(0, bank - a, a - bank - 1.5), dy = Math.max(0, row - b, b - row - 1);
				near = Math.min(near, dx * dx + dy * dy);
			}
			const tier = Math.floor(Math.sqrt(near) * 1.12 + 0.22 * noise(x * 4 + i, y * 4 + j));
			if (tier < COAST_DEPTH.length) rect(i * 4, j * 4, 4, 4, COAST_DEPTH[tier]);
		}
	}
	ripples(rect, x, y);
}

function paintCoastalWall(rect, st, x, y) {
	paintLandfallWater(rect, st, x, y);
	const sand = (dx, dy) => ".o".includes(st.tiles[y + dy]?.[x + dx] ?? "#");
	const step = Math.floor(noise(x, y, 27) * 4);
	if (sand(0, 1)) {
		rect(0, 10 - step, 16, 6 + step, "#273b3e");
		rect(0, 12 - step, 16, 4 + step, "#6b7772");
		rect(0, 12 - step, 16, 1, "#8c9a87");
		rect(step + 2, 14 - step, 4, 1, "#505e59");
		if (step === 2 && Math.abs(y - st.doorY) > 2) beachGrass(rect, x, y);
	} else if (sand(0, -1)) {
		rect(0, 0, 16, 9 + step, "#273b3e");
		rect(0, 0, 16, 6 + step, "#667871");
		rect(0, 0, 16, 1, "#9b9e83");
		rect(step + 1, 5, 9, 2, "#495d59");
		rect(0, 9 + step, 16, 1, "#489d99");
		rect(step + 2, 10 + step, 7, 1, "#79c3ad");
	} else if (sand(1, 0) || sand(-1, 0)) {
		const right = sand(1, 0), width = 6 + step;
		rect(right ? 16 - width : 0, 0, width, 16, "#2d4243");
		rect(right ? 18 - width : 0, 0, width - 2, 16, "#62756c");
		rect(right ? 14 : 1, (step + 1) * 2, 2, 7, "#8f9984");
	}
}

function paintCoastalSand(rect, st, x, y, tile, seed) {
	if (Math.abs(y - st.doorY) <= 1 && st.rooms?.some((room, i) => x >= room.x1 && x < st.rooms[i + 1]?.x0)) {
		bridge(rect, x, y, y - st.doorY);
		return;
	}
	const edge = (dx, dy) => (st.tiles[y + dy]?.[x + dx] ?? "#") === "#";
	rect(0, 0, 16, 16, "#ffcd81a0");
	// Weathering and a contact edge on sand. A pale lip sits above the cliff to the south.
	if (edge(0, -1)) { rect(0, 0, 16, 2, "#7e7d65"); rect(0, 2, 16, 1, "#958b6f"); }
	if (edge(0, 1)) { rect(0, 14, 16, 2, "#8d8d73"); rect(0, 13, 16, 1, "#b9ac8a"); }
	if (edge(-1, 0)) rect(0, 0, 1, 16, "#87907a");
	if (edge(1, 0)) rect(15, 0, 1, 16, "#87907a");
	if (tile !== ".") return;
	if (seed % 3 === 0) {
		const u = seed % 7, v = 4 + seed % 9;
		rect(u, v, 6, 1, "#c49e69");
		rect(u + 2, v - 1, 6, 1, "#edce91");
		rect(u + 6, v - 1, 3, 1, "#ccaa76");
	}
	for (let i = 0; i < 3; i++) {
		const u = Math.floor(noise(x, y, i + 12) * 14), v = Math.floor(noise(y, x, i + 12) * 15);
		rect(u, v, i === 0 ? 2 : 1, 1, i ? "#eecd91" : "#b89261");
	}
	const wet = (dx, dy) => st.tiles[y + dy]?.[x + dx] === "~";
	if (wet(0, 1)) rect(seed % 5, 14, 10, 2, "#9e9e81");
	if (wet(0, -1)) rect(seed % 6, 0, 10, 2, "#9e9e81");
	if (wet(-1, 0)) rect(0, seed % 7, 2, 9, "#9e9e81");
	if (wet(1, 0)) rect(14, seed % 7, 2, 9, "#9e9e81");
	if (wet(-1, 0) && seed % 4 === 0) {
		rect(1, 3, 2, 4, "#7a825f"); rect(3, 7, 2, 4, "#7a825f");
		rect(4, 3, 1, 7, "#9a9b71"); rect(0, 10, 4, 2, "#858d66");
	}
}

function drawShallowsBanks(g, st, ox, oy, px, x0, x1, y0, y1) {
	const corners = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
	for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
		if (st.tiles[y][x] !== "~") continue;
		if (st.rooms?.[0]?.feature === "Landfall" && x < st.rooms[0].x1) {
			// Sample the stepped bank at sub-tile intervals. The narrow strip
			// of wet sand softens corners without hiding the traversable lane.
			if (st.tiles[y][x + 1] !== ".") continue;
			const rect = pixelSpace(g, ox + (x + 1) * px, oy + y * px, px);
			for (let j = 0; j < 16; j++) {
				const next = st.tiles[y + (j < 8 ? -1 : 1)]?.indexOf(".", st.rooms[0].x0);
				const shift = next >= 0 && next < st.rooms[0].x1 ? next - x - 1 : 0;
				const offset = Math.round(shift * Math.max(0, Math.abs(j - 7.5) - 3) ** 2 * .36);
				const crest = offset + Math.round(1.3 * Math.sin((y * 16 + j) / 4) + noise(x, j));
				if (crest > 0) rect(-1, j, crest + 1, 1, "#65d6c5");
				if (crest < 0) rect(crest, j, 1 - crest, 1, "#e8bf7e");
				rect(crest - 6, j, 5, 1, "#79dec9");
				rect(crest - 3, j, 3, 1, "#b5ecce");
				rect(crest, j, 3, 1, "#e6b475");
				rect(crest - 1, j, 2, 1, "#fff8d4");
				if (noise(y, j) > .5) rect(crest - 5, j, 2, 1, "#defaef");
			}
			continue;
		}
		const land = (dx, dy) => st.tiles[y + dy]?.[x + dx] === ".";
		const X = ox + x * px, Y = oy + y * px;
		const rect = pixelSpace(g, X, Y, px);
		// Wet sand and foam meet at the collision edge. The cutouts keep the tide line irregular.
		for (const [dx, dy] of [[0,-1],[0,1],[-1,0],[1,0]]) {
			if (land(dx, dy)) surf(rect, dx, dy, x + y * 3);
		}
		for (const [dx, dy] of corners) {
			if (!land(dx, 0) || !land(0, dy)) continue;
			rect(dx < 0 ? 0 : 12, dy < 0 ? 0 : 15, 4, 1, "#ab9b7c");
			rect(dx < 0 ? 0 : 14, dy < 0 ? 1 : 14, 2, 1, "#ab9b7c");
		}
	}
}

function drawShallowsCover(g, st, ox, oy, px, x0, x1, y0, y1) {
	const jetty = st.rooms?.find((r) => r.feature === "Broken Jetty");
	const rock = (x, y) => st.tiles[y]?.[x] === "o";
	for (let y = Math.max(0, y0 - 1); y <= y1; y++) for (let x = Math.max(0, x0 - 1); x <= x1; x++) {
		if (!rock(x, y)) continue;
		const rect = pixelSpace(g, ox + x * px, oy + y * px, px);
		const left = rock(x - 1, y) ? 0 : 2, right = rock(x + 1, y) ? 16 : 14;
		const top = rock(x, y - 1) ? 0 : 3, foot = rock(x, y + 1) ? 16 : 14;
		const w = right - left, h = foot - top;
		const pier = jetty && x >= jetty.x0 && x < jetty.x1;
		rect(left + 1, top + 2, w + 1, h + 2, "rgba(41,43,36,.30)");
		if (pier) {
			rect(left, top + 2, w, h - 1, "#524b3b");
			rect(left, top, w, h - 3, "#8d7658");
			rect(left, top, w, 1, "#c1a379");
			rect(left, foot - 5, w, 1, "#baa07b");
			rect(left + 3, top + 4, 1, h - 5, "#675643");
			rect(right - 4, top + 4, 1, h - 6, "#675643");
			rect(left + 2, foot - 4, 1, 1, "#cebc8d");
		} else {
			const split = 5 + Math.floor(noise(x, y, 43) * 6);
			rect(left, top + 3, w, h - 3, "#465752");
			rect(left + (left ? 2 : 0), top + 1, w - (left ? 2 : 0), h - 5, "#778573");
			rect(split, top, right - split, 2, "#a2a98b");
			rect(split + 1, top + 2, right - split - 1, 3, "#919d82");
			rect(left, top + 5, Math.max(2, split - left), 2, "#829176");
			rect(split, top + 5, right - split, 3, "#607267");
			if (!rock(x, y + 1)) {
				rect(left + 1, foot - 5, split - left + 1, 2, "#6a7869");
				rect(right - 4, foot - 4, 2, 3, "#56645a");
				rect(right - 7, foot - 6, 4, 2, "#899069");
			}
		}
	}
}

function drawSurroundings(g, st, ox, oy, px, width, height, pal) {
	const harbor = pal === TOWN;
	const x0 = Math.floor(-ox / px), x1 = Math.ceil((width - ox) / px);
	const y0 = Math.floor(-oy / px), y1 = Math.ceil((height - oy) / px);
	for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
		if (x >= 0 && x < st.w && y >= 0 && y < st.h && (!harbor || st.tiles[y][x] !== "#")) continue;
		const r = pixelSpace(g, ox + x * px, oy + y * px, px);
		if (pal === SHALLOWS) paintLandfallWater(r, st, x, y);
		else if (!harbor) abyss(r, x, y, pal === ASHEN);
		else {
			r(0, 0, 16, 16, TOWN.deep);
			ripples(r, x, y, true);
		}
	}
}

/* DECORATIONS (art.js DECO_PARTS): where each goes is worked out once per map, from
 * the map alone, so the same map is always dressed the same way and the sim never
 * knows. Lights and hangings go on the walls that face INTO a room (a run of wall
 * with plain floor below it): a light at each end of the run, hangings between;
 * growth in a room's corners and now and then along a wall; scatter here and there on
 * open floor. All of it is drawn under everything that moves. */
const placed = new WeakMap();
export function decorations(st) {
	let list = placed.get(st.tiles);
	if (list) return list;
	list = [];
	const at = (x, y) => st.tiles[y]?.[x], wall = (x, y) => isWall(st, x, y);
	const front = new Set();
	for (let y = 0; y < st.h; y++) {
		let start = -1;
		for (let x = 0; x <= st.w; x++) {
			const ok = x < st.w && at(x, y) === "#" && at(x, y + 1) === "." && !deepWall(st, x, y);
			if (ok && start < 0) start = x;
			if (!ok && start >= 0) {
				const L = x - start;
				if (L >= 3) {
					const k = Math.max(2, Math.floor((L - 3) / 3) + 1);
					for (let i = 0; i < k; i++) {
						const p = start + Math.round(1 + i * (L - 3) / (k - 1)), end = i === 0 || i === k - 1;
						if (!end && noise(p, y, 1) > 0.75) continue;
						list.push({ part: end ? "light" : "hang", x: p, y });
						front.add(p + "," + y);
					}
				}
				start = -1;
			}
		}
	}
	for (let y = 0; y < st.h; y++) for (let x = 0; x < st.w; x++) {
		if (at(x, y) !== ".") continue;
		const N = wall(x, y - 1), S = wall(x, y + 1), W = wall(x - 1, y), E = wall(x + 1, y), r = noise(x, y, 2);
		if (N && front.has(x + "," + (y - 1))) continue;           // under a light or hanging
		const corner = (N || S) && (W || E);
		if ((corner && r < (N ? 0.6 : 0.35)) || (!corner && (N || W || E) && r < 0.05))
			list.push({ part: "growth", x, y, dx: W ? 0.3 : E ? 0.7 : 0.25 + 0.5 * noise(x, y, 3) });
		else if (!N && !S && !W && !E && r > 0.965)
			list.push({ part: "scatter", x, y, dx: 0.25 + 0.5 * noise(x, y, 4), dy: 0.25 + 0.5 * noise(x, y, 5) });
	}
	placed.set(st.tiles, list);
	return list;
}
/* A decoration is drawn ONLY from its picture: the stand-in shapes tried first (a
 * yellow block for a torch, a strip for a banner) looked comically bad to the owner
 * (2026-11-19), and a room with nothing on its walls looks better than one with
 * placeholders on them. So a place stays bare until its decorations are made. */
const DECO_Y = { light: 0.55, hang: 0.12, growth: 0.95, scatter: null };   // where on its tile each sits (scatter: its own spot)
function drawDecor(g, st, ox, oy, px, { x0, x1, y0, y1 }, pal, tick, calm) {
	const keys = Object.fromEntries(Object.keys(DECO_Y).map((part) => [part, `deco.${pal.id}.${part}`]));
	if (!Object.values(keys).some(sprite)) return;
	for (const d of decorations(st)) {
		if (d.x < x0 - 1 || d.x > x1 + 1 || d.y < y0 - 1 || d.y > y1 + 1) continue;
		if (pal === TOWN && (d.part !== "scatter" || st.stations?.some(s => Math.abs(s.x - d.x - .5) < 2 && Math.abs(s.y - d.y - .5) < 1.6))) continue;
		if (pal === SHALLOWS && st.rooms?.some(r => (r.feature === "Broken Jetty" || r.kind === "boss") && d.x >= r.x0 && d.x < r.x1)) continue;
		if ((pal === FRACTURE || pal === ASHEN) && (d.part === "light" || d.part === "hang") && hasParapet(st, d.x, d.y)) continue;
		const fy = DECO_Y[d.part];
		const X = ox + (d.x + (d.dx ?? 0.5)) * px, Y = oy + (d.y + (fy ?? d.dy)) * px;
		const light = d.part === "light" && sprite(keys.light), phase = d.x * 7 + d.y * 13;
		if (pal === FRACTURE && light) torchLight(g, X, Y, px, tick + phase, calm);
		drawSprite(g, keys[d.part], X, Y, px, { seed: phase, tick });
		if (light && !calm) ember(g, X, Y - px * 0.13, px, tick + phase, "#ffc278");
	}
}

/* THE ROOM'S EDGES, drawn over the tiles on the art's own pixel grid (one art pixel
 * is a tile / artPx): what makes a room read as a SHAPE rather than wallpaper, after
 * the owner's reference room (2026-11-19) — a thick dark outline wherever wall meets
 * floor, and the floor in shadow along its walls (deepest under the wall to the north,
 * since the light comes from above). The inside of a wall no floor touches is drawn
 * as the dark beyond (in drawMap), so every wall is a band one tile thick. */
const isWall = (st, x, y) => x < 0 || y < 0 || x >= st.w || y >= st.h || st.tiles[y][x] === "#";
const hasParapet = (st, x, y) => (x + y) % 6 === 0 && isWall(st, x - 1, y) && isWall(st, x + 1, y);
export function deepWall(st, x, y) {
	for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (!isWall(st, x + dx, y + dy)) return false;
	return true;
}
const OUTLINE = PALETTE.outline[0], SHADE = "20,17,26";
function drawEdges(g, st, ox, oy, px, { x0, x1, y0, y1 }, fractureMasonry, townMasonry) {
	const a = px / (artPx() || 16), n = (k) => Math.max(1, Math.round(k * a));
	const o = n(2);                                         // the outline: two art pixels
	for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
		const X = Math.floor(ox + x * px), Y = Math.floor(oy + y * px);
		const W = Math.floor(ox + (x + 1) * px) - X, H = Math.floor(oy + (y + 1) * px) - Y;
		const N = isWall(st, x, y - 1), S = isWall(st, x, y + 1), Wl = isWall(st, x - 1, y), E = isWall(st, x + 1, y);
		if (isWall(st, x, y)) {
			if (townMasonry || deepWall(st, x, y)) continue;
			// A wall facing the room below shows its FRONT: the lower part of the tile in
			// shadow under a lit lip, so the wall reads as standing up out of the floor.
			if (!S) {
				const f = n(6);
				g.fillStyle = `rgba(${SHADE},.34)`; g.fillRect(X, Y + H - f, W, f);
				g.fillStyle = "rgba(255,255,255,.16)"; g.fillRect(X, Y + H - f - n(1), W, n(1));
			}
			// The outline: on every side that meets floor, and on the outer side, where
			// the band meets the dark (the reference room has both).
			const out = (dx, dy) => !isWall(st, x + dx, y + dy) || deepWall(st, x + dx, y + dy);
			g.fillStyle = OUTLINE;
			if (out(0, -1)) g.fillRect(X, Y, W, o);
			if (out(0, 1)) g.fillRect(X, Y + H - o, W, o);
			if (out(-1, 0)) g.fillRect(X, Y, o, H);
			if (out(1, 0)) g.fillRect(X + W - o, Y, o, H);
			// an outer corner (floor only on the diagonal) would leave a notch
			if (!out(0, -1) && !out(-1, 0) && out(-1, -1)) g.fillRect(X, Y, o, o);
			if (!out(0, -1) && !out(1, 0) && out(1, -1)) g.fillRect(X + W - o, Y, o, o);
			if (!out(0, 1) && !out(-1, 0) && out(-1, 1)) g.fillRect(X, Y + H - o, o, o);
			if (!out(0, 1) && !out(1, 0) && out(1, 1)) g.fillRect(X + W - o, Y + H - o, o, o);
			if (fractureMasonry) {
				const horizontal = out(0, -1) || out(0, 1), vertical = out(-1, 0) || out(1, 0);
				const corner = horizontal && vertical;
				if (corner || (horizontal && x % 7 === 3) || (vertical && y % 5 === 2))
					drawTile(g, "rift.fracture.buttress", X, Y, W, H);
			}
			continue;
		}
		// The floor's shadow: two steps under a north wall, one beside a side wall.
		const shade = (alpha, x, y, w, h) => { g.fillStyle = `rgba(${SHADE},${alpha})`; g.fillRect(x, y, w, h); };
		if (N) { shade(0.42, X, Y, W, n(3)); shade(0.22, X, Y + n(3), W, n(4)); }
		if (Wl) { shade(0.30, X, Y, n(2), H); shade(0.14, X + n(2), Y, n(2), H); }
		if (E) { shade(0.30, X + W - n(2), Y, n(2), H); shade(0.14, X + W - n(4), Y, n(2), H); }
		if (S) shade(0.16, X, Y + H - n(1), W, n(1));
		if (!N && !Wl && isWall(st, x - 1, y - 1)) shade(0.30, X, Y, n(2), n(3));
		if (!N && !E && isWall(st, x + 1, y - 1)) shade(0.30, X + W - n(2), Y, n(2), n(3));
		// Water and torn floor sit BELOW the floor: an outline round them, their own
		// shadow under the near (north) lip, and the far lip catching the light.
		const t = st.tiles[y][x];
		if (t === "~" || t === "x") {
			const lip = (dx, dy) => { const c = st.tiles[y + dy]?.[x + dx]; return c !== undefined && c !== t && c !== "#"; };
			g.fillStyle = OUTLINE;
			if (lip(0, -1)) g.fillRect(X, Y, W, n(1));
			if (lip(0, 1)) g.fillRect(X, Y + H - n(1), W, n(1));
			if (lip(-1, 0)) g.fillRect(X, Y, n(1), H);
			if (lip(1, 0)) g.fillRect(X + W - n(1), Y, n(1), H);
			if (lip(0, -1)) shade(0.38, X, Y + n(1), W, n(3));
			if (lip(-1, 0)) shade(0.22, X + n(1), Y, n(2), H);
			if (lip(0, 1)) { g.fillStyle = "rgba(255,255,255,.22)"; g.fillRect(X, Y + H - n(2), W, n(1)); }
		}
	}
}

// Architectural details use a 16-unit tile grid, snapped to backing pixels.
function pixelSpace(g, X, Y, px) {
	const scale = px / 16;
	return (x, y, w, h, color) => {
		const left = Math.round(X + x * scale), top = Math.round(Y + y * scale);
		g.fillStyle = color;
		g.fillRect(left, top, Math.round(X + (x + w) * scale) - left, Math.round(Y + (y + h) * scale) - top);
	};
}

// Paint the town's masonry once at 16 pixels per tile. Horizontal courses show
// their cap and front face. Side runs show a narrow stack of capstones between posts.
const townWallLayers = new WeakMap();
const WALL_CAPS = ["#8d8197", "#9c8fa0", "#81768e", "#94869b"];
function drawTownWalls(g, st, ox, oy, px) {
	let layer = townWallLayers.get(st.wallPath);
	if (!layer) {
		layer = g.canvas.ownerDocument.createElement("canvas");
		layer.width = (st.w + 4) * 16;
		layer.height = (st.h + 4) * 16;
		const c = layer.getContext("2d");
		c.translate(32, 32);
		paintTownWalls(c, st.wallPath, st.wallPosts);
		dressCourt(pixelSpace(c, 0, 0, 16), st);
		for (const [x, y] of st.wallPosts) glow(c, x * 16, y * 16 - 5, 26, "#ff994e55");
		for (const s of st.stations) {
			const hue = { shallows:"#3cebdc", fracture:"#af77ff", ashen:"#ff8045" }[s.realm];
			glow(c, s.x * 16, s.y * 16 + 4, 46, (hue || (s.kind === "dream" ? "#6689ff" : "#ff995e")) + "55");
		}
		if (st.fountain) glow(c, st.fountain.x * 16, st.fountain.y * 16, 50, "#36ddd988");
		townWallLayers.set(st.wallPath, layer);
	}
	g.imageSmoothingEnabled = false;
	const left = Math.round(ox - 2 * px), top = Math.round(oy - 2 * px);
	g.drawImage(layer, left, top, Math.round(ox + (st.w + 2) * px) - left, Math.round(oy + (st.h + 2) * px) - top);
}

function paintTownWalls(g, path, posts) {
	const rect = pixelSpace(g, 0, 0, 16);
	const segments = path.map(([x, y], i) => {
		const [nx, ny] = path[(i + 1) % path.length];
		return { x: Math.min(x, nx) * 16, y: Math.min(y, ny) * 16,
			w: Math.abs(nx - x) * 16, h: Math.abs(ny - y) * 16 };
	});
	// Join the ink outlines first, then lay the stones over them.
	for (const { x, y, w, h } of segments) {
		if (w) rect(x - 4, y - 7, w + 8, 15, OUTLINE);
		else rect(x - 6, y - 5, 12, h + 10, OUTLINE);
	}
	for (const { x, y, h } of segments) {
		if (!h) continue;
		rect(x - 4, y - 3, 8, h + 6, "#393147");
		for (let t = 0, i = 0; t < h + 4; t += 8, i++) {
			const span = Math.min(8, h + 4 - t);
			rect(x - 3, y - 2 + t, 6, span - 1, WALL_CAPS[i % WALL_CAPS.length]);
			rect(x - 3, y - 3 + t + span, 6, 1, "#51465e");
		}
	}
	for (const { x, y, w } of segments) {
		if (!w) continue;
		rect(x - 4, y - 5, w + 8, 11, "#3a324a");
		rect(x - 4, y + 4, w + 8, 2, "#302a40");
		for (let t = 0, i = 0; t < w + 8; i++) {
			const span = Math.min(i % 3 === 1 ? 6 : 9, w + 8 - t);
			rect(x - 4 + t, y - 5, span - 1, 5, WALL_CAPS[i % WALL_CAPS.length]);
			rect(x - 4 + t, y, span - 1, 2, "#5d526c");
			rect(x - 4 + t, y + 2, span - 1, 4, i % 2 ? "#40364f" : "#453b54");
			t += span;
		}
	}
	for (const [worldX, worldY] of posts) {
		const x = worldX * 16;
		const top = Math.min(worldY * 16 - 8, g.canvas.height - 20);
		rect(x - 10, top + 1, 20, 18, OUTLINE);
		rect(x - 9, top, 18, 20, OUTLINE);
		rect(x - 8, top + 2, 16, 16, "#483d57");
		rect(x - 8, top + 2, 16, 8, "#9b8da2");
		rect(x - 6, top + 4, 12, 5, "#756981");
		rect(x - 5, top + 9, 10, 1, "#82758c");
		rect(x - 8, top + 10, 16, 2, "#665970");
		rect(x - 8, top + 16, 16, 2, "#3a314a");
	}
}

function stonePier(rect, x, y, w, h) {
	rect(x + 1, y + h - 3, w + 2, 5, "#18142166");
	rect(x, y, w, h, OUTLINE);
	rect(x + 2, y + 2, w - 4, h - 4, "#494157");
	rect(x + 3, y + 2, w - 6, 4, "#82768d");
	rect(x + 4, y + 3, w - 8, 2, "#6b617a");
	rect(x + 3, y + 6, w - 6, 2, "#63586e");
	rect(x + 3, y + h - 5, w - 6, 2, "#322b43");
	rect(x + 2, y + h - 3, w - 4, 1, "#665a73");
}

function drawFractureSupports(g, st, ox, oy, px, { x0, x1, y0, y1 }) {
	const at = (x, y) => st.tiles[y]?.[x];
	// The room templates already group these solid stones into rectangular
	// footprints. Draw each as one support so cover reads as a single object.
	for (let y = Math.max(0, y0 - 2); y <= y1; y++) for (let x = Math.max(0, x0 - 4); x <= x1; x++) {
		if (at(x, y) !== "o" || at(x - 1, y) === "o" || at(x, y - 1) === "o") continue;
		let w = 1, h = 1;
		while (at(x + w, y) === "o") w++;
		while (at(x, y + h) === "o") h++;
		const rect = pixelSpace(g, ox + x * px, oy + y * px, px);
		rect(0, 0, w * 16, h * 16, "#322b41");
		stonePier(rect, 1, 0, w * 16 - 2, h * 16);
		for (let joint = 1; joint < w; joint++) {
			rect(joint * 16, 2, 1, 6, "#494157");
			rect(joint * 16 + (joint % 2 ? -2 : 2), 9, 1, h * 16 - 15, "#393146");
		}
	}
}

function torchLight(g, X, Y, px, tick, calm) {
	const rect = pixelSpace(g, X, Y, px);
	const pulse = calm ? 0.17 : 0.17 + 0.025 * Math.sin(tick * 0.16);
	rect(-15, -3, 30, 9, "rgba(223,122,61,.08)");
	rect(-11, -7, 22, 17, "rgba(224,125,63,.09)");
	rect(-7, -8, 14, 14, `rgba(246,147,65,${pulse})`);
	rect(-4, -8, 8, 9, "rgba(255,168,79,.16)");
}

/* CRACKS (sim.js): a faint seam while closed, a bright flickering one in the second
 * before it opens, and the void while open. */
function drawCracks(g, st, ox, oy, px, calm) {
	if (!st.cracks?.length) return;
	const step = Math.max(1, Math.round(px / artPx()));
	const open = new Set();
	const isVoid = (x, y) => st.tiles[y]?.[x] === "x" || (x >= 0 && x < st.w && open.has(y * st.w + x));
	for (const c of st.cracks) {
		if (c.open) for (const [x, y] of c.tiles) open.add(y * st.w + x);
	}
	for (const c of st.cracks) {
		const group = new Set(c.tiles.map(([x, y]) => y * st.w + x));
		for (const [x, y] of c.tiles) {
			const X = Math.floor(ox + x * px), Y = Math.floor(oy + y * px);
			const W = Math.floor(ox + (x + 1) * px) - X, H = Math.floor(oy + (y + 1) * px) - Y;
			if (c.open) {
				if (!drawTile(g, "tile.fracture.void", X, Y, W, H, x * 7 + y * 13)) {
					g.fillStyle = COLORS.void; g.fillRect(X, Y, W, H);
				}
				g.fillStyle = "#211832";
				if (!isVoid(x, y - 1)) g.fillRect(X, Y, W, step);
				if (!isVoid(x - 1, y)) g.fillRect(X, Y, step, H);
				g.fillStyle = "#675481";
				if (!isVoid(x, y + 1)) g.fillRect(X, Y + H - step, W, step);
				if (!isVoid(x + 1, y)) g.fillRect(X + W - step, Y, step, H);
			} else {
				const pulse = calm || st.tick % 8 < 5;
				if (c.warn) {
					g.fillStyle = pulse ? "rgba(205,168,247,.40)" : "rgba(185,150,255,.23)"; g.fillRect(X, Y, W, H);
				}
				const vertical = group.has((y - 1) * st.w + x) || group.has((y + 1) * st.w + x);
				const rot = vertical ? 0 : Math.PI / 2;
				const alpha = c.warn ? (pulse ? 1 : 0.72) : 0.18;
				if (!drawSprite(g, "rift.fracture.crack", X + W / 2, Y + H / 2, px, { rot, alpha })) {
					g.fillStyle = c.warn ? COLORS.seamHot : COLORS.seam;
					g.fillRect(X + px * 0.15, Y + px * 0.45, px * 0.7, Math.max(1, px * (c.warn ? 0.10 : 0.06)));
				}
			}
		}
	}
}

/* The doors of rooms that still hold enemies (sim.js): a faint red veil before the
 * room is entered (shots stop there; you can walk through), iron bars once it is
 * sealed. A cleared room's doorway is plain floor. */
function drawDoors(g, st, ox, oy, px, motion, tick, calm) {
	if (!st.doorCols) return;
	const Y = Math.floor(oy + (st.doorY - 1) * px), H = px * 3;
	const paneled = st.dungeonId === "fracture" && sprite("rift.fracture.gate");
	st.doorCols.forEach((room, x) => {
		if (room < 0) return;
		const X = Math.floor(ox + x * px), W = Math.floor(ox + (x + 1) * px) - X;
		const cover = !calm && motion ? motion.door(room, tick) : Number(st.sealed === room);
		if (st.roomLeft[room] > 0 && cover < 1) {
			const coast = st.dungeonId === "shallows";
			g.fillStyle = coast ? "#b51b4b69" : COLORS.veil; g.fillRect(X, Y, W, H);
			g.fillStyle = coast ? "#ffac98" : COLORS.veilEdge; g.fillRect(X + px * 0.45, Y, Math.max(1, px * 0.1), H);
		}
		if (cover <= 0) return;
		const height = Math.ceil(H * cover);
		if (paneled) {
			g.save();
			g.beginPath(); g.rect(X, Y, W, height); g.clip();
			g.fillStyle = "#281f34"; g.fillRect(X, Y, W, height);
			for (let i = 0; i < 3; i++) drawTile(g, "rift.fracture.gate", X, Math.floor(Y + height - H + i * px), W, Math.ceil(px));
			g.restore();
		} else {
			g.fillStyle = COLORS.bars; g.fillRect(X, Y, W, height);
			const coastal = st.dungeonId === "shallows";
			const rail = coastal ? "#aa9b76" : "#735851";
			const ix = Math.max(2, Math.round(W * 0.08));
			g.fillStyle = rail;
			g.fillRect(X + ix, Y, ix, height); g.fillRect(X + W - ix * 2, Y, ix, height);
			for (let y = Y + ix; y < Y + height; y += Math.max(4, Math.round(px * 0.48))) {
				g.fillStyle = rail; g.fillRect(X + ix, y, W - ix * 2, Math.min(ix, Y + height - y));
				g.fillStyle = "#e88776"; g.fillRect(X + Math.floor(W / 2) - ix, y, ix * 2, Math.min(2, Y + height - y));
			}
		}
	});
}

function circle(g, x, y, r, fill) {
	g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fillStyle = fill; g.fill();
}

function pixel(g, x, y, px, color, width = 1) {
	const k = Math.max(1, Math.round(px / artPx()));
	g.fillStyle = color;
	g.fillRect(Math.round(x), Math.round(y), width * k, k);
}

function ember(g, X, Y, px, tick, color) {
	const t = (tick % 46) / 46;
	if (t < 0.68) pixel(g, X + px * (0.03 + 0.15 * Math.sin(t * 5)), Y - px * t * 0.5, px, color);
}

function orbit(g, X, Y, px, tick, color) {
	for (let i = 0; i < 3; i++) {
		const a = tick / 17 + i * 2 * Math.PI / 3;
		pixel(g, X + Math.cos(a) * px * 0.33, Y + Math.sin(a) * px * 0.22, px, color);
	}
}

function shadow(g, X, Y, px, r = 0.36) {
	g.beginPath(); g.ellipse(X, Y + px * 0.2, px * r, px * r * 0.34, 0, 0, 2 * Math.PI);
	g.fillStyle = "rgba(13,9,17,.32)"; g.fill();
}

const ARENA_INK = {
	shallows: ["#7c82776c", "#c9c5a288", "#6b8b8277"],
	fracture: ["#2019278a", "#66567599", "#87709a80"],
	ashen: ["#241c2199", "#88614c99", "#a7684780"],
};

function drawArenaMark(g, boss, sx, sy, px, realm) {
	if (!boss || (realm === "shallows" && sprite("ground.sanctum"))) return;
	const X = sx(boss.homeX), Y = sy(boss.homeY), [shade, rim, inlay] = ARENA_INK[realm] || ARENA_INK.shallows;
	if (X < -5 * px || X > g.canvas.width + 5 * px || Y < -4 * px || Y > g.canvas.height + 4 * px) return;
	if (realm === "ashen" || realm === "fracture") {
		const key = realm === "ashen" ? "ground.foundry" : "ground.schism";
		if (drawTile(g, key, Math.round(X - px * 4.5), Math.round(Y - px * 3.5), Math.round(px * 9), Math.round(px * 7))) return;
	}
	if (realm === "shallows") {
		const rx = 4.15 * px, ry = 2.75 * px;
		g.lineWidth = px * 0.095; g.strokeStyle = "#737d70aa";
		g.beginPath(); g.ellipse(X, Y, rx, ry, 0, 0, Math.PI * 2); g.stroke();
		g.lineWidth = px * 0.045; g.strokeStyle = "#e0cba099";
		g.beginPath(); g.ellipse(X, Y - px * 0.09, rx, ry, 0, 0, Math.PI * 2); g.stroke();
		g.fillStyle = shade;
		g.beginPath(); g.ellipse(X, Y, 1.13 * px, 0.76 * px, 0, 0, Math.PI * 2); g.fill();
		const rect = pixelSpace(g, X, Y, px);
		for (const i of [-1, 1]) {
			rect(i * 19 - 3, -1, 6, 2, inlay);
			rect(-1, i * 13 - 2, 2, 4, inlay);
		}
		for (let i = 0; i < 12; i++) {
			const a = i * Math.PI / 6;
			const seal = pixelSpace(g, X + Math.cos(a) * rx, Y + Math.sin(a) * ry, px);
			seal(-2, -2, 4, 4, "#788578");
			seal(-2, -2, 4, 1, "#b7b398");
		}
		return;
	}
	g.fillStyle = shade;
	g.strokeStyle = rim;
	g.lineWidth = px * 0.065;
	g.beginPath(); g.ellipse(X, Y, 2.45 * px, 1.9 * px, 0, 0, Math.PI * 2); g.fill(); g.stroke();
	g.strokeStyle = inlay;
	g.beginPath(); g.ellipse(X, Y, 2.21 * px, 1.67 * px, 0, 0, Math.PI * 2); g.stroke();
	const rect = pixelSpace(g, X, Y, px);
	if (realm === "fracture") {
		g.beginPath(); g.moveTo(X - 1.7 * px, Y + px * 0.3); g.lineTo(X - px * 0.5, Y - px * 0.4);
		g.lineTo(X + px * 0.1, Y + px * 0.35); g.lineTo(X + px * 1.75, Y - px * 0.3); g.stroke();
	} else {
		for (const i of [-2, -1, 0, 1, 2]) rect(i * 10 - 2, -12, 4, 24, inlay);
	}
}

function drawShallowsLight(g, st, sx, sy, px, width, height) {
	if (!g.createRadialGradient) return;
	for (const room of st.rooms || []) {
		const X = sx((room.x0 + room.x1) / 2), Y = sy(st.doorY - 2), radius = px * 5;
		if (X + radius < 0 || X - radius > width || Y + radius < 0 || Y - radius > height) continue;
		const light = g.createRadialGradient(X, Y, 0, X, Y, radius);
		light.addColorStop(0, room.kind === "boss" ? "rgba(235,223,170,.20)" : "rgba(254,233,178,.15)");
		light.addColorStop(1, "rgba(254,233,178,0)");
		g.fillStyle = light;
		g.fillRect(X - radius, Y - radius, radius * 2, radius * 2);
	}
}

function drawRiftExit(g, X, Y, px, deeper, tick, calm) {
	const rect = pixelSpace(g, X, Y, px);
	if (deeper && g.createRadialGradient) {
		const r = px * 1.4, y = Y - px * 0.24;
		const glow = g.createRadialGradient(X, y, 0, X, y, r);
		glow.addColorStop(0, "#ffc17865");
		glow.addColorStop(1, "#e8615a00");
		circle(g, X, y, r, glow);
	}
	shadow(g, X, Y + px * 0.12, px, 0.56);
	if (deeper) {
		// The opening recedes to an ember-lit stairwell between two stone piers.
		rect(-14, 5, 28, 5, "#231b25");
		rect(-12, -11, 24, 18, "#231b25");
		rect(-9, -16, 18, 12, "#30232c");
		rect(-6, -19, 12, 8, "#30232c");
		rect(-11, -10, 22, 15, "#72464a");
		rect(-8, -15, 16, 12, "#9d5a50");
		rect(-5, -18, 10, 7, "#bb795d");
		rect(-3, -17, 6, 2, "#e7ae75");
		rect(-6, -12, 12, 16, "#602e3b");
		rect(-4, -14, 8, 10, "#391f32");
		rect(-2, -13, 4, 8, "#b15a5b");
		rect(-1, -12, 2, 6, "#f58d66");
		rect(0, -11, 1, 4, "#ffe3ad");
		for (const x of [-11, 7]) {
			rect(x, -8, 4, 14, "#58404a");
			rect(x, -8, 4, 2, "#b78062");
			rect(x, -2, 4, 1, "#312632");
			rect(x, 3, 4, 2, "#98604f");
			rect(x - 1, 6, 6, 2, "#3d2e37");
		}
		rect(-5, -5, 10, 3, "#b87156"); rect(-4, -5, 8, 1, "#eeaa66");
		rect(-6, -1, 12, 4, "#92534b"); rect(-5, -1, 10, 1, "#f4ba79");
		rect(-7, 4, 14, 4, "#6e4246"); rect(-6, 4, 12, 1, "#f9c68f");
		rect(-8, 9, 16, 2, "#cb88545c");
		if (!calm) {
			ember(g, X - px * 0.25, Y + px * 0.25, px, tick, "#ffd591");
			ember(g, X + px * 0.22, Y + px * 0.16, px, tick + 16, "#ef9762");
		}
		return;
	}
	rect(-10, -11, 20, 18, "#172331"); rect(-7, -15, 14, 24, "#172331");
	rect(-9, -9, 18, 16, "#91bcca"); rect(-6, -13, 12, 21, "#91bcca");
	rect(-6, -8, 12, 14, "#345985"); rect(-4, -10, 8, 17, "#538db0");
	rect(-3, -6, 6, 11, "#8dc9df"); rect(-9, 7, 18, 2, "#446676");
	if (!calm) orbit(g, X, Y - px * 0.22, px, tick, "#c7faff");
}

function arrivalLift(motion, item, tick, px) {
	const t = clamp01((motion?.age(item, tick) ?? 20) / 20);
	return Math.abs(Math.sin(t * Math.PI * 1.65)) * (1 - t) * px * 0.58;
}

/* Where the world sits on the canvas: it follows the player (at `at`, the drawn —
 * interpolated — position), clamped so the map never scrolls past its edge. The page
 * uses it too, to turn the mouse into aim. */
/* The dungeon camera FOLLOWS the player everywhere (owner's ask, 2026-11-18: it
 * sat still at the start until you walked off the map's edge); the void past the
 * map is drawn as the background. The town still fits its plaza to the stage. */
export function camera(st, width, height, px, at = st.p, follow = false) {
	// The whole scrolling world shares one backing-pixel origin.
	if (follow) return { ox: Math.round(width / 2 - at.x * px), oy: Math.round(height / 2 - at.y * px) };
	const vw = width / px, vh = height / px;
	const cx = st.w < vw ? st.w / 2 : Math.max(vw / 2, Math.min(st.w - vw / 2, at.x));
	const cy = st.h < vh ? st.h / 2 : Math.max(vh / 2, Math.min(st.h - vh / 2, at.y));
	return { ox: width / 2 - cx * px, oy: height / 2 - cy * px };
}

/* One frame, at `px` pixels a tile. `at(obj)` is where to DRAW a moving thing —
 * the page passes its position interpolated between the last two ticks, so motion
 * is smooth at any refresh rate while the simulation stays a fixed 60 Hz. */
const here = (o) => o;
export function draw(g, st, { width, height, px, aim, notes = [], at = here, bagBest = () => ({ tier: 1 }),
	calm = false, aiming = false, ui = 1, dpr = 1, bossName = "The boss", motion = null, frameTick = st.tick }) {
	const p = st.p, pp = at(p);
	const { ox, oy } = camera(st, width, height, px, pp, true);
	const sx = (x) => ox + x * px, sy = (y) => oy + y * px;

	const pal = PALETTES[st.dungeonId] || SHALLOWS;
	g.fillStyle = pal.deep; g.fillRect(0, 0, width, height);
	drawMapCached(g, st, ox, oy, px, width, height, pal, frameTick, calm);
	drawArenaMark(g, st.enemies.find((e) => e.type === "boss"), sx, sy, px, pal.id);
	drawCracks(g, st, ox, oy, px, calm);
	drawDoors(g, st, ox, oy, px, motion, frameTick, calm);
	g.save(); if (calm) g.globalAlpha *= 0.52;
	drawAbilityFx(g, st, sx, sy, px, pp, calm);
	if (st.shield) {
		circle(g, sx(st.shield.x), sy(st.shield.y), px * st.shield.r, COLORS.shield);
		g.strokeStyle = "#fff0b7"; g.lineWidth = Math.max(2, px * 0.08);
		g.beginPath(); g.arc(sx(st.shield.x), sy(st.shield.y), px * st.shield.r, 0, Math.PI * 2); g.stroke();
	}
	g.restore();
	drawHazards(g, st, sx, sy, px, calm, motion);

	for (const h of st.pickups) {                     // healing: green, a cross
		const X = sx(h.x), ground = sy(h.y), s = px * 0.16;
		const Y = ground - (calm ? 0 : px * (0.08 + 0.07 * Math.sin(frameTick / 13 + h.x)) + arrivalLift(motion, h, frameTick, px));
		circle(g, X, ground, px * 0.3, "rgba(111,211,106,.28)");
		g.fillStyle = COLORS.heal; g.fillRect(X - s * 1.5, Y - s / 2, s * 3, s); g.fillRect(X - s / 2, Y - s * 1.5, s, s * 3);
	}
	for (const b of st.bags) {                        // loot: the color of its best item
		const X = sx(b.x), ground = sy(b.y), best = bagBest(b);
		const Y = ground - (calm ? 0 : arrivalLift(motion, b, frameTick, px));
		shadow(g, X, ground - px * 0.14, px, 0.27);
		const col = best.unique ? UNIQUE_COLOR : TIER_COLORS[best.tier] || COLORS.bag;
		const glint = best.unique && !calm ? 1 - clamp01((motion?.age(b, frameTick) ?? 40) / 35) : 0;
		if (best.unique) {
			circle(g, X, Y, px * 0.48, "rgba(255,216,94,.22)");
		} else if (best.tier >= 3) circle(g, X, Y, px * 0.42, col + "33");
		if (drawSprite(g, "town.bag", X, Y, px)) {
			const clasp = pixelSpace(g, X, Y, px);
			if (best.unique) {
				clasp(-2, 1, 4, 3, "#623f28"); clasp(-1, 1, 2, 2, "#ffe393");
			} else clasp(-2, 2, 4, 1, col);
		} else {
			g.fillStyle = col; g.fillRect(X - px * 0.22, Y - px * 0.18, px * 0.44, px * 0.38);
			g.fillStyle = "rgba(20,16,10,.55)"; g.fillRect(X - px * 0.22, Y - px * 0.06, px * 0.44, px * 0.05);
		}
		if (glint > 0) {
			const rect = pixelSpace(g, X + px * 0.22, Y - px * 0.29, px);
			g.save(); g.globalAlpha *= glint;
			rect(-4, -1, 9, 2, "#ffda87"); rect(-1, -4, 2, 9, "#ffda87"); rect(-1, -1, 2, 2, "#fff5c9");
			g.restore();
		}
	}
	for (const f of st.floor || []) {                 // what the player put down: pale, a bundle
		const X = sx(f.x), Y = sy(f.y);
		g.fillStyle = "#c9cfd6"; g.fillRect(X - px * 0.18, Y - px * 0.16, px * 0.36, px * 0.32);
		g.fillStyle = "#6c747d"; g.fillRect(X - px * 0.18, Y - px * 0.04, px * 0.36, px * 0.05);
	}
	if (st.portal) drawRiftExit(g, sx(st.portal.x), sy(st.portal.y), px, false, frameTick, calm);
	if (st.deeper) drawRiftExit(g, sx(st.deeper.x), sy(st.deeper.y), px, true, frameTick, calm);

	for (const e of st.enemies) {
		const body = motion?.body(e);
		if (e.dormant) continue;
		if (e.hp <= 0) {
			const age = frameTick - (body?.defeatedAt ?? -Infinity);
			const boss = e.type === "boss";
			const duration = boss ? 48 : DEFEAT_TICKS;
			if (age >= 0 && age < duration && (!calm || boss)) {
				const t = age / duration, X = sx(e.x), Y = sy(e.y);
				g.save(); g.globalAlpha *= 1 - t;
				drawEnemyBody(g, st, e, X, Y + px * t * 0.32, px,
					COLORS[e.form || e.type] || COLORS.boss, true, body?.facing, null, frameTick, calm ? 0 : t);
				g.restore();
				if (!calm) fragments(g, X, Y, px, age, 0, COLORS[e.form || e.type] || "#f9945a", true);
				if (boss && !calm) {
					g.strokeStyle = "rgba(243,218,168," + ((1 - t) * 0.52) + ")";
					g.lineWidth = Math.max(2, px * 0.05);
					g.beginPath(); g.ellipse(X, Y, px * (0.6 + t * 1.7), px * (0.26 + t * 0.9), 0, 0, Math.PI * 2); g.stroke();
				}
			}
			continue;
		}
		const ep = at(e), X = sx(ep.x), Y = sy(ep.y), r = e.r * px;
		// The Breach's fault lines: dashed, thickening until they tear.
		if (e.faults && e.faultT > 0 && e.active) {
			const k = 1 - e.faultT / FAULT.tele;
			g.strokeStyle = `rgba(255,90,74,${0.3 + 0.55 * k})`; g.lineWidth = Math.max(1, px * (0.05 + 0.22 * k));
			g.setLineDash?.([px * 0.3, px * 0.2]);
			for (const [vx, vy, len] of e.faults) { g.beginPath(); g.moveTo(X, Y); g.lineTo(X + vx * len * px, Y + vy * len * px); g.stroke(); }
			g.setLineDash?.([]);
		}
		// Telegraphs: what is about to fire says so, and says where.
		if (e.tele > 0 && e.active && e.phase !== 0) {
			g.strokeStyle = COLORS.tele; g.lineWidth = Math.max(1, px * 0.05);
			g.setLineDash([px * 0.22, px * 0.13]);
			if (e.toX || e.toY) {                         // a blink: where it will land
				const k = 1 - e.tele / 40;
				g.strokeStyle = COLORS[e.form || e.type] || COLORS.tele;
				g.setLineDash?.([px * 0.18, px * 0.14]);
				g.beginPath(); g.arc(sx(e.toX), sy(e.toY), r * (1.4 - 0.4 * Math.min(1, k)), 0, Math.PI * 2); g.stroke();
			} else if (e.type === "shooter" || e.type === "splitter") {
				g.beginPath(); g.moveTo(X, Y); g.lineTo(sx(pp.x), sy(pp.y)); g.stroke();
			} else {
				const grow = e.type === "boss" && e.phase === 0 ? 1.6 : 1 + (1 - e.tele / 50) * 0.8;
				g.beginPath(); g.arc(X, Y, r * grow + px * 0.2, 0, Math.PI * 2); g.stroke();
			}
			g.setLineDash([]);
		}
		if (e.burnUntil > st.tick) {                      // burning (the Ember Loop): an orange ring
			g.strokeStyle = "#ff8a3c"; g.lineWidth = Math.max(1, px * 0.06);
			g.beginPath(); g.arc(X, Y, r + px * 0.1, 0, Math.PI * 2); g.stroke();
		}
		// Reduced flashing (a setting): a hit tints, and the boss's turn holds still.
		const col = e.flash > 0 ? (calm ? "#f3b9a8" : "#fff3ea")
			: e.form === "breach" || e.form === "pyre" ? COLORS[e.form] : e.type === "smolder" && e.lit ? COLORS.smolderLit : COLORS[e.type];
		const facing = e.tele > 0 || !body?.pace ? { x: pp.x - ep.x, y: pp.y - ep.y } : body.facing;
		if (e.type === "boss" && e.active && !calm) {
			const rise = clamp01((frameTick - (body?.awakenedAt ?? -Infinity)) / 68);
			const accent = e.form === "pyre" ? "#ff943c" : e.form === "breach" ? "#ee8bff" : "#68fff2";
			if (rise < 1 || e.phase === 0) {
				glow(g, X, Y - px * .28, px * 2.7, accent + "66");
				g.save();
				for (let i = 0; i < 22; i++) {
					const t = (frameTick / 58 + noise(i, 21)) % 1;
					g.globalAlpha = Math.sin(Math.PI * t) * (e.phase === 0 ? .75 : 1 - rise);
					pixel(g, X + (noise(i, 3) - .5) * px * 4, Y + (.6 - t * 3) * px, px, accent, 2);
				}
				g.restore();
			}
		}
		drawEnemyBody(g, st, e, X, Y, px, col, calm, facing, body, frameTick);
		if (e.ward > 0) {                                 // Warded: one pip per hit it will still ignore
			const n = e.ward, gap = px * 0.16, w0 = (n - 1) * gap, py = Y + r + px * 0.2;
			for (let k = 0; k < n; k++) circle(g, X - w0 / 2 + k * gap, py, Math.max(1.5, px * 0.055), COLORS.ward);
		}
		if (e.type !== "boss" && e.active && e.hp < e.maxHp) {
			const w = Math.max(px * 0.8, r * 2);
			g.fillStyle = "rgba(0,0,0,.55)"; g.fillRect(X - w / 2, Y - r - px * 0.28, w, px * 0.09);
			g.fillStyle = COLORS.hp; g.fillRect(X - w / 2, Y - r - px * 0.28, w * (e.hp / e.maxHp), px * 0.09);
		}
	}

	const launch = drawPlayer(g, p, sx(pp.x), sy(pp.y), px, aim, st.classId, calm, frameTick, motion?.body(p), aiming);
	if (p.hp > 0) drawPlayerBars(g, st, sx(pp.x), sy(pp.y), px);
	if (!calm && (st.status === "recalled" || st.status === "complete")) transport(g, sx(pp.x), sy(pp.y), px, (frameTick - st.tick) / 52);

	drawShots(g, st.bullets, sx, sy, px, at, calm, frameTick, { launch, flatLaunch: st.classId === "diviner" });
	if (st.status === "dead" && st.lastHit?.x != null) {
		const x = sx(st.lastHit.x), y = sy(st.lastHit.y), r = px * 0.56;
		g.strokeStyle = "#331e29"; g.lineWidth = Math.max(4, px * 0.11);
		g.beginPath(); g.arc(x, y, r, 0, 2 * Math.PI); g.stroke();
		g.strokeStyle = "#ffb59d"; g.lineWidth = Math.max(2, px * 0.045);
		g.setLineDash([r * 0.44, r * 0.23]); g.stroke(); g.setLineDash([]);
	}
	if (!calm) {
		for (const hit of st.damageNumbers || []) {
			const age = frameTick - (hit.until - 36);
			if (hit.foe && age >= 0 && age < 9) {
				fragments(g, sx(hit.x), sy(hit.y + .26), px, age, Math.atan2(hit.y - pp.y, hit.x - pp.x), "#ffb34d");
				if (age < 7) drawSprite(g, "shot.impact", sx(hit.x), sy(hit.y + 0.26), px, { size: 0.8, alpha: 1 - age / 7 });
			}
		}
	}
	drawDamageNumbers(g, st.damageNumbers || [], sx, sy, px, st.tick);
	const hudScale = Math.max(18, Math.floor(Math.min(height / 12, width / 16)));
	drawNotes(g, notes, width, height, hudScale);
	drawBossBar(g, st, { width, ui: ui * dpr, name: bossName, motion, calm, narrow: width / dpr < 720 });
	drawMinimap(g, st, { width, ui, dpr, bagBest, player: pp });
}

/* One enemy's body at (X, Y): its picture, facing the player, when there is one —
 * a hit flashes it brighter — else its greybox shape in `col`. Exported for the art
 * gallery, which draws every enemy on every rift's floor. */
export function drawEnemyBody(g, st, e, X, Y, px, col, calm = false, facing = null, body = null, tick = st.tick, defeat = 0) {
	const kind = e.form || e.type, key = "enemy." + kind, r = e.r * px;
	const hover = kind === "radial" || kind === "shard" || kind === "flicker" || kind === "pyre";
	const step = calm ? 0 : Math.abs(gait(body, e.type === "boss" ? 2 : 1.24));
	const windup = e.active && e.tele > 0 && !calm ? Math.min(1, e.tele / 16) : 0;
	const release = calm ? 0 : clamp01(1 - (tick - (body?.releasedAt ?? -Infinity)) / 10);
	const lift = calm ? 0 : hover ? 0.10 + 0.065 * Math.sin((tick + (e.homeX || 0) * 31) / 13) : step * 0.075;
	const squash = 1 + release * 0.08 - windup * 0.12 - defeat * 0.68;
	const stretch = 1 - release * 0.065 + windup * 0.07 + defeat * 0.13;
	const bossShift = e.type === "boss" && e.active && e.hp > 0 && e.phase !== 1;
	const frames = sprite(key)?.sheet.frames;
	const frame = frames === 3 ? enemyPose(e, body, tick) : e.type === "boss" && frames === 2 ? Number(bossShift) : null;
	const opt = { facing, tick, stretch: stretch + (bossShift ? 0.045 : 0), squash, frame,
		size: kind === "pyre" && frames !== 3 ? 1.55 : 1 };
	if (!defeat) shadow(g, X, Y, px, e.r * 0.92);
	if (bossShift && e.phase === 0) {
		g.strokeStyle = "#e0f5fa9c";
		g.lineWidth = Math.max(1, px * 0.045);
		g.beginPath(); g.ellipse(X, Y + px * 0.26, r * 1.18, r * 0.58, 0, 0, Math.PI * 2); g.stroke();
	}
	Y -= lift * px;
	if (drawSprite(g, key, X, Y, px, opt)) {
		if (e.flash > 0) {
			g.save(); g.globalCompositeOperation = "lighter";
			drawSprite(g, key, X, Y, px, { ...opt, alpha: calm ? 0.25 : 0.55 });
			g.restore();
		}
		return;
	}
	const shapeFx = windup || release || defeat;
	if (shapeFx) {
		g.save(); g.translate(X, Y); g.scale(stretch, squash); g.translate(-X, -Y);
	}
	if (e.type === "chaser") {
		g.save(); g.translate(X, Y); g.rotate(Math.PI / 4); g.fillStyle = col; g.fillRect(-r * 0.8, -r * 0.8, r * 1.6, r * 1.6); g.restore();
	} else if (e.type === "shooter") {
		g.beginPath(); g.moveTo(X, Y - r); g.lineTo(X + r, Y + r * 0.8); g.lineTo(X - r, Y + r * 0.8); g.closePath(); g.fillStyle = col; g.fill();
	} else if (e.type === "radial") {
		circle(g, X, Y, r, col); circle(g, X, Y, r * 0.45, "#5c1b3f");
	} else if (e.type === "shard") {                    // a crystal: a diamond with a cross
		g.beginPath(); g.moveTo(X, Y - r * 1.2); g.lineTo(X + r, Y); g.lineTo(X, Y + r * 1.2); g.lineTo(X - r, Y); g.closePath();
		g.fillStyle = col; g.fill();
		g.fillStyle = "#1d3a4a"; g.fillRect(X - r * 0.12, Y - r * 0.6, r * 0.24, r * 1.2); g.fillRect(X - r * 0.6, Y - r * 0.12, r * 1.2, r * 0.24);
	} else if (e.type === "splitter" || e.type === "splinter") {   // a split hexagon
		g.beginPath();
		for (let k = 0; k < 6; k++) { const a = Math.PI / 6 + k * Math.PI / 3; g[k ? "lineTo" : "moveTo"](X + Math.cos(a) * r, Y + Math.sin(a) * r); }
		g.closePath(); g.fillStyle = col; g.fill();
		if (e.type === "splitter") { g.fillStyle = "#3a160d"; g.fillRect(X - r * 0.08, Y - r, r * 0.16, r * 2); }
	} else if (e.type === "flicker") {                  // a ring that is not all there
		g.strokeStyle = col; g.lineWidth = Math.max(2, r * 0.45);
		g.beginPath(); g.arc(X, Y, r * 0.75, 0.3, Math.PI * 2 - 0.3); g.stroke();
		circle(g, X, Y, r * 0.25, col);
	} else if (e.type === "cinder") {                   // a flame: a teardrop pointing up
		g.beginPath(); g.moveTo(X, Y - r * 1.3); g.quadraticCurveTo(X + r * 1.1, Y + r * 0.2, X, Y + r);
		g.quadraticCurveTo(X - r * 1.1, Y + r * 0.2, X, Y - r * 1.3); g.fillStyle = col; g.fill();
		circle(g, X, Y + r * 0.3, r * 0.35, "#fff1c2");
	} else if (e.type === "kiln") {                     // a squat oven with a glowing mouth
		g.fillStyle = col; g.fillRect(X - r, Y - r * 0.9, r * 2, r * 1.8);
		g.fillStyle = "#2a1410"; g.fillRect(X - r * 0.55, Y - r * 0.1, r * 1.1, r * 0.7);
		g.fillStyle = e.tele > 0 ? "#ffd27a" : "#ff8a3c"; g.fillRect(X - r * 0.4, Y + r * 0.05, r * 0.8, r * 0.45);
	} else if (e.type === "smolder") {                  // a banked coal: dull until hit, then it glows
		circle(g, X, Y, r, col);
		g.strokeStyle = e.lit ? "#fff1c2" : "#ff7a2e"; g.lineWidth = Math.max(1, px * (e.lit ? 0.07 : 0.04));
		g.beginPath(); g.moveTo(X - r * 0.5, Y - r * 0.2); g.lineTo(X, Y + r * 0.15); g.lineTo(X + r * 0.45, Y - r * 0.35);
		g.moveTo(X, Y + r * 0.15); g.lineTo(X + r * 0.1, Y + r * 0.6); g.stroke();
	} else if (e.form === "pyre") {                     // the Pyre: a ring of flame tongues round a white-hot heart
		const n = 10, spin = calm ? 0 : tick * 0.03;
		g.beginPath();
		for (let k = 0; k < n * 2; k++) { const a = spin + k * Math.PI / n, rr = k % 2 ? r * 0.7 : r * 1.12; g[k ? "lineTo" : "moveTo"](X + Math.cos(a) * rr, Y + Math.sin(a) * rr); }
		g.closePath(); g.fillStyle = e.phase === 0 && !calm && st.tick % 10 < 5 ? "#fff3ea" : col; g.fill();
		circle(g, X, Y, r * 0.5, "#ffd27a");
		circle(g, X, Y, r * 0.26, "#fff7ec");
	} else if (e.form === "breach") {                   // the Breach: a torn violet star
		const n = 8, spin = calm ? 0 : tick * 0.02;
		g.beginPath();
		for (let k = 0; k < n * 2; k++) { const a = spin + k * Math.PI / n, rr = k % 2 ? r * 0.55 : r * 1.05; g[k ? "lineTo" : "moveTo"](X + Math.cos(a) * rr, Y + Math.sin(a) * rr); }
		g.closePath(); g.fillStyle = e.phase === 0 && !calm && st.tick % 10 < 5 ? "#fff3ea" : col; g.fill();
		circle(g, X, Y, r * 0.38, COLORS.void);
	} else {
		circle(g, X, Y, r, e.phase === 0 && !calm && st.tick % 10 < 5 ? "#fff3ea" : col);
		circle(g, X, Y, r * 0.55, "#5a1424");
	}
	if (shapeFx) g.restore();
}

/* The boss's health across the top of the stage while it fights (design §19.1),
 * with a mark at half: the phase change. */
function drawBossBar(g, st, { width, ui, name, narrow, motion, calm }) {
	const b = st.enemies.find((e) => e.type === "boss" && e.active && e.hp > 0);
	if (!b) return;
	const W = Math.min(width * (narrow ? 0.44 : 0.36), 480 * ui), H = Math.max(6, 9 * ui), X = width / 2 - W / 2;
	const Y = (narrow ? 114 : width / ui < 1080 ? 78 : 36) * ui;
	const age = st.tick - (motion?.body(b)?.awakenedAt ?? -Infinity);
	g.fillStyle = "#151429ed"; g.fillRect(X - 12 * ui, Y - 30 * ui, W + 24 * ui, H + 40 * ui);
	g.strokeStyle = "#c29a62"; g.lineWidth = Math.max(1, ui);
	g.strokeRect(X - 12 * ui, Y - 30 * ui, W + 24 * ui, H + 40 * ui);
	if (!calm && age < 75) {
		const pulse = Math.sin(Math.PI * age / 75);
		glow(g, width / 2, Y, W * .5, "#ffe4a050");
		g.fillStyle = "#ffdc93";
		for (const s of [-1, 1]) g.fillRect(width / 2 + s * (W / 2 + 10 * ui), Y - 5 * ui, s * pulse * W * .15, 2 * ui);
	}
	g.font = `600 ${Math.round(14 * ui)}px "Cinzel", Georgia, serif`;
	g.textAlign = "center"; g.textBaseline = "middle";
	g.fillStyle = "rgba(10,12,14,.75)"; g.fillText(name, width / 2 + 1, Y - 11 * ui + 1.5);
	g.fillStyle = "#f6c2bc"; g.fillText(name, width / 2, Y - 11 * ui);
	g.textAlign = "left";
	g.fillStyle = "rgba(10,12,14,.78)"; g.fillRect(X - 3, Y - 3, W + 6, H + 6);
	g.fillStyle = "#3a1f24"; g.fillRect(X, Y, W, H);
	g.fillStyle = b.phase === 0 ? "#93c2c7" : COLORS.boss; g.fillRect(X, Y, W * (b.hp / b.maxHp), H);
	if (b.phase === 1) { g.fillStyle = "rgba(255,240,235,.8)"; g.fillRect(X + W / 2 - 1, Y - 2, 2, H + 4); }
	if (b.phase === 0) {
		label(g, "Phase change · Invulnerable", width / 2, Y + H + 13 * ui, 30 * ui, "#e0f5fa");
	} else if (b.ward > 0) {
		g.font = `${Math.round(11 * ui)}px "Crimson Pro", Georgia, serif`;
		g.fillStyle = COLORS.ward; g.textAlign = "right";
		g.fillText(`Warded ×${b.ward}`, X + W, Y + H + 10 * ui);
		g.textAlign = "left";
	}
}

/* The minimap, top right under the timer (design §19.1: it replaces off-screen
 * arrows). The dungeon is one line of rooms, so the whole map fits a strip: a
 * room still to fight is dark, the sealed one red, a cleared one green-gray; the
 * player, the portals and the loot bags are dots on it. */
const MINI = { open: "#5c645f", ahead: "#2f3437", sealed: "#a5443f", cleared: "#4f7262", boss: "#4a2a33" };
const miniRuns = new WeakMap();
function minimapRuns(st) {
	// Geometry only changes on seal or clear. Frame draws still use live markers.
	const key = st.sealed + ":" + st.roomLeft.map((n) => Number(n > 0)).join("");
	const cached = miniRuns.get(st);
	if (cached?.key === key) return cached.runs;
	const runs = [], roomOf = new Array(st.w).fill(-1);
	st.rooms.forEach((r, i) => { for (let x = r.x0; x < r.x1; x++) roomOf[x] = i; });
	const colorAt = (x) => {
		const i = roomOf[x];
		if (i < 0) return MINI.open;
		if (st.sealed === i) return MINI.sealed;
		if (st.roomLeft[i] > 0) return st.rooms[i].kind === "boss" ? MINI.boss : MINI.ahead;
		return st.rooms[i].kind === "entrance" ? MINI.open : MINI.cleared;
	};
	for (let y = 0; y < st.h; y++) {                          // floor, in runs of one color
		const row = st.tiles[y];
		let x = 0;
		while (x < st.w) {
			if (row[x] === "#") { x++; continue; }
			const c = colorAt(x);
			let e = x + 1;
			while (e < st.w && row[e] !== "#" && colorAt(e) === c) e++;
			runs.push([x, y, e - x, c]);
			x = e;
		}
	}
	miniRuns.set(st, { key, runs });
	return runs;
}

function drawMinimap(g, st, { width, ui, dpr, bagBest, player = st.p }) {
	if (!st.rooms?.length) return;
	const W = Math.min(width * 0.33, 196 * ui * dpr), m = W / st.w, H = st.h * m;
	const X = width - 16 * dpr - W, Y = 54 * dpr;
	g.fillStyle = "rgba(16,21,27,.90)"; g.fillRect(X - 5, Y - 5, W + 10, H + 10);
	for (const [x, y, span, color] of minimapRuns(st)) {
		g.fillStyle = color; g.fillRect(X + x * m, Y + y * m, span * m + 0.5, m + 0.5);
	}
	const dot = (o, r, c) => circle(g, X + o.x * m, Y + o.y * m, Math.max(1.5, r * ui * dpr), c);
	for (const b of st.bags) { const best = bagBest(b); dot(b, 2, best.unique ? UNIQUE_COLOR : TIER_COLORS[best.tier] || COLORS.bag); }
	const outline = (o, color, path) => {
		const x = X + o.x * m, y = Y + o.y * m, r = Math.max(2.5 * dpr, Math.min(4 * dpr, H * 0.36));
		g.beginPath(); path(x, y, r);
		g.strokeStyle = "#16191e"; g.lineWidth = 3 * dpr; g.stroke();
		g.strokeStyle = color; g.lineWidth = dpr; g.stroke();
	};
	const diamond = (x, y, r) => { g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath(); };
	const boss = st.enemies.find((e) => e.type === "boss" && e.hp > 0);
	if (boss) outline({ x: boss.homeX, y: boss.homeY }, "#ffa4a0", diamond);
	const sealed = st.rooms[st.sealed];
	if (sealed) outline({ x: sealed.x0, y: st.doorY + 0.5 }, "#ffd2b2", (x, y, r) => {
		g.moveTo(x - r / 2, y - r); g.lineTo(x - r / 2, y + r);
		g.moveTo(x + r / 2, y - r); g.lineTo(x + r / 2, y + r);
	});
	for (const [portal, color] of [[st.portal, COLORS.portal], [st.deeper, COLORS.deeper]]) {
		if (portal) outline(portal, color, (x, y, r) => g.rect(x - r, y - r, 2 * r, 2 * r));
	}
	dot(player, 3.8, "#181b22");
	dot(player, 2.8, "#ffffff");
}

/* The blast footprint is filled from the moment it appears. Brighter heat grows
 * inside it before impact, then spreads across the burning ground. */
function drawHazards(g, st, sx, sy, px, calm, motion) {
	for (const spot of motion?.scorch() || []) {
		const fade = (1 - (st.tick - spot.at) / 35) * 0.38;
		circle(g, sx(spot.x), sy(spot.y), px * spot.r * 0.94, "rgba(41,29,36," + fade + ")");
	}
	for (const f of st.embers || []) {                // the player's own fire: pale blue, white at heart
		const left = f.until - st.tick, fade = Math.min(1, left / TPS);
		const flick = calm ? 1 : 0.85 + 0.15 * Math.sin((st.tick + f.y * 7) * 0.35);
		circle(g, sx(f.x), sy(f.y), px * f.r, `rgba(120,214,255,${((calm ? 0.12 : 0.28) * fade * flick).toFixed(3)})`);
		circle(g, sx(f.x), sy(f.y), px * f.r * 0.55, `rgba(230,250,255,${(0.2 * fade * flick).toFixed(3)})`);
	}
	burningGround(g, st.fires, sx, sy, px, st.tick, calm);
	for (const m of st.mortars || []) {
		const k = Math.min(1, Math.max(0, 1 - (m.at - st.tick) / (m.d || MORTAR.delay)));
		const vent = m.src === VENT.impact;
		const x = sx(m.x), y = sy(m.y), r = px * m.r;
		circle(g, x, y, r, vent ? "#9c581f80" : "#9b332c80");
		const hot = r * Math.sqrt(k);
		if (hot > 0 && g.createRadialGradient) {
			const heat = g.createRadialGradient(x, y, 0, x, y, hot);
			heat.addColorStop(0, vent ? "#ffbd5fd9" : "#ff926cd9");
			heat.addColorStop(1, vent ? "#ffbd5f00" : "#ff926c00");
			circle(g, x, y, hot, heat);
		} else circle(g, x, y, hot, vent ? "#ffbd5f80" : "#ff926c80");
	}
}

/* What an ability leaves on the ground: the Paladin's field (gold, around the player),
 * a falling star (its spot ringed, filling as it comes) and its blast, and the
 * Ninja's counter — a white ring while it is ready to catch a hit, a solid guard
 * just after, and a gold ring while the next shot is countered. Shared by the town. */
function drawAbilityFx(g, st, sx, sy, px, pp, calm) {
	const p = st.p, lw = Math.max(1, px * 0.05);
	if (st.slowUntil > st.tick) {
		const c = st.slowAt || pp;                          // the Anchor Orb's field stays where it was cast
		circle(g, sx(c.x), sy(c.y), px * (st.slowR || 3), COLORS.slow);
		g.strokeStyle = COLORS.paladin; g.lineWidth = lw;
		g.beginPath(); g.arc(sx(c.x), sy(c.y), px * (st.slowR || 3), 0, Math.PI * 2); g.stroke();
	}
	for (const f of st.starfalls || []) {
		const k = Math.min(1, Math.max(0, 1 - (f.at - st.tick) / STARFALL_DELAY));
		const X = sx(f.x), Y = sy(f.y), radius = px * f.r;
		g.lineWidth = lw;
		g.beginPath();
		for (let i = 0; i < 8; i++) {
			const a = (i - 2) * Math.PI / 4, r = radius * (i % 2 ? 0.48 : 1);
			g[i ? "lineTo" : "moveTo"](X + Math.cos(a) * r, Y + Math.sin(a) * r);
		}
		g.closePath();
		g.fillStyle = "rgba(109,190,235," + (0.08 + k * 0.20) + ")"; g.fill();
		g.strokeStyle = "#bceaf9"; g.stroke();
		circle(g, X, Y, radius * 0.14 * k, "#e0f7ff");
		if (!calm && k > 0.45) {
			drawSprite(g, "shot.bolt", sx(f.x), sy(f.y) - px * (1 - k) * 3.2, px, { rot: Math.PI / 2, size: 1.1 });
		}
	}
	for (const b of st.blasts || []) {
		const a = Math.max(0, (b.until - st.tick) / 18);
		circle(g, sx(b.x), sy(b.y), px * b.r * (1.1 - 0.1 * a), b.hot ? `rgba(255,140,70,${(0.75 * a).toFixed(3)})` : `rgba(255,240,190,${(0.75 * a).toFixed(3)})`);
	}
	const X = sx(pp.x), Y = sy(pp.y), R = px * (p.r + 0.22);
	if (p.counterUntil >= st.tick) {
		g.strokeStyle = "rgba(255,255,255,.85)"; g.lineWidth = Math.max(1.5, px * 0.06);
		g.beginPath(); g.arc(X, Y, R, 0, Math.PI * 2); g.stroke();
	}
	if (p.guardUntil > st.tick) circle(g, X, Y, R, "rgba(255,255,255,.35)");
	if (p.empower > 0) {                                    // the next shot is countered: gold, as it will be
		circle(g, X, Y, R * 1.2, "rgba(255,196,80,.22)");
		g.strokeStyle = "#ffb43c"; g.lineWidth = Math.max(1.5, px * 0.05);
		g.beginPath(); g.arc(X, Y, R * 1.2, 0, Math.PI * 2); g.stroke();
	}
}

/* A countered (empowered) shot is drawn as its own thing (owner's ask, 2026-11-18):
 * a gold-white core twice the size, a pulsing halo and a long gold trail, so the
 * one doubled shot is unmistakable in a crowd of ordinary ones. */
function drawPowerTrail(g, X, Y, b, px) {
	const L = px * 0.09, pulse = 0.75 + 0.25 * Math.sin((b.x + b.y) * 3);
	g.lineCap = "round";
	g.strokeStyle = "rgba(255,196,80,.35)"; g.lineWidth = Math.max(4, px * 0.42);
	g.beginPath(); g.moveTo(X, Y); g.lineTo(X - b.vx * L, Y - b.vy * L); g.stroke();
	g.strokeStyle = "rgba(255,240,200,.9)"; g.lineWidth = Math.max(2, px * 0.14);
	g.beginPath(); g.moveTo(X, Y); g.lineTo(X - b.vx * L * 0.6, Y - b.vy * L * 0.6); g.stroke();
	g.lineCap = "butt";
	circle(g, X, Y, px * 0.5 * pulse, "rgba(255,206,92,.28)");
}

const PLAYER_SHOTS = { bolt: "bolt", slash: "slash", star: "star", blade: "blade", gale: "gale", flare: "flare" };

/* Keep the hostile core the size of the collision circle. Each projectile PNG has
 * a one-pixel transparent border; friendly trails and empowered shots are cosmetic. */
function shotSprite(g, b, X, Y, px) {
	const friendly = b.owner === "p";
	const type = friendly
		? (b.power ? "power" : b.shard ? "blade" : PLAYER_SHOTS[b.look] || "player")
		: hostileShot(b);
	const key = "shot." + type, rec = sprite(key);
	if (!rec) return false;
	const size = friendly ? 1 : 2 * b.r * artPx() / Math.max(1, rec.sheet.h - 2);
	const rot = type === "star" ? (b.life || 0) * 0.35 : Math.atan2(b.vy, b.vx);
	return drawSprite(g, key, X, Y, px, { rot, size });
}
export function drawShots(g, bullets, sx, sy, px, at, calm = false, tick = 0, { launch = null, flatLaunch = false } = {}) {
	for (const b of bullets) {
		const bp = at(b);
		let X = sx(bp.x), Y = sy(bp.y);
		if (b.owner === "p" && !calm && b.launchedAt != null) {
			const age = tick - b.launchedAt;
			if (!flatLaunch) Y -= px * 0.34 * clamp01(1 - age / 10);
			if (launch?.tick === b.launchedAt) {
				// Blend back to the same path used after release. If the muzzle is
				// farther along that path, hold the lead until the bullet catches up.
				const k = clamp01(1 - age / 3);
				const dx = launch.x - X, dy = launch.y - Y, speed = Math.hypot(b.vx, b.vy) || 1;
				const ux = b.vx / speed, uy = b.vy / speed;
				const lead = Math.max(0, dx * ux + dy * uy) * (1 - k);
				X += dx * k + ux * lead;
				Y += dy * k + uy * lead;
			}
		}
		if (b.owner === "p" && b.power && !calm) drawPowerTrail(g, X, Y, b, px);
		if (b.owner !== "p" && b.dmg >= 30 && !b.shard) {
			const r = Math.max(3, b.r * px);
			g.save(); g.translate(X, Y); g.rotate(Math.atan2(b.vy, b.vx));
			g.fillStyle = "#3b202c";
			g.beginPath(); g.moveTo(-r * 2.2, 0); g.lineTo(-r / 2, -r * 0.8);
			g.lineTo(0, 0); g.lineTo(-r / 2, r * 0.8); g.closePath(); g.fill(); g.restore();
		}
		if (shotSprite(g, b, X, Y, px)) {
			if (!calm && b.owner === "p" && !b.power && b.look !== "slash") {
				g.strokeStyle = "rgba(194,242,250,.32)"; g.lineWidth = Math.max(1, px * 0.04);
				g.beginPath(); g.moveTo(X - b.vx * px * 0.012, Y - b.vy * px * 0.012);
				g.lineTo(X - b.vx * px * 0.043, Y - b.vy * px * 0.043); g.stroke();
			}
			continue;
		}
		if (b.owner === "p" && b.look === "flare") {         // the Flare Bow's flare: a bright ball of fire
			circle(g, X, Y, px * 0.24, "rgba(120,214,255,.45)");
			circle(g, X, Y, px * 0.14, "#e6faff");
		} else if (b.owner === "p" && b.look === "star") {   // a spinning four-point star
			const r = px * 0.2 * (b.power ? 2 : 1), a = (b.x + b.y) * 2.4;
			g.fillStyle = b.power ? "#fff1c2" : "#dfe7ea";
			g.beginPath();
			for (let i = 0; i < 8; i++) {
				const rr = i % 2 ? r * 0.38 : r, t = a + (i * Math.PI) / 4;
				g.lineTo(X + Math.cos(t) * rr, Y + Math.sin(t) * rr);
			}
			g.closePath(); g.fill();
			if (b.power) { g.strokeStyle = "#ffb43c"; g.lineWidth = Math.max(1.5, px * 0.05); g.stroke(); }
		} else if (b.owner === "p") {
			g.strokeStyle = b.power ? "#fff1c2" : COLORS.playerShot;
			g.lineWidth = Math.max(2, b.r * px * (b.power ? 2 : 0.9));
			const tail = b.look === "blade" ? 0.022 : 0.03;
			g.beginPath(); g.moveTo(X, Y); g.lineTo(X - b.vx * tail * px, Y - b.vy * tail * px); g.stroke();
		} else if (b.shard) {                                 // a shatter shard: a crystal that will burst
			const r = b.r * px * 1.2;
			g.beginPath(); g.moveTo(X, Y - r); g.lineTo(X + r * 0.7, Y); g.lineTo(X, Y + r); g.lineTo(X - r * 0.7, Y); g.closePath();
			g.fillStyle = COLORS.enemyShotHeavy; g.fill();
			g.strokeStyle = "rgba(255,240,235,.9)"; g.lineWidth = Math.max(1, px * 0.05); g.stroke();
		} else {
			circle(g, X, Y, b.r * px * 1.15, "rgba(255,240,235,.9)");
			circle(g, X, Y, b.r * px, b.dmg >= 30 ? COLORS.enemyShotHeavy : COLORS.enemyShot);
		}
	}
}

/* The player faces travel until an attack takes over. At rest, keep the last
 * visible direction even as the walk cycle slows or the pointer moves. */
export function drawPlayer(g, p, PX, PY, px, aim, classId = "ranger", calm = false, tick = 0, motion = null, aiming = false) {
	const stride = calm ? 0 : gait(motion, 1.76);
	const shot = p.shotPose, cast = p.castPose;
	const shotAge = tick - (shot?.tick ?? -Infinity), castAge = tick - (cast?.tick ?? -Infinity);
	const attacking = shotAge >= 0 && shotAge < 5, casting = castAge >= 0 && castAge < 15;
	const cursor = aim && Math.hypot(aim.x, aim.y) > 0.16 ? aim : null;
	const key = "player." + classId;
	const sheet = sprite(key)?.sheet;
	const diviner = classId === "diviner" && sheet?.frames === 6;
	const posed = classId !== "diviner" && sheet?.frames === 9;
	const shotPose = shotAge >= 0 && shotAge < 9 ? shot : null;
	const pose = shotPose || (casting && castAge < shotAge ? cast : null);
	const poseAge = pose === shot ? shotAge : castAge;
	const release = !calm && (diviner && attacking || posed && !!pose && poseAge < 4);
	const windingUp = aiming && p.fireCd > 0 && p.fireCd <= 5;
	const attackAim = shotPose || (release && pose) || (aiming && cursor) || pose;
	const previous = motion?.shownFacing ?? motion?.facing;
	const direction = attackAim || (!aiming && motion?.moving ? motion.facing : previous);
	// Both diagonals should start on the weapon-facing side row, even if the
	// player was facing up or down before firing. Keep the shot's aim through recovery.
	const facing = spriteFacing(attackAim ? { x: attackAim.x * 1.25, y: attackAim.y } : direction, previous);
	if (motion) motion.shownFacing = facing;
	const charge = !calm && casting ? Math.sin(Math.PI * castAge / 15) : 0;
	const defeat = !calm && motion?.defeatedAt != null ? clamp01((tick - motion.defeatedAt) / DEFEAT_TICKS) : 0;
	// Each pose has all three steps. The longer sheets also have a recovery pose.
	const step = stride >= 0.5 ? 1 : stride <= -0.5 ? 2 : 0;
	const column = diviner ? (release ? 3 : 0) : !calm && (pose || windingUp) ? (release ? 6 : 3) : 0;
	const opt = { facing, tick, stride, frame: diviner || posed ? step + column : null,
		stretch: 1 + defeat * 0.12, squash: 1 - defeat * 0.63 };
	const color = COLORS[classId] || COLORS.player;
	if (sheet) glow(g, PX, PY - px * .26, px * .98, "#9be8ff44");
	shadow(g, PX, PY, px, .47);
	if (charge > 0.04) {
		g.save(); g.globalAlpha *= 0.55 * charge;
		g.strokeStyle = color; g.lineWidth = Math.max(1, px * 0.038);
		g.beginPath(); g.arc(PX, PY, px * (0.48 + 0.3 * castAge / 15), 0, Math.PI * 2); g.stroke();
		g.restore();
	}
	if (!calm && attacking && (!release || shot.look === "slash")) {
		g.save(); g.globalAlpha *= (1 - shotAge / 5) * 0.72;
		if (shot.look === "slash") {
			const a = Math.atan2(shot.y, shot.x);
			g.strokeStyle = "#fff0cc"; g.lineWidth = Math.max(1, px * 0.045);
			g.beginPath(); g.arc(PX, PY - px * 0.22, px * 0.62, a - 0.42, a + 0.42); g.stroke();
		} else {
			pixel(g, PX + shot.x * px * 0.58, PY + (shot.y * 0.58 - 0.34) * px, px, "#f4fdff");
		}
		g.restore();
	}
	// Walking and attacks change local art and effects, never the body's anchor.
	PY += px * defeat * 0.15;
	if (drawSprite(g, key, PX, PY, px, opt)) {
		if (p.hurt > 0) {
			g.save(); g.globalCompositeOperation = "lighter";
			drawSprite(g, key, PX, PY, px, { ...opt, alpha: calm ? 0.25 : 0.55 });
			g.restore();
		}
		if (release) {
			const { w, h, anchor } = sheet, scale = px / artPx();
			const points = diviner ? [[21.5, 10.5], [24.5, 10.5], [5.5, 8.5]]
				: classId === "ranger" ? [[20, 22], [26, 11], [5, 2]]
				: classId === "paladin" ? [[20, 21], [25, 10], [5, 4]] : [[18, 21], [24, 11], [8, 6]];
			const [tipX, tipY] = points[facing?.x ? 1 : facing?.y < 0 ? 2 : 0];
			const x = Math.round(PX) + (tipX - w * anchor[0]) * scale * (facing?.x < 0 ? -1 : 1);
			const y = Math.round(PY) + (tipY - h * anchor[1]) * scale;
			g.save();
			g.globalAlpha *= 1 - (diviner ? shotAge : poseAge) / 5;
			pixel(g, x - scale, y - scale, px, "#e5ffff", 3);
			g.restore();
			return { x, y, tick: (diviner ? shot : pose).tick };
		}
		return null;
	}
	const pr = p.r * px * (1 - defeat * 0.4);
	const body = color;
	circle(g, PX, PY, pr + px * 0.06, p.hurt > 0 ? (calm ? "#e2564e" : "#ffffff") : "#1d5f6a");
	circle(g, PX, PY, pr, body);
	circle(g, PX, PY, pr * 0.42, COLORS.playerCore);
	if (direction || facing) {
		const { x, y } = direction || facing, l = Math.hypot(x, y) || 1;
		g.strokeStyle = COLORS.playerCore; g.lineWidth = Math.max(1.5, px * 0.06);
		g.beginPath(); g.moveTo(PX + x / l * pr * 1.2, PY + y / l * pr * 1.2);
		g.lineTo(PX + x / l * pr * 1.9, PY + y / l * pr * 1.9); g.stroke();
	}
}

function drawDamageNumbers(g, numbers, sx, sy, px, tick) {
	g.font = `bold ${Math.round(Math.max(13, px * 0.38))}px "Crimson Pro", Georgia, serif`;
	g.textAlign = "center"; g.textBaseline = "middle";
	for (const f of numbers) {
		// Yours: red, "-7", over the player. What you dealt: pale gold, "7", over the enemy.
		const rise = ((f.foe ? 36 : 45) - (f.until - tick)) * 0.018;
		const n = Number.isInteger(f.amount) ? String(f.amount) : f.amount.toFixed(1);
		const text = f.foe ? n : `-${n}`, y = sy(f.y - (f.foe ? 0.25 : 0.55) - rise);
		if (f.foe && rise < 0.10) drawSprite(g, "shot.impact", sx(f.x), sy(f.y), px, { alpha: 1 - rise / 0.10 });
		g.fillStyle = "rgba(16,18,20,.8)"; g.fillText(text, sx(f.x) + 1, y + 1.5);
		g.fillStyle = f.foe ? "#ffe9a6" : COLORS.damage; g.fillText(text, sx(f.x), y);
	}
	g.textAlign = "left";
}

function label(g, text, X, Y, px, color = "#f4efe4", dpr = 1) {
	g.font = `600 ${Math.round(Math.max(12 * dpr, px * 0.36))}px "Cinzel", Georgia, serif`;
	g.textAlign = "center"; g.textBaseline = "middle";
	g.fillStyle = "rgba(10,12,14,.75)"; g.fillText(text, X + 1, Y + 1.5);
	g.fillStyle = color; g.fillText(text, X, Y);
	g.textAlign = "left";
}

/* The town (town.js): flagstones, the vault, the forge, a portal per realm. The
 * station in reach glows, and the prompt for it sits at the bottom of the view. */
const PROMPT = { vault: "Open the vault", forge: "Use the forge", dream: "Practice a rift", portal: "Enter" };

function drawTownCourt(g, st, ox, oy, px, tick, calm) {
	const at = (x, y) => pixelSpace(g, ox + x * px, oy + y * px, px);
	if (sprite("deco.town.light")) {
		for (const x of [4.4, 17.6]) {
			const X = ox + x * px, Y = oy + px * 0.55, phase = tick + x * 13;
			torchLight(g, X, Y, px, phase, calm);
			drawSprite(g, "deco.town.light", X, Y, px, { tick });
			if (!calm) ember(g, X, Y - px * 0.1, px, phase, "#ffc278");
		}
	}
	for (const x of [2.8, 8.5, 13.5, 19.2]) {
		drawSprite(g, "deco.town.hang", ox + x * px, oy + px * 0.42, px, { tick });
	}

	if (st.fountain) {
		const rim = at(st.fountain.x, st.fountain.y);
		// Trace the existing cross-shaped basin so the stone lip matches the water.
		const boundary = [[-16, -24], [16, -24], [16, -8], [32, -8], [32, 8], [16, 8],
			[16, 24], [-16, 24], [-16, 8], [-32, 8], [-32, -8], [-16, -8]];
		for (let i = 0; i < boundary.length; i++) {
			const [x, y] = boundary[i], [nx, ny] = boundary[(i + 1) % boundary.length];
			const left = Math.min(x, nx), top = Math.min(y, ny);
			const w = Math.abs(nx - x), h = Math.abs(ny - y);
			rim(left - 3, top - 3, w + 6, h + 6, OUTLINE);
		}
		for (let i = 0; i < boundary.length; i++) {
			const [x, y] = boundary[i], [nx, ny] = boundary[(i + 1) % boundary.length];
			const left = Math.min(x, nx), top = Math.min(y, ny);
			const w = Math.abs(nx - x), h = Math.abs(ny - y);
			rim(left - 1, top - 2, w + 2, h + 4, "#797088");
			rim(left, top, w || 1, h || 1, "#a499ac");
		}
	}
}

export function drawTown(g, st, { width, height, px, at = here, notes = [], prompt = null, aim = null,
	dps = () => 0, auto = false, aiming = false, calm = false, motion = null, frameTick = st.tick, realmLocks = {},
	dpr = 1, practiceGuide = false }) {
	const pp = at(st.p);
	const { ox, oy } = camera(st, width, height, px, pp);
	const sx = (x) => ox + x * px, sy = (y) => oy + y * px;
	g.fillStyle = TOWN.deep; g.fillRect(0, 0, width, height);
	drawMapCached(g, st, ox, oy, px, width, height, TOWN, frameTick, calm);
	const dressed = sprite("tile.town.wall") && sprite("town.fountain");
	if (dressed) {
		drawTownCourt(g, st, ox, oy, px, frameTick, calm);
		harborLife(g, sx, sy, px, frameTick, calm);
	}
	if (st.fountain) {
		const X = sx(st.fountain.x), Y = sy(st.fountain.y);
		if (drawSprite(g, "town.fountain", X, Y, px, { size: 1.38 }) && !calm) {
			for (let i = 0; i < 3; i++) {
				const t = ((frameTick + i * 15) % 45) / 45, side = i - 1;
				pixel(g, X + px * side * (0.09 + t * 0.24), Y - px * (0.07 + Math.sin(t * Math.PI) * 0.36),
					px, t > 0.7 ? "#6cb3d3" : "#c5edf5");
			}
		}
	}

	for (const s of st.stations) {
		const X = sx(s.x), Y = sy(s.y), lit = st.near === s.id;
		const locked = Boolean(realmLocks[s.realm]);
		const gate = s.kind === "portal" || s.kind === "dream";
		const key = "town." + (s.kind === "portal" ? s.realm : s.kind);
		const phase = frameTick + s.x * 21, pulse = calm ? 0.5 : 0.5 + 0.5 * Math.sin(phase / 14);
		if (sprite(key)) {
			if (lit) glow(g, X, Y + px * 0.25, px * 1.5, "#fff3be99");
			drawSprite(g, key, X, Y, px, { tick: frameTick, alpha: locked ? 0.78 : 1, size: gate ? 1.2 : 1 });
			if (gate && !locked) glow(g, X, Y + px * 0.18, px * (0.68 + 0.1 * pulse), s.realm === "ashen" ? "#ffae5077" : "#76faff77");
			if (s.kind === "forge") glow(g, X, Y + px * 0.38, px * (0.87 + 0.1 * pulse), "#ff913585");
			if (!calm && gate && !locked) orbit(g, X, Y - px * 0.21, px, phase, s.realm === "ashen" ? "#ffc278" : "#c3ecff");
			if (!calm && s.kind === "forge") chimney(g, X, Y, px, phase);
			if (!calm && s.kind === "forge") ember(g, X, Y - px * 0.16, px, phase, "#ffc278");
			if (!calm && lit && s.kind === "vault" && phase % 80 < 10) pixel(g, X, Y + px * 0.1, px, "#ffe6ac");
		} else if (gate) {
			const core = s.kind === "dream" ? COLORS.dream : COLORS.realm;
			circle(g, X, Y, px * (0.95 + 0.12 * pulse), lit ? "rgba(205,198,251,.45)" : "rgba(157,143,242,.28)");
			circle(g, X, Y, px * 0.7, core);
			circle(g, X, Y, px * 0.48, "#2a2350");
			circle(g, X, Y, px * (0.2 + 0.06 * pulse), COLORS.portal);
		} else {
			const W = s.hw * 2 * px, H = s.hh * 2 * px;
			if (lit) { g.fillStyle = "rgba(205,198,251,.35)"; g.fillRect(X - W / 2 - px * 0.14, Y - H / 2 - px * 0.14, W + px * 0.28, H + px * 0.28); }
			if (s.kind === "vault") {                    // a chest: wood, a gold band and lock
				g.fillStyle = COLORS.vault; g.fillRect(X - W / 2, Y - H / 2, W, H);
				g.fillStyle = "#58391f"; g.fillRect(X - W / 2, Y - H / 2, W, H * 0.38);
				g.fillStyle = COLORS.vaultTrim; g.fillRect(X - W / 2, Y - H * 0.14, W, H * 0.1);
				g.fillRect(X - px * 0.13, Y - H * 0.2, px * 0.26, px * 0.34);
			} else {                                    // a forge: stone hearth, the fire showing
				g.fillStyle = COLORS.forge; g.fillRect(X - W / 2, Y - H / 2, W, H);
				const glow = 0.75 + 0.25 * pulse;
				circle(g, X, Y + H * 0.08, px * 0.5 * glow, "rgba(239,138,58,.4)");
				circle(g, X, Y + H * 0.08, px * 0.3, COLORS.forgeFire);
				g.fillStyle = "#33373c"; g.fillRect(X - W / 2, Y - H / 2, W, H * 0.22);
			}
		}
		if (locked) {
			const lock = pixelSpace(g, X, Y + px * 0.6, px);
			lock(-4, -4, 8, 8, "#26202e"); lock(-2, -3, 4, 4, "#baa688");
			lock(-1, -2, 2, 3, "#26202e"); lock(-3, 0, 6, 3, "#baa688"); lock(0, 1, 1, 1, "#574b50");
		}
		if (s.kind !== "portal" || px / dpr >= 25 || lit || (!st.near && s.realm === "shallows")) {
			label(g, s.label, X, Y - (gate ? px * 1.25 : s.hh * px + px * 0.42), px,
				lit ? "#ffffff" : locked ? "#bdb3c9" : "#e6e1f7", dpr);
		}
	}

	// What the player put down here: a small bag in its color, ringed while in reach.
	for (const f of st.floor || []) {
		const X = sx(f.x), Y = sy(f.y);
		if (st.nearFloor === f.key) circle(g, X, Y, px * 0.38, "rgba(255,255,255,.28)");
		if (f.color) circle(g, X, Y, px * 0.32, f.color + "99");
		if (!drawSprite(g, "town.bag", X, Y, px)) {
			circle(g, X, Y, px * 0.24, "#2b2418");
			circle(g, X, Y, px * 0.18, f.color || COLORS.bag);
		}
	}

	// The practice posts: a straw target on a stake, and what it is taking a second.
	if (practiceGuide && st.posts.length) {
		const post = st.posts.reduce((best, q) => Math.abs(st.p.x - q.x) < Math.abs(st.p.x - best.x) ? q : best);
		const side = post.x < st.w / 2 ? -1 : 1;
		const X = sx(post.x + side * 0.7), Y = sy(post.y - 1.55), R = px * 0.38;
		circle(g, X, Y, R, "rgba(157,224,198,.17)");
		g.strokeStyle = "#c6e9c7"; g.lineWidth = Math.max(1, px * 0.038);
		g.setLineDash([R * 0.42, R * 0.23]);
		g.beginPath(); g.arc(X, Y, R, 0, Math.PI * 2); g.stroke();
		g.setLineDash([]);
		label(g, "Stand here", X, Y + px * 0.72, px, "#d8efcf", dpr);
	}
	for (const q of st.posts) {
		const X = sx(q.x), Y = sy(q.y), R = q.r * px;
		const since = frameTick - (q.hits?.at(-1)?.t ?? -Infinity);
		const sway = !calm && since >= 0 && since < 13 ? Math.sin(since * 0.56) * (1 - since / 13) * 0.18 : 0;
		if (!drawSprite(g, "town.target", X, Y, px, { size: q.r / 0.45, rot: sway })) {
			g.fillStyle = "#5a4127"; g.fillRect(X - px * 0.07, Y, px * 0.14, R * 1.3);
			circle(g, X, Y, R, "#c9a25e");
			circle(g, X, Y, R * 0.66, "#efe3c4");
			circle(g, X, Y, R * 0.33, "#c0503f");
		}
		const d = dps(q);
		// Below the stake: the hit numbers float up from above the post.
		if (d > 0) label(g, `${d} / s`, X, Y + R * 1.3 + px * 0.38, px, "#e9c25a", dpr);
	}
	drawHazards(g, st, sx, sy, px, calm);              // the player's own fire (the town has no other)
	drawAbilityFx(g, st, sx, sy, px, pp, calm);
	const launch = drawPlayer(g, st.p, sx(pp.x), sy(pp.y), px, aim, st.classId, calm, frameTick, motion?.body(st.p), aiming);
	if (!calm && st.arrivedAt != null) transport(g, sx(pp.x), sy(pp.y), px, .4 + (frameTick - st.arrivedAt) / 40);
	drawShots(g, st.bullets, sx, sy, px, at, calm, frameTick, { launch, flatLaunch: st.classId === "diviner" });
	g.font = `bold ${Math.round(Math.max(12, px * 0.4))}px "Crimson Pro", Georgia, serif`;
	g.textAlign = "center"; g.textBaseline = "middle";
	for (const f of st.floats) {
		const age = 40 - (f.until - st.tick);
		if (age < 6) drawSprite(g, "shot.impact", sx(f.x), sy(f.y + 0.55), px, { alpha: (6 - age) / 6 });
		g.fillStyle = "#fff4d6"; g.fillText(f.text, sx(f.x), sy(f.y - age * 0.012));
	}
	g.textAlign = "left";

	if (prompt) {
		g.font = `${Math.round(Math.max(14 * dpr, px * 0.42))}px "Crimson Pro", Georgia, serif`;
		const w = Math.min(width - 12 * dpr, g.measureText(prompt).width + 32 * dpr), Y = height - Math.max(28 * dpr, px * 0.9);
		g.fillStyle = "rgba(16,18,20,.78)"; g.fillRect(width / 2 - w / 2, Y - 17 * dpr, w, 34 * dpr);
		g.fillStyle = "#f4efe4"; g.textAlign = "center"; g.textBaseline = "middle";
		g.fillText(prompt, width / 2, Y + dpr, w - 12 * dpr);
		g.textAlign = "left";
	}
	drawNotes(g, auto ? [...notes, { text: "Auto-fire", color: "#e9c25a" }] : notes, width, height, px);
}

/* What the prompt for a station says, given whether it can be used now. */
export function promptFor(station, ready = true, bind = "E") {
	if (!station) return null;
	if (station.kind === "portal") return ready ? bind + " · Enter " + station.label : "Make a character to enter";
	if (station.kind === "dream" && !ready) return "Make a character to practice";
	return bind + " · " + PROMPT[station.kind];
}

function drawPlayerBars(g, st, x, y, px) {
	const p = st.p, s = st.stats;
	const w = Math.max(14, Math.round(px * 0.9)), h = Math.max(3, Math.round(px * 0.1));
	const left = Math.round(x - w / 2), top = Math.round(y + px * 0.47), gap = 2;
	const fill = (ratio) => Math.round(w * clamp01(ratio));
	g.fillStyle = "#14111a"; g.fillRect(left - 1, top - 1, w + 2, h * 2 + gap + 2);
	g.fillStyle = "#34383d"; g.fillRect(left, top, w, h);
	g.fillStyle = "#8d9298"; g.fillRect(left, top, fill(recoveryLimit(st) / s.maxHp), h);
	g.fillStyle = "#83dc78"; g.fillRect(left, top, fill(p.hp / s.maxHp), h);

	// As in Boss Rush, the blue bar brightens when the ability is ready.
	const my = top + h + gap, cost = s.abilityKind ? (s.abilityCost ?? ABILITY_COST) : 0;
	const ready = s.abilityKind && p.mp >= cost && !(p.abilityCd > 0);
	g.fillStyle = "#1a2238"; g.fillRect(left, my, w, h);
	g.fillStyle = ready ? "#6fd0ff" : "#3f6fa8"; g.fillRect(left, my, fill(p.mp / s.maxMp), h);
	if (cost > 0 && cost < s.maxMp) {
		g.fillStyle = "#f4efe4"; g.fillRect(left + fill(cost / s.maxMp) - 1, my - 1, 2, h + 2);
	}
}

/* Notes (what was picked up, what is under you) — newest last, bottom right. */
function drawNotes(g, notes, width, height, px) {
	g.textBaseline = "middle";
	g.textAlign = "right";
	g.font = `${Math.round(Math.max(13, px * 0.36))}px "Crimson Pro", Georgia, serif`;
	notes.slice(-4).forEach((n, i, arr) => {
		const y = height - 20 - (arr.length - 1 - i) * Math.max(18, px * 0.48);
		g.fillStyle = "rgba(16,18,20,.6)";
		const w = g.measureText(n.text).width;
		g.fillRect(width - 24 - w, y - 11, w + 16, 22);
		g.fillStyle = n.color || "#f4efe4"; g.fillText(n.text, width - 16, y);
	});
	g.textAlign = "left";
}
