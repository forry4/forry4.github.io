import { glow, noise } from "./scenery.js";

export function enemyPose(e, body, tick) {
	if (e.type === "boss") return e.phase === 0 ? 1 : e.phase === 2 ? 2 : 0;
	if (!e.active) return 0;
	if (e.tele > 0) return 1;
	if (e.lit || tick - (body?.releasedAt ?? -Infinity) < 9) return 2;
	return 0;
}

export function hostileShot(b) {
	if (b.shard) return "enemyShard";
	if (b.dmg >= 30) return "enemyHeavy";
	if (b.src === "boss:flame" || b.src === "cinder:spit") return "enemyFire";
	if (b.src === "shard:cross" || b.src === "flicker:ring" || b.src === "boss:tear") return "enemyMagic";
	if (Math.hypot(b.vx, b.vy) >= 7.5) return "enemyFast";
	return "enemy";
}

// Draw all rims first. The interior pass covers internal boundaries where
// adjacent patches meet. The outside edge remains exactly at the hazard radius.
export function burningGround(g, fires, sx, sy, px, tick, calm) {
	if (!fires?.length) return;
	g.save();
	const dot = Math.max(1, Math.round(px / 28));
	for (const inset of [0, .045, .1]) {
		g.beginPath();
		for (const f of fires) {
			const x = sx(f.x), y = sy(f.y), r = px * f.r * (1 - inset);
			g.moveTo(x + r, y); g.arc(x, y, r, 0, Math.PI * 2);
		}
		g.fillStyle = inset === 0 ? "#ffc467" : inset < .1 ? "#e85b27" : "#912e25";
		g.fill();
	}
	for (const f of fires) {
		const x = sx(f.x), y = sy(f.y), r = px * f.r;
		const t = calm ? 0 : tick, left = Math.min(1, (f.until - tick) / 45);
		const seed = Math.floor(f.x * 123 + f.y * 79);
		for (let i = 0; i < 23; i++) {
			const a = i * 2.4 + seed, d = Math.sqrt((i + .2) / 24) * r * .86;
			const u = Math.round(x + d * Math.cos(a)), v = Math.round(y + d * Math.sin(a));
			const phase = (t / 36 + noise(i, seed)) % 1;
			g.fillStyle = i % 3 ? "#62222d" : "#e45125";
			g.fillRect(u - dot, v, dot * 2, dot);
			if (i % 4 || phase > .78 || (i && left < .3)) continue;
			const h = dot * Math.round(3 + 5 * Math.sin(phase * 4));
			g.fillStyle = "#f95a1c"; g.fillRect(u - dot * 2, v - h * .62, dot * 4, h * .62);
			g.fillStyle = "#ff9427"; g.fillRect(u - dot, v - h, dot * 2, h);
			g.fillRect(u + dot * 2, v - h * .8, dot, h * .5);
			g.fillStyle = "#ffe682"; g.fillRect(u - dot, v - h * .4, dot * 2, h * .4);
			g.fillRect(u + dot, v - h - phase * r * .55, dot, dot);
		}
	}
	g.restore();
}

export function fragments(g, x, y, px, age, angle, shade, defeat = false) {
	const t = age / (defeat ? 20 : 9);
	if (!(t >= 0 && t < 1)) return;
	g.save(); g.globalAlpha *= 1 - t * t;
	for (let i = 0; i < (defeat ? 10 : 6); i++) {
		const a = angle + (defeat ? i * 2.4 : (i - 2.5) * .48);
		const d = px * (.12 + t * (.38 + noise(i, 13) * .38));
		const u = x + d * Math.cos(a), v = y + d * Math.sin(a) * .47 + px * (defeat ? t * .32 - .42 * Math.sin(t * Math.PI) : 0);
		const w = Math.ceil(px * (defeat ? .085 : .045) * (i % 2 ? 1 : 1.45));
		if (defeat) { g.fillStyle = "#211628"; g.fillRect(u - 1, v, w + 2, w + 2); }
		g.fillStyle = i % 3 ? shade : "#fff2bc"; g.fillRect(u, v, w, w);
	}
	g.restore();
}

export function transport(g, x, y, px, progress) {
	if (!(progress > 0 && progress < 1)) return;
	const power = Math.sin(progress * Math.PI);
	g.save();
	g.globalAlpha *= power;
	glow(g, x, y - px * .35, 1.7 * px, "#63edffce");
	for (let i = 0; i < 20; i++) {
		const dx = (noise(i, 7) - .5) * px;
		const h = (.6 + 2.5 * noise(i, 1)) * px * power;
		g.fillStyle = "#c7ffff5c"; g.fillRect(x + dx, y + px * .25 - h, px * .06, h);
		const dy = (noise(i, 2) + progress) % 1;
		g.fillStyle = i % 3 === 0 ? "#ffd681" : "#ecffff";
		g.fillRect(x + dx * 2.3, y + px * (.4 - 2.4 * dy), px * .06, px * .07);
	}
	g.restore();
}
