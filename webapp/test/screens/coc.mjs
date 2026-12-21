import { PORT, API_PORT, sleep, browser, shell } from "./harness.mjs";

// ── Offline vs-AI (Castles of Crimson) ────────────────────────────────────
// The CoC offline stack is deeper than Spender's: a per-decision bot loop, a
// model-fetching search pool, and a board-layout localStorage cache the game
// screen hard-gates on. The scenario seeds the boards cache (what the hub's
// Download button does online), creates a local game, cuts the network once the
// search pool is armed, and plays the SETUP castle placement both ways — ours by
// clicking a legal hex, the bot's through the offline search loop.
export async function offlineCoc(log) {
	const boards = await (await fetch(`http://localhost:${API_PORT}/coc/boards`)).json();
	const ctx = await browser.newContext();
	await ctx.addInitScript(([user, boardsJson]) => {
		localStorage.setItem("spender_user", user);
		localStorage.setItem("coc_boards_v1", boardsJson);
	}, [JSON.stringify({ id: "coc-offline-harness", name: "CocOff", guest: true }),
		JSON.stringify(boards)]);
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	let poolReady = false;
	page.on("console", (m) => { if (/\[coc client-AI\].*ready/.test(m.text())) poolReady = true; });
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};

	await page.goto(`http://localhost:${PORT}/offline`, { waitUntil: "load" });
	await page.waitForSelector(".offline-panel", { timeout: 20_000 }).catch(() => {});
	await page.locator(".cm-seg button", { hasText: "Castles of Crimson" }).click({ timeout: 10_000 }).catch(() => {});
	await page.locator(".cm-create", { hasText: "Start Game" }).click({ timeout: 10_000 }).catch(() => {});
	const mounted = await page.waitForSelector(".coc", { timeout: 20_000 })
		.then(() => true).catch(() => false);
	check("a local Castles game mounts the CoC screen", mounted);
	check("...at its /offline/<LOCALID> URL",
		/^\/offline\/LOCAL[A-Z0-9]+$/.test(new URL(page.url()).pathname), new URL(page.url()).pathname);

	if (mounted) {
		for (let i = 0; i < 60 && !poolReady; i++) await sleep(250);
		check("the CoC search pool arms (model fetched)", poolReady);
		await ctx.setOffline(true);

		// Our setup turn arrives (the bot's castle, if it opens, plays through the
		// offline search loop) → click a legal burgundy hex to place our castle.
		let legal = 0;
		for (let i = 0; i < 90 && legal === 0; i++) {
			legal = await page.locator(".coc-hex.legal").count().catch(() => 0);
			if (legal === 0) await sleep(500);
		}
		check("our castle placement arrives with the network OFF", legal > 0, `${legal} legal`);
		await page.locator(".coc-hex.legal").first().click({ timeout: 10_000 }).catch(() => {});

		// Both castles down → round 1 rolls and play begins; wait for OUR first real
		// turn (the bot's opening turn runs the per-decision loop offline).
		const badge = await page.waitForSelector("text=Your turn", { timeout: 90_000 })
			.then(() => true).catch(() => false);
		check("the game reaches round 1 and our turn (bot played offline)", badge);

		// Keep a die and the silver purchase armed: right-click must inspect
		// even when left-click would spend a die, buy a tile, or sell goods.
		const goodsDescription = await page.locator('[data-goodchip]').first().getAttribute('title');
		await page.locator('.coc-duchy-controls .coc-die:not(.used)').first().click();
		const black = page.locator('[data-blackdepot] .coc-tile').first();
		const blackDescription = await black.getAttribute('title');
		await page.locator('[data-silver]').click();
		const stateBeforeInfo = await page.evaluate(() => ({ dice:[...document.querySelectorAll('.coc-die')].map(e=>e.className),
				storage:document.querySelector('[data-storage]')?.innerHTML,
				goods:document.querySelector('[data-mygoods]')?.innerHTML,
				black:document.querySelector('[data-blackdepot]')?.innerHTML,
				silver:document.querySelector('[data-silver]')?.parentElement.textContent }));
		for (const [selector, description] of [
			['[data-blackdepot] .coc-tile', blackDescription],
			['[data-depot] .coc-tile:not(.coc-tile-ghost):not(.goods)', null],
			['[data-depotgood]', null],
			['[data-goodchip]', goodsDescription],
			['.coc-goods-sold', null],
		]) {
			const piece = page.locator(selector).first();
			const expected = description || await piece.getAttribute('title');
			await piece.click({button:'right'});
			check(`Castles right-click describes ${selector}`, (await page.locator('.coc-toast').textContent()) === expected);
		}
		const stateAfterInfo = await page.evaluate(() => ({ dice:[...document.querySelectorAll('.coc-die')].map(e=>e.className),
			storage:document.querySelector('[data-storage]')?.innerHTML,
			goods:document.querySelector('[data-mygoods]')?.innerHTML,
			black:document.querySelector('[data-blackdepot]')?.innerHTML,
			silver:document.querySelector('[data-silver]')?.parentElement.textContent }));
		check("Castles inspection leaves armed dice, silver, tiles and goods unchanged", JSON.stringify(stateBeforeInfo) === JSON.stringify(stateAfterInfo));
		await page.locator('[data-silver]').click();
		await page.locator('.coc-die.sel').first().click();

		// THE GAME SCREEN FITS THE WINDOW. The board's aesthetic height floor is
		// `38vw` — a HEIGHT taken from the viewport's WIDTH — so a wide window used to
		// ask for board room the window did not have and the page grew a scrollbar for
		// space nothing needed: at 2560 it wanted 973px of board to hold the same
		// 619px-wide ring it draws at 1800 (the wrap's max-width), and a 2560x1600
		// panel at 150% OS scaling — 1707x~940 CSS px — overflowed by a few dozen px.
		// Both bounds are measured at runtime (`--coc-board-cap`, and the log's floor),
		// so they are asserted here at the sizes that drove them. 1366x768-class windows
		// are NOT listed: there the duchy row alone is taller than the window and the
		// page correctly scrolls. The depot ring must still fit INSIDE the board at
		// every one of them — that is the invariant the cap is not allowed to break,
		// and the reason it is a ceiling on the floor rather than a height.
		const wasViewport = page.viewportSize();
		for (const vp of [{ width: 2560, height: 1600 }, { width: 2560, height: 1000 },
			{ width: 1920, height: 1080 }, { width: 1707, height: 948 }]) {
			await page.setViewportSize(vp);
			await sleep(400);
			const fit = await page.evaluate(() => {
				const de = document.documentElement;
				const bh = document.querySelector(".coc-board-hex").getBoundingClientRect();
				const spill = [...document.querySelectorAll(".coc-board-hex [data-depot]")]
					.map((el) => el.getBoundingClientRect())
					.filter((r) => r.top < bh.top - 1 || r.bottom > bh.bottom + 1).length;
				return { over: de.scrollHeight - innerHeight, wide: de.scrollWidth - innerWidth,
					board: Math.round(bh.height), spill };
			});
			check(`the Castles game fits a ${vp.width}x${vp.height} window`,
				fit.over <= 0 && fit.wide <= 0, JSON.stringify(fit));
			check(`...with every depot inside the board at ${vp.width}x${vp.height}`,
				fit.spill === 0, JSON.stringify(fit));
		}
		if (wasViewport) await page.setViewportSize(wasViewport);

		await ctx.setOffline(false);   // assets for a reload (no SW on localhost)
		await page.reload({ waitUntil: "load" }).catch(() => {});
		const resumed = await page.waitForSelector(".coc", { timeout: 20_000 })
			.then(() => true).catch(() => false);
		check("a reload resumes the Castles save from IndexedDB", resumed);

		await page.goBack().catch(() => {});
		const listed = await page.waitForSelector(".offline-save-row", { timeout: 10_000 })
			.then(() => true).catch(() => false);
		check("Back lands on the hub with the Castles save listed", listed);
	}
	check("no page errors in offline Castles play", errors.length === 0, errors[0]?.slice(0, 160) || "");
	await ctx.close();
}
