// webapp/sw.js, run for real inside a stand-in service worker scope: what a deploy keeps
// of the previous deploy's cache, and which requests are answered without the network.
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const SOURCE = readFileSync(new URL("../../sw.js", import.meta.url), "utf8");
const ORIGIN = "https://site.example";
const abs = (r) => new URL(typeof r === "string" ? r : r.url, ORIGIN).href;

function cacheStorage() {
	const all = new Map();
	const open = async (name) => {
		if (!all.has(name)) all.set(name, new Map());
		const m = all.get(name);
		return {
			keys: async () => [...m.keys()].map((url) => ({ url })),
			match: async (r) => m.get(abs(r)),
			put: async (r, res) => { m.set(abs(r), res); },
			add: async (r) => { m.set(abs(r), { body: `added ${abs(r)}` }); },
		};
	};
	return { all, open, keys: async () => [...all.keys()], delete: async (k) => all.delete(k) };
}

function worker({ build, assets, caches, fetch = async () => { throw new Error("offline"); } }) {
	const src = SOURCE.replaceAll("__BUILD_ID__", build)
		.replace("/*__ASSETS__*/", assets.map((a) => JSON.stringify(a)).join(","));
	const on = {};
	const self = {
		addEventListener: (type, fn) => { on[type] = fn; },
		skipWaiting() {}, clients: { claim: async () => {} }, location: { origin: ORIGIN },
	};
	class Req { constructor(url) { this.url = abs(url); } }
	vm.runInNewContext(src, { self, caches, fetch, URL, Request: Req, Set, Promise });
	return {
		lifecycle: async (type) => { let p; on[type]({ waitUntil: (x) => { p = x; } }); await p; },
		get: async (path) => {
			let p;
			on.fetch({ request: { method: "GET", url: ORIGIN + path, mode: "cors" }, respondWith: (x) => { p = x; } });
			return p;
		},
	};
}

test("a deploy keeps the hashed files it did not change and drops the rest", async () => {
	const caches = cacheStorage();
	const old = await caches.open("forrest-games-one");
	await old.put("/assets/vendor-AAAA.js", { body: "vendor" });
	await old.put("/assets/Orbit-OLD1.js", { body: "old orbit" });
	await old.put("/wasm/core.wasm", { body: "stable name, maybe new bytes" });
	await old.put("/index.html", { body: "old page" });

	const sw = worker({ build: "two", assets: ["assets/vendor-AAAA.js", "assets/Orbit-NEW2.js"], caches });
	await sw.lifecycle("install");
	await sw.lifecycle("activate");

	assert.deepEqual([...caches.all.keys()], ["forrest-games-two"]);
	const now = caches.all.get("forrest-games-two");
	assert.equal(now.get(`${ORIGIN}/assets/vendor-AAAA.js`).body, "vendor");
	assert.ok(!now.has(`${ORIGIN}/assets/Orbit-OLD1.js`));
	assert.ok(!now.has(`${ORIGIN}/wasm/core.wasm`));       // same name across builds: never carried
	assert.notEqual(now.get(`${ORIGIN}/index.html`).body, "old page");
	assert.equal((await sw.get("/assets/vendor-AAAA.js")).body, "vendor");   // no network
});

test("a failed carry-over still activates and clears the old cache", async () => {
	const caches = cacheStorage();
	await (await caches.open("forrest-games-one")).put("/assets/vendor-AAAA.js", { body: "vendor" });
	const open = caches.open;
	caches.open = async (name) => {
		const c = await open(name);
		return name.endsWith("two") ? { ...c, put: async () => { throw new Error("quota"); } } : c;
	};
	await worker({ build: "two", assets: ["assets/vendor-AAAA.js"], caches }).lifecycle("activate");
	assert.deepEqual([...caches.all.keys()], ["forrest-games-two"]);
});

test("fonts come from the cache install filled; pages and wasm still go to the network", async () => {
	const caches = cacheStorage();
	const asked = [];
	const sw = worker({ build: "two", assets: [], caches, fetch: async (r) => { asked.push(new URL(r.url).pathname); return { ok: true, type: "basic", clone: () => ({}) }; } });
	await sw.lifecycle("install");
	await sw.get("/fonts/cinzel.latin.woff2");
	assert.deepEqual(asked, []);
	await sw.get("/wasm/core.wasm");
	await sw.get("/index.html");
	assert.deepEqual(asked, ["/wasm/core.wasm", "/index.html"]);
	assert.equal(await sw.get("/version.json"), undefined);  // left to the browser
});

test("every font index.html preloads is one install caches", () => {
	const html = readFileSync(new URL("../../index.html", import.meta.url), "utf8");
	const fonts = [...html.matchAll(/%BASE_URL%(fonts\/[^"]+)/g)].map((m) => m[1]);
	assert.ok(fonts.length >= 3);
	for (const f of fonts) assert.ok(SOURCE.includes(`"/${f}"`), f);
});
