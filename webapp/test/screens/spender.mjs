import { spawnSync } from "node:child_process";
import path from "node:path";
import { PORT, sleep, browser, shell, PYTHON, repoRoot, freshDb } from "./harness.mjs";

// ── Play a turn ───────────────────────────────────────────────────────────
// The only end-to-end exercise of the stack that actually matters: create a
// vs-AI game, take gems, and watch the board change. Everything above proves
// screens MOUNT. This proves the WebSocket handshake, the room server, the
// engine's apply_move, the per-recipient broadcast and the AI scheduler all
// still work together — none of which any other test touches from the client.
//
// It is also the coverage the shell/game split needs: `screen` currently
// conflates the site-level mode with Spender's own browser/waiting/game, and
// separating them is exactly the kind of change that renders fine and plays
// wrong.
export async function spenderPlayTurn(log) {
	const ctx = await browser.newContext();
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "play-harness", name: "Player", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};
	const has = async (sel, ms = 25_000) => {
		await page.waitForSelector(sel, { timeout: ms }).catch(() => {});
		return (await page.locator(sel).count().catch(() => 0)) > 0;
	};

	await page.goto(`http://localhost:${PORT}/spender`, { waitUntil: "networkidle" });
	check("Spender lobby reachable by URL", await has(".lby-create-row"));

	// New Game -> the modal defaults to a vs-AI opponent, so accept and create.
	await page.locator(".lby-cta").click({ timeout: 15_000 }).catch(() => {});
	check("the create-game modal opens", await has(".cm-panel"));
	// The create modal shares RulesModal's focus handling (useModalFocus): it is a
	// labelled dialog, focus moves in, Tab cannot leave it for the lobby behind the
	// backdrop, and Escape hands focus back to the button that opened it.
	const cmDialog = await page.evaluate(() => {
		const p = document.querySelector(".cm-panel");
		const label = document.getElementById(p?.getAttribute("aria-labelledby") || "-");
		return { role: p?.getAttribute("role"), label: label?.textContent || "", inside: !!p?.contains(document.activeElement) };
	});
	check("the create modal is a labelled dialog that takes focus",
		cmDialog.role === "dialog" && cmDialog.label.length > 0 && cmDialog.inside, JSON.stringify(cmDialog));
	const cmControls = await page.evaluate(() => {
		const items = [...document.querySelectorAll(".cm-panel button:not([disabled]), .cm-panel input:not([disabled]), .cm-panel select:not([disabled])")]
			.filter((el) => el.getClientRects().length);
		items[items.length - 1]?.focus();
		return items.length;
	});
	await page.keyboard.press("Tab");
	const cmWrapped = await page.evaluate(() => !!document.querySelector(".cm-panel")?.contains(document.activeElement));
	check("Tab past the create modal's last control stays inside it", cmControls > 1 && cmWrapped, `${cmControls} controls`);
	await page.keyboard.press("Escape");
	await page.waitForFunction(() => !document.querySelector(".cm-panel"), null, { timeout: 5_000 }).catch(() => {});
	const cmClosed = await page.evaluate(() => ({
		open: !!document.querySelector(".cm-panel"),
		onCta: !!document.activeElement?.classList.contains("lby-cta"),
	}));
	check("Escape closes the create modal and returns focus to its button", !cmClosed.open && cmClosed.onCta, JSON.stringify(cmClosed));
	await page.locator(".lby-cta").click({ timeout: 15_000 }).catch(() => {});
	await has(".cm-panel");
	await page.locator(".cm-create").click({ timeout: 15_000 }).catch(() => {});

	// A vs-AI game starts immediately — no waiting room.
	check("a vs-AI game starts and the board renders", await has(".gem-stack", 30_000));
	const boardCards = await page.locator(".card").count().catch(() => 0);
	check("the board dealt its cards", boardCards >= 12, `saw ${boardCards}`);

	// The first player is randomised, so the bot may move first — WAIT for our
	// turn rather than assuming it. `disabled` marks a stack that can't be taken
	// (empty bank, or not our turn).
	let takeable = 0;
	for (let i = 0; i < 40 && takeable < 3; i++) {
		takeable = await page.locator(".gem-stack:not(.disabled)").count().catch(() => 0);
		if (takeable < 3) await sleep(500);
	}
	check("our turn arrives (waiting out the bot if it moved first)",
		takeable >= 3, `${takeable} takeable stacks`);

	// Snapshot our own panel: the server broadcast updating it is the proof the
	// move was really applied, and comparing text avoids depending on the exact
	// markup of the token row.
	const myPanel = () => page.locator(".player-panel.me").first().innerText().catch(() => "");
	const panelBefore = await myPanel();

	// Click three distinct COLOURS by data-color. Not `nth(i)` over the
	// non-disabled set: that set is re-evaluated after every click (selecting
	// gems disables others), and it includes the GOLD stack — whose click handler
	// arms a reserve and CLEARS the gem selection, which silently cost a gem.
	const colours = (await page.evaluate(() =>
		[...document.querySelectorAll(".gem-stack:not(.disabled)")]
			.map((e) => e.dataset.color)
			.filter((c) => c && c !== "gold"))).slice(0, 3);
	check("three colours are available to take", colours.length === 3, colours.join(","));
	for (const c of colours) {
		await page.locator(`.gem-stack[data-color="${c}"]`).click({ timeout: 10_000 }).catch(() => {});
	}
	// `button:visible` matters: the actions area is rendered THREE times (mobile and
	// desktop variants) and only one copy is visible. innerText happily reads a
	// hidden copy, so a plain .first() click times out — and because the click was
	// wrapped in .catch(() => {}), the move silently never happened while the label
	// check still passed. Clicking is now a CHECK, not a swallowed side effect.
	const takeBtn = page.locator("button:visible", { hasText: /^Take/ });
	const takeLabel = await takeBtn.first().innerText().catch(() => "");
	check("the Take button reflects the 3 selected gems",
		takeLabel.replace(/\s+/g, "") === "Take3", `label was ${JSON.stringify(takeLabel)}`);
	const submitted = await takeBtn.first().click({ timeout: 15_000 })
		.then(() => true).catch(() => false);
	check("the Take button is clickable", submitted);

	let panelAfter = panelBefore;
	for (let i = 0; i < 30 && panelAfter === panelBefore; i++) {
		await sleep(400);
		panelAfter = await myPanel();
	}
	check("the server applied the move and re-broadcast our panel",
		panelAfter !== panelBefore && panelAfter.length > 0,
		`panel unchanged: ${JSON.stringify(panelBefore.slice(0, 60))}`);
	// Back OUT of a live room. This drives applyPopRoute's inSpenderRoom branch —
	// the subtlest thing the site/Spender screen split touches, since it has to tell
	// "in a Spender ROOM" (waiting/game) from "in the Spender LOBBY" (browser) now
	// that those live in two different pieces of state.
	await page.goBack({ waitUntil: "networkidle" }).catch(() => {});
	const backToLobby = await has(".lby-create-row", 20_000);
	check("Back leaves a live game and returns to the Spender lobby", backToLobby,
		`url ${new URL(page.url()).pathname}`);

	// Puzzles are their own SITE-level mode but render on Spender's GAME screen —
	// the one place the two levels deliberately disagree (site mode "puzzles",
	// spenderScreen "game", puzzling=true, and no socket). /puzzles picks one
	// immediately rather than showing a list, so assert the board itself.
	await page.goto(`http://localhost:${PORT}/puzzles`, { waitUntil: "networkidle" });
	const puzzleBoard = await has(".game", 25_000);
	const puzzleText = await page.locator("#root").innerText().catch(() => "");
	check("a puzzle renders on Spender's game screen", puzzleBoard && /PUZZLE/i.test(puzzleText),
		`board=${puzzleBoard} url=${new URL(page.url()).pathname}`);

	// A phone keeps :hover on the last thing tapped, so a card tapped twice (selected,
	// deselected) stayed lifted with a gold edge. hover() pins the :hover that iOS leaves.
	const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
	await phone.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "tap-harness", name: "Tapper", guest: true })));
	const pp = await phone.newPage();
	await pp.goto(`http://localhost:${PORT}/puzzles`, { waitUntil: "networkidle" });
	await pp.waitForSelector(".card[data-pos]", { timeout: 25_000 }).catch(() => {});
	const card = pp.locator(".card[data-pos]").first();
	const look = () => card.evaluate(async (el) => {
		await Promise.all(el.getAnimations().map((a) => a.finished.catch(() => {})));
		const s = getComputedStyle(el);
		return { selected: el.classList.contains("selected"), hovered: el.matches(":hover"),
			style: [s.transform, s.borderColor, s.boxShadow].join(" | ") };
	}).catch((e) => ({ error: String(e).slice(0, 120) }));
	const untouched = await look();
	await card.tap({ timeout: 10_000 }).catch(() => {});
	const tapped = await look();
	await card.tap({ timeout: 10_000 }).catch(() => {});
	await card.hover({ timeout: 10_000 }).catch(() => {});
	const cleared = await look();
	check("a card deselected by touch looks untouched again",
		tapped.selected === true && cleared.selected === false && cleared.hovered === true
			&& cleared.style === untouched.style,
		JSON.stringify({ untouched, tapped, cleared }));
	await phone.close();

	check("no page errors while playing", errors.length === 0, errors[0]?.slice(0, 160) || "");
	await ctx.close();
}

