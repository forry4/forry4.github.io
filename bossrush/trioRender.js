/* Drawing the Clockwork and Eclipse Trios (clockwork.js, eclipse.js): what lies on the
 * floor under the shots, their props, and the bosses whose sprite has a moving part. Drawing only: nothing here is in
 * the lockstep, so Math's trigonometry is fine. `sx`/`sy` turn tiles into screen pixels;
 * `px` is a tile. Keep fills small and thin: the shots already cover a lot of screen. */
import { CLOCK, beatAt, DUEL, FALLS, SAND, notches } from "./clockwork.js";
import { STONES, SUN, images, moonsOf } from "./eclipse.js";
import { bossSprite, drawBossSprite } from "./bossSprites.js";

const MATH = { dsin: Math.sin, dcos: Math.cos };
const TAU = Math.PI * 2;
const DIAL = 2.4;

function disc(g, X, Y, r, fill) { g.fillStyle = fill; g.beginPath(); g.arc(X, Y, r, 0, TAU); g.fill(); }
function hoop(g, X, Y, r, stroke, width, a0 = 0, a1 = TAU) {
	g.strokeStyle = stroke; g.lineWidth = width; g.beginPath(); g.arc(X, Y, r, a0, a1); g.stroke();
}
function drawClock(g, st, sx, sy, px, e) {
	const k = st.crypt.clock;
	if (!k) return;
	const X = sx(e.x), Y = sy(e.y), R = DIAL * px, left = k.stopAt - st.tick;
	const stopped = k.stopped && st.tick - k.stopped < CLOCK.stop;
	hoop(g, X, Y, R, stopped ? "rgba(238,244,255,.8)" : "rgba(201,212,230,.28)", Math.max(1.5, px * 0.05));
	for (let i = 0; i < 12; i++) disc(g, X + Math.cos(i * TAU / 12) * R, Y + Math.sin(i * TAU / 12) * R, px * (i % 3 ? 0.06 : 0.1), "rgba(201,212,230,.5)");
	if (left > 0 && left <= CLOCK.warn) hoop(g, X, Y, R, "#ffe9a8", px * 0.14, -TAU / 4, -TAU / 4 + TAU * (1 - left / CLOCK.warn));   // it closes, and the clock stops
	if (k.burstAt > st.tick && k.stopped) {                          // winding up: it closes on the clock, and bursts
		const q = Math.max(0, 1 - (k.burstAt - st.tick) / (beatAt(1) - beatAt(0)));   // once for every beat
		hoop(g, X, Y, (3.6 - 2.4 * q) * px, `rgba(255,224,138,${0.15 + 0.75 * q})`, px * (0.05 + 0.1 * q));
	}
	if (stopped) {
		const q = (st.tick - k.stopped) / CLOCK.stop;
		if (q < 0.5) hoop(g, X, Y, R * (1 + 6 * q), `rgba(238,244,255,${0.6 - 1.2 * q})`, px * 0.08);
	}
}

