import { readFileSync } from "node:fs";
import path from "node:path";
import { webappDir, PORT, API_PORT, browser, shell } from "./harness.mjs";

export async function boxPuzzles(log) {
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(`boxpuzzles: ${name}`); log(`  FAIL ${name}  ${detail}`); }
	};
	const root = path.resolve(webappDir, "..");
	const E = await import(new URL(`file:///${path.join(root, "boxpuzzles", "engine.js").replace(/\\/g, "/")}`).href);
	const bank = JSON.parse(readFileSync(path.join(root, "boxpuzzles", "puzzles.json"), "utf8"));
	const fx = JSON.parse(readFileSync(path.join(root, "boxpuzzles", "tests", "fixtures", "parity.json"), "utf8"));
	const dec = (s) => s.match(/../g);
	const byId = Object.fromEntries(bank.map((p) => [p.id, p]));

	// 1 — parity, roster first (an empty fixture would agree with anything)
	const pressBad = fx.presses.filter(([b, i, a]) => E.press(dec(b), i).join("") !== a);
	check("engine.js matches every recorded reference press",
		fx.presses.length >= 1000 && pressBad.length === 0, `${pressBad.length} of ${fx.presses.length} differ`);
	let seqBad = 0, opens = 0;
	for (const s of fx.sequences) {
		const p = byId[s.id];
		let box = E.newBox(p);
		for (const [mv, code, tiles, lit] of s.steps) {
			let got = 0;
			if (mv[0] === "t") box = E.pressTileInBox(box, p.target, +mv.slice(1));
			else {
				const r = E.pressButtonInBox(box, p, +mv.slice(1));
				box = r.box;
				got = r.result === "reset" ? 1 : r.result === "open" ? 2 : 0;
			}
			if (got === 2) opens++;
			if (got !== code || box.tiles.join("") !== tiles || box.lit.map(Number).join("") !== lit) { seqBad++; break; }
		}
	}
	check("engine.js matches the reference's whole sequences (buttons, resets, opens)",
		seqBad === 0 && opens === bank.length, `${seqBad} sequences differ, ${opens}/${bank.length} opened`);

	const shortest = (p) => {
		const prev = new Map([[p.tiles.join(""), null]]);
		let frontier = [p.tiles];
		while (frontier.length) {
			const next = [];
			for (const t of frontier) for (let i = 0; i < 9; i++) {
				const u = E.press(t, i), k = u.join("");
				if (prev.has(k)) continue;
				prev.set(k, [t.join(""), i]);
				if (E.cornersMatch(u, p.target)) {
					const line = [];
					for (let c = k; prev.get(c); c = prev.get(c)[0]) line.unshift(prev.get(c)[1]);
					return line;
				}
				next.push(u);
			}
			frontier = next;
		}
		return null;
	};
	const box1 = bank[0];
	const line = shortest(box1);
	// two presses that cancel, so a longer-than-shortest solve is still a real one
	let detour = null;
	for (let i = 0; i < 9 && !detour; i++) for (let j = 0; j < 9 && !detour; j++)
		if (E.press(E.press(box1.tiles, i), j).join("") === box1.tiles.join("")) detour = [i, j];
	const wrongButton = E.CORNERS.findIndex((c, k) => box1.tiles[c] !== box1.target[k]);
	check("the harness found a line, a detour and a wrong button on box 1",
		!!line && !!detour && wrongButton >= 0, JSON.stringify({ line, detour, wrongButton }));
	if (!line || !detour || wrongButton < 0) return;

	// Tiles only: once the corners match, the box lights its own buttons and opens
	// (auto-open). Wait for the OPEN BOX, never a duration.
	const play = async (page, moves) => {
		for (const i of moves) await page.locator(`.bx-tile[data-tile="${i}"]`).click();
		await page.waitForSelector(".bx-box.open", { timeout: 10_000 }).catch(() => {});
	};
	const count = (page) => page.locator("[data-moves]").textContent().then(Number, () => NaN);

	// 2 — a guest, on a phone, from the menu
	{
		const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
		await ctx.addInitScript(() => {
			localStorage.setItem("spender_user", JSON.stringify({ id: "screens-box-guest", name: "Boxer", guest: true }));
			// count the VOICES the page makes: the sounds are synthesised, so "a sound
			// played" is "an oscillator or a noise source was made" (boxpuzzles/sound.js).
			// Both, because a kit's click can be pure filtered noise with no oscillator.
			window.__oscs = 0;
			const AC = window.AudioContext || window.webkitAudioContext;
			for (const m of ["createOscillator", "createBufferSource"]) {
				const make = AC && AC.prototype[m];
				if (make) AC.prototype[m] = function (...a) { window.__oscs++; return make.apply(this, a); };
			}
			// Safari's audio session (what lets sound through the iPhone silent switch)
			// does not exist in Chromium; stand one in so the switching can be asserted
			if (!navigator.audioSession) Object.defineProperty(navigator, "audioSession", { value: { type: "auto" }, configurable: true });
		});
		const page = await ctx.newPage();
		const errors = [];
		page.on("pageerror", (e) => errors.push(String(e)));
		await page.goto(`http://localhost:${PORT}/`, { waitUntil: "networkidle" });
		await page.waitForSelector(".home-extra", { timeout: 25_000 }).catch(() => {});
		await page.locator(".home-extra", { hasText: "Box Puzzles" }).click().catch(() => {});
		await page.waitForSelector(".bx-pick", { timeout: 15_000 }).catch(() => {});
		check("the Extras tile opens /boxpuzzles with all 71 boxes",
			new URL(page.url()).pathname === "/boxpuzzles" && await page.locator(".bx-pick").count() === bank.length,
			`${page.url()} ${await page.locator(".bx-pick").count()}`);
		const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
		check("the picker does not scroll sideways at 390px", wide <= 0, `${wide}px over`);
		const prose = () => page.locator(".bx p").allTextContents();
		check("the picker carries no prose", (await prose()).length === 0, JSON.stringify(await prose()));
		const select = await page.evaluate(() => {
			const root = document.querySelector(".bx");
			getSelection().selectAllChildren(root);
			return { style: getComputedStyle(root).userSelect, selected: getSelection().toString().trim().length };
		});
		check("nothing on the page can be selected", select.style === "none" && select.selected === 0, JSON.stringify(select));
		// THE RULES: a book button in the header (where the n/71 counter was) opens the
		// shared rules panel — the goal, the ten colors, daily mode. The page itself still
		// carries no prose; the words live only in the panel.
		const head = await page.locator(".bx-headright").innerText();
		check("the header has no solved counter", !/\d+\s*\/\s*\d+/.test(head), JSON.stringify(head));
		await page.locator(".bx-rules").click();
		await page.waitForSelector(".rl-panel", { timeout: 5000 }).catch(() => {});
		const rules = await page.evaluate(() => ({
			sections: [...document.querySelectorAll(".rl-sec h4")].map((h) => h.textContent),
			colors: [...document.querySelectorAll(".rl-dl dt")].map((d) => d.textContent),
			swatches: [...document.querySelectorAll(".rl-dl dt .bx-rl-sw")].map((s) => getComputedStyle(s).backgroundColor),
			inside: (() => { const r = document.querySelector(".rl-panel")?.getBoundingClientRect();
				return !!r && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; })(),
		}));
		check("Rules opens the panel: goal, the ten colors with their swatches, daily and practice mode",
			JSON.stringify(rules.sections) === JSON.stringify(["Goal of the Game", "The colors", "Daily mode", "Practice mode"])
			&& rules.colors.length === 10 && new Set(rules.swatches).size === 10
			&& rules.swatches.every((c) => c && c !== "rgba(0, 0, 0, 0)") && rules.inside,
			JSON.stringify(rules));
		await page.locator(".rl-done").click();
		check("Got it closes the rules", await page.locator(".rl-panel").count() === 0);

		await page.locator('.bx-pick[data-box="1"]').click();
		await page.waitForSelector(".bx-tile", { timeout: 10_000 }).catch(() => {});
		check("a box opens at /boxpuzzles/1", new URL(page.url()).pathname === "/boxpuzzles/1", page.url());
		const fills = await page.locator(".bx-tile").evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundColor));
		check("nine tiles paint their colours (roster first, then colour)",
			fills.length === 9 && fills.every((c) => c && c !== "rgba(0, 0, 0, 0)")
			&& new Set(fills).size === new Set(box1.tiles).size, JSON.stringify(fills));
		const geo = await page.evaluate(() => {
			const b = document.querySelector(".bx-box").getBoundingClientRect();
			return { l: b.left, r: b.right, w: window.innerWidth, over: document.documentElement.scrollWidth - window.innerWidth };
		});
		check("the box sits inside a 16px gutter at 390px", geo.l >= 15.5 && geo.w - geo.r >= 15.5 && geo.over <= 0, JSON.stringify(geo));
		// the leaderboard is a spoiler (a low best gives the line away): always there, closed
		// on a box, the rules sit over the tiles: the number keys must not press them
		await page.locator(".bx-rules").click();
		await page.waitForSelector(".rl-panel", { timeout: 5000 }).catch(() => {});
		await page.keyboard.press("5");
		await page.keyboard.press("Escape");
		check("keys do not press tiles behind the open rules, and Escape closes them",
			await page.locator(".rl-panel").count() === 0 && await count(page) === 0, String(await count(page)));
		check("the leaderboard is always there and starts closed",
			await page.locator(".bx-board").count() === 1
			&& await page.locator(".bx-board-hd").getAttribute("aria-expanded") === "false"
			&& await page.locator(".bx-rows, .bx-empty").count() === 0);

		const oscs = () => page.evaluate(() => window.__oscs);
		const mute = page.locator(".bx-mute");
		await page.locator(`.bx-tile[data-tile="${detour[0]}"]`).click();
		check("a tile press counts", await count(page) === 1);
		const sounded = await oscs();
		check("a tile press makes a sound", sounded > 0, `${sounded} voices`);
		const sessionType = () => page.evaluate(() => navigator.audioSession.type);
		// "ambient", never "playback": playback pauses the player's audiobook or music
		check("sound mixes with other audio (the ambient session, not playback)",
			await sessionType() === "ambient", await sessionType());
		check("the mute toggle starts unmuted", await mute.getAttribute("aria-pressed") === "false");
		await mute.click();
		await page.locator(`.bx-tile[data-tile="${detour[1]}"]`).click();
		check("muted, a press makes no sound", await oscs() === sounded && await count(page) === 2,
			`${await oscs()} vs ${sounded}`);
		await page.reload({ waitUntil: "networkidle" });
		await page.waitForSelector(".bx-tile", { timeout: 10_000 }).catch(() => {});
		check("mute survives a reload", await mute.getAttribute("aria-pressed") === "true");
		// a box is never saved mid-solve: two presses in, a reload starts it again
		check("a reload starts the box again, and nothing in progress is stored",
			await count(page) === 0
			&& await page.evaluate(() => !Object.keys(localStorage).some((k) => k.startsWith("boxpuzzles.progress"))));
		await mute.click();
		check("and unmutes again", await mute.getAttribute("aria-pressed") === "false");
		await page.locator(`.bx-tile[data-tile="${detour[0]}"]`).click();
		await page.locator(`.bx-cbtn[data-button="${wrongButton}"]`).click();
		check("a wrong corner button resets the box and the count",
			await count(page) === 0 && await page.locator(".bx-box.bx-shake").count() === 1);
		check("there are no Undo or Reset buttons", await page.locator(".bx-stage .btn", { hasText: /Undo|Reset/ }).count() === 0);

		// AUTO-LIGHT: a button is lit exactly while its corner matches — checked against
		// engine.js at the start and after EVERY press of the line — and the fourth match
		// opens the box by itself. A tap on a lit button does nothing; a tile pressed in
		// the beat before the box opens is ignored.
		const litNow = () => page.locator(".bx-cbtn").evaluateAll((els) => els.map((el) => el.classList.contains("lit")));
		const shouldLight = (tiles) => E.CORNERS.map((c, k) => tiles[c] === box1.target[k]);
		let board = box1.tiles.slice(), litBad = [];
		const atStart = await litNow();
		if (JSON.stringify(atStart) !== JSON.stringify(shouldLight(board))) litBad.push({ step: 0, got: atStart });
		// one press in, tap a LIT button: nothing happens (count and board stay)
		await page.locator(`.bx-tile[data-tile="${detour[0]}"]`).click();
		const oneIn = E.press(box1.tiles, detour[0]);
		const litK = shouldLight(oneIn).findIndex(Boolean), unlitK = shouldLight(oneIn).findIndex((on) => !on);
		if (litK >= 0) await page.locator(`.bx-cbtn[data-button="${litK}"]`).click();
		check("a lit button does nothing when tapped",
			litK >= 0 && await count(page) === 1 && (await page.locator(".bx-tile").evaluateAll((els) => els.map((el) => el.dataset.color))).join("") === oneIn.join(""),
			JSON.stringify({ litK, count: await count(page) }));
		// …and an UNLIT one resets the box and its count, back to the first board
		await page.locator(`.bx-cbtn[data-button="${unlitK}"]`).click();
		check("an unlit button resets", unlitK >= 0 && await count(page) === 0);
		for (const [n, i] of line.slice(0, -1).entries()) {
			await page.locator(`.bx-tile[data-tile="${i}"]`).click();
			board = E.press(board, i);
			const got = await litNow();
			if (JSON.stringify(got) !== JSON.stringify(shouldLight(board))) litBad.push({ step: n + 1, got, want: shouldLight(board) });
		}
		await page.locator(`.bx-tile[data-tile="${line.at(-1)}"]`).click();
		await page.locator(`.bx-tile[data-tile="${line[0]}"]`).click({ timeout: 2000 }).catch(() => {});
		const opened = await page.waitForSelector(".bx-result", { timeout: 10_000 }).then(() => true, () => false);
		check("each button is lit exactly while its corner matches, at every press of the line",
			litBad.length === 0 && line.length >= 2, JSON.stringify(litBad));
		check("the fourth match opens the box by itself, all four lit",
			opened && await page.locator(".bx-cbtn.lit").count() === 4);
		check("a tile pressed in the beat before it opens is ignored", await count(page) === line.length, String(await count(page)));
		check("the shortest line opens the box, and the count becomes the result",
			opened && await count(page) === line.length && await page.locator(".bx-result .btn", { hasText: "Next box" }).count() === 1);
		check("the box screen carries no prose, opened or not", (await prose()).length === 0, JSON.stringify(await prose()));
		check("opening the box opens the leaderboard",
			await page.locator(".bx-board-hd").getAttribute("aria-expanded") === "true"
			&& await page.locator(".bx-rows, .bx-empty").count() === 1);
		await page.locator(".bx-header .btn", { hasText: "Back" }).click();
		check("Back returns to the picker, which marks the box opened",
			new URL(page.url()).pathname === "/boxpuzzles"
			&& await page.locator('.bx-pick.solved[data-box="1"]').count() === 1, page.url());
		await page.locator(".bx-header .btn", { hasText: "Back" }).click();
		check("Back again returns to the menu", await page.waitForSelector(".home-game-card", { timeout: 5000 }).then(() => true, () => false));
		check("no page errors (guest)", errors.length === 0, errors.join(" | "));
		await ctx.close();
	}

	// 3 — a registered player, against the real server
	const name = `bx${Date.now().toString(36)}`.slice(0, 16);
	const reg = await fetch(`http://localhost:${API_PORT}/auth/register`, { method: "POST",
		headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, password: "boxes" }) })
		.then((r) => r.json()).catch((e) => ({ ok: false, message: String(e) }));
	check("a fresh account registers", reg.ok && !!reg.session_token, JSON.stringify(reg));
	if (!reg.ok) return;
	const user = { ...reg.user, session_token: reg.session_token };
	{
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
		await ctx.addInitScript((u) => localStorage.setItem("spender_user", JSON.stringify(u)), user);
		const page = await ctx.newPage();
		const errors = [];
		page.on("pageerror", (e) => errors.push(String(e)));
		const posts = [];
		page.on("response", async (r) => {
			if (r.url().endsWith("/boxpuzzles/solve")) posts.push({ status: r.status(), body: await r.json().catch(() => null) });
		});
		await page.goto(`http://localhost:${PORT}/boxpuzzles/1`, { waitUntil: "networkidle" });
		await page.waitForSelector(".bx-tile", { timeout: 25_000 }).catch(() => {});
		check("a deep link opens box 1 for a signed-in player", await page.locator(".bx-tile").count() === 9);

		await play(page, [...detour, ...line]);
		await page.waitForSelector(".bx-result", { timeout: 5000 }).catch(() => {});
		// wait for the solve's RESPONSE, not for a word on the page (there is none)
		for (let t = 0; t < 150 && posts.length < 1; t++) await page.waitForTimeout(100);
		await page.waitForSelector(".bx-row.me", { timeout: 5000 }).catch(() => {});
		check("a longer solve is accepted by the server and is not blue",
			posts[0]?.status === 200 && posts[0].body?.optimal === false
			&& await page.locator(".bx-result.optimal").count() === 0
			&& await page.locator(".bx-row.me:not(.optimal)").count() === 1, JSON.stringify(posts[0]));

		await page.locator(".bx-result .btn", { hasText: "Play again" }).click();
		await play(page, line);
		await page.waitForSelector(".bx-result.optimal", { timeout: 15_000 }).catch(() => {});
		const blue = await page.locator(".bx-row.me.optimal .bx-row-name").evaluate((el) => getComputedStyle(el).color).catch(() => "");
		check("the shortest solve is replayed by the server and turns your row blue",
			posts[1]?.status === 200 && posts[1].body?.optimal === true && posts[1].body?.best === line.length
			&& await page.locator(".bx-result.optimal").count() === 1 && /^rgb\(91, 140, 255/.test(blue),
			`${JSON.stringify(posts[1])} colour ${blue}`);

		// A solve answered AFTER Play again belongs to the box that is gone: hold the
		// answer, start the box over and press one tile, then let it land. It used to
		// re-open the half-played board as solved (and Retry posted its presses).
		let release;
		const held = new Promise((ok) => { release = ok; });
		await page.route("**/boxpuzzles/solve", async (route) => { await held; await route.continue(); });
		await page.locator(".bx-result .btn", { hasText: "Play again" }).click();
		await play(page, line);
		await page.locator(".bx-result .btn", { hasText: "Play again" }).click();
		await page.locator(`.bx-tile[data-tile="${detour[0]}"]`).click();
		release();
		for (let t = 0; t < 150 && posts.length < 3; t++) await page.waitForTimeout(100);
		await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
		check("a solve answered after Play again leaves the new board in play",
			posts.length === 3 && await page.locator(".bx-box.open").count() === 0
			&& await page.locator(".bx-result").count() === 0 && await count(page) === 1,
			`posts ${posts.length}, open ${await page.locator(".bx-box.open").count()}, count ${await count(page)}`);
		await page.unroute("**/boxpuzzles/solve");
		await page.locator(".bx-header .btn", { hasText: "Back" }).click();
		check("the picker marks the box blue for its owner",
			await page.waitForSelector('.bx-pick.optimal[data-box="1"]', { timeout: 5000 }).then(() => true, () => false));
		check("no page errors (signed in)", errors.length === 0, errors.join(" | "));
		await ctx.close();
	}
	{
		// someone else reads the same board: the row is there, the blue is not
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
		await ctx.addInitScript(() => localStorage.setItem("spender_user",
			JSON.stringify({ id: "screens-box-viewer", name: "Viewer", guest: true })));
		const page = await ctx.newPage();
		await page.goto(`http://localhost:${PORT}/boxpuzzles/1`, { waitUntil: "networkidle" });
		await page.waitForSelector(".bx-board-hd", { timeout: 25_000 }).catch(() => {});
		check("a viewer's leaderboard starts closed", await page.locator(".bx-row").count() === 0);
		await page.locator(".bx-board-hd").click();
		await page.waitForSelector(".bx-row", { timeout: 10_000 }).catch(() => {});
		const rows = await page.locator(".bx-row").allTextContents();
		check("another viewer sees the row but not that it is optimal",
			rows.some((r) => r.includes(name)) && await page.locator(".bx-row.optimal").count() === 0
			&& !/fewest/i.test(await page.locator(".bx-board").innerText()), JSON.stringify(rows));
		await ctx.close();
	}
	{
		// A PHONE HELD SIDEWAYS keeps the portrait page, turned back to the device:
		// the root is counter-rotated and sized to the portrait box, every tile is on
		// screen, and a tap still lands on the tile under it.
		const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
		await ctx.addInitScript(() => localStorage.setItem("spender_user",
			JSON.stringify({ id: "screens-box-sideways", name: "Sideways", guest: true })));
		const page = await ctx.newPage();
		const errors = [];
		page.on("pageerror", (e) => errors.push(String(e)));
		await page.goto(`http://localhost:${PORT}/boxpuzzles/1`, { waitUntil: "networkidle" });
		await page.waitForSelector(".bx-tile", { timeout: 25_000 }).catch(() => {});
		const g = await page.evaluate(() => {
			const root = document.querySelector(".bx");
			const tiles = [...document.querySelectorAll(".bx-tile")].map((t) => t.getBoundingClientRect());
			return { rot: root.classList.contains("bx-rot"), transform: getComputedStyle(root).transform,
				w: root.offsetWidth, h: root.offsetHeight, iw: innerWidth, ih: innerHeight,
				tiles: tiles.length, inside: tiles.every((r) => r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight) };
		});
		check("sideways, the page is turned back to portrait",
			g.rot && /^matrix\((-?0(\.0+)?|[-0-9.e]+), -?1, -?1,/.test(g.transform) && g.w === g.ih && g.h === g.iw,
			JSON.stringify(g));
		check("sideways, every tile is on screen", g.tiles === 9 && g.inside, JSON.stringify(g));
		await page.locator('.bx-tile[data-tile="0"]').tap();
		check("sideways, a tap lands on its tile", await page.locator("[data-moves]").textContent() === "1");
		check("no page errors (sideways)", errors.length === 0, errors.join(" | "));
		await ctx.close();
	}
	{
		// PRACTICE: a random box made in the page (boxpuzzles/practice.js, in a worker)
		// without the excluded colours. Numbered-box rules, nothing posted, no blue, and
		// a filter nothing can pass says so instead of spinning.
		const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
		await ctx.addInitScript(() => localStorage.setItem("spender_user",
			JSON.stringify({ id: "screens-box-practice", name: "Practiser", guest: true })));
		const page = await ctx.newPage();
		const errors = [], posts = [];
		page.on("pageerror", (e) => errors.push(String(e)));
		page.on("request", (r) => { if (r.method() === "POST" && r.url().includes("/boxpuzzles/")) posts.push(r.url()); });
		await page.goto(`http://localhost:${PORT}/boxpuzzles`, { waitUntil: "networkidle" });
		await page.waitForSelector(".bx-practice-tile", { timeout: 25_000 }).catch(() => {});
		await page.locator(".bx-practice-tile").click().catch(() => {});
		const ready = () => page.waitForSelector(".bx-box[data-box=practice]:not(.blank)", { timeout: 15_000 }).catch(() => {});
		await ready();
		check("the picker's Practice tile opens /boxpuzzles/practice on a box",
			new URL(page.url()).pathname === "/boxpuzzles/practice"
			&& await page.locator(".bx-box:not(.blank) .bx-tile:not([disabled])").count() === 9, page.url());
		check("the filter offers all ten colors", await page.locator(".bx-sw").count() === 10);
		const NAMES = { gray: "GY", white: "WH", violet: "PU", yellow: "YE", green: "GN", pink: "PI", black: "BK", red: "RD", orange: "OR", blue: "BU" };
		const readBox = async () => ({
			tiles: await page.locator(".bx-tile").evaluateAll((els) => els.map((el) => el.dataset.color)),
			target: (await page.locator(".bx-cbtn").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label"))))
				.map((l) => NAMES[l.split(", ")[1]]),
		});
		const exclude = ["GY", "WH", "BK"];
		for (const c of exclude) await page.locator(`.bx-sw[data-color="${c}"]`).click();
		await page.waitForSelector(".bx-box.blank", { timeout: 2000 }).catch(() => {});
		await ready();
		const p = await readBox();
		check("excluding gray, white and black makes a box with none of them, buttons included",
			p.tiles.length === 9 && p.target.length === 4 && p.target.every(Boolean)
			&& ![...p.tiles, ...p.target].some((c) => exclude.includes(c))
			&& await page.locator(".bx-sw.out").count() === 3, JSON.stringify(p));
		const pline = shortest(p);
		check("the practice box can be solved, in at least 8 presses", !!pline && pline.length >= 8, JSON.stringify(pline));
		if (pline) {
			// a press and an unlit button: back to the first board, the count cleared
			await page.locator(`.bx-tile[data-tile="${pline[0]}"]`).click();
			const after = E.press(p.tiles, pline[0]);
			const wrong = E.CORNERS.findIndex((c, k) => after[c] !== p.target[k]);
			await page.locator(`.bx-cbtn[data-button="${wrong}"]`).click();
			check("an unlit button resets practice and clears the count",
				wrong >= 0 && await count(page) === 0
				&& JSON.stringify((await readBox()).tiles) === JSON.stringify(p.tiles), String(wrong));
			await play(page, pline);
			const res = await page.evaluate(() => ({ open: !!document.querySelector(".bx-box.open"),
				optimal: !!document.querySelector(".bx-controls.optimal, .bx-optimal"),
				actions: [...document.querySelectorAll(".bx-result-actions button")].map((b) => b.textContent) }));
			check("practice solves, with no blue and Play again + New box",
				res.open && !res.optimal && await count(page) === pline.length
				&& JSON.stringify(res.actions) === JSON.stringify(["Play again", "New box"]), JSON.stringify(res));
		}
		check("practice carries no prose", (await page.locator(".bx p").count()) === 0);
		// leave only red: no target can pass every filter, so the page says so
		for (const c of ["PU", "YE", "GN", "PI", "OR", "BU"]) await page.locator(`.bx-sw[data-color="${c}"]`).click();
		await page.waitForSelector(".bx-none", { timeout: 15_000 }).catch(() => {});
		const none = await page.locator(".bx-none").textContent().catch(() => "");
		check("a filter no box can pass says to change it",
			/change the filter/i.test(none) && await page.locator(".bx-box.blank").count() === 1, JSON.stringify(none));
		check("practice posts nothing", posts.length === 0, posts.join(" "));
		check("no page errors (practice)", errors.length === 0, errors.join(" | "));
		await ctx.close();
	}
}

// THE DAILY BOX: one attempt, saved as it is played, and a reset does not clear the
// count. Today's box comes from the real backend (generated on the first request,
// reproducibly under GAMES_DEAL_SEED); the harness solves it itself with the same
// engine.js. Yesterday's view is driven against a STUBBED day, because the gate's
// fresh database has no yesterday.
export async function boxDaily(log) {
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(`boxdaily: ${name}`); log(`  FAIL ${name}  ${detail}`); }
	};
	const root = path.resolve(webappDir, "..");
	const E = await import(new URL(`file:///${path.join(root, "boxpuzzles", "engine.js").replace(/\\/g, "/")}`).href);
	const bank = JSON.parse(readFileSync(path.join(root, "boxpuzzles", "puzzles.json"), "utf8"));
	const shortest = (tiles, target) => {
		const prev = new Map([[tiles.join(""), null]]);
		let frontier = [tiles];
		while (frontier.length) {
			const next = [];
			for (const t of frontier) for (let i = 0; i < 9; i++) {
				const u = E.press(t, i), k = u.join("");
				if (prev.has(k)) continue;
				prev.set(k, [t.join(""), i]);
				if (E.cornersMatch(u, target)) {
					const line = [];
					for (let c = k; prev.get(c); c = prev.get(c)[0]) line.unshift(prev.get(c)[1]);
					return line;
				}
				next.push(u);
			}
			frontier = next;
		}
		return null;
	};
	const daily = await fetch(`http://localhost:${API_PORT}/boxpuzzles/daily`).then((r) => r.json()).catch((e) => ({ error: String(e) }));
	const line = daily.tiles ? shortest(daily.tiles, daily.target) : null;
	check("the server hands out a daily box with no answer attached, 8-15 presses deep",
		!!line && line.length >= 8 && line.length <= 15 && !("minimum" in daily) && !("solution" in daily),
		JSON.stringify({ daily, line }));
	if (!line) return;
	const peek = await fetch(`http://localhost:${API_PORT}/boxpuzzles/daily/${daily.day}/board`).then((r) => r.status, () => 0);
	check("the server will not show today's scores to someone who has not opened the box", peek === 403, String(peek));
	// one press, then a corner that does not match afterwards: the reset
	const afterOne = E.press(daily.tiles, line[0]);
	const wrong = E.CORNERS.findIndex((c, k) => afterOne[c] !== daily.target[k]);
	// Tiles only: once the corners match, the box lights its own buttons and opens
	// (auto-open). Wait for the OPEN BOX, never a duration.
	const play = async (page, moves) => {
		for (const i of moves) await page.locator(`.bx-tile[data-tile="${i}"]`).click();
		await page.waitForSelector(".bx-box.open", { timeout: 10_000 }).catch(() => {});
	};
	const count = (page) => page.locator("[data-moves]").textContent().then(Number, () => NaN);
	const prose = (page) => page.locator(".bx p").allTextContents();
	const tilesNow = (page) => page.locator(".bx-tile").evaluateAll((els) => els.map((el) => el.dataset.color));
	// The tabs' labels on one line, with CLEARANCE (CI's fallback font runs ~27% wider
	// than a dev box's, so "it fits" is not enough): the narrowest room left beside a label.
	const tabRoom = (page) => page.locator(".bx-tab").evaluateAll((els) => els.map((el) => {
		const cs = getComputedStyle(el), r = document.createRange();
		r.selectNodeContents(el);
		const inner = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
		return Math.round((inner - r.getBoundingClientRect().width) * 10) / 10;
	}));
	const tabsFit = async (page) => { const room = await tabRoom(page); return room.length === 2 && Math.min(...room) >= 12 ? true : room; };

	// 1 — a guest, on a phone: one attempt, kept on this device
	{
		const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
		await ctx.addInitScript(() => localStorage.setItem("spender_user",
			JSON.stringify({ id: "screens-daily-guest", name: "Daily", guest: true })));
		const page = await ctx.newPage();
		const errors = [];
		page.on("pageerror", (e) => errors.push(String(e)));
		const boards = [];
		page.on("response", (r) => { if (/\/boxpuzzles\/daily\/[0-9-]+\/board/.test(r.url())) boards.push(r.status()); });
		await page.goto(`http://localhost:${PORT}/boxpuzzles`, { waitUntil: "networkidle" });
		await page.waitForSelector(".bx-daily-tile", { timeout: 25_000 }).catch(() => {});
		await page.locator(".bx-daily-tile").click().catch(() => {});
		await page.waitForSelector('.bx-box[data-box="daily"] .bx-tile', { timeout: 25_000 }).catch(() => {});
		check("the picker's Daily tile opens /boxpuzzles/daily on today's box",
			new URL(page.url()).pathname === "/boxpuzzles/daily"
			&& (await tilesNow(page)).join("") === daily.tiles.join(""), page.url());
		check("today's leaderboard cannot be opened before the box is",
			await page.locator(".bx-board.locked .bx-board-hd[disabled]").count() === 1
			&& await page.locator(".bx-rows, .bx-empty").count() === 0);
		const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
		check("the daily does not scroll sideways at 390px", wide <= 0, `${wide}px over`);

		await page.locator(`.bx-tile[data-tile="${line[0]}"]`).click();
		await page.locator(`.bx-cbtn[data-button="${wrong}"]`).click();
		check("a wrong corner resets the board but NOT the count",
			await count(page) === 1 && (await tilesNow(page)).join("") === daily.tiles.join("")
			&& await page.locator(".bx-box.bx-shake").count() === 1, `${await count(page)} ${await tilesNow(page)}`);
		await page.reload({ waitUntil: "networkidle" });
		await page.waitForSelector('.bx-box[data-box="daily"] .bx-tile', { timeout: 25_000 }).catch(() => {});
		check("the attempt survives a reload", await count(page) === 1);
		check("nothing asked the server for today's board before the box was open", boards.length === 0, String(boards));

		await play(page, line);
		await page.waitForSelector(".bx-result", { timeout: 5000 }).catch(() => {});
		check("opening the box ends the attempt at every press it took, the reset's included",
			await count(page) === line.length + 1 && await page.locator(".bx-result .bx-next").count() === 1,
			`${await count(page)} vs ${line.length + 1}`);
		// a guest's solve is not on the server: the page proves it with the line, and
		// the server hands over the board. Read the STATUS — a refused board and an
		// empty one both draw the same dash.
		for (let t = 0; t < 100 && !boards.length; t++) await page.waitForTimeout(100);
		check("opening it unlocks and opens the leaderboard, which the server now serves",
			await page.locator(".bx-board.locked").count() === 0
			&& await page.locator(".bx-board-hd").getAttribute("aria-expanded") === "true"
			&& boards.length === 1 && boards[0] === 200, String(boards));
		check("the daily carries no prose", (await prose(page)).length === 0, JSON.stringify(await prose(page)));
		await page.reload({ waitUntil: "networkidle" });
		await page.waitForSelector(".bx-result", { timeout: 25_000 }).catch(() => {});
		check("one attempt: a reload shows the opened box, not a fresh one",
			await count(page) === line.length + 1 && await page.locator(".bx-box.open").count() === 1
			&& await page.locator(".bx-tile:not([disabled])").count() === 0);
		// Play again: a retry under the numbered boxes' rules, kept on this device only
		const retries = [];
		page.on("request", (r) => { if (r.url().endsWith("/boxpuzzles/daily/retry")) retries.push(r.url()); });
		await page.locator(".bx-again").click();
		check("Play again starts a fresh box at zero",
			await count(page) === 0 && (await tilesNow(page)).join("") === daily.tiles.join("")
			&& await page.locator(".bx-tile:not([disabled])").count() === 9
			&& await page.locator('.bx-controls[data-shot="best"]').count() === 1, String(await count(page)));
		await page.locator(`.bx-tile[data-tile="${line[0]}"]`).click();
		await page.locator(`.bx-cbtn[data-button="${wrong}"]`).click();
		check("a wrong corner in a retry clears its count, as on a numbered box", await count(page) === 0);
		await play(page, line);
		await page.waitForSelector('.bx-result[data-shot="best"]', { timeout: 5000 }).catch(() => {});
		check("a retry scores only the presses since its last reset, and a guest's posts nowhere",
			await count(page) === line.length && await page.locator(".bx-again").count() === 1 && retries.length === 0,
			`${await count(page)} vs ${line.length}; ${retries}`);
		check("the daily's leaderboard has First Attempt and Best Attempt tabs",
			(await page.locator(".bx-tab").allTextContents()).join("|") === "First Attempt|Best Attempt");
		const fit390 = await tabsFit(page);
		check("at 390px both tab labels fit on one line with room to spare", fit390 === true, JSON.stringify(fit390));
		await page.locator(".bx-header .btn", { hasText: "Back" }).click();
		await page.waitForSelector(".bx-daily-tile", { timeout: 5000 }).catch(() => {});
		check("the picker's Daily tile carries the result",
			await page.locator(".bx-daily-tile.solved .bx-pick-state").textContent().catch(() => "") === `✓ ${line.length + 1}`);
		check("no page errors (daily guest)", errors.length === 0, errors.join(" | "));
		await ctx.close();
	}

	// 2 — a registered player: the attempt lives on the SERVER, so a different
	// browser (fresh storage) picks it up where it was left
	const name = `dy${Date.now().toString(36)}`.slice(0, 16);
	const reg = await fetch(`http://localhost:${API_PORT}/auth/register`, { method: "POST",
		headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, password: "boxes" }) })
		.then((r) => r.json()).catch((e) => ({ ok: false, message: String(e) }));
	check("a fresh account registers", reg.ok && !!reg.session_token, JSON.stringify(reg));
	if (!reg.ok) return;
	const user = { ...reg.user, session_token: reg.session_token };
	const signedIn = async () => {
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
		await ctx.addInitScript((u) => localStorage.setItem("spender_user", JSON.stringify(u)), user);
		const page = await ctx.newPage();
		const errors = [];
		page.on("pageerror", (e) => errors.push(String(e)));
		const saves = [];
		page.on("response", async (r) => {
			if (r.url().endsWith("/boxpuzzles/daily/attempt")) saves.push({ status: r.status(), body: await r.json().catch(() => null) });
		});
		await page.goto(`http://localhost:${PORT}/boxpuzzles/daily`, { waitUntil: "networkidle" });
		await page.waitForSelector('.bx-box[data-box="daily"] .bx-tile', { timeout: 25_000 }).catch(() => {});
		return { ctx, page, errors, saves };
	};
	{
		const { ctx, page, errors, saves } = await signedIn();
		await page.locator(`.bx-tile[data-tile="${line[0]}"]`).click();
		await page.locator(`.bx-cbtn[data-button="${wrong}"]`).click();
		// wait for the save to LAND (it is debounced), not for a word on the page
		for (let t = 0; t < 100 && !saves.some((s) => s.status === 200); t++) await page.waitForTimeout(100);
		await page.waitForTimeout(600);
		check("presses are saved to the server as they are played",
			saves.length >= 1 && saves.every((s) => s.status === 200), JSON.stringify(saves));
		check("no page errors (daily, first browser)", errors.length === 0, errors.join(" | "));
		await ctx.close();
	}
	{
		const { ctx, page, errors, saves } = await signedIn();
		check("another browser resumes the attempt from the server", await count(page) === 1, String(await count(page)));
		await play(page, line);
		for (let t = 0; t < 150 && !saves.some((s) => s.body?.solved); t++) await page.waitForTimeout(100);
		await page.waitForSelector(".bx-row.me", { timeout: 5000 }).catch(() => {});
		const done = saves.find((s) => s.body?.solved);
		check("the server replays the opening and scores every press since the start",
			done?.status === 200 && done.body.moves === line.length + 1 && done.body.optimal === false
			&& await page.locator(".bx-row.me:not(.optimal)").count() === 1, JSON.stringify(saves));
		const again = await fetch(`http://localhost:${API_PORT}/boxpuzzles/daily/attempt`, { method: "POST",
			headers: { "Content-Type": "application/json", Authorization: `Bearer ${user.session_token}` },
			body: JSON.stringify({ day: daily.day, segments: [line], open: true }) }).then((r) => r.status);
		check("one attempt: a second, better solve is refused", again === 409, String(again));
		// ...but a retry is welcome, and goes on Best Attempt
		const retried = page.waitForResponse((r) => r.url().endsWith("/boxpuzzles/daily/retry"), { timeout: 10_000 }).catch(() => null);
		await page.locator(".bx-again").click();
		await play(page, line);
		const rr = await retried;
		const rbody = rr ? await rr.json().catch(() => null) : null;
		await page.waitForSelector('.bx-tab[data-board="best"][aria-selected="true"]', { timeout: 5000 }).catch(() => {});
		check("a retry posts to Best Attempt, which opens on your row in blue, First Attempt untouched",
			rr?.status() === 200 && rbody?.best === line.length && rbody?.optimal === true
			&& rbody.leaderboard?.you?.moves === line.length + 1
			&& await page.locator(".bx-row.me.optimal").count() === 1
			&& await page.locator('.bx-result.optimal[data-shot="best"]').count() === 1, JSON.stringify(rbody));
		await page.locator('.bx-tab[data-board="first"]').click();
		const fitSide = await tabsFit(page);
		check("in the 300px desktop sidebar both tab labels fit with room to spare", fitSide === true, JSON.stringify(fitSide));
		check("the First Attempt tab still shows the attempt",
			await page.locator(".bx-row.me .bx-row-moves").textContent().catch(() => "") === String(line.length + 1));
		check("no page errors (daily, second browser)", errors.length === 0, errors.join(" | "));
		await ctx.close();
	}

	// 3 — the past week, view only, against two stubbed days: box 1 of the bank and its line,
	// then box 2 the day before (only its first board is checked)
	{
		const box1 = bank[0], line1 = shortest(box1.tiles, box1.target);
		const yday = "2026-01-02", older = "2026-01-01", box2 = bank[1];
		const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
		await ctx.addInitScript(() => localStorage.setItem("spender_user",
			JSON.stringify({ id: "screens-daily-yesterday", name: "Yday", guest: true })));
		const page = await ctx.newPage();
		const errors = [];
		page.on("pageerror", (e) => errors.push(String(e)));
		await page.route(`http://localhost:${API_PORT}/boxpuzzles/daily`, async (route) => {
			const r = await route.fetch();
			await route.fulfill({ response: r, json: { ...(await r.json()), yesterday: yday, past: [yday, older] } });
		});
		await page.route(`http://localhost:${API_PORT}/boxpuzzles/daily/${yday}/board`, (route) => route.fulfill({ json: {
			day: yday, tiles: box1.tiles, target: box1.target, minimum: line1.length, solution: line1, total: 2, you: null,
			entries: [{ rank: 1, name: "Ann", moves: line1.length, optimal: true }, { rank: 2, name: "Bo", moves: line1.length + 3, optimal: false }],
			best: { total: 3, you: null, entries: [{ rank: 1, name: "Ann", moves: line1.length, optimal: true },
				{ rank: 2, name: "Bo", moves: line1.length, optimal: true }, { rank: 3, name: "Cy", moves: line1.length + 1, optimal: false }] } } }));
		await page.route(`http://localhost:${API_PORT}/boxpuzzles/daily/${older}/board`, (route) => route.fulfill({ json: {
			day: older, tiles: box2.tiles, target: box2.target, minimum: 1, solution: [], total: 0, you: null, entries: [],
			best: { total: 0, you: null, entries: [] } } }));
		await page.goto(`http://localhost:${PORT}/boxpuzzles/daily`, { waitUntil: "networkidle" });
		await page.waitForSelector('.bx-box[data-box="daily"]', { timeout: 25_000 }).catch(() => {});
		await page.locator(".bx-nav .bx-arrow").first().click().catch(() => {});
		await page.waitForSelector('.bx-box[data-box="past"]', { timeout: 10_000 }).catch(() => {});
		check("‹ shows yesterday: its first board, its minimum in blue, no tile to press",
			(await tilesNow(page)).join("") === box1.tiles.join("") && await count(page) === line1.length
			&& await page.locator(".bx-result.optimal").count() === 1
			&& await page.locator(".bx-tile:not([disabled])").count() === 0, `${await tilesNow(page)} ${await count(page)}`);
		check("yesterday's leaderboard is open, with the minimum's rows in blue",
			await page.locator(".bx-row").count() === 2 && await page.locator(".bx-row.optimal").count() === 1);
		await page.locator('.bx-tab[data-board="best"]').click();
		check("yesterday's Best Attempt tab shows the retries' board",
			await page.locator(".bx-row").count() === 3 && await page.locator(".bx-row.optimal").count() === 2);
		await page.locator(".bx-replay").click();
		await page.waitForSelector('.bx-box[data-box="past"].open', { timeout: 10_000 }).catch(() => {});
		check("▶ plays a shortest line out on the board until it opens",
			E.cornersMatch(await tilesNow(page), box1.target) && await page.locator(".bx-cbtn.lit").count() === 4,
			JSON.stringify(await tilesNow(page)));
		check("yesterday carries no prose", (await prose(page)).length === 0, JSON.stringify(await prose(page)));

		// PLAY IT FOR FUN: yesterday's box under the numbered boxes' rules, posting nothing
		const posts = [];
		page.on("request", (r) => { if (r.method() === "POST" && r.url().includes("/boxpuzzles/")) posts.push(r.url()); });
		await page.locator(".bx-play-old").click();
		await page.waitForSelector('.bx-controls[data-mode="play"]', { timeout: 5000 }).catch(() => {});
		check("Play turns yesterday's box playable from its first board",
			(await tilesNow(page)).join("") === box1.tiles.join("") && await count(page) === 0
			&& await page.locator('.bx-box[data-box="past"] .bx-tile:not([disabled])').count() === 9);
		const afterOne = E.press(box1.tiles, line1[0]);
		const wrongK = E.CORNERS.findIndex((c, k) => afterOne[c] !== box1.target[k]);
		await page.locator(`.bx-tile[data-tile="${line1[0]}"]`).click();
		await page.locator(`.bx-cbtn[data-button="${wrongK}"]`).click();
		check("a reset clears the count, as on the numbered boxes", await count(page) === 0 && wrongK >= 0);
		await play(page, line1);
		await page.waitForSelector('.bx-controls[data-mode="play"].bx-result', { timeout: 5000 }).catch(() => {});
		check("the shortest line opens it, drawn blue for the minimum",
			await count(page) === line1.length && await page.locator('.bx-controls[data-mode="play"].optimal').count() === 1
			&& await page.locator(".bx-box.open").count() === 1);
		await page.waitForTimeout(300);
		check("playing yesterday posts nothing to the server", posts.length === 0, JSON.stringify(posts));
		await page.locator(".bx-again").click();
		check("Play again starts it over",
			await count(page) === 0 && (await tilesNow(page)).join("") === box1.tiles.join("")
			&& await page.locator(".bx-box.open").count() === 0);
		await page.locator(".bx-nav .bx-arrow").first().click();
		await page.waitForFunction((t) => [...document.querySelectorAll(".bx-tile")].map((e) => e.dataset.color).join("") === t,
			box2.tiles.join(""), { timeout: 10_000 }).catch(() => {});
		check("‹ again walks back to the day before, the last stored day, so ‹ stops there",
			(await tilesNow(page)).join("") === box2.tiles.join("")
			&& await page.locator(".bx-nav .bx-arrow").first().isDisabled(), `${await tilesNow(page)}`);
		await page.locator(".bx-nav .bx-arrow").last().click();
		await page.waitForFunction((t) => [...document.querySelectorAll(".bx-tile")].map((e) => e.dataset.color).join("") === t,
			box1.tiles.join(""), { timeout: 10_000 }).catch(() => {});
		check("› walks forward a day", (await tilesNow(page)).join("") === box1.tiles.join(""), `${await tilesNow(page)}`);
		await page.locator(".bx-nav .bx-arrow").last().click();
		check("› returns to today's box",
			await page.waitForSelector('.bx-box[data-box="daily"]', { timeout: 10_000 }).then(() => true, () => false));
		check("no page errors (yesterday)", errors.length === 0, errors.join(" | "));
		await ctx.close();
	}
}
