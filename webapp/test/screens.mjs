/* Game-screen render gate — the coverage `smoke.mjs` cannot provide.
 *
 * WHY THIS EXISTS. The smoke test loads three routes and asserts #root is non-empty,
 * which reads like "the app renders". It isn't: the shell pings the backend BEFORE it
 * routes anywhere, and the smoke run has no backend — so all three routes sit on the
 * loading screen. They report an identical #root length that is ~99% injected CSS.
 * Smoke genuinely catches a blank page, a bundle that throws, and layout shift. It has
 * never once rendered a game.
 *
 * So every game screen has been shipping unverified, which is also why the Spender.jsx
 * shell/game split keeps getting deferred: there is nothing to catch a regression in it.
 *
 * WHAT THIS DOES: boots the REAL backend (uvicorn on the composition root), serves the
 * built frontend on 5173 — which is load-bearing, `core/config.py` only allowlists that
 * port for CORS, and on any other port the browser fetch is blocked and the app hangs
 * on the loader — seeds a guest identity, then drives each game route and asserts it
 * rendered ITS OWN screen: distinct, substantial content and no uncaught page errors.
 *
 * Run: `npm run screens` (from webapp/). Needs Python + the backend requirements.
 * `--only=blockName[,blockName]` runs a focused set; CI picks one with test/affected.mjs,
 * and SCREENS_SHARD=i/n runs one share of whatever was picked. Blocks live in test/screens/.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
// The change -> blocks map; held to the declared blocks on every run.
import { assertAffectedMap, assertVisitsMapped, declaredBlocks } from "./affected.mjs";
import { browser, failures, resultsDir, running, shell, shutdown, start, visited } from "./screens/harness.mjs";
// One file per area; each block is an exported `async function name(log)`.
import { routeMounts, shellNav, authScreen, homeScreen, profilePage, crashScreen, updateNudgeLayout, bootWithoutServer } from "./screens/shell.mjs";
import { rulesModal, historyRecovery, lobbyHistory, phoneLobbyColumns, formControlZoom, lobbyChrome, gameKit, lastDifficulty, lobbyFinishSync, waitingRoomKit } from "./screens/lobby.mjs";
import { spenderPlayTurn, spenderWaitingRoom, offlineSpender } from "./screens/spender.mjs";
import { offlineCoc } from "./screens/coc.mjs";
import { offlineDuel } from "./screens/duel.mjs";
import { dmExpansionPicker, dmCardFace, dmAdventures, dmEmpires, dmRenaissance, dmMenagerie, dmInfoModal } from "./screens/dontminion.mjs";
import { dissonanceScorecard, dissonanceSkat, dissonanceQuartet, dissonanceHard, dissonanceBeat, offlineDissonance } from "./screens/dissonance.mjs";
import { ragtagFight } from "./screens/ragtag.mjs";
import { orbitPlay } from "./screens/orbit.mjs";
import { blackCastlePlay } from "./screens/blackcastle.mjs";
import { pinchPlay } from "./screens/pinch.mjs";
import { pipMarketPlay } from "./screens/pipmarket.mjs";
import { secretNamesPlay } from "./screens/secretnames.mjs";
import { notesEditor } from "./screens/notes.mjs";
import { offlineRead } from "./screens/offline.mjs";
import { bossRushPlay, bossRushCoop, bossRushCoopRejoin } from "./screens/bossrush.mjs";
import { halcyonPlay } from "./screens/halcyon.mjs";
import { boxPuzzles, boxDaily } from "./screens/boxpuzzles.mjs";
import { steamSaved } from "./screens/steamfilter.mjs";
import { animeSaved } from "./screens/animefilter.mjs";
import { bridgeGuide } from "./screens/bridge.mjs";
import { astralGuide } from "./screens/astralguide.mjs";
import { lolStats } from "./screens/lolstats.mjs";

const onlyArg = process.argv.find((arg) => arg.startsWith("--only="));
const ONLY_BLOCKS = (onlyArg?.slice("--only=".length) || process.env.SCREENS_ONLY || "")
	.split(",").map((name) => name.trim()).filter(Boolean);
/* SHARDS (owner's ask, 2026-11-21): CI runs this file on five machines at once with
 * SCREENS_SHARD=1/5 ... 5/5 (deploy-pages.yml; three until 2026-12-21), and each runs its share of BOTH
 * lanes — so lane A's rule (pools and timing checks never share a machine with each
 * other) holds per machine exactly as it did on one. Shares are balanced by the
 * seconds each block took on a full run (BLOCK_SECONDS, near the lanes; a block not
 * in it counts as DEFAULT_BLOCK_SECONDS, so a new block is still scheduled), and the
 * split is checked to cover every block exactly once before anything runs. */
