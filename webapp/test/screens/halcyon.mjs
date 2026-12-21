import { PORT, until, browser, shell } from "./harness.mjs";

// HALCYON RIFT — the greybox, end to end on the real backend: a guest roster is
// minted, the character menu makes a Ranger with its starter gear, the Shallows are entered and
// DRAWN, the player walks, and R recalls — and the run's reports reach the server
// (the device's queue empties) and the Ranger is still alive in town afterwards.
// The simulation's own rules are node unit tests (halcyonSim.test.mjs); this is
// the page around it.
export async function halcyonPlay(log) {
	const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
	await ctx.addInitScript(() => {
		localStorage.setItem("spender_user", JSON.stringify({ id: "halcyon-harness", name: "Wren", guest: true }));
		window.halcyonArtDraws = 0;
		const drawImage = CanvasRenderingContext2D.prototype.drawImage;
		CanvasRenderingContext2D.prototype.drawImage = function (image, ...args) {
			if (this.canvas.matches?.(".hr-canvas") && image.src?.includes("/art/halcyon/")) window.halcyonArtDraws++;
			return drawImage.call(this, image, ...args);
		};
	});
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text()}`); });
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(`halcyon: ${name}`); log(`  FAIL ${name}  ${detail}`); }
	};
	const paint = () => page.evaluate(() => {
		const cv = document.querySelector(".hr-canvas");
		if (!cv || !cv.width) return { colors: 0 };
		const d = cv.getContext("2d").getImageData(0, 0, cv.width, cv.height).data, seen = new Set();
		for (let i = 0; i < d.length; i += 4 * 97) seen.add((d[i] >> 4) << 8 | (d[i + 1] >> 4) << 4 | (d[i + 2] >> 4));
		return { colors: seen.size, w: cv.width, h: cv.height };
	});
	// A canvas that has only just mounted has not drawn its first frame yet, and on a
	// loaded runner that gap is long enough to sample (Pages, 152038b9: one color).
	// Wait for the drawing, not a duration; return the last sample for the detail.
	const painted = async (min = 6, ms = 10_000) => {
		const until = Date.now() + ms;
		let last = await paint();
		while (last.colors < min && Date.now() < until) { await page.waitForTimeout(100); last = await paint(); }
		return last;
	};
	// Walk (real key presses, real frames) until the stage says we are at `id`.
	const walkTo = async (id, keys) => {
		for (const k of keys) await page.keyboard.down(k);
		const ok = await page.waitForFunction((want) => document.querySelector(".hr-stage")?.dataset.near === want,
			id, { timeout: 8_000 }).then(() => true).catch(() => false);
		for (const k of keys) await page.keyboard.up(k);
		return ok;
	};
	// The page never scrolls, and nothing inside it spills out of its box.
	const fit = () => page.evaluate(() => {
		const d = document.documentElement, side = document.querySelector(".hr-side"), view = document.querySelector(".hr-view");
		const ov = document.querySelector(".hr-overlay"), o = ov?.getBoundingClientRect(), v = view.getBoundingClientRect();
		return { scrollY: d.scrollHeight - d.clientHeight, scrollX: d.scrollWidth - d.clientWidth,
			side: side.scrollHeight - side.clientHeight, overlay: o ? Math.round(Math.max(v.top - o.top, o.bottom - v.bottom,
				v.left - o.left, o.right - v.right)) : null,
			inv: document.querySelectorAll(".hr-side .hr-grid-inv .hr-slot").length };
	});

	await page.goto(`http://localhost:${PORT}/halcyon`, { waitUntil: "load" });
	const menu = await page.waitForSelector(".halcyon .hr-menu", { timeout: 30_000 }).then(() => true).catch(() => false);
	check("the page opens on the main menu, from the server's state", menu);
	await page.getByRole("button", { name: "How to play", exact: true }).click();
	const rules = page.getByRole("dialog", { name: "How to play Halcyon Rift" });
	check("the rules cover combat, gear, survival and the forge", await rules.getByRole("heading").allTextContents().then((titles) =>
		["Goal of the Game", "Combat", "Loot and gear", "End of a trip", "At the forge"].every((t) => titles.includes(t))));
	await rules.getByRole("button", { name: "Got it" }).click();
	const settings = page.getByRole("dialog", { name: "Settings" });
	const greybox = settings.getByRole("button", { name: "Greybox", exact: true });
	const pixelArt = settings.getByRole("button", { name: "Pixel art", exact: true });
	await page.getByRole("button", { name: "Settings", exact: true }).click();
	check("pixel art is the default", await pixelArt.getAttribute("aria-pressed") === "true");
	await greybox.click();
	await page.reload({ waitUntil: "load" });
	await page.getByRole("button", { name: "Settings", exact: true }).click();
	check("the main menu remembers Greybox after a reload", await greybox.getAttribute("aria-pressed") === "true");
	await page.keyboard.press("Escape");
	await settings.waitFor({ state: "hidden" });
	const classMenu = await page.waitForSelector(".hr-menu .hr-character-menu", { timeout: 5_000 }).then(() => true).catch(() => false);
	check("a new guest sees four illustrated classes immediately",
		classMenu && await page.locator(".hr-class-option .hr-portrait").count() === 4);
	await page.locator(".hr-class-option.hr-class-diviner").click();
	check("the create action follows the selected class", await page.getByRole("button", { name: "Create Diviner" }).count() === 1);
	await page.locator(".hr-class-option.hr-class-ranger").click();
	await page.getByRole("button", { name: "Create Ranger" }).click();
	const town = await page.waitForSelector(".halcyon .hr-main .hr-canvas", { timeout: 15_000 }).then(() => true).catch(() => false);
	check("making a Ranger goes straight to the town, the inventory beside the stage and no vault until it is opened",
		town && await page.locator(".hr-side .hr-grid-inv .hr-slot").count() === 16 && await page.locator(".hr-grid-vault").count() === 0);
	const townPaint = await painted();
	check("the town is drawn on the stage (a walkable plaza, not one flat fill)", townPaint.colors >= 6, JSON.stringify(townPaint));
	check("Greybox paints the town with fallback shapes", await page.evaluate(() => window.halcyonArtDraws === 0));
	// No banner in play; Escape opens the game menu (keys, Main menu) and closes it.
	check("in the town the site's banner is gone (the stage has the room)", await page.locator(".halcyon .lby-header").count() === 0);
	await page.keyboard.press("Escape");
	const gm = await page.waitForSelector(".hr-game-menu", { timeout: 3_000 }).then(() => true).catch(() => false);
	check("Escape opens the game menu with the keys and a way to the main menu", gm
		&& await page.locator(".hr-game-menu .hr-keylist div").count() >= 8
		&& await page.locator(".hr-game-menu button", { hasText: "Main menu" }).count() === 1);
	await page.locator(".hr-game-menu").getByRole("button", { name: "Settings", exact: true }).click();
	await pixelArt.click();
	check("switching to Pixel art in town draws loaded sprites immediately", await page.waitForFunction(() => window.halcyonArtDraws > 0,
		null, { timeout: 10_000 }).then(() => true).catch(() => false));
	await settings.getByRole("button", { name: "Done", exact: true }).click();
	await page.keyboard.press("Escape");
	check("and Escape closes it again", await page.waitForFunction(() => !document.querySelector(".hr-game-menu"), null, { timeout: 3_000 })
		.then(() => true).catch(() => false));
	const geared = await page.waitForFunction(() => document.querySelectorAll(".hr-equip .hr-slot.has").length === 3,
		null, { timeout: 15_000 }).then(() => true).catch(() => false);
	check("the character menu makes a Ranger wearing its three starter items", geared);
	check("each starter item has its own loaded icon", await page.locator(".hr-equip .hr-item-icon")
		.evaluateAll((icons) => new Set(icons.filter((img) => img.complete && img.naturalWidth).map((img) => img.src)).size === 3));
	const meter = await page.locator(".hr-who .hr-xp").first()
		.evaluate((m) => [m.getAttribute("aria-valuenow"), m.getAttribute("aria-valuemax")]).catch(() => null);
	check("its XP toward level 2 is shown, off the server's level table",
		JSON.stringify(meter) === JSON.stringify(["0", "120"]), JSON.stringify(meter));

	check("walking west reaches the vault", await walkTo("vault", ["KeyA"]));
	await page.keyboard.press("KeyE");
	const vault = await page.waitForFunction(() => document.querySelectorAll(".hr-grid-vault .hr-slot").length === 64,
		null, { timeout: 5_000 }).then(() => true).catch(() => false);
	check("E at the vault opens its 64 slots over the stage", vault);
	const weapon = page.locator(".hr-equip .hr-slot").first();
	await weapon.dragTo(page.locator(".hr-grid-vault .hr-slot").nth(2)).catch(() => {});
	const stored = await page.waitForFunction(() => document.querySelectorAll(".hr-equip .hr-slot.has").length === 2
		&& document.querySelector(".hr-grid-vault .hr-slot.has"), null, { timeout: 10_000 }).then(() => true).catch(() => false);
	check("dragging the bow onto the vault stores it", stored);
	// Equippable keeps what this Ranger could put on (the bow) lit, and combines with the
	// type chips: Equippable + Armor dims it.
	const bowDim = () => page.locator(".hr-grid-vault .hr-slot.has").first().evaluate((e) => e.classList.contains("dim")).catch(() => null);
	await page.locator(".hr-chip-usable").click().catch(() => {});
	const usableLit = await bowDim();
	await page.locator(".hr-vault-fams .hr-chip", { hasText: "Armor" }).click().catch(() => {});
	const armorDim = await bowDim();
	await page.locator(".hr-vault-fams .hr-chip", { hasText: "All" }).click().catch(() => {});
	await page.locator(".hr-chip-usable").click().catch(() => {});
	check("the vault's Equippable chip keeps the Ranger's bow lit, and with Armor it dims", usableLit === false && armorDim === true,
		JSON.stringify([usableLit, armorDim]));
	const bagFirst = page.locator(".hr-grid-inv .hr-slot").first();
	const vaultFirst = page.locator(".hr-grid-vault .hr-slot").first();
	// Check each transfer against the server response as well as the optimistic slots.
	const move = () => page.waitForResponse((r) => /\/halcyon\/items\/[^/]+\/move$/.test(r.url()), { timeout: 10_000 });
	const withdraw = move();
	await page.locator(".hr-grid-vault .hr-slot.has").first().click({ modifiers: ["Shift"] });
	check("Shift-click withdraws the bow to the first free bag slot", (await withdraw).ok()
		&& await bagFirst.evaluate((el) => el.classList.contains("has"))
		&& await page.locator(".hr-grid-vault .hr-slot.has").count() === 0);
	const deposit = move();
	await bagFirst.click({ modifiers: ["Shift"] });
	check("Shift-click deposits the bow in the first free vault slot", (await deposit).ok()
		&& await vaultFirst.evaluate((el) => el.classList.contains("has"))
		&& await page.locator(".hr-grid-inv .hr-slot.has").count() === 0);
	const equippedAgain = move();
	await vaultFirst.dragTo(weapon).catch(() => {});
	await equippedAgain;
	const back = await page.waitForFunction(() => document.querySelectorAll(".hr-equip .hr-slot.has").length === 3
		&& !document.querySelector(".hr-grid-vault .hr-slot.has"), null, { timeout: 10_000 }).then(() => true).catch(() => false);
	check("and dragging it back onto the weapon slot equips it again", back);

	// A double click takes the bow off into the bag's first slot; the 1 key puts it back on.
	// Each move's answer is held back 3s: a town move must land on the page BEFORE the
	// server answers, which is asserted by COUNTING answers, not by a stopwatch (under
	// SCREENS_SLOW_FRAMES the click itself takes most of a second).
	let answered = 0;
	await page.route("**/halcyon/items/*/move", async (r) => {
		await new Promise((ok) => setTimeout(ok, 3000));
		await r.continue().catch(() => {});
		answered += 1;
	});
	await page.locator(".hr-equip .hr-slot").first().dblclick().catch(() => {});
	const off = await page.waitForFunction(() => document.querySelectorAll(".hr-equip .hr-slot.has").length === 2
		&& document.querySelector(".hr-grid-inv .hr-slot.has"), null, { timeout: 10_000 }).then(() => true).catch(() => false);
	const offAnswered = answered;
	check("a double click takes the bow off into the bag, before the server answers", off && offAnswered === 0,
		`${offAnswered} answered first`);
	// The read-back after the series is a /halcyon/state request; listen before the second move.
	const readBack = page.waitForResponse((r) => r.url().includes("/halcyon/state"), { timeout: 30_000 }).catch(() => null);
	await page.keyboard.press("Digit1");
	const on = await page.waitForFunction(() => document.querySelectorAll(".hr-equip .hr-slot.has").length === 3
		&& !document.querySelector(".hr-grid-inv .hr-slot.has"), null, { timeout: 10_000 }).then(() => true).catch(() => false);
	check("and the 1 key (the bag's first slot, numbered) puts it back on", on
		&& await page.locator(".hr-grid-inv .hr-num").count() === 8);
	// Both moves reach the server in order (the second names the version the first
	// left); once the last answers, the page reads the server's state back, so a
	// refusal would show as an error and the bow back in the bag.
	const back2 = await readBack;
	await page.waitForFunction(() => true, null, { polling: "raf" });   // one frame for React to draw the read-back
	const kept1 = await page.evaluate(() => document.querySelectorAll(".hr-equip .hr-slot.has").length === 3
		&& !document.querySelector(".hr-grid-inv .hr-slot.has") && !document.querySelector(".hr-notice.tone-bad"));
	check("the quick off-and-on series reached the server and read back the same", !!back2 && answered === 2 && kept1,
		(await page.locator(".hr-notice.tone-bad").allTextContents().catch(() => [])).join(" | "));
	const flat = await page.evaluate(() => [...document.querySelectorAll(".hr-stats dd")].map((d) => d.textContent));
	const statKeys = await page.evaluate(() => [...document.querySelectorAll(".hr-stats dt")].map((d) => d.textContent));
	check("the stats are the character's (ATT DEX DEF AP; damage and rate are the weapon's), flat numbers",
		JSON.stringify(statKeys) === '["ATT","DEX","DEF","AP"]' && flat.every((t) => /^\d+$/.test(t)), JSON.stringify([statKeys, flat]));
	await page.locator(".hr-equip .hr-slot").first().hover();
	const tipText = await page.locator(".hr-tip").textContent({ timeout: 3_000 }).catch(() => "");
	const tipLines = await page.locator(".hr-tip .hr-tip-lines li").allTextContents().catch(() => []);
	check("an item's tooltip has no percentages, and the bow's numbers (range among them) are one to a line",
		tipText.length > 0 && !tipText.includes("%") && tipLines.length >= 4 && tipLines.some((l) => /^Range \d+ tiles$/.test(l)),
		JSON.stringify(tipLines));
	const regen = await page.evaluate(() => [...document.querySelectorAll(".hr-bar-reg")].map((e) => e.textContent));
	check("the HP and MP bars carry their regeneration a second", regen.length === 2 && regen.every((t) => /^\+[\d.]+\/s$/.test(t)), JSON.stringify(regen));
	await page.mouse.move(5, 5);

	for (const [w, h] of [[1440, 900], [1024, 600], [1920, 1080], [390, 844]]) {
		await page.setViewportSize({ width: w, height: h });
		await page.waitForTimeout(200);
		const f = await fit();
		check(`${w}x${h}: the page does not scroll and the panels hold their contents`,
			f.scrollY <= 0 && f.scrollX <= 0 && f.side <= 0 && f.overlay !== null && f.overlay <= 1 && f.inv === 16, JSON.stringify(f));
	}
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.keyboard.press("Escape");

	// The Shallows' portal is straight up from where the vault is used (three portals
	// since the Ashen Breach, 2026-11-19: the first sits at x 6).
	check("walking to the Shallows' portal", await walkTo("realm:shallows", ["KeyW"]));
	await page.keyboard.press("KeyE");
	const riftPanel = await page.waitForSelector(".hr-rift-panel", { timeout: 5_000 }).then(() => true).catch(() => false);
	check("E at the portal shows the boss and a direct entry action",
		riftPanel && await page.locator(".hr-rift-preview .hr-portrait").count() === 1
		&& await page.getByRole("button", { name: "Enter the Shallows" }).count() === 1
		&& await page.locator(".hr-rift-panel .hr-mod").count() === 0);
	const lootIcon = page.getByRole("button", { name: "Show loot table" });
	check("the portal shows the threat and an icon for inspecting loot",
		/First rift.*mortar/s.test(await page.locator(".hr-rift-preview").textContent())
		&& await lootIcon.locator("img").evaluate(async (img) => {
			await img.decode();
			return new URL(img.src).pathname.endsWith("/tidecaller.png") && img.naturalWidth === 48;
		})
		&& !/Tidecaller/.test(await page.locator(".hr-rift-preview").textContent()));
	await page.getByRole("button", { name: "Customize run" }).click();
	check("customizing the run opens the full pool of twelve modifiers", await page.locator(".hr-rift-panel .hr-mod").count() === 12);
	const lootRow = () => page.locator(".hr-mod-sum div").first().textContent().catch(() => "");
	const before = await lootRow();
	await page.locator(".hr-rift-panel .hr-mod").first().click();
	const after = await lootRow();
	check("the panel says only Loot +N%: none at first, +10% with one modifier", before === "Loot+0%" && after === "Loot+10%"
		&& await page.locator(".hr-rift-panel .hr-mod.on").count() === 1, `${before} -> ${after}`);
	// A run starts with at most three: once three are on, the rest wait (then put it back to one).
	const modBtn = (i) => page.locator(".hr-rift-panel .hr-mods .hr-mod").nth(i);
	await modBtn(1).click(); await modBtn(2).click();
	const capped = await page.evaluate(() => [...document.querySelectorAll(".hr-rift-panel .hr-mods .hr-mod")]
		.map((b) => [b.classList.contains("on"), b.disabled]));
	const three = await lootRow();
	await modBtn(2).click(); await modBtn(1).click();
	check("three modifiers at most to start: the other nine wait, and Loot reads +30%",
		capped.filter(([on]) => on).length === 3 && capped.filter(([on, off]) => !on && off).length === 9 && three === "Loot+30%",
		JSON.stringify([capped, three]));
	await lootIcon.click();
	const lootTable = page.getByRole("dialog", { name: "Loot table", exact: true });
	await page.keyboard.press("KeyE");
	check("the loot icon opens the selected run's drop rates and class uniques without entering",
		await lootTable.isVisible() && await lootTable.getByRole("rowheader", { name: "Unique", exact: true }).isVisible()
		&& /18\.7% of regular enemy kills/.test(await lootTable.textContent())
		&& await lootTable.getByText("Tidecaller", { exact: true }).isVisible()
		&& await page.locator(".hr-canvas-run").count() === 0);
	await page.keyboard.press("Escape");
	await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Show loot table");
	check("Escape returns to the same portal and modifier selection", await lootTable.isHidden() && await lootRow() === "Loot+10%");
	const runReq = page.waitForRequest((r) => r.url().endsWith("/halcyon/runs") && r.method() === "POST", { timeout: 15_000 }).catch(() => null);
	await page.locator(".hr-rift-panel .btn-gold").click();
	const stage = await page.waitForSelector(".hr-canvas-run", { timeout: 15_000 }).then(() => true).catch(() => false);
	const sent = JSON.parse((await runReq)?.postData() || "{}");
	check("Enter the rift enters the Shallows with the modifier picked", stage && JSON.stringify(sent.mods) === '["fortified"]',
		JSON.stringify(sent));
	const runPaint = await painted();
	check("the dungeon is drawn (the canvas holds the map, not one flat fill)", runPaint.colors >= 6, JSON.stringify(runPaint));
	check("the inventory stays on screen during the run", await page.locator(".hr-side .hr-grid-inv .hr-slot").count() === 16);
	const hud = page.getByRole("region", { name: "Rift status" });
	check("the run keeps potion readiness by Menu and clears the encounter card from the top left",
		/Potion ready/.test(await hud.textContent())
		&& await hud.locator("..").getByRole("button", { name: "Menu", exact: true }).isVisible()
		&& await page.locator(".hr-rift-hud").count() === 0
		&& await page.locator(".hr-canvas-run").evaluate((c) => ["auto", "default"].includes(getComputedStyle(c).cursor)));
	await page.keyboard.press("Escape");
	const liveMenu = page.getByRole("dialog", { name: "Menu", exact: true });
	check("the in-run menu advertises live combat and leaves the center of the stage clear",
		await liveMenu.getByText("Combat continues").isVisible() && await liveMenu.getByRole("button", { name: /Recall to town/ }).isVisible());
	const menuFits = () => liveMenu.evaluate((dialog) => dialog.scrollWidth === dialog.clientWidth
		&& [...dialog.querySelectorAll("button")].every((b) => b.scrollWidth <= b.clientWidth));
	const wideView = page.viewportSize();
	const desktopMenuFits = await menuFits();
	await page.setViewportSize({ width: 390, height: 760 });
	check("the run menu fits in the stage without horizontal overflow on desktop and narrow screens",
		desktopMenuFits && await menuFits() && await liveMenu.getByRole("button", { name: "Recall & exit to main menu" }).isVisible());
	await page.setViewportSize(wideView);
	const resume = liveMenu.getByRole("button", { name: "Resume", exact: true });
	await resume.focus();
	await page.keyboard.press("Space");
	check("Space activates the focused menu button without casting", await liveMenu.isHidden());
	const vit = await page.evaluate(() => {
		const v = document.querySelector(".hr-vitals");
		return v && { ...v.dataset, hp: v.querySelector('[data-k="hp-text"]')?.textContent, mp: v.querySelector('[data-k="mp-text"]')?.textContent };
	});
	check("the HP and MP bars read the fight: full at the start, as flat numbers",
		!!vit && vit.hp === `${vit.maxHp} / ${vit.maxHp}` && vit.limit === vit.maxHp && /^\d+ \/ \d+$/.test(vit.mp || ""), JSON.stringify(vit));
	const live = await page.evaluate(() => {
		const h = document.querySelector(".hr-live-hero"), m = h?.querySelector(".hr-xp");
		return h && { level: h.querySelector(".fg-label-soft")?.textContent, now: m?.getAttribute("aria-valuenow"), max: m?.getAttribute("aria-valuemax") };
	});
	check("in the run the level and XP are read live off the fight", !!live && live.level === "Level 1" && live.max === "120",
		JSON.stringify(live));
	const queued = () => page.evaluate(() => localStorage.getItem("halcyon.queue.v1.guest"));
	check("the run's queue is on the device before anything is sent", (await queued()) !== null);
	// Gear changes mid-fight: drag the vest off into the (empty) bag. It is a run
	// event, so it must survive the recall and the reload below.
	await page.locator(".hr-equip .hr-slot").nth(1).dragTo(page.locator(".hr-grid-inv .hr-slot").first()).catch(() => {});
	const swapped = await page.waitForFunction(() => document.querySelectorAll(".hr-equip .hr-slot.has").length === 2
		&& document.querySelector(".hr-grid-inv .hr-slot")?.getAttribute("aria-label")?.startsWith("Leather Vest"),
		null, { timeout: 5_000 }).then(() => true).catch(() => false);
	const moveQueued = (await queued() || "").includes('"move"');
	check("during the run, dragging the vest into the bag takes it off and queues a move", swapped && moveQueued, String(await queued()));
	// Put the vest on the ground (the bin's place in a run), then E takes it back. The
	// queue may already have been sent, so what is counted is the events REPORTED
	// (its `next`); the reload below proves the server took both.
	const reported = async () => JSON.parse(await queued() || "{}").next || 0;
	const n0 = await reported();
	await page.locator(".hr-grid-inv .hr-slot").first().dragTo(page.locator(".hr-trash")).catch(() => {});
	const grounded = await page.waitForFunction(() => !document.querySelector(".hr-grid-inv .hr-slot.has"), null, { timeout: 5_000 }).then(() => true).catch(() => false);
	check("dragging the vest onto the ground puts it at the Ranger's feet and reports it",
		grounded && await reported() === n0 + 1, String(await queued()));
	const lootShown = await page.waitForFunction(() => document.querySelectorAll(".hr-loot .hr-slot").length === 1,
		null, { timeout: 5_000 }).then(() => true).catch(() => false);
	check("standing on it, the loot panel in the stage's corner shows it", lootShown
		&& (await page.locator(".hr-loot .hr-slot").getAttribute("aria-label") || "").includes("Leather Vest"));
	await page.locator(".hr-loot .hr-slot").click();
	const lifted = await page.waitForFunction(() => document.querySelector(".hr-grid-inv .hr-slot")?.getAttribute("aria-label")?.startsWith("Leather Vest")
		&& !document.querySelector(".hr-loot"), null, { timeout: 5_000 }).then(() => true).catch(() => false);
	check("and clicking it there picks it back up into the bag, reporting it", lifted && await reported() === n0 + 2, String(await queued()));
	await page.locator(".hr-grid-inv .hr-slot").first().dragTo(page.locator(".hr-grid-inv .hr-slot").nth(5)).catch(() => {});
	await page.waitForFunction(() => document.querySelectorAll(".hr-grid-inv .hr-slot")[5]?.classList.contains("has"), null, { timeout: 5_000 }).catch(() => {});
	await page.locator(".hr-sort").click();
	const sorted = await page.waitForFunction(() => document.querySelectorAll(".hr-grid-inv .hr-slot")[0]?.classList.contains("has"),
		null, { timeout: 5_000 }).then(() => true).catch(() => false);
	check("Sort packs the bag back to its first slot (as run moves)", sorted && await reported() === n0 + 4, String(await queued()));
	await page.keyboard.down("KeyD");
	await page.waitForTimeout(900);
	await page.keyboard.up("KeyD");
	await page.mouse.move(5, 5);
	await page.keyboard.press("Escape");
	await liveMenu.getByRole("button", { name: "Resume", exact: true }).focus();
	await page.keyboard.press("KeyF");
	const recalled = await page.waitForFunction(() => [...document.querySelectorAll(".hr-notice")].some((n) => n.textContent.startsWith("Recalled to town")),
		null, { timeout: 15_000 }).then(() => true).catch(() => false);
	check("F recalls from a focused menu and returns to town with a notification", recalled
		&& await liveMenu.isHidden() && await page.locator(".hr-menu").count() === 0 && await page.locator(".hr-notices .hr-notices-btn").count() === 1);
	const drained = await page.waitForFunction(() => localStorage.getItem("halcyon.queue.v1.guest") === null,
		null, { timeout: 15_000 }).then(() => true).catch(() => false);
	check("the recall reached the server (the device's queue emptied)", drained, String(await queued()));
	const receipt = page.getByRole("region", { name: "Trip receipt" });
	await receipt.getByRole("button", { name: "Summary" }).waitFor();
	check("the saved return offers a receipt and keeps its summary optional",
		(await receipt.textContent()).includes("Back in town") && await page.locator(".hr-report-overlay").count() === 0);
	await page.reload({ waitUntil: "load" });
	await page.waitForSelector(".halcyon .hr-menu", { timeout: 30_000 }).catch(() => {});
	const kept = await page.locator(".hr-menu-card:not(.hr-menu-new)").count();
	await page.locator(".hr-menu-card:not(.hr-menu-new)").first().click().catch(() => {});
	await page.waitForFunction(() => document.querySelectorAll(".hr-equip .hr-slot.has").length === 2,
		null, { timeout: 10_000 }).catch(() => {});
	check("after a reload the same guest roster still has its Ranger, with the vest where the run put it",
		kept === 1
		&& await page.locator(".hr-equip .hr-slot.has").count() === 2
		&& (await page.locator(".hr-grid-inv .hr-slot").first().getAttribute("aria-label") || "").startsWith("Leather Vest"));
	check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
	await ctx.close();
}
