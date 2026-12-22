// What every block shares: the servers, the browser, and the waiting helpers.
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { chromium } from "playwright";
import { GAME_ACCENTS } from "../../../shared/accents.js";
import { FEATURE_BLOCKS } from "../affected.mjs";

export const webappDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const repoRoot = path.resolve(webappDir, "..");
// SCREENS_PORTS=<api>,<site> moves a run off 8000/5173, so two checkouts can test at
// once. The bundle is then built for that backend, and the backend told to allow that
// site (core/config.py allowlists only 5173 by itself).
export const [API_PORT, PORT] = (process.env.SCREENS_PORTS || "8000,5173").split(",").map(Number);
const OWN_PORTS = API_PORT !== 8000 || PORT !== 5173;
export const PYTHON = process.env.SCREENS_PYTHON || "python";
export const resultsDir = path.join(webappDir, "test-results", "screens");
mkdirSync(resultsDir, { recursive: true });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Each game owns one route and must render a marker only IT can produce. The marker is
// a CSS class from that game's own stylesheet, so a screen that silently fell back to
// the shell (or to the loader) fails instead of passing on "something rendered".
export const SCREENS = [
	{ path: "/spender", chunk: "Spender", marker: ".lobby-grid" },
	{ path: "/duel", chunk: "SpenderDuel", marker: ".duel" },
	{ path: "/coc", chunk: "CastlesOfCrimson", marker: ".coc" },
	{ path: "/werewolf", chunk: "WhereWolf", marker: ".ww" },
	{ path: "/dontminion", chunk: "Dontminion", marker: ".dm" },
	{ path: "/dissonance", chunk: "Dissonance", marker: ".dis" },
	{ path: "/ragtag", chunk: "RagTag", marker: ".ragtag" },
	{ path: "/orbit", chunk: "Orbit", marker: ".orbit" },
	{ path: "/blackcastle", chunk: "BlackCastle", marker: ".blackcastle" },
	{ path: "/secretnames", chunk: "SecretNames", marker: ".secretnames" },
	{ path: "/pinch", chunk: "Pinch", marker: ".pinch" },
	{ path: "/pipmarket", chunk: "PipMarket", marker: ".pipmarket" },
	{ path: "/books", chunk: "Books", marker: ".bk-app" },
	// A guest gets Notes' private notice — .nt-app is still Notes' own root.
	{ path: "/notes", chunk: "Notes", marker: ".nt-app" },
	{ path: "/bridge", chunk: "Bridge", marker: ".br" },
	{ path: "/bggfilter", chunk: "BggFilter", marker: ".bgf" },
	{ path: "/steamfilter", chunk: "SteamFilter", marker: ".stf" },
	{ path: "/boxpuzzles", chunk: "BoxPuzzles", marker: ".bx" },
	{ path: "/astral", chunk: "AstralGuide", marker: ".aag" },
	{ path: "/lolstats", chunk: "LolStats", marker: ".lol" },
	{ path: "/animefilter", chunk: "AnimeFilter", marker: ".anf" },
	{ path: "/halcyon", chunk: "HalcyonRift", marker: ".halcyon" },
	{ path: "/bossrush", chunk: "BossRush", marker: ".bossrush" },
];

