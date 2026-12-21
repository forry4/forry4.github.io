import { PORT, browser, shell } from "./harness.mjs";

// ── Pinch: authoritative setup, first move, motion and target geometry ──────
export async function pinchPlay(log) {
	const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "pinch-harness", name: "Vector", guest: true, is_admin: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text()}`); });
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(`pinch: ${name}`); log(`  FAIL ${name}  ${detail}`); }
	};

	await page.goto(`http://localhost:${PORT}/pinch`, { waitUntil: "networkidle" });
	await page.waitForSelector(".pinch .lby-create-row", { timeout: 25_000 }).catch(() => {});
	check("Pinch lobby is reachable", await page.locator(".pinch .lby-create-row").count() === 1);
	await page.locator(".pinch .lby-cta").click().catch(() => {});
	await page.waitForSelector(".cm-panel", { timeout: 10_000 }).catch(() => {});
	const modalText = await page.locator(".cm-panel").innerText().catch(() => "");
	check("create modal offers Friend, Easy AI, Standard and Blitz",
		["VS Friend", "VS AI", "Easy", "Standard", "Blitz"].every((word) => modalText.includes(word)), modalText);
	await page.locator(".cm-create").click().catch(() => {});
	check("AI room starts on the SVG board",
		await page.waitForSelector(".pi-board-svg", { timeout: 30_000 }).then(() => true).catch(() => false));

	// A human places five rings. The Easy bot owns every alternate decision and
	// may have the first colour, so each target wait also exercises its scheduler.
	let placements = 0;
	for (; placements < 5; placements++) {
		const target = page.locator(".pi-target .pi-hit").first();
		if (!await target.waitFor({ state: "visible", timeout: 30_000 }).then(() => true).catch(() => false)) break;
		await target.click();
		await page.waitForTimeout(120);
	}
	check("setup accepts all five human ring placements", placements === 5, `${placements}/5`);

	const ring = page.locator(".pi-ring.interactive .pi-hit").first();
	const hasTurn = await ring.waitFor({ state: "visible", timeout: 30_000 }).then(() => true).catch(() => false);
	check("the first legal ring can be selected", hasTurn);
	if (hasTurn) await ring.click();
	const destination = page.locator(".pi-target .pi-hit").first();
	const hasDestination = await destination.waitFor({ state: "visible", timeout: 10_000 }).then(() => true).catch(() => false);
	check("selecting a ring reveals server-advertised destinations", hasDestination);
	if (hasDestination) await destination.click();
	const moving = await page.waitForSelector(".pi-moving", { timeout: 4_000 })
		.then(() => true).catch(() => false);
	check("an authoritative move drives board-local motion", moving);
	await page.waitForTimeout(500);
	check("the completed move reaches the public log",
		(await page.locator(".pi-log").innerText().catch(() => "")).includes("moves a ring"));

	for (const viewport of [
		{ width: 320, height: 568 }, { width: 360, height: 800 },
		{ width: 390, height: 844 }, { width: 430, height: 932 },
		{ width: 768, height: 1024 }, { width: 1920, height: 1080 },
		// A wide monitor can still have a short effective browser viewport after
		// display scaling or browser chrome; this is where the old SVG max-height
		// escaped the frame and hid the bottom score rail.
		{ width: 2560, height: 900 }, { width: 2560, height: 1600 },
	]) {
		await page.setViewportSize(viewport);
		const geometry = await page.evaluate(() => {
			const board = document.querySelector(".pi-board-svg")?.getBoundingClientRect();
			const frame = document.querySelector(".pi-board-frame")?.getBoundingClientRect();
			return { docW: document.documentElement.scrollWidth, innerW: window.innerWidth,
				left: board?.left, right: board?.right, width: board?.width,
				docH: document.documentElement.scrollHeight, innerH: window.innerHeight,
				boardBottom: board?.bottom, frameBottom: frame?.bottom };
		});
		check(`${viewport.width}x${viewport.height} board is complete and never scrolls sideways`,
			geometry.docW <= viewport.width + 1 && geometry.left >= -1 &&
			geometry.right <= viewport.width + 1 && geometry.boardBottom <= geometry.frameBottom + 1 &&
			geometry.width > Math.min(250, viewport.width * .7),
			JSON.stringify(geometry));
		if (viewport.width >= 1200) check(`${viewport.width}x${viewport.height} live state fits vertically`,
			geometry.docH <= viewport.height + 1, JSON.stringify(geometry));
	}

	check("no page errors in Pinch play", errors.length === 0, errors[0]?.slice(0, 180) || "");
	await ctx.close();
}