function drawDuel(g, st, sx, sy, px, e) {
	const d = st.crypt.duel, l = d?.lunge;
	if (l) {
		const k = Math.min(1, (st.tick - l.warnFrom) / Math.max(1, l.at - l.warnFrom));
		g.lineCap = "round";
		g.strokeStyle = `rgba(255,96,80,${0.16 + 0.34 * k})`; g.lineWidth = 2 * e.r * px;
		g.beginPath(); g.moveTo(sx(l.fromX), sy(l.fromY)); g.lineTo(sx(l.toX), sy(l.toY)); g.stroke();
		g.strokeStyle = "#ffd0c4"; g.lineWidth = Math.max(1.5, px * 0.05); g.stroke();
		g.lineCap = "butt";
		const dx = l.toX - l.fromX, dy = l.toY - l.fromY, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
		g.strokeStyle = `rgba(255,95,122,${0.35 + 0.5 * k})`; g.lineWidth = Math.max(2, px * 0.09);
		g.beginPath();                                             // the notches: a knife goes out each side of every one
		for (const d of notches(l)) for (const side of [1, -1]) {
			const x = l.fromX + ux * d - uy * side * 1.05, y = l.fromY + uy * d + ux * side * 1.05;
			g.moveTo(sx(x), sy(y)); g.lineTo(sx(x - uy * side * 0.7), sy(y + ux * side * 0.7));
		}
		g.stroke();
	}
	if (d?.staggerUntil > st.tick) {                               // off balance: how long is left, and dazed stars
		const X = sx(e.x), Y = sy(e.y);
		hoop(g, X, Y, e.r * px * 1.4, "#ffe68a", px * 0.1, -TAU / 4, -TAU / 4 + TAU * (d.staggerUntil - st.tick) / DUEL.stagger);
		for (let i = 0; i < 4; i++) {
			const a = st.tick * 0.12 + i * TAU / 4;
			const c = px * 0.078, x = Math.round(X + Math.cos(a) * px * 0.7), y = Math.round(Y - (e.r + 0.35) * px + Math.sin(a) * px * 0.2);
			g.fillStyle = "#0a060e"; g.fillRect(x - 2.5 * c, y - 1.5 * c, 5 * c, 3 * c); g.fillRect(x - 1.5 * c, y - 2.5 * c, 3 * c, 5 * c);
			g.fillStyle = "#ffe68a"; g.fillRect(x - 1.5 * c, y - 0.5 * c, 3 * c, c); g.fillRect(x - 0.5 * c, y - 1.5 * c, c, 3 * c);
		}
	}
}

function drawHourglass(g, st, sx, sy, px) {
	const s = st.crypt.sand, b = st.crypt.bounds;
	if (!s) return;
	const turning = s.turnAt > st.tick, k = turning ? 1 - (s.turnAt - st.tick) / SAND.warn : 0;
	const wall = (d, alpha, warn) => {                             // the wall the sand comes from, with arrows
		const [fx, fy] = FALLS[d], t = 0.28;
		const x0 = fx < 0 ? b.x1 - t : b.x0, y0 = fy < 0 ? b.y1 - t : b.y0, w = fx ? t : b.x1 - b.x0, h = fy ? t : b.y1 - b.y0;
		g.fillStyle = warn ? `rgba(255,140,90,${alpha})` : `rgba(230,194,122,${alpha})`;
		g.fillRect(sx(x0), sy(y0), w * px, h * px);
		const n = 7, q = px * 0.28;
		for (let i = 1; i <= n; i++) {
			const u = i / (n + 1), X = sx(fx ? x0 + t / 2 + fx * 0.8 : b.x0 + (b.x1 - b.x0) * u), Y = sy(fy ? y0 + t / 2 + fy * 0.8 : b.y0 + (b.y1 - b.y0) * u);
			g.beginPath(); g.moveTo(X + fx * q, Y + fy * q); g.lineTo(X - fx * q * 0.4 - fy * q, Y - fy * q * 0.4 + fx * q);
			g.lineTo(X - fx * q * 0.4 + fy * q, Y - fy * q * 0.4 - fx * q); g.closePath(); g.fill();
		}
	};
	if (!turning) wall(s.g, 0.4, false);
	else { wall(s.g, 0.3 * (1 - k), false); wall(s.to, st.tick % 12 < 6 ? 0.95 : 0.5, true); }
}