// EVERY GAME LOBBY, IN ONE PLACE. Three blocks below drive "each game's lobby" —
// the accent-fidelity walk, the phone column check and the shared-chrome check —
// and each of them used to carry its own hand-typed list. They had already
// drifted: the phone check was missing Black Castle, so the newest game's lobby
// was the one nothing measured on a phone. A hand-kept roster only ever guards
// the tree SHRINKING; the completeness check under it derives the answer from
// shared/accents.js, so a game added to the catalogue and not listed here fails
// instead of quietly going uncovered.
//
// `marker` is the game's own root class (the same one SCREENS uses); `card` is
// the home-menu tile index for the one game reached by clicking rather than by
// URL — Spender is the shell, so it has no lazy route of its own.
export const LOBBY_PAGES = [
	{ id: "spender", path: "/spender", card: 0, marker: ".sp-lobby, .lby-cols" },
	{ id: "coc", path: "/coc", marker: ".coc" },
	{ id: "wherewolf", path: "/werewolf", marker: ".ww" },
	{ id: "duel", path: "/duel", marker: ".duel" },
	{ id: "dontminion", path: "/dontminion", marker: ".dm" },
	{ id: "dissonance", path: "/dissonance", marker: ".dis" },
	{ id: "ragtag", path: "/ragtag", marker: ".ragtag" },
	{ id: "orbit", path: "/orbit", marker: ".orbit" },
	{ id: "blackcastle", path: "/blackcastle", marker: ".blackcastle" },
	{ id: "secretnames", path: "/secretnames", marker: ".secretnames" },
	{ id: "pinch", path: "/pinch", marker: ".pinch" },
	{ id: "pipmarket", path: "/pipmarket", marker: ".pipmarket" },
];
// Catalogue games with NO lobby, each with why. Halcyon Rift is a solo ARPG coded
// like an Extra (design §20a): its page is a roster and a vault, not open tables,
// so there are no lobby columns, create row or identity band to measure. Its own
// render check is `halcyonPlay`.
export const NOT_A_LOBBY = {
	halcyon: "solo ARPG, coded like an Extra — no lobby (halcyonPlay covers it)",
	bossrush: "a speedrun with a character picker and a co-op room (bossRushPlay and bossRushCoop cover it)",
};
export const LOBBY_PAGES_UNLISTED = Object.keys(GAME_ACCENTS)
	.filter((k) => !LOBBY_PAGES.some((g) => g.id === k) && !NOT_A_LOBBY[k]);

// Newest mtime across everything the bundle is built FROM — the same four trees
// `deploy-pages.yml` filters its build on. Used only to decide whether an existing
// dist/ may be REUSED (see runBuild): a flag alone would be a promise that some
// caller really did just build, and the whole reason this harness builds at all is
// that a stale dist/ makes a broken change look green. A timestamp cannot lie.
export function newestSourceMtime() {
	let newest = 0;
	const skipDirs = new Set(["node_modules", "dist", "__pycache__", "tests", "test-results"]);
	// Only what can actually reach the bundle. Walking every file under games/
	// would drag in the AI model blobs and training data for no signal.
	const exts = /\.(jsx?|mjs|css|html|json|svg|png|webp|jpe?g|woff2?|wasm|bin)$/i;
	const walk = (dir) => {
		let entries;
		try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
		for (const e of entries) {
			if (e.name.startsWith(".") || skipDirs.has(e.name)) continue;
			const full = path.join(dir, e.name);
			if (e.isDirectory()) walk(full);
			else if (exts.test(e.name)) {
				try { newest = Math.max(newest, statSync(full).mtimeMs); } catch { /* raced */ }
			}
		}
	};
	for (const d of new Set(Object.keys(FEATURE_BLOCKS).map((f) => f.split("/")[0]))) walk(path.join(repoRoot, d));
	return newest;
}

