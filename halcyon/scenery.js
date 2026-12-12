// Static pixel art, painted into the map cache. One tile is 16 art pixels.
// All variation comes from world coordinates, independent of the camera and simulation.
export function noise(x, y, k = 0) {
	let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(k, 1442695041) | 0;
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const ink = "#131329";
function disc(r, x, y, w, h, color) {
	for (let j = -h; j <= h; j++) {
		const span = Math.round(w * Math.sqrt(1 - (j / (h + 0.3)) ** 2));
		r(x - span, y + j, span * 2 + 1, 1, color);
	}
}

export function glow(g, x, y, radius, color) {
	if (!g.createRadialGradient) return;
	const light = g.createRadialGradient(x, y, 0, x, y, radius);
	if (!light?.addColorStop) return;
	light.addColorStop(0, color);
	light.addColorStop(1, color.slice(0, 7) + "00");
	g.fillStyle = light;
	g.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

// Wide, staggered courses of limestone. Keep the seams quieter than the sprites.
export function paving(r, x, y) {
	const colors = ["#525479", "#595879", "#575777", "#515376", "#565778"];
	r(0, 0, 16, 16, "#464969");
	for (const [left, top, w] of [[0, 0, 16], [0, 8, 8], [8, 8, 8]]) {
		const start = x * 16 + left - (left === 0 && top ? 8 : 0);
		const seed = Math.floor(noise(start, y, top) * 1291);
		r(left, top, w - (left ? 0 : 1), 7, colors[seed % 5]);
		r(left + (top && !left ? 0 : 1), top, w - (top ? 1 : 2), 1, "#87839b50");
		if (seed % 3 === 0) r(left + 2, top + 2 + seed % 4, 3, 1, "#41496a55");
	}
}

function spire(r, x, y) {
	// Lantern chamber, brass cornice, overlapping rows of slate shingles.
	r(x - 9, y - 16, 18, 18, ink);
	r(x - 7, y - 14, 14, 14, "#534568");
	r(x - 6, y - 14, 3, 13, "#897599");
	r(x + 5, y - 14, 2, 14, "#352f52");
	r(x - 8, y - 3, 16, 2, "#b68767");
	r(x - 7, y - 3, 11, 1, "#ebc482");
	r(x - 3, y - 13, 6, 9, ink);
	r(x - 2, y - 12, 4, 7, "#c55a4a");
	r(x - 1, y - 11, 2, 6, "#ffdf84");
	r(x - 1, y - 9, 2, 3, "#fff4ce");
	for (let j = 0; j < 5; j++) {
		const w = 11 - 2 * j, top = y - 19 - 3 * j;
		r(x - w, top + 1, 2 * w, 5, ink);
		r(x - w + 1, top, 2 * w - 2, 4, "#2c3168");
		r(x - w + 1, top, w, 3, "#4a5daa");
		r(x - w + 1, top + 2, 3, 1, "#8596ca");
		r(x + 1, top + 1, 1, 2, "#5861a3");
	}
	r(x - 1, y - 36, 2, 7, ink);
	r(x - 2, y - 34, 4, 3, "#c57d56");
	r(x - 1, y - 35, 2, 3, "#ffdc89");
}

function bloomTree(r, x, y) {
	disc(r, x + 3, y + 3, 22, 8, "#12112c50");
	r(x - 16, y - 7, 32, 14, ink);
	r(x - 15, y - 5, 30, 10, "#786581");
	r(x - 15, y + 2, 30, 1, "#dab584");
	r(x - 14, y - 6, 28, 7, "#243445");
	for (const side of [-1, 1]) {
		for (let i = 0; i < 8; i++) {
			r(x + side * i - 2, y - i - 6, 5, 5, "#251c36");
			r(x + side * i, y - i - 6, 2, 3, "#875065");
		}
	}
	r(x - 3, y - 13, 7, 13, "#30213c");
	r(x - 2, y - 10, 2, 10, "#a86469");
	r(x, y - 6, 2, 5, "#6e415e");
	// Offset tufts make each canopy asymmetric, with blossoms catching the sun at the top left.
	for (const [dx, dy, w] of [[0,-22,13],[-10,-18,10],[10,-17,10],[0,-16,11],[-4,-25,9],[6,-22,8]]) {
		const a = x + dx, b = y + dy + Math.floor(noise(x + dx, y) * 4);
		disc(r, a, b, w, 8, "#341e49");
		disc(r, a, b - 1, w - 1, 7, "#743669");
		disc(r, a - 1, b - 3, w - 2, 5, "#b34879");
		for (let i = 0; i < 28; i++) {
			const u = Math.floor(noise(a, i, b) * (w * 2 - 5)) - w + 2;
			const v = Math.floor(noise(b, i, a) * 11) - 8 + Math.floor(Math.abs(u) / 3);
			const bright = v + u / 3 < -3;
			r(a + u, b + v, 3, 2, bright ? "#ea7093" : "#983e73");
			r(a + u, b + v - 1, 2, 1, bright ? "#ffb397" : "#d75c85");
		}
	}
	for (let i = 0; i < 24; i++) {
		const dx = Math.floor(noise(i, x, y) * 48) - 24;
		r(x + dx, y + Math.floor(noise(i, y, x) * 16), 2, 1, i % 3 ? "#d67898" : "#f5ae98");
	}
}

function runner(r, x) {
	r(x - 27, 48, 54, 113, "#231b39");
	r(x - 25, 48, 50, 112, "#79274b");
	r(x - 18, 48, 36, 112, "#92334f");
	for (const side of [-1, 1]) {
		for (const i of [19, 23]) r(x + side * i, 48, 1, 112, "#db9862");
		for (let y = 51; y < 160; y += 8) {
			r(x + side * 21 - 1, y, 3, 1, "#f4bd73");
			r(x + side * 21, y - 1, 1, 3, "#f4bd73");
		}
	}
	for (let y = 56; y < 161; y += 16) for (let i = -7; i <= 7; i++) {
		for (const side of [-1,1]) r(x + side * (8 - Math.abs(i)), y + i, 1, 1, "#ad4959");
	}
}

// The map-sized town layer has a two-tile bleed so towers and the quay can extend past the walls.
export function dressCourt(r, st) {
	const cx = st.w * 8;
	runner(r, cx);
	for (const s of st.stations) {
		const x = Math.round(s.x * 16), y = Math.round(s.y * 16) + 8;
		const gate = s.kind === "portal" || s.kind === "dream";
		const trim = { shallows:"#78d4c4", fracture:"#ab8cdb", ashen:"#e49262" }[s.realm] || "#cfab82";
		const w = gate ? 23 : 26;
		for (const [offset, h, color] of [[4,11,"#22203988"],[2,11,ink],[0,10,"#82728b"],[0,9,trim],[0,8,"#433f62"],[0,6,"#323356"]]) {
			disc(r, x, y + offset, w - (10 - h), h, color);
		}
		for (const side of [-1,1]) disc(r, x + side * (w - 3), y, 2, 1, trim);
	}
	for (const p of st.posts) disc(r, Math.round(p.x * 16), Math.round(p.y * 16) + 8, 7, 2, "#241d3d88");
	for (let y = 0; y < st.h; y++) for (let x = 0; x < st.w; x++) {
		if (st.tiles[y][x] === "o" && st.tiles[y][x - 1] !== "o") bloomTree(r, (x + 1) * 16, y * 16 + 8);
	}
	for (const [a, b] of st.wallPosts) {
		const x = a * 16, y = b * 16;
		if (a === 2.5 || a === 19.5 || b === 0.5) spire(r, x, y + 8);
		else {
			disc(r, x, y - 1, 5, 3, ink);
			disc(r, x, y - 2, 4, 2, "#d8a869");
			r(x - 3, y - 11, 6, 10, ink);
			r(x - 2, y - 9, 4, 6, "#fa9250");
			r(x - 1, y - 9, 2, 5, "#fff4aa");
			r(x - 4, y - 12, 8, 3, ink);
			r(x - 2, y - 13, 4, 2, "#d99b61");
		}
	}
}

// Long broken reflections outside the sea wall and short sunlit ripples in the lagoon.
export function ripples(r, x, y, night = false) {
	const shade = night ? "#101f46" : "#07365b55";
	const crest = night ? "#3d73b3" : "#abfff0";
	const a = noise(x, y, 19);
	for (let i = 0; i < 3; i++) {
		const u = Math.floor(noise(x, y, 20 + i) * 9), v = Math.floor(noise(y, x, i) * 4) + i * 5;
		r(u, v + 1, 3 + u % 5, 1, shade);
		if (i === 0 || a > .6) r(u + 2, v, 2 + u % 4, 1, crest + (a > .88 ? "99" : "40"));
	}
	if (a > .84) {
		r(2, 10, 7, 1, crest + "88");
		r(9, 9, 4, 1, crest + "77");
		r(4, 10, 3, 1, crest);
	}
}

// A little skerry seen from above. The palm grows out of the water beyond the
// playable shoreline. Keep the dark silhouette out of the projectile lanes.
export function skerry(r, flip) {
	disc(r, 8, 12, 18, 6, "#117b93");
	disc(r, 8, 10, 17, 6, "#6ee0cc");
	disc(r, 9, 10, 15, 5, "#cef7db");
	disc(r, 8, 9, 13, 5, "#23364a");
	disc(r, 5, 6, 10, 5, "#425668");
	disc(r, 4, 4, 9, 4, "#829782");
	disc(r, 14, 8, 5, 3, "#546679");
	r(10, 6, 6, 2, "#b5ac84");
	r(-3, 3, 10, 2, "#a1bc67");
	r(1, 1, 9, 2, "#75994e");
	// Ink the whole trunk and crown before filling them, including the trailing leaf tips.
	for (const outline of [true, false]) {
		for (let i = 0; i < 22; i++) {
			const dx = Math.floor(i * (30 - i) / 29) * flip;
			if (outline) r(4 + dx, 4 - i, 7, 2, "#263042");
			else {
				r(6 + dx, 4 - i, 3, 1, i % 4 ? "#a86649" : "#603d40");
				r(6 + dx, 4 - i, 1, 1, "#e9ae63");
			}
		}
		const root = 7 + 6 * flip;
		for (const [side, length, rise, fall] of [[1,12,14,0],[-1,11,13,-2],[-1,19,8,5],[1,18,7,7],[1,9,2,11],[-1,12,3,10]]) {
			for (let i = 0; i <= length; i++) {
				const t = i / length, u = root + side * flip * i;
				const v = -17 - Math.round(4 * t * (1 - t) * rise - fall * t * t);
				const w = 2 + Math.round(4 * Math.sin(t * Math.PI)) - (i % 4 === 1 ? 2 : 0);
				if (outline) r(u - 1, v - 1, 3, w + 3, "#153747");
				else {
					r(u, v, 1, w, rise > 6 ? "#27875a" : "#176052");
					r(u, v, 1, t < .65 ? 2 : 1, rise > 6 ? "#9cd554" : "#58af52");
				}
			}
		}
	}
}

export function bridge(r, x, y, row) {
	const wood = ["#a06b49", "#9b6546", "#b1794c", "#aa714a"];
	r(0, 0, 16, 16, "#543943");
	for (let u = 0; u < 16; u += 8) {
		const n = Math.floor(noise(x, y, u) * 20);
		r(u, 0, 7, 16, wood[n % 4]);
		r(u, 0, 1, 16, "#ce9060");
		r(u + 3, n % 9, 1, 6, "#865541");
		r(u + 4, n % 9, 1, 3, "#c28351");
		if (row) {
			const v = row < 0 ? 1 : 12;
			r(u, v, 8, 3, "#70433a");
			r(u, v, 8, 1, "#df9f63");
			r(u + 3, v + 1, 1, 1, "#30273b");
		}
	}
}

export function basalt(r, x, y) {
	const h = 8 + Math.floor(noise(x, y) * 5);
	disc(r, 8, 13, 8, 2, "#21192288");
	for (const [u, v, w, height] of [[11, 11, 4, 7], [5, 13, 5, h], [11, 15, 3, 5]]) {
		r(u - w, v - height, w * 2, height, "#211a26");
		r(u - w + 1, v - height, w * 2 - 2, height - 1, "#45323d");
		r(u - w + 1, v - height, w - 1, height - 2, "#654248");
		disc(r, u, v - height, w, 2, "#281d29");
		disc(r, u, v - height, w - 1, 1, "#87605a");
		r(u - w + 1, v - height, w, 1, "#c07a5b");
		r(u - w + 1, v - 2, 1, 1, "#e77544");
	}
}

export function beachGrass(r, x, y) {
	const base = 4 + Math.floor(noise(x, y, 56) * 8);
	for (const side of [-1, 1]) {
		for (let i = 0; i < 7; i++) {
			const u = base + side * (i + 1), v = 13 - Math.round(Math.sin(i * .36) * 4);
			r(u, v, 1, 4, "#345c4b");
			r(u, v, 1, 2, "#74a452");
			r(u, v - 1, 1, 1, "#acc961");
		}
	}
	r(base - 1, 6, 2, 8, "#467851");
	r(base - 1, 5, 1, 5, "#c3d773");
	r(base + 1, 7, 2, 4, "#85b35b");
}

export function surf(r, dx, dy, seed) {
	const strip = (u, v, w, h, color) => {
		if (dx) r(dx > 0 ? 16 - v - h : v, u, h, w, color);
		else r(u, dy > 0 ? 16 - v - h : v, w, h, color);
	};
	for (let i = 0; i < 8; i++) {
		const d = Math.round(2 + Math.sin(i * .8 + seed));
		strip(i * 2, 0, 2, d + 2, "#86dac1");
		strip(i * 2, 0, 2, d, "#c0bb87");
		strip(i * 2, d, 2, 1, "#fff9db");
		if ((i + seed) % 3 === 0) strip(i * 2, d + 3, 2, 1, "#adf4df");
	}
}

// Only the unreachable space beyond the stone walls gets saturated color.
export function abyss(r, x, y, ashen) {
	if (ashen) {
		const magma = ["#281725", "#401c28", "#65242a", "#98352a", "#d3592d", "#fc9b46"];
		for (let j = 0; j < 8; j++) for (let i = 0; i < 4; i++) {
			const u = x * 4 + i, v = y * 8 + j;
			const ridge = Math.sin(v * .46 + Math.sin(u * .47) * 1.3) + .65 * Math.cos(u * .22 - v * .61);
			const tier = Math.floor(1.1 + 2 * ridge + noise(u, v) * 1.4);
			r(i * 4, j * 2, 4, 2, magma[Math.max(0, tier)]);
		}
	} else {
		r(0, 0, 16, 16, "#15102e");
		for (let i = 0; i < 4; i++) {
			const u = Math.floor(15 * noise(x, y, i)), v = Math.floor(15 * noise(y, x, i + 7));
			r(u, v, 1, 1, i === 0 ? "#826cc2" : "#413a72");
		}
	}
}

function crystal(r, x, y, w, h, lean) {
	for (let j = 0; j < h; j++) {
		const span = Math.min(w, Math.ceil((h - j) * .55));
		const u = x + Math.round(lean * j / h), v = y - j;
		r(u - span - 1, v, span * 2 + 2, 1, "#191334");
		r(u - span, v, span, 1, j > h - 9 ? "#c5a3ff" : "#8657d1");
		r(u, v, span, 1, j > h - 8 ? "#8e6cec" : "#423396");
		r(u - span, v, 1, 1, j > h - 10 ? "#ffe1ff" : "#ae83fd");
	}
}

export function parapet(r, ashen, flip) {
	if (ashen) {
		// Basalt chimneys with recessed furnace vents.
		for (const [x, h] of [[0,12],[10,16],[5,21]]) {
			r(x - 1, 13 - h, 8, h, "#211826");
			r(x, 14 - h, 5, h - 3, "#52313a");
			r(x + 3, 14 - h, 2, h - 3, "#34212b");
			r(x, 14 - h, 5, 1, "#bc6a4d");
			r(x + 1, 18 - h, 2, 6, "#fb7430");
			r(x + 1, 18 - h, 1, 4, "#ffdf8d");
		}
	} else {
		crystal(r, 7, 11, 5, 24, 4 * flip);
		crystal(r, 3, 12, 3, 14, -6);
		crystal(r, 13, 12, 3, 16, 6);
	}
	disc(r, 8, 12, 10, 3, "#1a162a");
	r(0, 11, 16, 2, ashen ? "#a05e49" : "#8361a9");
	r(4, 11, 8, 1, ashen ? "#f79a58" : "#c291f9");
}
