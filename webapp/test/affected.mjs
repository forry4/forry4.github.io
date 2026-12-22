// WHAT A CHANGE NEEDS CHECKED — the pre-push hook's Python scope, and the screens blocks
// to run while working (the hook runs those only with LOCAL_SCREENS=1; GitHub always does).
//
// The full local rehearsal (pytest + smoke + every screens block) is ~6.5 minutes on
// the dev box, so on 2026-09-04 the hook was cut to a bare `vite build`. Pages red runs
// went from 4.9% to ~11.5% in the weeks after (docs/deploy-reliability-log.md,
// 2026-10-07). This is the middle ground: the checks a change can plausibly break.
//
//   node test/affected.mjs <git range>...     prints PYTEST_ARGS=… / SCREENS_BLOCKS=… for the hook
//   node test/affected.mjs --ci <live> <sha>  prints the blocks CI must run; empty = all of them
//
// The map is held to the tree by `assertAffectedMap`, which screens.mjs calls on every
// run (so CI enforces it, not just whoever has the hook on): a block named here must
// exist, and every game directory with a frontend must have an entry — even an empty
// one — so a new game cannot join without someone deciding what guards it.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// The kit-wide checks. A change to shared/ or the shell can break any lobby, and these
// are the blocks that walk every lobby's chrome rather than one game's board (~80s).
const SHELL = ["routeMounts", "shellNav", "lobbyChrome", "extrasBar", "gameKit", "waitingRoomKit", "gameReview", "rulesModal",
	"phoneLobbyColumns", "formControlZoom", "updateNudgeLayout", "crashScreen", "bootWithoutServer"];

// Per feature directory: its own screens blocks. `dissonanceBeat` is left out on purpose:
// it measures elapsed time by design and reads short on a busy dev box (397ms of 700 on
// 2026-10-07 with nothing else running), and a hook that cries wolf gets switched off.
// CI still runs it.
export const FEATURE_BLOCKS = {
	"games/black_castle": ["blackCastlePlay"],
	"games/castles_of_crimson": ["offlineCoc"],
	"games/dissonance": ["dissonanceScorecard", "dissonanceSkat", "dissonanceQuartet",
		"dissonanceHard", "offlineDissonance"],
	"games/dontminion": ["dmExpansionPicker", "dmCardFace", "dmAdventures", "dmEmpires",
		"dmRenaissance", "dmMenagerie", "dmInfoModal"],
	"games/orbit": ["orbitPlay", "lobbyFinishSync"],
	"games/pinch": ["pinchPlay"],
	"games/pipmarket": ["pipMarketPlay"],
	"games/rag_tag": ["ragtagFight"],
	"games/secretnames": ["secretNamesPlay"],
	"games/spender": ["spenderMoments", "routeMounts", "spenderPlayTurn", "spenderWaitingRoom", "offlineSpender"],
	"games/spender_duel": ["offlineDuel"],
	"games/wherewolf": ["routeMounts"],   // no block of its own; this one mounts it
	"books": ["extrasBar", "offlineRead"],
	"notes": ["extrasBar", "notesEditor", "offlineRead"],
	"boxpuzzles": ["extrasBar", "boxPuzzles", "boxDaily"],
	"halcyon": ["halcyonPlay", "gameKit"],
	"bossrush": ["bossRushPlay", "bossRushCoop", "bossRushCoopRejoin", "routeMounts"],
	"bridge": ["extrasBar", "bridgeGuide", "routeMounts", "formControlZoom", "offlineRead"],
	"bggfilter": ["extrasBar", "formControlZoom", "offlineRead", "crashScreen"],
	"steamfilter": ["extrasBar", "formControlZoom", "offlineRead", "steamSaved"],
	"astralguide": ["extrasBar", "astralGuide", "formControlZoom", "offlineRead"],
	"lolstats": ["extrasBar", "lolStats", "formControlZoom", "offlineRead"],
	"animefilter": ["extrasBar", "routeMounts", "formControlZoom", "offlineRead", "animeSaved"],
	"shared": SHELL,
	"shell": [...SHELL, "guestSignsUp", "socketDrops", "authScreen", "homeScreen", "offlineSpender", "offlineRead", "profilePage"],
	"webapp": SHELL,
};

// A game's sheet restyling the kit's chrome is the drift that has broken every new
// game so far (CLAUDE.md, "A GAME THEMES ITS ROWS"), so any game change also walks it.
const GAME_EXTRA = ["lobbyChrome", "gameKit", "gameReview", "socketDrops"];

