// The BGG Filter's price logic (bggfilter/prices.js), plus the shipped price file's shape.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { attachPrices, underPrice, money, itemUrl, countryName, PRICE_STOPS } from "../../../bggfilter/prices.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

test("a row becomes a price, an item and a country", () => {
	const [us, gb, none, junk] = attachPrices(
		[{ id: "13" }, { id: "174430" }, { id: "1" }, { id: "2" }],
		{ "13": [3999, 1], "174430": [18001, 19450, "GB"], "2": ["x", 1] });
	assert.deepEqual([us.pr, us.pri, us.prc], [3999, 1, ""]);
	assert.deepEqual([gb.pr, gb.pri, gb.prc], [18001, 19450, "GB"]);
	assert.deepEqual([none.pr, none.pri, none.prc], [null, null, ""]);
	assert.equal(junk.pr, null);
});

test("no file leaves every price null", () => {
	assert.equal(attachPrices([{ id: "13" }], null)[0].pr, null);
});

test("the dial passes everything at 'any price' and only priced games past it", () => {
	assert.equal(PRICE_STOPS[0], 0);
	assert.equal(underPrice({ pr: null }, 0), true);
	const at40 = PRICE_STOPS.indexOf(40);
	assert.equal(underPrice({ pr: null }, at40), false);
	assert.equal(underPrice({ pr: 4000 }, at40), true);
	assert.equal(underPrice({ pr: 4001 }, at40), false);
});

test("formatting", () => {
	assert.equal(money(3999), "$39.99");
	assert.equal(money(18001), "$180.01");
	assert.equal(itemUrl(19450), "https://boardgameprices.com/item/show/19450");
	assert.equal(countryName("GB"), "UK");
	assert.equal(countryName("ZZ"), "ZZ");
});

test("the shipped price file has the shape the page reads", () => {
	const f = path.join(root, "webapp", "public", "data", "bgg-prices.json");
	assert.ok(existsSync(f), "webapp/public/data/bgg-prices.json is missing — run bggfilter/tools/prices.py");
	const j = JSON.parse(readFileSync(f, "utf8"));
	assert.equal(j.region, "US");
	assert.match(j.priced, /^\d{4}-\d\d-\d\dT\d\d:\d\dZ$/);
	const rows = Object.entries(j.games);
	assert.ok(rows.length > 1000, `only ${rows.length} games priced`);
	for (const [id, r] of rows) {
		assert.match(id, /^\d+$/);
		assert.ok(Number.isInteger(r[0]) && r[0] > 0 && Number.isInteger(r[1]), `${id}: ${JSON.stringify(r)}`);
		assert.ok(r.length === 2 || (r.length === 3 && /^[A-Z]{2}$/.test(r[2]) && r[2] !== "US"), `${id}: ${JSON.stringify(r)}`);
	}
});