// ── Two clients: the waiting room ─────────────────────────────────────────
// Spender's `waiting` screen is only reachable in a human-vs-human game, so a
// single-client walk can never see it — it was the last Spender screen with no
// coverage at all. Two browser contexts: one creates a friend game, the other
// joins by the shared room code, and both must end up seated in the same room.
// This also exercises the join handshake and the broadcast fan-out to a SECOND
// socket, which the vs-AI walk never touches.
export async function spenderWaitingRoom(log) {
	const mk = async (id) => {
		// CLIPBOARD PERMISSIONS, because the invite link is the point of this
		// screen and "the button went green" is not the same claim as "the URL
		// is on the clipboard". Chromium auto-grants write to the focused page
		// and refuses read without this.
		const c = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] });
		await c.addInitScript((pid) => localStorage.setItem("spender_user",
			JSON.stringify({ id: pid, name: pid, guest: true })), id);
		return c;
	};
	const hostCtx = await mk("host-harness");
	const joinCtx = await mk("join-harness");
	const host = await hostCtx.newPage();
	const joiner = await joinCtx.newPage();
	const errors = [];
	host.on("pageerror", (e) => errors.push("host: " + e));
	joiner.on("pageerror", (e) => errors.push("joiner: " + e));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};

	await host.goto(`http://localhost:${PORT}/spender`, { waitUntil: "networkidle" });
	await host.waitForSelector(".lby-create-row", { timeout: 25_000 }).catch(() => {});
	await host.locator(".lby-cta").click({ timeout: 15_000 }).catch(() => {});
	await host.waitForSelector(".cm-panel", { timeout: 15_000 }).catch(() => {});
	// Switch the opponent segment from the default (AI) to "friend"...
	await host.locator(".cm-seg button").first().click({ timeout: 10_000 }).catch(() => {});
	// ...and open FOUR seats, because this block seats three identities before it
	// is done (host, joiner, and the invited stranger who signs in at the end) and
	// the default is two. With the default the room is full by the time the
	// stranger arrives, their join is correctly refused, and the failure reads as
	// "invite links are broken" rather than "the harness booked too small a table".
	await host.locator(".cm-row", { hasText: "Players" })
		.locator(".cm-seg-btn", { hasText: /^4$/ }).first()
		.click({ timeout: 10_000 }).catch(() => {});
	await host.locator(".cm-create").click({ timeout: 15_000 }).catch(() => {});

	const gotWaiting = await host.waitForSelector(".wr-panel", { timeout: 30_000 })
		.then(() => true).catch(() => false);
	check("a friend game reaches the waiting room", gotWaiting);
	const code = (await host.locator(".wr-code-btn").innerText().catch(() => "")).trim();
	check("the waiting room shows a join code", /^[A-Z]{4,8}$/.test(code), `got ${JSON.stringify(code)}`);
	check("a four-seat table shows all three remaining seats",
		await host.locator(".wr-seat-open").count() === 3);

	// ── THE INVITE LINK, END TO END ────────────────────────────────────────
	// The whole reason this screen exists, and until the shared kit landed what
	// it offered was the room CODE: six letters plus an explanation of where to
	// type them. Three separate claims, and only the third is the feature:
	//   1. the button RENDERS the room's own URL (not the lobby's, not another
	//      game's — the catalogue id is not the path segment for Where Wolf);
	//   2. clicking it puts that URL on the CLIPBOARD (the button turning green
	//      is a rendering fact, and a failed `navigator.clipboard` looks exactly
	//      like a successful one from the outside — which is why this reads the
	//      clipboard rather than the class);
	//   3. pasting it into a fresh tab lands in the room.
	const shown = (await host.locator(".wr-invite-url").innerText().catch(() => ""))
		.replace(/[\u2066\u2069]/g, "").trim();
	check("the invite control shows this room's own URL", shown.endsWith(`/join/spender?room=${code}`),
		`shown ${JSON.stringify(shown)} for code ${code}`);

	await host.locator(".wr-invite-btn").click({ timeout: 10_000 }).catch(() => {});
	const copied = await host.evaluate(() => navigator.clipboard.readText()).catch((e) => `ERR ${e}`);
	check("clicking the invite control copies the link", copied === `http://localhost:${PORT}/join/spender?room=${code}`,
		`clipboard ${JSON.stringify(String(copied).slice(0, 120))}`);
	check("the copy says so on the button itself",
		await host.locator(".wr-invite-btn.ok").count().catch(() => 0) === 1);

	if (code) {
		await joiner.goto(`http://localhost:${PORT}/spender`, { waitUntil: "networkidle" });
		await joiner.waitForSelector(".lby-code", { timeout: 25_000 }).catch(() => {});
		await joiner.locator(".lby-code").fill(code).catch(() => {});
		await joiner.locator(".lby-join-btn").click({ timeout: 15_000 }).catch(() => {});
		const joined = await joiner.waitForSelector(".wr-panel", { timeout: 30_000 })
			.then(() => true).catch(() => false);
		check("the second client joins that room", joined);

		// The host must LEARN about the joiner — that is the broadcast working.
		let seats = 0;
		for (let i = 0; i < 25 && seats < 2; i++) {
			seats = await host.locator(".wr-seat:not(.wr-seat-open)").count().catch(() => 0);
			if (seats < 2) await sleep(400);
		}
		check("the host sees the second player arrive", seats >= 2, `saw ${seats} seats`);
		check("the four-seat table keeps two seats available after the join",
			await host.locator(".wr-seat-open").count() === 2);

		// DEEP LINK into that room by the COPIED URL — the invite-link path, driven
		// by exactly what a recipient would paste rather than by a URL this harness
		// rebuilt for itself. It is a separate deep-entry effect that only runs on
		// Spender's LOBBY screen, and a shipped bug proved nothing was watching it:
		// after the site/Spender screen split its guard still read
		// `screen !== "browser"`, which can never be true now, so invite links
		// silently stopped working while every other check stayed green.
		const deep = await joinCtx.newPage();
		await deep.goto(typeof copied === "string" && copied.startsWith("http")
			? copied : `http://localhost:${PORT}/spender/${code}`, { waitUntil: "networkidle" });
		const landed = await deep.waitForSelector(".wr-panel, .game", { timeout: 30_000 })
			.then(() => true).catch(() => false);
		check("the copied link enters the room it names", landed && deep.url().endsWith(`/spender/${code}`),
			`url ${new URL(deep.url()).pathname}`);
		await deep.close();

		// ...AND IT NEEDS NOTHING FROM THE PERSON IT WAS SENT TO. They are by
		// definition somebody this site has never seen, and an invite used to
		// stop them at the sign-in screen with the room waiting behind it. They
		// are a guest on arrival now, so the link's whole job is one step: open
		// it, be seated. The failure modes are a recipient asked to sign in
		// first, or dropped on the home menu with no idea which room it was.
		const guestCtx = await browser.newContext();   // deliberately unseeded
		const guest = await guestCtx.newPage();
		await guest.goto(`http://localhost:${PORT}/spender/${code}`, { waitUntil: "networkidle" });
		const seated = await guest.waitForSelector(".wr-panel, .game", { timeout: 30_000 })
			.then(() => true).catch(() => false);
		check("an invited stranger is seated in the room straight from the link", seated,
			`url ${new URL(guest.url()).pathname}`);
		check("...as a guest, without meeting the sign-in screen",
			await guest.locator(".auth-screen").count() === 0
			&& await guest.evaluate(() => JSON.parse(localStorage.getItem("spender_user") || "null")?.guest === true));
		check("...with the room still in the address bar",
			new URL(guest.url()).pathname === `/spender/${code}`,
			`url ${new URL(guest.url()).pathname}`);
		await guestCtx.close();
	}
	check("no page errors in the two-client flow", errors.length === 0, errors[0]?.slice(0, 160) || "");
	await hostCtx.close();
	await joinCtx.close();
}