// Static assets named for the game they serve.
const PUBLIC_TOKENS = [
	[/dissonance/, "games/dissonance"], [/coc/, "games/castles_of_crimson"],
	[/duel/, "games/spender_duel"], [/orbit/, "games/orbit"], [/spender/, "games/spender"],
	[/blackcastle/, "games/black_castle"], [/werewolf/, "games/wherewolf"],
	[/bgg-filter/, "bggfilter"], [/bgg-prices/, "bggfilter"], [/steam-filter/, "steamfilter"], [/steam-prices/, "steamfilter"], [/astral-guide/, "astralguide"], [/\/lol-[a-z0-9-]+\.json$/, "lolstats"], [/anime-filter/, "animefilter"], [/puzzles\.json/, "games/spender"],
];

// Python: core/ and shared/ tests read the whole tree as text (rosters derived from
// games/*, the JSX, the workflows), so they run for any change (~11s). A change to the
// platform every feature imports runs the full suite (~75s).
const ALWAYS_PYTEST = ["core/tests", "shared/tests"];
const FULL_PYTEST = [/^core\/.*\.py$/, /^app\.py$/, /^conftest\.py$/, /^pytest\.ini$/,
	/requirements.*\.txt$/];
const PY_DEPENDENTS = { "games/spender": ["wwsd/tests"] };   // wwsd imports the Spender engine

const featureOf = (file) => {
	const m = file.match(/^games\/([^/]+)\//);
	if (m) return `games/${m[1]}`;
	const top = file.split("/")[0];
	return FEATURE_BLOCKS[top] ? top : null;
};

// One file per area, plus the harness every block shares.
const SCREENS_DIR = "webapp/test/screens";
const blockFiles = () => readdirSync(path.join(repoRoot, SCREENS_DIR)).filter((f) => f.endsWith(".mjs"));
const BLOCK = /^export async function (\w+)\(log\)/gm;

const git = (...args) => execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" });

export function declaredBlocks(files = blockFiles()) {
	return files.flatMap((f) => [...readFileSync(path.join(repoRoot, SCREENS_DIR, f), "utf8").matchAll(BLOCK)].map((m) => m[1]));
}

// The blocks whose bodies a diff of one block file touched: each changed line belongs to
// the nearest block declared above it in the NEW file.
function changedScreenBlocks(file, ranges) {
	const source = readFileSync(path.join(repoRoot, file), "utf8").split("\n");
	const starts = [];
	source.forEach((line, i) => {
		const m = line.match(/^export async function (\w+)\(log\)/);
		if (m) starts.push([i + 1, m[1]]);
	});
	const hit = new Set();
	for (const range of ranges) {
		const diff = git("diff", "-U0", range, "--", file);
		for (const m of diff.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)) {
			const first = Number(m[1]), count = m[2] === undefined ? 1 : Number(m[2]);
			for (let line = first; line < first + Math.max(count, 1); line++) {
				const owner = starts.filter(([start]) => start <= line).pop();
				if (owner) hit.add(owner[1]);
			}
		}
	}
	return [...hit];
}

