// A pasted link's preview, and the tab title: every page has a name, a picture and a file.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { MODES, roomPathOfInvite, buildInvitePath, buildPath } from "../../../shared/router.js";
import { pageName, pageTitle } from "../../../shared/pageNames.js";
import { GAME_CATALOG } from "../../../shared/catalog.js";
import { sharePages, withMeta } from "../../sharePages.js";

test("every route has a name, and a page in the build", () => {
	const files = sharePages().map(([p]) => p);
	for (const m of MODES) {
		assert.ok(pageName(m), `${m} has no name in shared/pageNames.js`);
		assert.ok(files.includes(m), `${m} gets no page`);
	}
	for (const g of GAME_CATALOG) assert.ok(files.includes(`join/${g.screen}`), `${g.id} has no invite page`);
	assert.equal(new Set(files).size, files.length);
});

test("every picture a page names is committed", () => {
	for (const [page, { image }] of sharePages()) {
		assert.ok(existsSync(new URL(`../../public/share/${image}.jpg`, import.meta.url)),
			`${page} names share/${image}.jpg: run npm run share-images`);
	}
});

test("index.html takes each page's own title and picture", () => {
	const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
	const orbit = withMeta(html, Object.fromEntries(sharePages())["join/orbit"]);
	assert.match(orbit, /<title>Orbit · Forrest Games<\/title>/);
	assert.match(orbit, /og:title" content="Join my Orbit game"/);
	assert.match(orbit, /og:image" content="https:\/\/forry4\.github\.io\/share\/orbit\.jpg"/);
	assert.throws(() => withMeta("<html></html>", { title: "x", tab: "x", description: "x", image: "x" }));
});

test("an invite link becomes its room's URL, and nothing else does", () => {
	const [path, query] = buildInvitePath("werewolf", "ABC123").split("?");
	assert.equal(roomPathOfInvite(path, `?${query}`), buildPath("werewolf", "ABC123"));
	assert.equal(roomPathOfInvite("/join/orbit", ""), "/orbit");
	assert.equal(roomPathOfInvite("/join/orbit", "?room=../../x"), "/orbit");
	assert.equal(roomPathOfInvite("/join/nope", "?room=ABC123"), null);
	assert.equal(roomPathOfInvite("/orbit/ABC123", "?room=ZZZ999"), null);
	assert.equal(pageTitle("home"), "Forrest Games");
});