// ── Offline vs-AI (Spender local play) ────────────────────────────────────
// The first browser coverage of BOTH the offline driver and the client-WASM AI
// path: /offline must boot with no backend ping, create a local game through the
// wasm engine, and — with the network genuinely CUT (context.setOffline) — apply a
// human move and get an AI reply from the worker-pool search. Then, back online
// (the preview server is the asset origin; there's no SW on localhost to serve a
// reload's assets), a reload must resume the save from IndexedDB.
export async function offlineSpender(log) {
	const ctx = await browser.newContext();
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "offline-harness", name: "Offline", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	// The search pool announces itself on the console once its workers have FETCHED and
	// compiled the wasm — the network can only be cut after that (see below).
	let poolReady = false;
	page.on("console", (m) => { if (/\[client-AI\].*ready/.test(m.text())) poolReady = true; });
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};

	await page.goto(`http://localhost:${PORT}/offline`, { waitUntil: "load" });
	const hubUp = await page.waitForSelector(".offline-panel", { timeout: 20_000 })
		.then(() => true).catch(() => false);
	check("the Local-vs-AI hub renders", hubUp);

	if (hubUp) {
		// S searches its full 4.5s budget per move; that's the real serving shape.
		await page.locator(".cm-pill", { hasText: "Steve" }).click({ timeout: 10_000 }).catch(() => {});
		await page.locator(".cm-create", { hasText: "Start Game" }).click({ timeout: 10_000 }).catch(() => {});
		const board = await page.waitForSelector(".gem-stack", { timeout: 20_000 })
			.then(() => true).catch(() => false);
		check("Start Game deals a local board", board);
		check("...at its /offline/<LOCALID> URL",
			/^\/offline\/LOCAL[A-Z0-9]+$/.test(new URL(page.url()).pathname),
			new URL(page.url()).pathname);

		// Cut the network only once the search pool has its wasm in memory — cutting
		// earlier races the pool's module fetches and hangs the AI's first search
		// (caught exactly that way; the AI can open the game when seats shuffle it
		// first). On a real device this window is covered by the SW precache.
		for (let i = 0; i < 40 && !poolReady; i++) await sleep(250);
		check("the search worker pool arms", poolReady);
		await ctx.setOffline(true);

		let takeable = 0;
		for (let i = 0; i < 60 && takeable < 3; i++) {   // the AI may move first — wait it out
			takeable = await page.locator(".gem-stack:not(.disabled)").count().catch(() => 0);
			if (takeable < 3) await sleep(500);
		}
		check("our turn arrives with the network OFF", takeable >= 3, `${takeable} takeable`);

		const colours = (await page.evaluate(() =>
			[...document.querySelectorAll(".gem-stack:not(.disabled)")]
				.map((e) => e.dataset.color).filter((c) => c && c !== "gold"))).slice(0, 3);
		// THE NOBLES ALONE SET THEIR ROW'S HEIGHT. Whatever the box beside them holds (the seal,
		// Take, the owner's own controls, a waiting line) must not resize the cards: it did,
		// and an ordinary guest's board barely showed it, so stand in for the tallest with a block.
		const cards = () => page.evaluate(() => [".levels", ".level-panel .level-row"].map((q) => {
			const r = document.querySelector(q)?.getBoundingClientRect();
			return r ? [r.top, r.width, r.height].map((v) => v.toFixed(1)).join("/") : "missing";
		}).join(" "));
		const idle = await cards();
		for (const c of colours) {
			await page.locator(`.gem-stack[data-color="${c}"]`).click({ timeout: 10_000 }).catch(() => {});
		}
		const picked = await cards();
		// The "Play to 15" sign stays while Take is up: it used to give way to it.
		const sign = await page.evaluate(() => {
			const seal = document.querySelector(".goal-plaque").getBoundingClientRect(), take = document.querySelector(".actions-panel-btns .btn")?.getBoundingClientRect();
			return { seal: seal.width, take: take?.width || 0, apart: !!take && (seal.right <= take.left || seal.bottom <= take.top) };
		});
		check("Take sits beside the Play to sign, not in its place", sign.seal > 0 && sign.take > 0 && sign.apart, JSON.stringify(sign));
		await page.evaluate(() => document.querySelector(".actions-panel-in").insertAdjacentHTML("beforeend", '<i id="tall" style="flex:none;width:9px;height:400px"></i>'));
		const crowded = await cards();
		await page.evaluate(() => document.getElementById("tall").remove());
		check("picking gems does not resize the board, whatever is beside the nobles",
			!idle.includes("missing") && picked === idle && crowded === idle, JSON.stringify({ idle, picked, crowded }));
		const moved = await page.locator("button:visible", { hasText: /^Take/ }).first()
			.click({ timeout: 10_000 }).then(() => true).catch(() => false);
		check("a take-gems move applies through the local engine", moved);

		// The AI's reply is the whole point: the worker pool searches and the driver
		// applies — no server anywhere.
		let aiMoved = false;
		for (let i = 0; i < 50 && !aiMoved; i++) {
			aiMoved = (await page.locator(".gem-stack:not(.disabled)").count().catch(() => 0)) >= 3
				&& !(await page.locator(".ai-thinking").count().catch(() => 0));
			if (!aiMoved) await sleep(500);
		}
		check("the wasm AI replies while offline", aiMoved);

		// Assets need the network again for a reload (no SW on localhost) — the SAVE
		// must not: it comes from IndexedDB.
		await ctx.setOffline(false);
		await page.reload({ waitUntil: "load" }).catch(() => {});
		const resumed = await page.waitForSelector(".gem-stack", { timeout: 20_000 })
			.then(() => true).catch(() => false);
		check("a reload resumes the save from IndexedDB", resumed);

		await page.goBack().catch(() => {});
		const listed = await page.waitForSelector(".offline-save-row", { timeout: 10_000 })
			.then(() => true).catch(() => false);
		check("Back lands on the hub with the save listed", listed);
	}
	check("no page errors in offline play", errors.length === 0, errors[0]?.slice(0, 160) || "");
	await ctx.close();
}

