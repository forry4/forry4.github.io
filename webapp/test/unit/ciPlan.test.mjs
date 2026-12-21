// Which screens blocks CI runs for a change (webapp/test/affected.mjs). Choosing too few
// ships an unchecked page behind a green tick, so what must run EVERYTHING is pinned here.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { FEATURE_BLOCKS, assertVisitsMapped, ciPlan } from "../affected.mjs";

test("a change inside one feature runs every block that opens it", () => {
	const orbit = ciPlan(["games/orbit/Orbit.jsx", "games/orbit/engine.py", "games/orbit/CLAUDE.md"]);
	for (const b of ["orbitPlay", "lobbyFinishSync", "routeMounts", "lobbyChrome", "gameKit", "rulesModal", "profilePage", "bootWithoutServer"])
		assert.ok(orbit.includes(b), `${b} opens Orbit and was not chosen`);
	assert.ok(!orbit.includes("ragtagFight") && !orbit.includes("notesEditor"));
	assert.ok(ciPlan(["games/orbit/Orbit.jsx", "notes/Notes.jsx"]).includes("notesEditor"));
	assert.ok(ciPlan(["games/dissonance/Dissonance.css"]).includes("dissonanceBeat"));
});

test("anything that is not plainly one feature's own runs everything", () => {
	for (const file of ["shared/lobby.jsx", "shell/Shell.jsx", "webapp/main.jsx", "webapp/package-lock.json",
		"webapp/test/screens.mjs", "webapp/test/screens/harness.mjs", ".github/workflows/deploy-pages.yml",
		"core/rooms.py", "app.py", "webapp/public/sw.js", "somewhere/new.js",
		// The offline hub imports these games' own files into the shell.
		"games/dissonance/scorecard.jsx", "games/dissonance/offline.js"])
		assert.equal(ciPlan([file]), null, file);
	assert.equal(ciPlan(["games/orbit/Orbit.jsx", "shared/theme.js"]), null, "one shared file decides");
	assert.equal(ciPlan([]), null);
	assert.equal(ciPlan(["README.md"]), null);
});

test("a changed block file runs its own blocks", () => {
	assert.deepEqual(ciPlan(["webapp/test/screens/bridge.mjs"]), ["bridgeGuide"]);
	assert.equal(ciPlan(["webapp/test/screens/deleted.mjs"]), null);
});

test("a block that opened a screen the record does not name is refused", () => {
	assertVisitsMapped(new Map([["pinchPlay", new Set(["Pinch"])]]));
	assert.throws(() => assertVisitsMapped(new Map([["pinchPlay", new Set(["Pinch", "Orbit"])]])), /pinchPlay opened games\/orbit/);
});

test("every feature directory triggers the pre-push gate and the Pages deploy", () => {
	const read = (file) => readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8");
	const hook = read(".githooks/pre-push"), pages = read(".github/workflows/deploy-pages.yml");
	for (const dir of Object.keys(FEATURE_BLOCKS)) {
		const top = dir.split("/")[0];
		assert.ok(hook.includes(`${top}/*|`) || hook.includes(`|${top}/*)`), `${top} is missing from .githooks/pre-push`);
		assert.ok(pages.includes(`- '${dir}/**'`), `${dir} is missing from deploy-pages.yml`);
	}
});