// BUILD FIRST — without this the harness happily tests whatever is already in
// dist/, and a build that FAILS leaves the previous, working bundle in place, so a
// broken change would sail through green. (Caught exactly that way.)
//
// The one exception is a caller that JUST built the identical bundle — `npm run
// smoke` runs the same `vite build` with the same env moments earlier, in both CI
// and .githooks/pre-push, so the pair used to pay for that build twice. Setting
// SCREENS_REUSE_BUILD=1 offers the existing dist/, and this VERIFIES the offer
// rather than taking it: unless dist/ is newer than every source file it is built
// from, it rebuilds anyway. So the invariant survives a stale flag, a partial
// build, and an edit made between the two gates.
export function runBuild() {
	if (process.env.SCREENS_REUSE_BUILD === "1" && !OWN_PORTS) {
		let builtAt = 0;
		try { builtAt = statSync(path.join(webappDir, "dist", "index.html")).mtimeMs; } catch {}
		const srcAt = newestSourceMtime();
		if (builtAt && builtAt > srcAt) {
			console.log("  reusing the bundle the previous gate just built (dist/ is newer than every source)");
			return Promise.resolve();
		}
		console.log(builtAt
			? "  dist/ is older than a source file — building despite SCREENS_REUSE_BUILD"
			: "  no dist/ to reuse — building");
	}
	return new Promise((res, rej) => {
		const b = spawn("npx", ["vite", "build"], { cwd: webappDir, stdio: ["ignore", "ignore", "inherit"], shell: true,
			env: { ...process.env, ...(OWN_PORTS ? { VITE_WS_URL: `ws://localhost:${API_PORT}/ws` } : {}) } });
		b.on("exit", (code) => (code === 0 ? res() : rej(new Error(`vite build exited ${code}`))));
	});
}

export async function waitForHttp(url, timeoutMs, label) {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		try {
			const res = await fetch(url);
			if (res.ok) return true;
		} catch { /* not up yet */ }
		await sleep(500);
	}
	throw new Error(`${label} did not come up at ${url} within ${timeoutMs}ms`);
}

// Poll until a measurement stops moving, rather than sleeping a guessed interval.
// Two consecutive equal samples is the rule the FitText rig below already used
// inline; hoisted so every resize and every "wait for the server to answer" can
// use it. Faster than a fixed sleep when the page is quick, and — the half that
// matters — still correct when the box is loaded, which a fixed sleep is not.
export async function settle(page, read, { tries = 25, gap = 60 } = {}) {
	let prev;
	for (let i = 0; i < tries; i++) {
		const now = await page.evaluate(read).catch(() => null);
		if (i > 0 && JSON.stringify(now) === JSON.stringify(prev)) return now;
		prev = now;
		await sleep(gap);
		// ...AND at least one real frame. Two reads `gap` ms apart can land inside
		// ONE frame when frames are long (a loaded runner; SCREENS_SLOW_FRAMES), and
		// then they agree because nothing has rendered between them — "settled"
		// before the page moved at all. dmCardFace's log-follow check read a
		// half-scrolled log exactly that way.
		await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).catch(() => {});
	}
	return prev;
}

// Card faces re-fit their title and body text from a ResizeObserver, so the frame
// right after setViewportSize still carries the PREVIOUS width's sizes — which is
// exactly what the fixed sleep after every resize was waiting out.
export const settleFits = (page) => settle(page, () => [
	window.innerWidth, window.innerHeight,
	[...document.querySelectorAll(".dm-card-name, .dm-card-body")]
		.map((e) => getComputedStyle(e).fontSize).join(","),
]);

// Wait for a page-side predicate, capped, swallowing the timeout. The cap is the
// old fixed sleep, so a genuinely slow answer still gets the window it used to.
export const until = (page, fn, ms, arg = null) => page.waitForFunction(fn, arg, { timeout: ms })
	.then(() => true).catch(() => false);