/* The three moments a normal game reaches rarely: too many gems, two nobles at once, and
 * reviewing the finished game. spender_position.py plays a real game up to them. */
export async function spenderMoments(log) {
	const errors = [];
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};
	const made = spawnSync(PYTHON, ["webapp/test/spender_position.py"], { cwd: repoRoot, encoding: "utf8",
		env: { ...process.env, SITE_DB_PATH: process.env.SITE_DB_PATH || path.join(freshDb, "site.db") } });
	let set = null;
	try { set = JSON.parse(made.stdout.trim().split("\n").pop()); } catch {}
	check("a real game was played to the position", !!set, (made.stderr || "").slice(-400));
	if (!set) return;

	const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
	await ctx.addInitScript(({ user, token, room }) => {
		localStorage.setItem("spender_user", JSON.stringify(user));
		localStorage.setItem(`spender_token_${room}_${user.id}`, token);
	}, set);
	const page = await ctx.newPage();
	page.setDefaultTimeout(8_000);         // a missed step fails here, not after 30s each
	page.on("pageerror", (e) => errors.push(String(e)));
	const sees = (loc, ms = 20_000) => loc.first().waitFor({ state: "visible", timeout: ms }).then(() => true, () => false);
	const gone = (loc) => loc.first().waitFor({ state: "hidden", timeout: 15_000 }).then(() => true, () => false);
	const modal = (title) => page.locator(".modal", { has: page.locator("h3", { hasText: title }) });
	const action = (label) => page.locator("button:visible", { hasText: label }).first();

	await page.goto(`http://localhost:${PORT}/spender/${set.room}`);
	check("the game opens on its board", await sees(page.locator(".gem-stack")));
	check("the tab names the page", await page.title() === "Spender · Forrest Games", await page.title());
	// EVERY WINDOW SHAPE. The board was sized from the window's height alone, so between
	// 901 and ~1200px wide the gems lay over the players and the costs hung off the cards.
	const broken = [];
	for (const [width, height] of [[905, 700], [905, 1080], [1024, 768], [1180, 820], [1250, 1080], [1251, 1080], [1280, 720], [1440, 1080], [1920, 1080]]) {
		await page.setViewportSize({ width, height });
		await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
		const m = await page.evaluate(() => {
			const box = (e) => e.getBoundingClientRect(), all = (q) => [...document.querySelectorAll(q)].map(box);
			const gems = all(".bank-gems .gem-token"), costs = [...document.querySelectorAll(".level-row .card .card-cost")];
			return { gems: gems.length, costs: costs.length,
				gap: Math.min(...all(".player-panel").map((r) => r.left)) - Math.max(...gems.map((r) => r.right)),
				spill: Math.max(...costs.map((e) => box(e).bottom - box(e.closest(".card")).bottom)),
				log: box(document.querySelector(".log-panel")).height };
		});
		if (!(m.gems === 6 && m.costs > 5 && m.gap > 0 && m.spill <= 0 && m.log > 40)) broken.push(`${width}x${height} ${JSON.stringify(m)}`);
	}
	check("the gems clear the players and every cost stays on its card, at nine window sizes", broken.length === 0, broken.join(" "));
	await page.setViewportSize({ width: 1280, height: 900 });

	// ── Too many gems ──
	const take = async () => {
		const colors = await page.evaluate(() => [...document.querySelectorAll(".gem-stack:not(.disabled)")]
			.map((e) => e.dataset.color).filter((c) => c && c !== "gold").slice(0, 3));
		for (const c of colors) await page.locator(`.gem-stack[data-color="${c}"]`).click({ timeout: 10_000 }).catch(() => {});
		await action(/^Take/).click({ timeout: 10_000 }).catch(() => {});
		return colors.length;
	};
	const tooMany = modal("Too Many Gems");
	const total = async () => Number((await tooMany.locator(".discard-count").textContent().catch(() => "")).match(/\d+/)?.[0]);
	const took = await take();
	check("taking gems past ten asks for some back", await sees(tooMany), `took ${took}`);
	const over = await total();
	check("...and says how many you hold", over > 10, `${over}`);
	await action(/Undo turn/).click().catch(() => {});
	check("Undo turn gives the gems back and lets you choose again", await gone(tooMany) && await sees(page.locator(".gem-stack:not(.disabled)")));
	await take();
	await sees(tooMany);
	let clicks = 0;
	for (let left = await total(); left > 10 && clicks < 5; clicks++) {
		await tooMany.locator(".discard-btn").first().click().catch(() => {});
		await page.waitForFunction((n) => {
			const t = document.querySelector(".discard-count")?.textContent.match(/\d+/)?.[0];
			return !t || Number(t) < n;
		}, left, { timeout: 10_000 }).catch(() => {});
		left = (await tooMany.count()) ? await total() : 10;
	}
	check("discarding down to ten ends the turn", clicks === over - 10 && await gone(tooMany), `${clicks} discards from ${over}`);

	// ── Two nobles at once ──
	check("the computer moves and it is your turn again", await sees(page.locator(".gem-stack:not(.disabled)"), 30_000));
	await page.locator(".player-panel.me .player-reserved .card").first().click({ timeout: 10_000 }).catch(() => {});
	check("a reserved card can be bought", await sees(action(/^Buy$/)));
	await action(/^Buy$/).click().catch(() => {});
	const nobles = modal("Choose a Noble");
	check("qualifying for two nobles asks which", await sees(nobles) && await nobles.locator("button").count() === 2,
		`${await nobles.locator("button").count()} offered`);
	check("...and says nothing is over yet", await page.locator(".score-row").count() === 0);
	await nobles.locator("button").nth(1).click().catch(() => {});

	// ── The win, and reviewing it ──
	const review = action(/^Review game$/);
	check("the chosen noble wins the game", await sees(review) && await page.locator(".score-row.winner").count() === 1);
	check("...with you as the winner", (await page.locator(".score-row.winner").innerText().catch(() => "")).includes(set.user.name));
	await review.click().catch(() => {});
	const nav = page.locator(".rv-steps:visible");
	const button = (name) => nav.getByRole("button", { name });
	const says = async () => (await nav.locator(".rv-where").textContent().catch(() => "")).trim();
	const cards = () => page.evaluate(() => [...document.querySelectorAll(".level-row [data-pos]")].map((e) => e.textContent).join("|"));
	check("Review opens on the final position, with its turn buttons on screen", await sees(nav) && await says() === "Final", await says());
	const end = await cards();
	await button("Previous turn").click().catch(() => {});
	const [, at, turns] = (await says()).match(/^Turn (\d+) \/ (\d+)$/) || [];
	check("Previous steps back one turn of the whole game", Number(at) === Number(turns) - 1 && Number(turns) > 40, await says());
	for (let i = 0; i < 12; i++) await button("Previous turn").click().catch(() => {});
	check("the board rewinds with it", (await cards()) !== end && await says() === `Turn ${at - 12} / ${turns}`, await says());
	await page.setViewportSize({ width: 375, height: 740 });
	const fit = await page.evaluate(() => {
		const bar = document.querySelector(".game-nav"), parts = [...bar.querySelectorAll("button")].map((b) => b.getBoundingClientRect());
		return { n: parts.length, right: Math.max(...parts.map((r) => r.right)), spill: bar.scrollWidth - bar.clientWidth,
			overlap: parts.some((r, k) => k && r.left < parts[k - 1].right) };
	});
	check("the turn buttons fit a phone", fit.n === 4 && fit.right <= 375 && fit.spill <= 0 && !fit.overlap, JSON.stringify(fit));
	await page.setViewportSize({ width: 1280, height: 900 });
	await button("Final").click().catch(() => {});
	check("Final returns to the final board", await says() === "Final" && (await cards()) === end, await says());
	await page.locator(".game-nav .lby-back").click().catch(() => {});
	check("Back returns to the score", await sees(page.locator(".score-row.winner")));
	check("no page errors through the end of a game", errors.length === 0, errors.join(" | ").slice(0, 300));
	await ctx.close();
}
