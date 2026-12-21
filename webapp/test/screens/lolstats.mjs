import { readFileSync } from "node:fs";
import path from "node:path";
import { webappDir, PORT, browser, shell } from "./harness.mjs";

// ── LoL Stats (/lolstats) ─────────────────────────────────────────────
// Both tabs at desktop and phone width, with every number checked against
// lolstats/derive.js run on the same payloads (so a wrong filter default or a
// mis-wired region shows up as a wrong number, not just a rendered table).
export async function lolStats(log) {
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(`lolstats: ${name}`); log(`  FAIL ${name}  ${detail}`); }
	};
	const D = await import(new URL(`file:///${path.join(webappDir, "..", "lolstats", "derive.js").replace(/\\/g, "/")}`).href);
	const pub = (f) => JSON.parse(readFileSync(path.join(webappDir, "public", "data", f), "utf8"));
	const worlds = pub("lol-worlds.json");
	const index = pub("lol-champs-index.json");
	const latest = D.decodeYear(pub(`lol-champs-${index.years[index.years.length - 1].year}.json`));
	// The page's defaults: main event, majors only, G2 separate, every year.
	const sides = D.seedSides(worlds.matches, { nonMajorTeams: worlds.nonMajorTeams });
	const lck1 = D.tally(sides.filter((x) => x.reg === "LCK" && x.seed === 1));
	const regions = D.seedRegions({ splitG2: true, majors: true });
	const table = D.champTable(D.scope([latest]));
	const azir = D.champLine(D.scope([latest]), "Azir");
	const azirPairs = D.pairTable(D.scope([latest]), "Azir");
	const ori = azirPairs.find((r) => r.name === "Orianna");
	const bestWith = D.sortPairs(azirPairs, { key: "withRate", dir: -1, min: 10 });
	const worstInto = D.sortPairs(azirPairs, { key: "intoRate", dir: 1, min: 10 });

	for (const [width, height] of [[1280, 900], [390, 844]]) {
		const ctx = await browser.newContext({ viewport: { width, height } });
		await ctx.addInitScript(() => localStorage.setItem("spender_user",
			JSON.stringify({ id: "screens-lolstats", name: "Faker", guest: true })));
		const page = await ctx.newPage();
		const errors = [];
		page.on("pageerror", (e) => errors.push(String(e)));
		const at = `at ${width}px`;
		const wide = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

		// The menu tile opens the Seeds tab.
		await page.goto(`http://localhost:${PORT}/`, { waitUntil: "networkidle" });
		await page.waitForSelector(".home-extra", { timeout: 25_000 }).catch(() => {});
		await page.locator(".home-extra", { hasText: "LoL Stats" }).click().catch(() => {});
		await page.waitForSelector(".lol-heat .lol-cell.pick", { timeout: 15_000 }).catch(() => {});
		check(`${at}: the Extras tile opens /lolstats on the Worlds seeds tab`,
			new URL(page.url()).pathname === "/lolstats"
			&& await page.locator(".lby-navtab[aria-selected=true]").textContent().catch(() => "") === "Worlds seeds", page.url());
		const rowsShown = await page.locator(".lol-heat").first().locator("tbody th").allTextContents();
		check(`${at}: the seed table has one row per default region (${regions.join(", ")})`,
			JSON.stringify(rowsShown) === JSON.stringify(regions), JSON.stringify(rowsShown));
		const cell = await page.locator(".lol-cell.pick[aria-label='LCK seed 1']").innerText().catch(() => "");
		const want = `${D.pct(lck1.gw / (lck1.gw + lck1.gl))}\n${lck1.gw}–${lck1.gl}`;
		check(`${at}: LCK #1 reads ${want.replace("\n", " ")}, as derive.js computes`, cell === want, JSON.stringify(cell));
		check(`${at}: the seeds tab does not scroll sideways`, await wide() <= 0, String(await wide()));

		// A cell lists its teams; merging the LEC brings its row back.
		await page.locator(".lol-cell.pick[aria-label='G2 seed 1']").click().catch(() => {});
		const g2Teams = D.seedTeams(sides, "G2", 1).length;
		check(`${at}: picking G2 #1 lists its ${g2Teams} team-years`,
			await page.locator(".lol-detail .lol-app").count() === g2Teams, String(await page.locator(".lol-detail .lol-app").count()));
		await page.locator(".lol-chip", { hasText: "LEC combined" }).click().catch(() => {});
		const merged = await page.locator(".lol-heat").first().locator("tbody th").allTextContents();
		check(`${at}: "LEC combined" replaces the G2 rows with one LEC row`,
			merged.includes("LEC") && !merged.includes("G2"), JSON.stringify(merged));

		// The Champions tab: the latest year's table, sorted by presence.
		await page.locator(".lby-navtab", { hasText: "Champions" }).click().catch(() => {});
		await page.waitForSelector(".lol-table tbody tr", { timeout: 15_000 }).catch(() => {});
		const nRows = await page.locator(".lol-table tbody tr").count();
		check(`${at}: the Champions tab lists all ${table.length} champions of ${latest.year}`,
			new URL(page.url()).pathname === "/lolstats/champions" && nRows === table.length, `${page.url()} ${nRows}`);
		const top = table.slice().sort((a, b) => b.presence - a.presence || b.games - a.games || a.name.localeCompare(b.name))[0];
		check(`${at}: the list opens on the most-present champion (${top.name})`,
			(await page.locator(".lol-table tbody tr").first().locator("th").innerText().catch(() => "")) === top.name);
		check(`${at}: the champion list does not scroll sideways`, await wide() <= 0, String(await wide()));
		const min20 = table.filter((r) => r.games >= 20).length;
		const listMin = page.locator(".lol-chips[aria-label='At least'] .lol-chip");
		await listMin.filter({ hasText: /^20 games$/ }).click().catch(() => {});
		const n20 = await page.locator(".lol-table tbody tr").count();
		check(`${at}: "At least 20 games" keeps the ${min20} champions played 20+ times`, n20 === min20 && min20 < table.length, `${n20} of ${table.length}`);
		await listMin.filter({ hasText: /^Any$/ }).click().catch(() => {});
		check(`${at}: "Any" brings back all ${table.length}`, await page.locator(".lol-table tbody tr").count() === table.length);

		// Search -> a champion's page, with its numbers and the four lists.
		await page.locator("#lol-champ-search").fill("azi");
		await page.locator("#lol-champ-search").press("Enter");
		await page.waitForSelector(".lol-champname", { timeout: 15_000 }).catch(() => {});
		check(`${at}: searching "azi" + Enter opens Azir at /lolstats/champions#Azir`,
			await page.locator(".lol-champname").innerText().catch(() => "") === "Azir" && new URL(page.url()).hash === "#Azir", page.url());
		// By the tile's LABEL: "games" also appears in the gold-diff tile's note.
		const games = await page.locator(".lol-tile").filter({ has: page.locator(".lol-tile-lbl", { hasText: /^Games$/ }) })
			.locator(".lol-tile-val").innerText().catch(() => "");
		check(`${at}: Azir's ${latest.year} games read ${azir.games}`, games === azir.games.toLocaleString("en-US"), games);
		// Partners and matchups: one table, opening on Best with at 10+ games, top 10.
		const pairRows = () => page.locator(".lol-pair tbody tr").count();
		const firstPair = () => page.locator(".lol-pair tbody tr").first().locator("th").innerText().catch(() => "");
		const chip = (group, label) => page.locator(`.lol-chips[aria-label="${group}"]`).getByRole("button", { name: label, exact: true });
		check(`${at}: partners open on Best with, top 10 (${bestWith[0].name} first)`,
			bestWith.length > 20 && await pairRows() === 10 && await firstPair() === bestWith[0].name, `${await pairRows()} ${await firstPair()}`);
		await chip("Show", "20").click().catch(() => {});
		check(`${at}: Show 20 lists 20`, await pairRows() === 20, String(await pairRows()));
		await chip("Sort", "Worst into").click().catch(() => {});
		check(`${at}: Worst into re-sorts the same table (${worstInto[0].name} first)`,
			await pairRows() === Math.min(20, worstInto.length) && await firstPair() === worstInto[0].name, `${await pairRows()} ${await firstPair()}`);
		await chip("Show", "All").click().catch(() => {});
		check(`${at}: Show All lists all ${worstInto.length} met 10+ times on the enemy team`, await pairRows() === worstInto.length, String(await pairRows()));
		// "Any" still sorts by the enemy side, so it keeps only champions that ever faced Azir...
		const facedAny = D.sortPairs(azirPairs, { key: "intoRate", dir: 1, min: 1 }).length;
		await chip("At least", "Any").click().catch(() => {});
		check(`${at}: At least Any under Worst into lists the ${facedAny} champions that ever faced Azir`,
			facedAny < azirPairs.length && await pairRows() === facedAny, String(await pairRows()));
		// ...and Most games, which reads both sides, lists every one.
		await chip("Sort", "Most games").click().catch(() => {});
		check(`${at}: Most games at Any lists all ${azirPairs.length} partners and opponents`, await pairRows() === azirPairs.length, String(await pairRows()));
		await page.locator("#lol-pair-filter").fill("orian");
		const oriRows = await page.locator(".lol-pair tbody tr").count();
		const oriCells = (await page.locator(".lol-pair tbody tr").first().locator("th, td").allInnerTexts()).map((s) => s.trim());
		const oriWant = ["Orianna", ori.with ? String(ori.with.games) : "–", ori.into ? String(ori.into.games) : "–"];
		check(`${at}: filtering "orian" leaves Orianna's row: ${oriWant[1]} games together, ${oriWant[2]} against`,
			oriRows === 1 && [oriCells[0], oriCells[1], oriCells[4]].join("|") === oriWant.join("|"), JSON.stringify(oriCells));
		await page.locator("#lol-pair-filter").fill("");
		await page.waitForSelector(".lol-sec h2:has-text('By year') + p + .lol-frame tbody tr", { timeout: 20_000 }).catch(() => {});
		const yearRows = await page.locator(".lol-sec", { hasText: "By year" }).locator("tbody tr").count();
		check(`${at}: the By year table has a row for each of the ${index.years.length} years`, yearRows === index.years.length, String(yearRows));
		check(`${at}: a champion page does not scroll sideways`, await wide() <= 0, String(await wide()));

		// A partner opens its own page; Back returns; a deep link with an apostrophe works.
		const firstPartner = await page.locator(".lol-pair .lol-link").first().innerText().catch(() => "");
		await page.locator(".lol-pair .lol-link").first().click().catch(() => {});
		check(`${at}: a partner's name opens that champion`, await page.locator(".lol-champname").innerText().catch(() => "") === firstPartner, firstPartner);
		await page.goBack();
		await page.waitForFunction(() => document.querySelector(".lol-champname")?.textContent === "Azir", null, { timeout: 5_000 }).catch(() => {});
		check(`${at}: browser Back returns to Azir`, await page.locator(".lol-champname").innerText().catch(() => "") === "Azir");
		await page.goto(`http://localhost:${PORT}/lolstats/champions#${encodeURIComponent("Kai'Sa")}`, { waitUntil: "networkidle" });
		await page.waitForSelector(".lol-champname", { timeout: 15_000 }).catch(() => {});
		check(`${at}: a deep link to Kai'Sa opens her page`, await page.locator(".lol-champname").innerText().catch(() => "") === "Kai'Sa");
		check(`${at}: no page errors`, errors.length === 0, errors.join(" | "));
		await ctx.close();
	}
}