// CI installs the browser Playwright asks for and the first branch takes it.
// The escape hatch is for a box that has a Chromium Playwright's pin does not
// name — a preinstalled one in a container image, say, where the pin moved from
// build 1194 to 1228 and the gate stops being runnable at all. Silently falling
// back to msedge was the old answer and only worked on one machine.
export async function launchBrowser() {
	const exe = process.env.PLAYWRIGHT_CHROMIUM_PATH;
	// SILENT, ALWAYS. Where Wolf? narrates its night out loud (an mp3 per step, and
	// speechSynthesis as the fallback), and a gate that drives it played that through
	// the developer's speakers on every run. --mute-audio silences the media; speech
	// can go through the OS voice rather than Chrome's audio output, so every context
	// also gets a speechSynthesis that accepts the call and says nothing.
	const opts = { args: ["--mute-audio"] };
	let b;
	if (exe) b = await chromium.launch({ ...opts, executablePath: exe });
	else {
		try { b = await chromium.launch(opts); }
		catch { b = await chromium.launch({ ...opts, channel: "msedge" }); }
	}
	const newContext = b.newContext.bind(b);
	b.newContext = async (...a) => {
		const ctx = await newContext(...a);
		const block = running.getStore();
		if (block) ctx.on("request", (req) => {
			const chunk = req.url().match(/\/assets\/([A-Za-z]+)-[\w-]+\.js$/)?.[1];
			if (chunk) visited.set(block, (visited.get(block) ?? new Set()).add(chunk));
		});
		await ctx.addInitScript(() => {
			try { if (window.speechSynthesis) { window.speechSynthesis.speak = () => {}; } } catch {}
		});
		return ctx;
	};
	return b;
}

let api, preview;
// Set by start(); a block reads it as a live binding.
export let browser;

// Kill the process TREE, not just the child. Both servers are spawned with
// `shell: true`, so `child.kill()` reaps the shell and leaves the real uvicorn /
// vite grandchild running — which then squats on the port and makes the NEXT run
// test a stale backend (exactly the failure the started_at guard above now
// catches). Reaping properly is the actual fix; the guard is the safety net.
export let freshDb = null;      // this run's own database folder (see the backend's spawn)
export const killTree = (child) => {
	if (!child?.pid) return;
	try {
		if (process.platform === "win32") {
			// spawnSync, not spawn: shutdown() runs from process "exit", where an async
			// child never gets to run and the server survives the harness.
			spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
		} else {
			process.kill(-child.pid, "SIGKILL");
		}
	} catch { /* already gone */ }
	try { child.kill(); } catch {}
};
export const shutdown = () => {
	for (const p of [api, preview]) killTree(p);
	if (freshDb) try { rmSync(freshDb, { recursive: true, force: true }); } catch { /* the server may still hold it */ }
};
process.on("exit", shutdown);
process.on("SIGINT", () => { shutdown(); process.exit(130); });

// What failed: `failures` per screen, `shell` per check. The run is red if either has an entry.
export const failures = [];
export const shell = [];

// Which lazy screens each block really loaded, so affected.mjs is held to what was measured.
export const running = new AsyncLocalStorage();
export const visited = new Map();

