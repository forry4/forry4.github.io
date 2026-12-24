/* Is the server still at the other end of this socket?
 *
 * A connection can die without closing: the phone moves from Wi-Fi to cellular, the laptop
 * sleeps. The browser goes on calling the socket OPEN and says nothing, so a table sat there
 * looking connected and never heard its opponent's move, and a co-op teammate's run ended
 * (2026-12-24). Browsers do not show a page the socket's own pings, so the page asks:
 * `send` goes out every `every` ms, any message at all counts as an answer (`heard`), and
 * no answer for `patience` ms means the connection is dead (`onDead`, once).
 *
 * A page that was itself asleep must not blame the server for it: after a gap between our
 * own ticks the wait starts over. `check()` asks at once, for a tab coming back or a
 * network coming back. No React: webapp/test/unit/heartbeat.test.mjs drives it. */
const SLEPT_MS = 3000;

export function createHeartbeat({ every, patience, send, onDead, now = () => performance.now() }) {
	let timer = null, askedAt = null, lastAsk = 0, lastTick = 0;
	const period = Math.min(1000, every / 3);

	const ask = (t) => { lastAsk = t; askedAt ??= t; send(); };
	const stop = () => { clearInterval(timer); timer = null; askedAt = null; };
	function tick() {
		const t = now(), slept = t - lastTick > SLEPT_MS;
		lastTick = t;
		if (slept) { askedAt = null; ask(t); return; }
		if (askedAt !== null && t - askedAt > patience) { stop(); onDead(); return; }
		if (t - lastAsk >= every) ask(t);
	}
	return {
		start() { stop(); lastTick = now(); timer = setInterval(tick, period); ask(lastTick); },
		heard() { askedAt = null; },
		check() { if (timer !== null) { const t = lastTick = now(); askedAt = null; ask(t); } },
		stop, tick,
	};
}

/* Ask at once when the tab or the network comes back. Returns the undo. */
export function checkOnReturn(beat) {
	const seen = () => { if (document.visibilityState === "visible") beat.check(); };
	document.addEventListener("visibilitychange", seen);
	window.addEventListener("online", beat.check);
	return () => {
		document.removeEventListener("visibilitychange", seen);
		window.removeEventListener("online", beat.check);
	};
}