function drawEclipse(g, st, sx, sy, px, e) {
	const L = st.crypt.sun, b = st.crypt.bounds;
	if (!L) return;
	const X = sx(e.x), Y = sy(e.y), moons = moonsOf(MATH, e, L), warn = L.until > st.tick;
	hoop(g, X, Y, SUN.orbit * px, "rgba(185,162,255,.18)", Math.max(1, px * 0.04));
	if (warn) {
		const k = Math.min(1, (st.tick - L.warnAt) / SUN.warn);
		g.save();
		g.beginPath(); g.rect(sx(b.x0), sy(b.y0), (b.x1 - b.x0) * px, (b.y1 - b.y0) * px); g.clip();
		for (const m of moons) {                                   // the shelter: the shadow each moon throws
			g.beginPath(); g.arc(X, Y, 14 * px, m.a - SUN.half * 0.9, m.a + SUN.half * 0.9);
			g.arc(X, Y, SUN.orbit * px, m.a + SUN.half * 0.9, m.a - SUN.half * 0.9, true); g.closePath();
			g.fillStyle = `rgba(124,240,200,${0.1 + 0.16 * k})`; g.fill();
			g.strokeStyle = `rgba(160,255,220,${0.3 + 0.5 * k})`; g.lineWidth = Math.max(1.5, px * 0.05); g.stroke();
		}
		g.restore();
		if (st.tick < L.flareAt) hoop(g, X, Y, e.r * px * (3 - 1.8 * k), "#fff0b0", px * 0.12);
	}
	const art = bossSprite(g.canvas?.ownerDocument, "moon");
	for (const m of moons) {
		if (art) drawBossSprite(g, art, sx(m.x), sy(m.y), SUN.moonR * px, 0);
		else disc(g, sx(m.x), sy(m.y), SUN.moonR * px, "#8d79cf");
	}
}

function drawMirror(g, st, sx, sy, px, e) {
	const m = st.crypt.mirror, b = st.crypt.bounds;
	if (!m) return;
	const left = m.breakAt - st.tick, warn = left > 0 && left <= 55, lit = warn && st.tick % 10 < 5;
	g.strokeStyle = lit ? "rgba(255,255,255,.9)" : "rgba(170,236,255,.35)"; g.lineWidth = Math.max(1.5, px * 0.07);
	g.beginPath();                                                 // the glass between them
	g.moveTo(sx(m.cx), sy(b.y0)); g.lineTo(sx(m.cx), sy(b.y1));
	if (m.count > 2) { g.moveTo(sx(b.x0), sy(m.cy)); g.lineTo(sx(b.x1), sy(m.cy)); }
	g.stroke();
	const since = st.tick - m.broke;
	if (since < 24) for (const o of images(m)) hoop(g, sx(o.x), sy(o.y), px * (1 + since * 0.09), `rgba(227,184,255,${1 - since / 24})`, px * 0.1);
}

const GEMS = [["ruby", "#ff7d8f"], ["sapphire", "#7fb4ff"], ["emerald", "#7deda5"]];
function drawCollector(g, st, sx, sy, px, e) {
	const k = st.crypt.coll;
	if (!k) return;
	const X = sx(e.x), Y = sy(e.y);
	hoop(g, X, Y, STONES.ring * px, "rgba(255,214,107,.16)", Math.max(1, px * 0.04));
	if (k.hoardAt > st.tick) hoop(g, X, Y, e.r * px * (1.2 + 1.4 * (k.hoardAt - st.tick) / 40), "#ffd66b", px * 0.1);
	for (const s of k.stones) {
		const SX = sx(s.x), SY = sy(s.y), w = STONES.r * px, [name, light] = GEMS[s.k];
		if (s.hp <= 0) {                                           // broken: its ring fills as it comes back
			hoop(g, SX, SY, w, light, Math.max(1.5, px * 0.05), -TAU / 4, -TAU / 4 + TAU * (1 - (s.back - st.tick) / STONES.back));
			continue;
		}
		const art = bossSprite(g.canvas?.ownerDocument, name);
		if (art) drawBossSprite(g, art, SX, SY, e.r * px * 15 / 32, s.flash > 0 ? 0.7 : 0);   // on the boss's grid
		else disc(g, SX, SY, w, light);
		if (s.hp < STONES.hp) { g.fillStyle = "rgba(0,0,0,.6)"; g.fillRect(SX - w, SY + w * 1.4, w * 2, px * 0.09); g.fillStyle = light; g.fillRect(SX - w, SY + w * 1.4, w * 2 * s.hp / STONES.hp, px * 0.09); }
	}
}

const DRAW = { pendulum: drawClock, duelist: drawDuel, hourglass: drawHourglass, eclipse: drawEclipse, mirror: drawMirror, collector: drawCollector };

export function drawTrio(g, st, sx, sy, px) {
	if (!st.crypt || st.crypt.ended) return;
	const e = st.enemies.find((o) => o.type === "boss" && o.hp > 0);
	const draw = e && DRAW[e.form];
	if (!draw) return;
	g.save();
	draw(g, st, sx, sy, px, e);
	g.restore();
}