// Boot the backend, build, serve the build and open the browser.
export async function start() {
	// Record BEFORE spawning: /health reports `started_at` (core/build_info), so we can
	// prove the backend answering us is the one WE started.
	//
	// THIS IS NOT PARANOIA. A stale uvicorn left on 8000 from an earlier session makes
	// our spawn fail to bind while the health check succeeds instantly — against the OLD
	// code. Every backend assertion then silently tests a build that no longer exists.
	// Caught exactly that way: a deliberately broken engine.apply_move still "passed".
	// The port can't just be randomised — VITE_WS_URL bakes it into the bundle — so
	// detect it and fail loudly instead (or name free ones with SCREENS_PORTS).
	const spawnedAt = Math.floor(Date.now() / 1000);
	console.log("starting backend (uvicorn app:app) + building ...");
	// GAMES_DEAL_SEED makes every deal a function of WHO IS AT THE TABLE instead
	// of the clock. It is the fix for this gate's most expensive failure mode: 11
	// of the 15 failed Pages deploys in the 500 runs to 2026-08-28 were this gate,
	// and the ones that were the harness rather than the product were all "an
	// assertion that holds on SOME deals" — green here, red in CI on the first run
	// that drew the other hand. Each block below seeds its own stable guest id, so
	// each gets its own fixed deal no matter which LANE it lands in. Override it
	// to re-roll every hand at once when you want to know a check is not merely
	// memorising one deal. See core.rooms.deal_rng.
	// ROOM_CREATES_PER_HOUR lifts the per-address table-creation throttle
	// (core.rooms.reject_room_create): every block here creates its tables from
	// 127.0.0.1, dozens a minute, which is exactly what the throttle refuses.
	// A FRESH DATABASE per run, as CI has: the default is the checkout's own
	// games/spender/users.db, which every earlier local run (and any local playtest)
	// wrote into. A leaderboard that keeps films for its top five filled up with this
	// harness's own identical seeded clears, and the next run's clear stopped
	// qualifying — red locally, green in CI. SITE_DB_PATH still overrides.
	if (!process.env.SITE_DB_PATH) freshDb = mkdtempSync(path.join(tmpdir(), "screens-db-"));
	api = spawn(PYTHON, ["-m", "uvicorn", "app:app", "--port", String(API_PORT)],
		{ cwd: repoRoot, stdio: "ignore", shell: true,
			env: { ...process.env, GAMES_DEAL_SEED: process.env.GAMES_DEAL_SEED || "screens-1",
				ROOM_CREATES_PER_HOUR: "100000", WS_CONNECTS_PER_MIN: "100000",
				// The Boss Rush blocks cut boss HP to clear in seconds, faster than the
				// server's time floor allows (bossrush/api.py MIN_CLEAR_S): turn it off.
				BOSS_RUSH_MIN_CLEAR_SCALE: "0",
				...(OWN_PORTS ? { CORS_ALLOWED_ORIGINS: `http://localhost:${PORT}` } : {}),
				...(freshDb ? { SITE_DB_PATH: path.join(freshDb, "site.db") } : {}) } });
	// The build needs nothing from the backend, so it runs WHILE uvicorn boots
	// rather than after it. Started before the await so both clocks run together.
	const built = runBuild();
	await waitForHttp(`http://localhost:${API_PORT}/health`, 90_000, "backend");
	const health = await (await fetch(`http://localhost:${API_PORT}/health`)).json();
	if (!(health.started_at >= spawnedAt - 2)) {
		throw new Error(
			`port ${API_PORT} is already serving a DIFFERENT backend (started_at=${health.started_at}, ` +
			`we started at ${spawnedAt}). Kill it and re-run — otherwise this harness tests stale code.`);
	}
	console.log("  backend up (verified ours)");
	await built;
	console.log("  built");

	console.log("serving the built frontend ...");
	preview = spawn("npx", ["vite", "preview", "--port", String(PORT), "--strictPort"],
		{ cwd: webappDir, stdio: "ignore", shell: true });
	await waitForHttp(`http://localhost:${PORT}/`, 60_000, "vite preview");
	console.log("  preview up");

	browser = await launchBrowser();
	// SCREENS_SLOW_FRAMES=<ms> makes every frame on every page take at least that
	// long — what a stalling compositor does to a loaded runner. A check that waits
	// a fixed time for something the page schedules by FRAME (a flight two rAFs
	// after its render, a scroll event, a React commit) passes at 16ms frames and
	// fails here, deterministically; that is how orbitPlay's 1-in-6 flake was found
	// (docs/deploy-reliability-log.md, 2026-09-25). Off unless set. Checks that are
	// ABOUT elapsed time (an animation's dwell, a transition's midpoint) fail under
	// it by design; triage those out rather than "fixing" them.
	if (process.env.SCREENS_SLOW_FRAMES) {
		const slowMs = Number(process.env.SCREENS_SLOW_FRAMES);
		const newContext = browser.newContext.bind(browser);
		browser.newContext = async (...args) => {
			const ctx = await newContext(...args);
			await ctx.addInitScript((ms) => {
				const slow = () => { const until = performance.now() + ms; while (performance.now() < until); requestAnimationFrame(slow); };
				requestAnimationFrame(slow);
			}, slowMs);
			return ctx;
		};
		console.log(`  SCREENS_SLOW_FRAMES: every frame takes >= ${slowMs}ms`);
	}
}
