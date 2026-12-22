import { PORT, browser, shell } from "./harness.mjs";

// ── Pip Market: a vs-bot table, one bought pair that flies home, and the
// layout at every acceptance width ──────────────────────────────────────
export async function pipMarketPlay(log) {
	const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "pipmarket-harness", name: "Guest4821", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text()}`); });
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(`pipmarket: ${name}`); log(`  FAIL ${name}  ${detail}`); }
	};

	await page.goto(`http://localhost:${PORT}/pipmarket`, { waitUntil: "networkidle" });
	await page.waitForSelector(".pipmarket .lby-create-row", { timeout: 25_000 }).catch(() => {});
	check("Pip Market lobby is reachable", await page.locator(".pipmarket .lby-create-row").count() === 1);
	await page.locator(".pipmarket .lby-cta").click().catch(() => {});
	await page.waitForSelector(".cm-panel", { timeout: 10_000 }).catch(() => {});
	const modalText = await page.locator(".cm-panel").innerText().catch(() => "");
	check("create modal offers 2-4 players, bots and the Normal tier",
		/players\s+2\s+3\s+4\s+bots\s+none\s+1/i.test(modalText) && /normal/i.test(modalText), modalText);
	// 2 players + 1 bot fills every seat, so the table deals at once.
	await page.locator(".cm-panel .cm-row", { hasText: "Players" }).locator(".cm-seg-btn", { hasText: /^2$/ }).click().catch(() => {});
	await page.locator(".cm-panel .cm-row", { hasText: "Bots" }).locator(".cm-seg-btn", { hasText: /^1$/ }).click().catch(() => {});
	await page.locator(".cm-create").click().catch(() => {});
	const dealt = await page.waitForSelector(".pm-market .pm-stall", { timeout: 30_000 }).then(() => true).catch(() => false);
	check("a table full of bots deals at once", dealt);
	const stalls = await page.locator(".pm-stall").count();
	// The bot may open before this runs, and a pair it bought sits on its board,
	// so the deal is the market plus every board (CI read 28 under slow frames).
	await page.waitForFunction(() => document.querySelectorAll(".pm-market [data-die], .pm-board [data-die]").length === 30,
		null, { timeout: 5_000 }).catch(() => {});
	const dice = await page.evaluate(() => ({
		market: document.querySelectorAll(".pm-market [data-die]").length,
		boards: document.querySelectorAll(".pm-board [data-die]").length }));
	check("two players shop from three stalls of ten dice", stalls === 3 && dice.market + dice.boards === 30,
		`${stalls} stalls, ${JSON.stringify(dice)}`);

	// The bot may open; wait for a column we can buy rather than for a duration.
	const col = page.locator(".pm-col.buyable").first();
	const ours = await col.waitFor({ state: "visible", timeout: 30_000 }).then(() => true).catch(() => false);
	check("the human gets a buyable column", ours);
	check("the turn also offers a column reroll",
		await page.locator(".pm-actions .pm-btn", { hasText: "Reroll a column" }).count() === 1);
	if (ours) {
		await col.click();
		const target = page.locator(".pm-cell.target").first();
		const lit = await target.waitFor({ state: "visible", timeout: 5_000 }).then(() => true).catch(() => false);
		check("picking a column lights legal cells on the board", lit);
		if (lit) await target.click();
		check("choosing a cell previews the pair before it is bought",
			await page.locator(".pm-die.ghost").count() === 2, String(await page.locator(".pm-die.ghost").count()));
		await page.locator(".pm-btn.primary", { hasText: "Place" }).click().catch(() => {});
		const flew = await page.waitForSelector(".pm-fx .pm-die", { timeout: 4_000 }).then(() => true).catch(() => false);
		check("a bought pair flies from the market to the board", flew);
		// A FIXED flight layer froze each die while a phone scrolled the boards under
		// it, then the die jumped to its moved target; the layer must scroll with the page.
		const layerPos = await page.evaluate(() => {
			const fx = document.querySelector(".pm-fx");
			return fx ? getComputedStyle(fx).position : "missing";
		});
		check("dice fly in a layer that scrolls with the page", layerPos === "absolute", layerPos);
		const landed = await page.waitForFunction(
			() => document.querySelectorAll(".pm-player.mine [data-die]").length >= 2, null, { timeout: 10_000 })
			.then(() => true).catch(() => false);
		check("the pair lands on the buyer's board", landed);
		const logged = await page.waitForFunction(
			() => /Guest4821 buys/.test(document.querySelector(".pm-log")?.innerText || ""), null, { timeout: 10_000 })
			.then(() => true).catch(() => false);
		check("the purchase reaches the market log", logged);
	}

	for (const viewport of [
		{ width: 320, height: 568 }, { width: 390, height: 844 }, { width: 768, height: 1024 },
		{ width: 1366, height: 768 }, { width: 1920, height: 1080 }, { width: 2560, height: 1440 },
	]) {
		await page.setViewportSize(viewport);
		// A board cell GLIDES to its place (`left`/`top` over .45s, for the window
		// re-centering), so after a resize the cells are still crossing from the
		// last width. A fixed 120ms read them mid-flight on a loaded runner: 14px
		// past a 320px page on Pages 2026-10-25, and every time under
		// SCREENS_SLOW_FRAMES. Wait for the glides themselves to land.
		await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => {
			const glides = document.getAnimations().filter((a) => a instanceof CSSTransition
				&& !a.effect?.pseudoElement && a.effect?.target?.closest?.(".pm-board"));
			Promise.race([Promise.all(glides.map((a) => a.finished.catch(() => {}))),
				new Promise((r) => setTimeout(r, 5_000))]).then(done);
		}))));
		const g = await page.evaluate(() => {
			const box = (sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r ? { l: r.left, r: r.right, w: r.width } : null; };
			const vw = document.documentElement.clientWidth;
			// What sticks out, so a red run names the element and not just the width.
			const over = [...document.querySelectorAll(".pipmarket *")]
				.map((el) => [el, el.getBoundingClientRect()])
				.filter(([, r]) => r.width > 0 && r.right > vw + 1).slice(0, 4)
				.map(([el, r]) => `${el.tagName.toLowerCase()}.${[...el.classList].join(".")}@${Math.round(r.left)}-${Math.round(r.right)}`);
			return { docW: document.documentElement.scrollWidth, board: box(".pm-player.mine .pm-board"),
				stalls: [...document.querySelectorAll(".pm-stall")].map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.right]; }),
				actions: box(".pm-actions"), over };
		});
		check(`${viewport.width}x${viewport.height} the table never scrolls sideways and every stall and the board fit`,
			g.board && g.actions && g.stalls.length === 3 && g.docW <= viewport.width + 1
			&& g.board.l >= -1 && g.board.r <= viewport.width + 1 && g.board.w > 200
			&& g.stalls.every(([l, r]) => l >= -1 && r <= viewport.width + 1),
			JSON.stringify(g));
	}
	check("no page errors in Pip Market play", errors.length === 0, errors[0]?.slice(0, 180) || "");
	await ctx.close();
}