export function plan(files, ranges = []) {
	const pytest = new Set(ALWAYS_PYTEST);
	const blocks = new Set();
	let fullPytest = false;
	for (const file of files) {
		if (file.endsWith(".md")) continue;
		if (FULL_PYTEST.some((re) => re.test(file))) fullPytest = true;
		if (file.startsWith(`${SCREENS_DIR}/`) && !file.endsWith("/harness.mjs")) {
			if (existsSync(path.join(repoRoot, file))) changedScreenBlocks(file, ranges).forEach((b) => blocks.add(b));
			continue;
		}
		if (file === "webapp/test/font-profiles.mjs") { blocks.add("orbitPlay"); continue; }
		if (file.startsWith("webapp/test/")) continue;          // the gate's own helpers
		if (/^core\/.*\.py$|^app\.py$/.test(file)) { blocks.add("routeMounts"); continue; }
		let feature = featureOf(file);
		if (file.startsWith("webapp/public/")) {
			const hitToken = PUBLIC_TOKENS.find(([re]) => re.test(file));
			feature = hitToken ? hitToken[1] : null;
		}
		if (!feature) continue;
		const testsDir = feature === "webapp" ? null : `${feature}/tests`;
		if (testsDir && existsSync(path.join(repoRoot, testsDir))) pytest.add(testsDir);
		(PY_DEPENDENTS[feature] || []).forEach((t) => pytest.add(t));
		if (/\/tests\//.test(file)) continue;                    // Python tests never reach a page
		if (/\/ai\/offline\/|\/tools\//.test(file)) continue;     // research + tooling: never served
		FEATURE_BLOCKS[feature].forEach((b) => blocks.add(b));
		if (feature.startsWith("games/")) GAME_EXTRA.forEach((b) => blocks.add(b));
	}
	return { pytest: fullPytest ? [] : [...pytest], fullPytest, blocks: [...blocks] };
}

export function assertAffectedMap(declared = declaredBlocks()) {
	const known = new Set(declared);
	const named = new Set([...Object.values(FEATURE_BLOCKS).flat(), ...SHELL, ...GAME_EXTRA,
		...(existsSync(VISITS) ? Object.keys(readVisits()) : []),
		"orbitPlay", "routeMounts"]);
	const missing = [...named].filter((b) => !known.has(b));
	const games = readdirSync(path.join(repoRoot, "games"), { withFileTypes: true })
		.filter((d) => d.isDirectory()
			&& readdirSync(path.join(repoRoot, "games", d.name)).some((f) => f.endsWith(".jsx")))
		.map((d) => `games/${d.name}`);
	const unmapped = games.filter((g) => !FEATURE_BLOCKS[g]);
	const noTests = Object.values(PY_DEPENDENTS).flat().filter((d) => !existsSync(path.join(repoRoot, d)));
	if (noTests.length) throw new Error(`webapp/test/affected.mjs: PY_DEPENDENTS names no such test folder: ${noTests.join(", ")}`);
	if (missing.length || unmapped.length) {
		throw new Error("webapp/test/affected.mjs is stale — "
			+ (missing.length ? `it names blocks test/screens/ no longer declares: ${missing.join(", ")}. ` : "")
			+ (unmapped.length ? `these games have no entry (an empty list is fine): ${unmapped.join(", ")}.` : ""));
	}
}

// ── What CI runs ─────────────────────────────────────────────────────────────
// A change inside ONE feature cannot break a page that never loads that feature's code,
// so CI runs the blocks that do and skips the rest. Which blocks those are is MEASURED,
// not declared: every run records the lazily loaded screens each block opened, and
// test/screens/visits.json holds the full record. `assertVisitsMapped` fails any run in
// which a block opened a screen the record does not name, so it cannot go stale quietly.
// Anything that is not plainly one feature's own code runs everything.
const VISITS = path.join(repoRoot, SCREENS_DIR, "visits.json");
const readVisits = () => JSON.parse(readFileSync(VISITS, "utf8"));

// A lazily loaded screen's chunk is named for its file, and shell/Shell.jsx holds the
// one list of them: chunk name -> the feature directory it comes from.
function chunkFeatures() {
	const src = readFileSync(path.join(repoRoot, "shell/Shell.jsx"), "utf8");
	const out = {};
	for (const m of src.matchAll(/import\("\.\.\/([^"]+)\/(\w+)\.jsx"\)/g)) out[m[2]] = m[1];
	if (Object.keys(out).length < 20) throw new Error("affected.mjs found almost no lazy screens in shell/Shell.jsx");
	return out;
}

const visitedFeatures = (chunks, features = chunkFeatures()) =>
	[...new Set([...chunks].map((c) => features[c]).filter((f) => f && f !== "shared"))].sort();

export function assertVisitsMapped(visited) {
	const features = chunkFeatures();
	const now = Object.fromEntries([...visited].map(([block, chunks]) => [block, visitedFeatures(chunks, features)]));
	const recorded = existsSync(VISITS) ? readVisits() : {};
	if (process.env.SCREENS_RECORD_VISITS) {
		// A union with what is there: a focused run must not drop the other blocks.
		const known = new Set(declaredBlocks());
		const next = {};
		for (const b of [...new Set([...Object.keys(recorded), ...Object.keys(now)])].filter((b) => known.has(b)).sort())
			next[b] = [...new Set([...(now[b] || recorded[b])])].sort();
		writeFileSync(VISITS, `{\n${Object.entries(next).map(([b, f]) => `\t${JSON.stringify(b)}: ${JSON.stringify(f)}`).join(",\n")}\n}\n`);
		return;
	}
	const gaps = Object.entries(now).flatMap(([b, fs]) => fs.filter((f) => !recorded[b]?.includes(f)).map((f) => `${b} opened ${f}`));
	if (gaps.length) {
		throw new Error(`test/screens/visits.json is stale (CI picks blocks from it): ${gaps.join("; ")}. `
			+ "Run the same blocks with SCREENS_RECORD_VISITS=1 and commit the file.");
	}
}

// Every frontend source file -> the files that import it STATICALLY. A dynamic import()
// is how the shell reaches a screen, and is exactly the boundary this relies on.
function staticImporters() {
	const importers = new Map();
	const walk = (dir) => {
		for (const e of readdirSync(path.join(repoRoot, dir), { withFileTypes: true })) {
			if (["node_modules", "dist", "test", "tests", "public"].includes(e.name) || e.name.startsWith(".")) continue;
			const rel = `${dir}/${e.name}`;
			if (e.isDirectory()) { walk(rel); continue; }
			if (!/\.(jsx?|mjs|css)$/.test(e.name)) continue;
			const src = readFileSync(path.join(repoRoot, rel), "utf8");
			for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\s*|@import\s*|new URL\(\s*)["'](\.[^"'?]+)/g)) {
				const target = path.posix.normalize(path.posix.join(dir, m[1]));
				if (!importers.has(target)) importers.set(target, new Set());
				importers.get(target).add(rel);
			}
		}
	};
	Object.keys(FEATURE_BLOCKS).forEach(walk);
	return importers;
}

const blocksIn = (file) => declaredBlocks([path.basename(file)]);

// The blocks a set of changed files needs, or null for "all of them".
export function ciPlan(files) {
	const visits = readVisits();
	let importers = null;
	const blocks = new Set();
	for (const file of files) {
		// Nothing a page can load, and checked by a workflow or a test of its own.
		if (file.endsWith(".md") || /(^|\/)(tests|research_tests|tools)\//.test(file) || /\/ai\/offline\//.test(file)) continue;
		if (/^(docs|rust-cores|keepalive-worker|data-worker|\.githooks)\//.test(file) || file.startsWith("webapp/test/unit/")) continue;
		if (file.startsWith(".github/") && file !== ".github/workflows/deploy-pages.yml") continue;
		if (file.startsWith(`${SCREENS_DIR}/`) && file.endsWith(".mjs") && !file.endsWith("/harness.mjs")) {
			if (!existsSync(path.join(repoRoot, file))) return null;
			blocksIn(file).forEach((b) => blocks.add(b));   // a helper there may serve any of them
			continue;
		}
		if (file.startsWith("webapp/public/")) {
			const hit = PUBLIC_TOKENS.find(([re]) => re.test(file));
			if (!hit) return null;
			forFeature(hit[1]);
			continue;
		}
		const feature = featureOf(file);
		if (!feature || ["shared", "shell", "webapp"].includes(feature)) return null;
		// Code another part of the site imports is not this feature's alone: the offline
		// hub carries four games' offline drivers and Dissonance's scorecard.
		importers ??= staticImporters();
		const seen = new Set([file]), queue = [file];
		while (queue.length) {
			for (const by of importers.get(queue.pop()) || []) {
				if (!by.startsWith(`${feature}/`)) return null;
				if (!seen.has(by)) { seen.add(by); queue.push(by); }
			}
		}
		forFeature(feature);
	}
	function forFeature(feature) {
		FEATURE_BLOCKS[feature].forEach((b) => blocks.add(b));
		for (const [block, opened] of Object.entries(visits)) if (opened.includes(feature)) blocks.add(block);
	}
	return blocks.size ? [...blocks].sort() : null;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const ci = process.argv[2] === "--ci";
	const ranges = ci ? [] : process.argv.slice(2);
	assertAffectedMap();
	// A rename lists both names (--no-renames): the file's old home is affected too.
	const changed = (...args) => git("diff", "--name-only", "--no-renames", ...args).split("\n").filter(Boolean);
	if (ci) {
		console.log((ciPlan(changed(process.argv[3], process.argv[4])) || []).join(","));
	} else {
		const p = plan([...new Set(ranges.flatMap((r) => changed(r)))], ranges);
		console.log(`PYTEST_ARGS='${p.fullPytest ? "" : p.pytest.join(" ")}'`);
		console.log(`PYTEST_SCOPE='${p.fullPytest ? "full suite" : p.pytest.join(", ")}'`);
		console.log(`SCREENS_BLOCKS='${p.blocks.join(",")}'`);
	}
}
