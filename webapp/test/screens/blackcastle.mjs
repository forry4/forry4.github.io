import { PORT, sleep, browser, shell } from "./harness.mjs";

// ── Black Castle: create a three-seat table and complete one human turn ────
// This is intentionally a short vertical slice. The route mount above catches
// lazy-chunk regressions; this block catches the real websocket handshake, the
// persisted starting draft, two server Easy bots, die placement, End Turn, and
// the responsive board shell. It retries the first visible choice while a bot
// is drafting, because the reverse-order opening draft is part of the rules.
export async function blackCastlePlay(log) {
	const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "blackcastle-harness", name: "Moon Clan", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text()}`); });
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(`blackcastle: ${name}`); log(`  FAIL ${name}  ${detail}`); }
	};
	await page.goto(`http://localhost:${PORT}/blackcastle`, { waitUntil: "networkidle" });
	await page.waitForSelector(".blackcastle .lby-create-row", { timeout: 25_000 }).catch(() => {});
	check("Black Castle lobby reachable", await page.locator(".blackcastle .lby-create-row").count() > 0);
	await page.locator(".blackcastle .lby-cta").click().catch(() => {});
	await page.waitForSelector(".cm-panel", { timeout: 10_000 }).catch(() => {});
	check("Black Castle create modal opens", await page.locator(".cm-panel").count() > 0);
	await page.locator(".cm-create").click().catch(() => {});
	check("three-seat table renders", await page.waitForSelector(".bc-game-hero", { timeout: 30_000 }).then(() => true).catch(() => false));
	check("two Easy bot seats are visible", await page.locator(".bc-player").count() >= 3, `${await page.locator(".bc-player").count()} panels`);
	// The host may be second or third in the reverse draft. Select and confirm
	// the first available pair whenever it is the human seat's turn.
	for (let i = 0; i < 18 && await page.locator(".bc-draft-grid").count(); i++) {
		const pair = page.locator(".bc-draft-pair:not([disabled])").first();
		if (await pair.count()) {
			await pair.click().catch(() => {});
			await page.locator(".bc-draft-confirm .bc-primary:not([disabled])").click().catch(() => {});
		}
		await sleep(350);
	}
	check("the starting draft resolves", await page.waitForSelector(".bc-board", { timeout: 30_000 }).then(() => true).catch(() => false));
	check("castle cards explain their effects", await page.locator(".bc-card-action .bc-effects li").count() >= 5);
	// THREE yards and SIX garden plots, which is the printed board: all three Training
	// Yards are in play every game, and each bridge carries a Plant AND a Stone garden.
	// Both counts are asserted rather than ">= 1" because the bug they replaced was a
	// board that rendered perfectly well with the wrong number of places to stand.
	const yardCount = await page.locator(".bc-yard").count();
	const gardenCount = await page.locator(".bc-garden").count();
	check("all three training yards are visible", yardCount === 3, `${yardCount} yards`);
	check("both garden plots on each of the three bridges are visible",
		gardenCount === 6, `${gardenCount} plots`);
	check("influence and turn order are visible", await page.locator(".bc-influence-list > div").count() >= 3);
	check("the player's lantern rewards are visible", await page.locator(".bc-lantern > div > span").count() > 0);
	// A Domain line is five worker spots that UNCOVER rewards as workers leave, and it
	// performs the action card's block printed beside it -- light or dark. The board
	// used to show a "3 / 5" count and the card's light side only, which misstated both
	// rules. Asserted by count, because a board can render perfectly with the wrong shape.
	const domainShape = await page.evaluate(() => ({
		tracks: document.querySelectorAll("#bc-domain .bc-worker-track").length,
		spots: document.querySelectorAll("#bc-domain .bc-worker-track li").length,
		cards: document.querySelectorAll("#bc-domain .bc-line-card").length,
	}));
	check("each domain line shows five worker spots and its card action",
		domainShape.tracks === 3 && domainShape.spots === 15 && domainShape.cards === 3, JSON.stringify(domainShape));
	// Four Yard tiles, two of them on the 5-iron yard: what a warrior does on arrival.
	const yardTiles = await page.locator(".bc-yard .bc-yard-tile").count();
	const outerTiles = await page.locator(".bc-yard").first().locator(".bc-yard-tile").count();
	check("the four yard tiles sit on their yards", yardTiles === 4 && outerTiles === 2,
		`${yardTiles} tiles, ${outerTiles} on the outer yard`);
	let clickedDie = false;
	for (let i = 0; i < 40 && !clickedDie; i++) {
		const die = page.locator(".bc-bridge .bc-die:not([disabled])").first();
		if (await die.count()) { await die.click().catch(() => {}); clickedDie = true; }
		else await sleep(350);
	}
	check("a human turn can take an end die", clickedDie);
	const choices = await page.waitForSelector(".bc-target.available", { timeout: 15_000 }).then(() => true).catch(() => false);
	check("legal destinations are highlighted on the board", choices);
	if (choices) {
		const room = page.locator(".bc-room.available").first();
		await (await room.count() ? room : page.locator(".bc-target.available").first()).click().catch(() => {});
		check("placement preview shows cost and effect before committing",
			await page.locator(".bc-placement-preview .bc-price").count() === 1 &&
			await page.locator(".bc-placement-preview .bc-effects li").count() > 0);
		await page.locator(".bc-confirm").click().catch(() => {});
		await page.locator(".bc-end-turn").click().catch(() => {});
	}
	check("the castle has a chronicle", await page.locator(".bc-log p").count() > 0);
	// The board is designed around the two product desktop targets and a
	// narrow phone. Check the page shell at each size so a future card or
	// animation cannot reintroduce document-level horizontal scrolling.
	for (const viewport of [{ width: 2560, height: 1600 }, { width: 1920, height: 1080 }, { width: 390, height: 844 }]) {
		await page.setViewportSize(viewport);
		const geometry = await page.evaluate(() => {
			const shell = document.querySelector(".bc-game-shell");
			const board = document.querySelector(".bc-board");
			const rooms = document.querySelector(".bc-rooms");
			const decision = document.querySelector(".bc-decision");
			return {
				viewport: innerWidth,
				scrollWidth: document.documentElement.scrollWidth,
				shellRight: shell?.getBoundingClientRect().right || 0,
				boardWidth: board?.getBoundingClientRect().width || 0,
				decisionRight: decision?.getBoundingClientRect().right || 0,
				roomsScroll: rooms ? rooms.scrollWidth > rooms.clientWidth : false,
			};
		});
		check(`${viewport.width}px Black Castle stays inside the viewport`,
			geometry.scrollWidth <= viewport.width + 1 && geometry.shellRight <= viewport.width + 1 &&
			geometry.decisionRight <= viewport.width + 1,
			JSON.stringify(geometry));
		if (viewport.width <= 760) check("phone castle rooms scroll inside the board", geometry.roomsScroll, JSON.stringify(geometry));
	}
	check("no page errors in Black Castle play", errors.length === 0, errors[0]?.slice(0, 180) || "");
	await ctx.close();
}
