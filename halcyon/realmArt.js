import { sprite } from "./art.js";
import { glow, noise } from "./scenery.js";

// Landmark positions belong to the terrain cache. Never put opaque scenery
// on an open route, even where the procedural room order changes.
export function landmark(g, index, x, y, size) {
	const art = sprite("landmarks");
	if (!art) return;
	g.drawImage(art.img, index % 4 * 96, Math.floor(index / 4) * 96, 96, 96,
		Math.round(x - size / 2), Math.round(y - size), Math.round(size), Math.round(size));
}

export function roomArt(g, st, ox, oy, px, realm, x0, x1) {
	if (!sprite("landmarks") || !st.rooms?.length) return;
	const at = (i, x, y, size) => landmark(g, i, ox + px * x, oy + px * y, size * px);
	const shore = realm === "shallows", hot = realm === "ashen";
	g.save();
	g.imageSmoothingEnabled = false;
	for (const [n, room] of st.rooms.entries()) {
		const { x0: l, x1: r, feature, kind } = room;
		if (r < x0 - 4 || l > x1 + 4) continue;
		const jetty = feature === "Broken Jetty", court = kind === "boss";
		const top = st.tiles.findIndex(row => row[l] === "." || row[l] === "~");
		if (top < 0) continue;
		const bottom = 2 * st.doorY - top + 1, mid = (l + r) / 2;
		if (shore) {
			// Draw a continuous material across each floor, cutting out every
			// collision tile. Mirror the sand patches to keep their seams aligned.
			const material = sprite(court ? "ground.sanctum" : jetty ? "ground.deck" : "ground.sand");
			if (material) {
				g.save(); g.beginPath();
				for (let y = top; y < bottom; y++) {
					const row = st.tiles[y];
					for (let x = l; x < r;) {
						if (row[x] !== ".") { x++; continue; }
						const a = x++;
						while (x < r && row[x] === ".") x++;
						const X = Math.floor(ox + a * px), Y = Math.floor(oy + y * px);
						g.rect(X, Y, Math.floor(ox + x * px) - X, Math.floor(oy + (y + 1) * px) - Y);
					}
				}
				g.clip();
				const cols = court || kind === "entrance" ? 1 : 3, rows = court || kind === "entrance" ? 1 : jetty ? 4 : 3;
				g.globalAlpha = court ? .93 : jetty ? .86 : .73;
				for (let v = 0; v < rows; v++) for (let u = 0; u < cols; u++) {
					const w = px * (r - l) / cols, h = px * (bottom - top) / rows;
					g.save();
					g.translate(Math.round(ox + l * px + (u + u % 2) * w), Math.round(oy + top * px + (v + v % 2) * h));
					g.scale(u % 2 ? -1 : 1, v % 2 ? -1 : 1);
					g.drawImage(material.img, 0, 0, Math.ceil(w) + 1, Math.ceil(h) + 1);
					g.restore();
				}
				g.restore();
			}
			if (kind === "entrance") {
				at(0, r - 2, top + .3, 3.8);
				at(4, r - 3, bottom + 2.3, 2.5);
				at(5, r - 1, bottom + 1, 1.45);
			} else if (court) {
				for (const x of [l + 3, r - 3]) {
					at(6, x, top + .3, 3.5);
					at(3, x, bottom + 3, 3.1);
				}
			} else {
				const motif = { "Tide Pools": 4, "Tidal Basin": 7, "Split Channel": 3, "Salt Flats": 5, "Breakwater": 2 }[feature] ?? 0;
				if (!jetty) at(motif, mid, top + .28, 3);
				at(jetty ? 2 : 0, l + 2.5, top + .3, 3.4);
				at(jetty ? 2 : 4, r - 3, bottom + 2.45, 2.6);
				at(jetty ? 2 : motif, l + 4, bottom + 3.3, 3.5);
			}
		} else {
			const pair = hot ? [10, 11] : [8, 9];
			const sites = court ? [l + 3, mid, r - 3] : [l + 2, r - 3];
			for (const [i, x] of sites.entries()) {
				const size = court ? 3.9 : 2.6 + noise(x, n) * .65;
				at(pair[(n + i) % 2], x, top + .1, size);
				at(pair[(n + i + 1) % 2], x, bottom + size, size);
			}
		}
	}
	g.restore();
}

export function harborLife(g, sx, sy, px, tick, calm) {
	if (!sprite("landmarks")) return;
	g.save(); g.imageSmoothingEnabled = false;
	for (const x of [3, 19]) for (const y of [5, 13]) {
		landmark(g, 14, sx(x), sy(y), px * 2.82);
		if (calm) continue;
		for (let i = 0; i < 5; i++) {
			const t = (tick / 210 + noise(x, y, i)) % 1;
			g.globalAlpha = .9 * Math.sin(t * Math.PI);
			g.fillStyle = i % 2 ? "#ffb0cc" : "#ffe5ce";
			g.fillRect(sx(x - .62 + t * 2.4 + .33 * Math.sin(t * 9 + i)), sy(y - 1.9 + 3.4 * t), px * .11, px * .07);
		}
		g.globalAlpha = 1;
	}
	for (const x of [5, 17]) {
		landmark(g, 15, sx(x), sy(15), px * 1.6);
		glow(g, sx(x), sy(13.8), px * 1.6, "#ffa84c66");
		if (!calm) for (let i = 0; i < 11; i++) {
			g.fillStyle = "#ffbe65"; g.globalAlpha = .55 * (1 - i / 12);
			g.fillRect(sx(x + Math.sin(tick / 28 + i * 3) * .2), sy(15.2 + i * .12), px * (.12 + .3 * noise(i, x)), px * .05);
		}
		g.globalAlpha = 1;
	}
	g.restore();
}

export function chimney(g, x, y, px, tick) {
	g.save();
	for (let i = 0; i < 7; i++) {
		const t = ((tick + i * 16) % 112) / 112;
		g.globalAlpha = .42 * (1 - t);
		g.fillStyle = "#e6cbcc";
		const w = px * (.12 + t * .36);
		g.fillRect(x + px * (.33 + t * .45 + .1 * Math.sin(i + t * 6)), y - px * (.95 + t * 1.7), w, w * .76);
	}
	g.restore();
}