const SHARD = (() => {
	const raw = process.env.SCREENS_SHARD;
	if (!raw) return null;
	const m = /^(\d+)\/(\d+)$/.exec(raw.trim());
	const index = m && Number(m[1]), count = m && Number(m[2]);
	if (!m || count < 1 || index < 1 || index > count) throw new Error(`SCREENS_SHARD must look like 2/3, not "${raw}"`);
	return { index, count };
})();

try {
	await start();

	// ── Two lanes, run concurrently ───────────────────────────────
	// Every block above owns its own browser context and its own room, so they are
	// independent. They are NOT interchangeable, though, and a flat "run them all"
	// would be wrong twice over.
	//
	// A client-WASM pool sizes itself at max(1, min(hc-1, 4)), so on a 4-core box two
	// SEARCHING blocks at once oversubscribe the machine. Lane A therefore holds every
	// block that arms a pool (dissonanceHard + the three offline blocks) together with
	// the two that measure frame-level TIMING rather than settled layout: skat's panel
	// recorder, and beat's per-trick dwells, which assert >= 550ms against a 700ms hold.
	// They stay serial, in their existing order, so the adjacency those two were tuned
	// against (beat immediately after Hard, comments there) is exactly what it was.
	//
	// Lane B holds the DOM/geometry blocks. They contend for nothing but the renderer
	// and every one of them asserts a settled measurement, never an elapsed time.
	//
	// dissonanceBeat DID TURN FLAKY ONCE (2026-11-25, shard 3: 1455ms then 144ms, as
	// sampled per frame). Moving dmCardFace was not the fix: under SCREENS_SHARD beat
	// overlaps lane B whichever blocks are moved -- with dmCardFace in lane A it lands
	// beside phoneLobbyColumns and dissonanceQuartet instead. The dwells are now timed
	// off DOM mutations (see `__holdDom` in that block), which load can only lengthen,
	// so the lanes no longer have to buy it a quiet machine. Its PAINTED dwells are
	// still printed; if those start reading low, the runner is starving the renderer.
	//
	// Output is buffered per block and flushed as one group, because two lanes writing
	// line-by-line interleave into something no one can read. The group header carries
	// the block's own wall time, which is what you want when deciding what to cut next.
	const runLane = async (blocks) => {
		for (const fn of blocks) {
			const buf = [];
			const t0 = Date.now();
			let blockError = null;
			try {
				await running.run(fn.name, () => fn((s) => buf.push(s)));
			} catch (e) {
				blockError = String(e?.stack || e);
				// A block that throws must not take its LANE down with it: the other
				// blocks still have findings, and losing them turns one broken selector
				// into a run that proved nothing. Recorded as a failure, so the gate is
				// still red — it just stays red for a readable reason.
				buf.push(`  FAIL ${fn.name} threw: ${String(e?.message || e).slice(0, 200)}`);
				shell.push(`${fn.name} threw`);
			} finally {
				writeFileSync(path.join(resultsDir, `${fn.name}.json`), JSON.stringify({
					block: fn.name, durationMs: Date.now() - t0, platform: process.platform,
					browser: browser.version(), dealSeed: process.env.GAMES_DEAL_SEED || "screens-1",
					error: blockError, checks: buf,
				}, null, 2));
				console.log([`── ${fn.name} (${((Date.now() - t0) / 1000).toFixed(1)}s)`,
					...buf].join("\n"));
				// ON CI, ALSO EMIT EACH FAILURE AS A WORKFLOW ANNOTATION. The run log
				// needs an authenticated download; annotations are readable by anyone who
				// can see the repo. When this gate fails the Pages deploy, the one line
				// saying what broke is otherwise visible only to whoever can sign in and
				// unzip a log, which is a poor place for it. Every check already carries
				// its measurements in `detail`; this only puts them where they can be
				// read. One site, because every block's `check` funnels failures here.
				if (process.env.GITHUB_ACTIONS) {
					for (const line of buf.filter((l) => l.startsWith("  FAIL "))) {
						const [, name, detail] = line.slice(7).match(/^(.*?)(?:  (.*))?$/s);
						// `%` is the escape character in a workflow command, so a raw one
						// in a measurement would corrupt the annotation it appears in.
						const flat = (t) => String(t).replace(/%/g, "%25").replace(/\s+/g, " ").trim();
						console.log(`::error title=${flat(fn.name + ": " + name).replace(/[:,]/g, " ").slice(0, 180)}`
							+ `::${flat(detail || "no detail").slice(0, 200)}`);
					}
				}
			}
		}
	};

	// Lane A's ORDER is load-bearing, not arbitrary. The offline blocks go first so
	// they overlap lane B's cheap opening blocks, which leaves dissonanceBeat — the
	// most timing-sensitive thing in the file — running in the tail, where lane B has
	// already finished and it has the box almost to itself. Measured: beat is the
	// last ~20s either way, so this costs nothing and buys it a quiet machine.
	// That holds for an UNSHARDED run only. Under SCREENS_SHARD each share of lane A
	// is ~50s against ~170s of lane B, so beat always runs beside lane B blocks;
	// which is why its dwells are timed off the DOM rather than off frames.

	const laneA = [offlineSpender, offlineCoc, offlineDuel, offlineDissonance,
		dissonanceSkat, dissonanceHard, dissonanceBeat, ragtagFight];
	// `dissonanceQuartet` is lane B: it plays a whole game but arms NO worker
	// (`client_searchable` is false for four hands), and it asserts settled
	// geometry rather than elapsed time -- both of which are what lane B is for.
	const laneB = [routeMounts, shellNav, authScreen, homeScreen, spenderPlayTurn, spenderWaitingRoom,
		waitingRoomKit,
		rulesModal, dissonanceScorecard, dmExpansionPicker, dmCardFace, lobbyHistory, historyRecovery, dmAdventures,
		dmEmpires, dmRenaissance, dmMenagerie, dmInfoModal, phoneLobbyColumns, formControlZoom, lastDifficulty,
		dissonanceQuartet, orbitPlay, lobbyFinishSync, blackCastlePlay, pinchPlay, pipMarketPlay, secretNamesPlay, lobbyChrome, gameKit,
		notesEditor, profilePage, offlineRead, boxPuzzles, boxDaily, halcyonPlay, bossRushPlay, bossRushCoop, bossRushCoopRejoin, bridgeGuide, astralGuide, lolStats, steamSaved, animeSaved, updateNudgeLayout,
		crashScreen, bootWithoutServer];

	// Seconds each block took on a full local run (2026-11-21), for balancing SHARDS
	// only — a stale number makes the shares uneven, never wrong.
	const BLOCK_SECONDS = {
		astralGuide: 36.9, authScreen: 7.3, blackCastlePlay: 33, bootWithoutServer: 9.9, bossRushPlay: 9.2, bossRushCoop: 25, bossRushCoopRejoin: 45,
		boxDaily: 17.7, boxPuzzles: 24.5, crashScreen: 2.5, dissonanceBeat: 22.3, dissonanceHard: 21.7,
		dissonanceQuartet: 33.5, dissonanceScorecard: 2.8, dissonanceSkat: 25.4, dmAdventures: 1.9,
		dmCardFace: 17.7, dmEmpires: 1.9, dmExpansionPicker: 1.4, dmInfoModal: 3.7, dmRenaissance: 1.8, dmMenagerie: 2,
		formControlZoom: 14.6, gameKit: 39.5, halcyonPlay: 15, historyRecovery: 7.9, homeScreen: 13.6,
		lastDifficulty: 3.9, lobbyChrome: 9.2, lobbyFinishSync: 5.4, lobbyHistory: 2.8, lolStats: 4.8,
		notesEditor: 19.3, offlineCoc: 14.4, offlineDissonance: 15.7, offlineDuel: 5.1, offlineRead: 3.7,
		offlineSpender: 1.8, orbitPlay: 46.8, phoneLobbyColumns: 15.7, pinchPlay: 4.2, pipMarketPlay: 6.1,
		profilePage: 7.3, ragtagFight: 47.3, routeMounts: 23.6, rulesModal: 9.7, secretNamesPlay: 4.2,
		shellNav: 1.4, spenderPlayTurn: 4.9, spenderWaitingRoom: 6.9, steamSaved: 5.6, animeSaved: 5.6, updateNudgeLayout: 0.4,
		waitingRoomKit: 6.5
	};
	const DEFAULT_BLOCK_SECONDS = 10;
	const blockSeconds = (fn) => BLOCK_SECONDS[fn.name] ?? DEFAULT_BLOCK_SECONDS;
	// One lane's share for shard `i` of `n`: longest blocks first, each to the
	// least-loaded share (ties to the lower share, then by name, so every machine
	// computes the same split); a share keeps the lane's own ORDER, which lane A's
	// timing blocks rely on.
	function shardOf(lane, i, n) {
		const loads = Array(n).fill(0), owner = new Map();
		for (const fn of [...lane].sort((a, b) => blockSeconds(b) - blockSeconds(a) || a.name.localeCompare(b.name))) {
			let best = 0;
			for (let k = 1; k < n; k++) if (loads[k] < loads[best]) best = k;
			loads[best] += blockSeconds(fn);
			owner.set(fn.name, best);
		}
		return lane.filter((fn) => owner.get(fn.name) === i);
	}

	// EVERY BLOCK MUST BE IN A LANE. Before the lanes existed, adding a block meant
	// writing it — it then ran because it was simply the next statement. Now it has
	// to be listed as well, and forgetting compiles, runs, and PASSES: the block just
	// never executes, which is a green tick over coverage that did not happen. That
	// is the same failure the repo's no-conditional-skips rule exists to stop, so it
	// gets the same treatment — derived from the source rather than a hand-kept list,
	// because a hardcoded roster only ever guards the set SHRINKING.
	const declared = declaredBlocks();
	const scheduled = new Set([...laneA, ...laneB].map((f) => f.name));
	const orphans = declared.filter((n) => !scheduled.has(n));
	if (orphans.length) {
		throw new Error(`these blocks are defined but in no lane, so they would never run: `
			+ `${orphans.join(", ")} — add each to laneA or laneB (see the lane comment above).`);
	}
	assertAffectedMap(declared);

	const allBlocks = [...laneA, ...laneB];
	const unknown = ONLY_BLOCKS.filter((name) => !scheduled.has(name));
	if (unknown.length) throw new Error(`unknown focused screen block(s): ${unknown.join(", ")}`);
	if (ONLY_BLOCKS.length) console.log(`SCREENS FOCUS — ${ONLY_BLOCKS.join(", ")}`);
	// A focused block keeps its own lane, so lane A's worker pools and timing checks still
	// never share the machine with each other.
	const wanted = allBlocks.filter((fn) => !ONLY_BLOCKS.length || ONLY_BLOCKS.includes(fn.name));
	let [runA, runB] = [laneA, laneB].map((lane) => lane.filter((fn) => wanted.includes(fn)));
	if (SHARD) {
		const shares = Array.from({ length: SHARD.count }, (_, i) => [shardOf(runA, i, SHARD.count), shardOf(runB, i, SHARD.count)]);
		// Every wanted block in exactly one share: a partition, or the split is refused.
		const seen = shares.flat(2).map((fn) => fn.name).sort();
		if (seen.join() !== wanted.map((fn) => fn.name).sort().join()) throw new Error(`the ${SHARD.count} shards do not cover every block exactly once`);
		[runA, runB] = shares[SHARD.index - 1];
		const est = (lane) => Math.round(lane.reduce((t, fn) => t + blockSeconds(fn), 0));
		console.log(`SCREENS SHARD ${SHARD.index}/${SHARD.count} — lane A ${runA.length} blocks (~${est(runA)}s), `
			+ `lane B ${runB.length} blocks (~${est(runB)}s)`);
	}
	await Promise.all([runLane(runA), runLane(runB)]);
	const ran = [...runA, ...runB];
	writeFileSync(path.join(resultsDir, "visited.json"),
		JSON.stringify(Object.fromEntries([...visited].map(([block, chunks]) => [block, [...chunks].sort()])), null, 1));
	assertVisitsMapped(visited);

	if (failures.length || shell.length) {
		console.error(`\nSCREENS FAIL — ${failures.length} screen(s), ${shell.length} shell interaction(s).`);
		process.exitCode = 1;
	} else {
		console.log(`\nSCREENS PASS — ${ran.length} of ${allBlocks.length} blocks, against a live backend.`);
	}
} catch (err) {
	console.error("SCREENS ERROR:", err.message);
	process.exitCode = 1;
} finally {
	try { await browser?.close(); } catch {}
	shutdown();
}