/* A clock hand on the art's own grid: whole art pixels along its line, over a black edge. */
function drawHand(g, { X, Y, cell }, a, length, light, dark) {
	const c = Math.cos(a), s = Math.sin(a);
	const cells = (grow, color, from, to, w) => {
		g.fillStyle = color;
		const seen = new Set();
		for (let d = from; d <= to; d += 0.5) for (let k = -w; k <= w; k += 0.5) {
			const i = Math.floor(c * d - s * k), j = Math.floor(s * d + c * k), id = i * 1000 + j;
			if (seen.has(id)) continue;
			seen.add(id);
			g.fillRect(X + (i - grow) * cell, Y + (j - grow) * cell, (1 + 2 * grow) * cell, (1 + 2 * grow) * cell);
		}
	};
	const shaft = length - 5;
	cells(1, "#0a060e", 3, shaft, 0.5); cells(1, "#0a060e", shaft - 1, shaft + 1, 1.5); cells(1, "#0a060e", shaft + 1, length, 0);
	cells(0, dark, 3, shaft, 0.5);
	cells(0, light, shaft - 1, shaft + 1, 1.5); cells(0, light, shaft + 1, length, 0);   // the spade at its tip
}

/* The bosses with a moving part. The rest are their sprite, drawn as any other boss. */
const BODY = {
	pendulum(g, doc, st, e, X, Y, r, tint) {
		const dial = bossSprite(doc, "pendulum-dial"), k = st.crypt.clock;
		if (!dial) return false;
		const grid = drawBossSprite(g, dial, X, Y, r, tint);
		drawHand(g, grid, st.crypt.phase2 ? k?.b ?? 2 : (k?.a ?? 0) * 0.5, 19, "#c4dbff", "#6f97e0");
		drawHand(g, grid, k?.a ?? 0, 27, "#ffe08a", "#d29a3a");
		return true;
	},
	hourglass(g, doc, st, e, X, Y, r, tint) {
		const s = st.crypt.sand, over = bossSprite(doc, "hourglass-turn");
		if (!s || !over) return false;
		const k = s.turnAt > st.tick ? 1 - (s.turnAt - st.tick) / SAND.warn : 0;
		// In steps of an eighth of a half turn, each drawn on the art's grid.
		const steps = Math.round((s.g + k * (((s.to - s.g + 5) % 4) - 1)) * 4), part = ((steps % 4) + 4) % 4;
		drawBossSprite(g, part ? over : bossSprite(doc, "hourglass"), X, Y, r, tint, { turn: (steps - part) / 4, frame: Math.max(0, part - 1) });
		return true;
	},
	collector(g, doc, st, e, X, Y, r, tint) {
		const { X: x, Y: y, cell } = drawBossSprite(g, bossSprite(doc, "collector"), X, Y, r, tint);
		g.fillStyle = "#25164a";
		for (const s of st.crypt.coll?.stones || []) {             // a broken stone leaves its socket empty
			if (s.hp > 0) continue;
			const [i, j] = [[0, -6], [5, 4], [-6, 4]][s.k];
			g.fillRect(x + (i - 3) * cell, y + (j - 2) * cell, 7 * cell, 5 * cell);
			g.fillRect(x + (i - 2) * cell, y + (j - 3) * cell, 5 * cell, 7 * cell);
		}
		return true;
	},
};

export function drawTrioBody(g, st, e, X, Y, r, tint) {
	const body = st.crypt && BODY[e.form];
	return !!body && body(g, g.canvas?.ownerDocument, st, e, X, Y, r, tint);
}

/* The Mirror's false images: where each stands, and its flash when it is struck. The
 * arena draws them exactly as it draws the real one, so nothing tells them apart. */
export function decoysOf(st, e) {
	const m = e.form === "mirror" && !st.crypt?.ended && st.crypt?.mirror;
	return m ? images(m).slice(1).map((o) => ({ x: o.x, y: o.y, flash: m.flash[o.k] })) : [];
}
