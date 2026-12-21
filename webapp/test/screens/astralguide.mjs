import { readFileSync } from "node:fs";
import path from "node:path";
import { webappDir, PORT, browser, shell } from "./harness.mjs";

export async function astralGuide(log) {
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(`astral: ${name}`); log(`  FAIL ${name}  ${detail}`); }
	};
	const data = JSON.parse(readFileSync(path.join(webappDir, "public", "data", "astral-guide.json"), "utf8"));
	// Each tab and the start of its label in the tab bar.
	const TABS = [["start", "Start"], ["auras", "Auras"], ["gambits", "Gambits"], ["imprints", "Imprints"],
		["spells", "Spells"], ["echoes", "Echoes"], ["prowess", "Prowess"], ["synergy", "Synergies"],
		["tiers", "Tier lists"], ["runs", "Runs"], ["charts", "Charts"], ["bosses", "Bosses"], ["meta", "Meta"],
		["glossary", "Glossary"]];
	// The winning runs are a JS module, not part of the payload; read them the way the page does.
	const { RUNS } = await import(new URL(`file:///${path.join(webappDir, "..", "astralguide", "runs.js").replace(/\\/g, "/")}`).href);
	const nameIn = (pg) => pg.locator(".aag-dname").textContent({ timeout: 2_000 }).catch(() => "");
	for (const [width, height] of [[1280, 900], [390, 844]]) {
		const ctx = await browser.newContext({ viewport: { width, height } });
		await ctx.addInitScript(() => localStorage.setItem("spender_user",
			JSON.stringify({ id: "screens-astral", name: "Stargazer", guest: true })));
		const page = await ctx.newPage();
		const errors = [];
		page.on("pageerror", (e) => errors.push(String(e)));
		const at = `at ${width}px`;

		// The menu tile opens the guide.
		await page.goto(`http://localhost:${PORT}/`, { waitUntil: "networkidle" });
		await page.waitForSelector(".home-extra", { timeout: 25_000 }).catch(() => {});
		await page.locator(".home-extra", { hasText: "Astral Ascent" }).click().catch(() => {});
		await page.waitForSelector(".aag-hero", { timeout: 15_000 }).catch(() => {});
		check(`${at}: the Extras tile opens /astral on the Start tab`,
			new URL(page.url()).pathname === "/astral" && await page.locator(".aag-hero").count() === 1, page.url());
		check(`${at}: all ${TABS.length} tabs are in the bar`, await page.locator(".lby-navtab").count() === TABS.length,
			String(await page.locator(".lby-navtab").count()));

		// Every tab deep-links, renders content, and never scrolls sideways.
		const over = [], empty = [];
		for (const [t, label] of TABS) {
			await page.goto(`http://localhost:${PORT}/astral${t === "start" ? "" : `/${t}`}`, { waitUntil: "networkidle" });
			await page.waitForSelector(".aag-main > *:not(.aag-loading)", { timeout: 15_000 }).catch(() => {});
			const sel = await page.locator(".lby-navtab[aria-selected=true]").textContent().catch(() => "");
			const g = await page.evaluate(() => ({ wide: document.documentElement.scrollWidth - innerWidth,
				items: document.querySelectorAll(".aag-main .aag-card, .aag-main tr, .aag-main .aag-tieritem, .aag-main .aag-chip, .aag-main .aag-qtile").length }));
			if (!g.items || !sel.startsWith(label)) empty.push(`${t}(${g.items} items, tab "${sel}")`);
			if (g.wide > 0) over.push(`${t}:${g.wide}px`);
		}
		check(`${at}: every tab deep-links to itself and renders content`, empty.length === 0, empty.join(" "));
		check(`${at}: no tab scrolls sideways`, over.length === 0, over.join(" "));

		// The Imprints tab lists every imprint; an Element chip filters to the payload's own count.
		await page.goto(`http://localhost:${PORT}/astral/imprints`, { waitUntil: "networkidle" });
		await page.waitForSelector(".aag-card", { timeout: 15_000 }).catch(() => {});
		const cards = () => page.locator(".aag-main .aag-grid .aag-card").count();
		const nImp = await cards();
		check(`${at}: the Imprints tab shows all ${data.imprints.length}`, nImp === data.imprints.length, String(nImp));
		if (width < 760) await page.locator(".aag-ftoggle").click().catch(() => {});
		await page.locator(".aag-chip[data-el=Fire]").first().click().catch(() => {});
		const nFire = await cards();
		const wantFire = data.imprints.filter((i) => i.element === "Fire").length;
		check(`${at}: the Fire chip leaves exactly the ${wantFire} fire imprints`, nFire === wantFire, `${nFire}`);
		const rowCasts = await page.locator(".aag-table tbody tr", { hasText: "Fajrokometo" }).textContent().catch(() => "");
		const comet = data.spells.find((x) => x.name === "Magma Comets");
		check(`${at}: the quick table prints Fajrokometo's spell with its stats`,
			// The page shows every spell at level 1: the payload's level-0 number x1.2.
			rowCasts.includes("Magma Comets") && rowCasts.includes(String(Math.round(comet.dmg * 1.2))), rowCasts);

		// Global search -> the drawer, its hash, a linked effect, and Back.
		await page.goto(`http://localhost:${PORT}/astral`, { waitUntil: "networkidle" });
		await page.waitForSelector(".aag-gs-box input", { timeout: 15_000 }).catch(() => {});
		await page.fill(".aag-gs-box input", "flame blessing");
		await page.waitForSelector(".aag-gs-item", { timeout: 5_000 }).catch(() => {});
		const first = await page.locator(".aag-gs-item .aag-gs-name").first().textContent().catch(() => "");
		check(`${at}: search ranks the exact name first`, first === "Flame Blessing", first);
		await page.locator(".aag-gs-item").first().click().catch(() => {});
		await page.waitForSelector(".aag-drawer", { timeout: 5_000 }).catch(() => {});
		check(`${at}: a result opens its drawer with a shareable hash`,
			await nameIn(page) === "Flame Blessing" && decodeURIComponent(new URL(page.url()).hash) === "#aura:flame-blessing", page.url());
		const tiersShown = await page.locator(".aag-drawer .aag-dtier").count();
		check(`${at}: the drawer shows every rarity of the aura`, tiersShown === 3, String(tiersShown));
		await page.locator(".aag-drawer .aag-kw", { hasText: "Combustion" }).first().click().catch(() => {});
		await page.waitForFunction(() => document.querySelector(".aag-dname")?.textContent === "Combustion", null, { timeout: 5_000 }).catch(() => {});
		check(`${at}: an effect named in the text opens that effect`, await nameIn(page) === "Combustion", page.url());
		await page.goBack();
		await page.waitForFunction(() => document.querySelector(".aag-dname")?.textContent === "Flame Blessing", null, { timeout: 5_000 }).catch(() => {});
		check(`${at}: browser Back steps back through the drawer`, await nameIn(page) === "Flame Blessing", page.url());
		await page.keyboard.press("Escape");
		await page.waitForFunction(() => !document.querySelector(".aag-drawer"), null, { timeout: 5_000 }).catch(() => {});
		check(`${at}: Escape closes the drawer and drops the hash`,
			await page.locator(".aag-drawer").count() === 0 && !new URL(page.url()).hash, page.url());

		// Field notes: a variant the wiki never explains is its own entry, and what it is
		// known to make reaches the synergy lists (Kamikaze Wisps make Thunder Strikes).
		await page.goto(`http://localhost:${PORT}/astral/glossary#${encodeURIComponent("effect:thunder-strike")}`, { waitUntil: "networkidle" });
		await page.waitForSelector(".aag-drawer", { timeout: 15_000 }).catch(() => {});
		check(`${at}: Careless Wisper is listed as making Thunder Strikes`,
			await page.locator(".aag-drawer .aag-mchip", { hasText: "Careless Wisper" }).count() >= 1);
		await page.keyboard.press("Escape");
		const nVar = await page.locator(".aag-variants .aag-chip").count();
		check(`${at}: the Glossary's checklist lists every named-but-unexplained effect`, nVar >= 50, String(nVar));

		// The spell tier list's toggle re-ranks: its top 1-mana spell must match the
		// ranking computed from the payload in each mode.
		{
			const D = await import(new URL(`file:///${path.join(webappDir, "..", "astralguide", "derive.js").replace(/\\/g, "/")}`).href);
			const { GAME_SPELLS } = await import(new URL(`file:///${path.join(webappDir, "..", "astralguide", "ingame.js").replace(/\\/g, "/")}`).href);
			// The page ranks with the game's readings laid over the wiki's, so the check does too.
			const one = D.applyGameSpells(data, GAME_SPELLS).spells
				.filter((x) => x.mana === 1 && x.group && x.group !== "Hero" && x.dpm != null);
			await page.goto(`http://localhost:${PORT}/astral/tiers`, { waitUntil: "networkidle" });
			await page.locator(".aag-seg button", { hasText: "Spells by the numbers" }).click().catch(() => {});
			const top = () => page.locator(".aag-tierboard").first().locator(".aag-tieritem b").first().textContent().catch(() => "");
			await page.locator(".aag-seg button", { hasText: "Damage per mana first" }).click().catch(() => {});
			const byDpm = await top();
			await page.locator(".aag-seg button", { hasText: "Hits first" }).click().catch(() => {});
			await page.waitForFunction((n) => document.querySelector(".aag-tierboard .aag-tieritem b")?.textContent === n,
				D.rankSpells(one, "hits")[0].name, { timeout: 5_000 }).catch(() => {});
			const byHits = await top();
			check(`${at}: the spell tiers' toggle re-ranks by damage per mana or by hits`,
				byDpm === D.rankSpells(one, "dpm")[0].name && byHits === D.rankSpells(one, "hits")[0].name, `${byDpm} / ${byHits}`);
		}

		// A cold load of a hashed URL opens that entry.
		await page.goto(`http://localhost:${PORT}/astral/echoes#${encodeURIComponent("echo:ordan-s-fury")}`, { waitUntil: "networkidle" });
		await page.waitForSelector(".aag-drawer", { timeout: 15_000 }).catch(() => {});
		check(`${at}: a hashed link opens its entry on load`, await nameIn(page) === "Ordan's Fury");

		// The charts answer their inputs.
		await page.goto(`http://localhost:${PORT}/astral/charts`, { waitUntil: "networkidle" });
		await page.waitForSelector(".aag-heat", { timeout: 15_000 }).catch(() => {});
		const heat = await page.locator(".aag-heat").count();
		const lines = await page.locator(".aag-svg path.aag-line").count();
		check(`${at}: both heat tables and the stone chart render`, heat === 2 && lines === 2, `${heat} tables, ${lines} lines`);
		await page.locator('.aag-nf input[type=number][aria-label="Max life"]').fill("600");
		await page.locator('.aag-nf input[type=number][aria-label="Armor stones"]').fill("0");
		await page.waitForFunction(() => document.querySelectorAll(".aag-verdict")[1]?.textContent.startsWith("Armor"), null, { timeout: 5_000 }).catch(() => {});
		const verdict = await page.locator(".aag-verdict").nth(1).textContent().catch(() => "");
		check(`${at}: past ~485 life with no armor, the chart picks Armor`, verdict.startsWith("Armor is the better"), verdict);
		const run = RUNS.find((r) => r.id === 2);
		await page.locator(".aag-loadrun select").selectOption(String(run.id));
		await page.waitForFunction((v) => document.querySelector('.aag-nf input[aria-label="Max life"]')?.value === String(v), run.life, { timeout: 5_000 }).catch(() => {});
		check(`${at}: loading a winning run puts its stats into the calculators`,
			await page.locator('.aag-nf input[type=number][aria-label="Max life"]').inputValue() === String(run.life)
			&& await page.locator('.aag-nf input[type=number][aria-label="Crit chance"]').inputValue() === String(run.crit));

		// The winning runs: every card renders, a hero chip filters to the runs' own count,
		// and an aura's drawer links back to the runs it was in.
		await page.goto(`http://localhost:${PORT}/astral/runs`, { waitUntil: "networkidle" });
		await page.waitForSelector(".aag-run", { timeout: 15_000 }).catch(() => {});
		const nRuns = await page.locator(".aag-run").count();
		check(`${at}: the Winning runs tab shows all ${RUNS.length} runs`, nRuns === RUNS.length, String(nRuns));
		if (width < 760) await page.locator(".aag-ftoggle").click().catch(() => {});
		await page.locator(".aag-chips[aria-label=Hero] .aag-chip", { hasText: "Arven" }).click().catch(() => {});
		const nArven = await page.locator(".aag-run").count();
		const wantArven = RUNS.filter((r) => r.hero === "Arven").length;
		check(`${at}: the Arven chip leaves his ${wantArven} runs`, nArven === wantArven && wantArven > 0, String(nArven));
		await page.goto(`http://localhost:${PORT}/astral/auras#${encodeURIComponent("aura:magic-weapon")}`, { waitUntil: "networkidle" });
		await page.waitForSelector(".aag-drawer", { timeout: 15_000 }).catch(() => {});
		const used = RUNS.filter((r) => r.auras.includes("Magic Weapon"));
		const chips = page.locator(".aag-drawer .aag-mchip", { hasText: "Destiny" });
		check(`${at}: Magic Weapon's drawer lists the ${used.length} runs it was in`, await chips.count() === used.length, String(await chips.count()));
		await chips.first().click().catch(() => {});
		await page.waitForSelector(".aag-run.hi", { timeout: 5_000 }).catch(() => {});
		check(`${at}: a run chip opens the Runs tab on that run`,
			new URL(page.url()).pathname === "/astral/runs" && await page.locator(".aag-run.hi").count() === 1, page.url());

		if (width < 760) {
			// Phones: the spells table keeps its numbers on screen.
			await page.goto(`http://localhost:${PORT}/astral/spells`, { waitUntil: "networkidle" });
			await page.waitForSelector(".aag-spells tbody tr", { timeout: 15_000 }).catch(() => {});
			const g = await page.evaluate(() => {
				const td = [...document.querySelectorAll(".aag-spells tbody tr:first-child td")].filter((x) => getComputedStyle(x).display !== "none");
				return { cells: td.length, right: Math.round(Math.max(...td.map((x) => x.getBoundingClientRect().right))), vw: innerWidth };
			});
			check("at 390px the spells table fits name, mana, damage, hits and dmg/mana on screen",
				g.cells === 5 && g.right <= g.vw, JSON.stringify(g));
		}
		check(`${at}: no page errors`, errors.length === 0, errors.join(" | "));
		await ctx.close();
	}
}
