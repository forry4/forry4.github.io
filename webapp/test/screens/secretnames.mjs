import { PORT, settle, browser, shell } from "./harness.mjs";

// ── SecretNames: two real browsers, one table ─────────────────────────────
// THE ONLY BLOCK IN THIS FILE THAT DRIVES TWO CLIENTS AT ONCE, and it has to:
// SecretNames is a two-player co-op whose entire subject is that each seat
// holds a key card the other never sees. A single-context walk can prove the
// screen mounts and nothing else — the inversion (a guess is answered by the
// OTHER seat's key), the per-recipient broadcast and the hidden half are all
// invisible from one seat by construction.
//
// The harness deliberately CHEATS in the one way a player cannot: it reads
// the clue-giver's rendered key to pick an agent, then clicks that word on
// the GUESSER's page. If the server ever resolved a guess against the
// guesser's own key, that click would land on a bystander or an assassin and
// this block goes red — which is the one regression that would otherwise
// ship as a game that plays perfectly and is a different game.
//
// Nothing here is conditional on the deal. The agent it clicks is derived
// from the board that was dealt, and the clue-giver is whichever page is
// showing the clue input — so pinning the deal (screens runs the backend with
// GAMES_DEAL_SEED) cannot park a check at zero the way it did for Rag Tag.
export async function secretNamesPlay(log) {
	const errors = [];
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(`secretnames: ${name}`); log(`  FAIL ${name}  ${detail}`); }
	};
	const seat = async (id, name) => {
		const ctx = await browser.newContext({ viewport: { width: 1440, height: 950 } });
		await ctx.addInitScript(([i, n]) => localStorage.setItem("spender_user",
			JSON.stringify({ id: i, name: n, guest: true })), [id, name]);
		const page = await ctx.newPage();
		page.on("pageerror", (e) => errors.push(`${name}: ${e}`));
		page.on("console", (mm) => { if (mm.type() === "error") errors.push(`${name} console: ${mm.text()}`); });
		return { ctx, page };
	};
	const alpha = await seat("secretnames-alpha", "Vega");
	const beta = await seat("secretnames-beta", "Rook");

	await alpha.page.goto(`http://localhost:${PORT}/secretnames`, { waitUntil: "networkidle" });
	await alpha.page.waitForSelector(".secretnames .lby-create-row", { timeout: 25_000 }).catch(() => {});
	check("SecretNames lobby reachable",
		await alpha.page.locator(".secretnames .lby-create-row").count() > 0);
	await alpha.page.locator(".secretnames .lby-cta").click().catch(() => {});
	await alpha.page.waitForSelector(".cm-panel", { timeout: 10_000 }).catch(() => {});
	check("the create modal opens on the timer-token row",
		await alpha.page.locator(".cm-panel .cm-seg-btn").count() === 3);
	await alpha.page.locator(".cm-create").click().catch(() => {});

	// THE WAITING ROOM IS THE SHARED KIT'S, so what this block checks here is
	// that SecretNames mounts it and that the invite really is a LINK — the
	// chrome itself is `waitingRoomKit`'s job, three games at a time.
	await alpha.page.waitForSelector(".wr-panel", { timeout: 30_000 }).catch(() => {});
	check("the shared waiting room mounts", await alpha.page.locator(".wr-panel").count() === 1);
	const invite = (await alpha.page.locator(".wr-invite-btn").getAttribute("title").catch(() => null))
		|| (await alpha.page.locator(".wr-invite-btn").textContent().catch(() => "")) || "";
	const code = (await alpha.page.locator(".wr-code-btn").textContent().catch(() => "") || "")
		.replace(/[^A-Z0-9]/g, "");
	check("the waiting room offers a room code to join by", /^[A-Z]{6}$/.test(code), JSON.stringify({ code, invite }));
	check("...and one open seat, because SecretNames seats exactly two",
		await alpha.page.locator(".wr-seat-open").count() === 1);
	check("the host's deal button is held until the table fills",
		await alpha.page.locator(".wr-start").isDisabled().catch(() => false));

	await beta.page.goto(`http://localhost:${PORT}/secretnames/${code}`, { waitUntil: "networkidle" });
	await alpha.page.waitForFunction(() =>
		document.querySelectorAll(".wr-seat:not(.wr-seat-open)").length === 2,
		null, { timeout: 30_000 }).catch(() => {});
	check("the second seat appears in the host's waiting room",
		await alpha.page.locator(".wr-seat:not(.wr-seat-open)").count() === 2);
	// THE HOST DEALS. SecretNames used to start the moment the table filled,
	// which dropped whoever was reading the invite straight onto a live board.
	check("...and the deal button is now live", !(await alpha.page.locator(".wr-start").isDisabled()));
	check("...wearing this game's own word for the act",
		((await alpha.page.locator(".wr-start").textContent()) || "").trim() === "Deal the board");
	await alpha.page.locator(".wr-start").click().catch(() => {});
	const dealt = await Promise.all([alpha, beta].map(({ page }) =>
		page.waitForSelector(".sn-board .sn-card", { timeout: 30_000 }).then(() => true).catch(() => false)));
	check("dealing puts both clients on a board", dealt.every(Boolean), JSON.stringify(dealt));

	const cardCounts = await Promise.all([alpha, beta].map(({ page }) =>
		page.locator(".sn-board .sn-card").count()));
	check("both boards are 25 cards", cardCounts.every((n) => n === 25), JSON.stringify(cardCounts));

	// ── The hidden half, read off the rendered page ──────────────────────
	// `data-key` is the viewer's OWN side and is the only key any client has.
	// Two properties matter: each page holds a COMPLETE, legal side (9 agents,
	// 3 assassins, 13 bystanders) and the two sides are DIFFERENT. A client
	// that had been handed both would still render one of them, so the
	// composition check is what makes "different" mean something.
	const readKey = ({ page }) => page.evaluate(() =>
		[...document.querySelectorAll(".sn-board .sn-card")]
			.map((c) => c.dataset.key || "bystander"));
	const [keyA, keyB] = await Promise.all([readKey(alpha), readKey(beta)]);
	const tally = (k) => ({ agent: k.filter((r) => r === "agent").length,
		assassin: k.filter((r) => r === "assassin").length,
		bystander: k.filter((r) => r === "bystander").length });
	check("each client holds a complete, legal key side",
		[keyA, keyB].every((k) => { const t = tally(k); return t.agent === 9 && t.assassin === 3 && t.bystander === 13; }),
		JSON.stringify([tally(keyA), tally(keyB)]));
	check("the two seats hold DIFFERENT key sides",
		keyA.join("") !== keyB.join(""), `${keyA.join("").slice(0, 25)} / ${keyB.join("").slice(0, 25)}`);
	const shared = keyA.filter((r, i) => r === "agent" && keyB[i] === "agent").length;
	const union = keyA.filter((r, i) => r === "agent" || keyB[i] === "agent").length;
	check("15 unique agents with 3 shared, as rendered", union === 15 && shared === 3,
		`union ${union}, shared ${shared}`);

	// ── One full turn ────────────────────────────────────────────────────
	// Whichever page shows the clue input is the clue-giver. Read, never
	// assumed: who opens is drawn at the deal, and a block that guessed would
	// be a coin flip that happens to land green under a pinned seed.
	const alphaClues = await alpha.page.locator(".sn-input").count() > 0;
	const giver = alphaClues ? alpha : beta;
	const guesserSeat = alphaClues ? beta : alpha;
	const giverKey = alphaClues ? keyA : keyB;
	check("exactly one seat is given the clue console",
		(await alpha.page.locator(".sn-input").count()) + (await beta.page.locator(".sn-input").count()) === 1);
	check("the guesser is told to wait rather than shown an input",
		(await guesserSeat.page.locator(".sn-console-k").first().textContent() || "").trim() === "Waiting");
	const clueInput = giver.page.locator(".sn-input");
	await clueInput.fill("OCEAN2");
	check("clue input removes digits", await clueInput.inputValue() === "OCEAN");
	await clueInput.fill("ABCDEFGHIJKLMNOPQ");
	check("clue input stops at 16 letters",
		await clueInput.inputValue() === "ABCDEFGHIJKLMNOP");

	// A clue that IS an uncovered board word is refused — the one piece of
	// clue legality that is mechanical rather than semantic.
	const boardWords = await giver.page.locator(".sn-board .sn-card .sn-word").allTextContents();
	const boardWord = boardWords.map((word) => word.trim()).find((word) => /^[A-Za-z]{1,16}$/.test(word));
	check("the board has a one-word clue to test", Boolean(boardWord));
	await clueInput.fill(boardWord);
	await giver.page.locator(".sn-btn-go").click().catch(() => {});
	await giver.page.waitForSelector(".sn-err", { timeout: 8_000 }).catch(() => {});
	check("a clue that is still on the board is refused, in the console",
		(await giver.page.locator(".sn-err").textContent().catch(() => "") || "").includes("still on the board"),
		await giver.page.locator(".sn-err").textContent().catch(() => "<none>"));

	await giver.page.locator(".sn-input").fill("SIGNAL");
	await giver.page.locator(".sn-btn-go").click().catch(() => {});
	const clueLanded = await guesserSeat.page.waitForSelector(".sn-clue-word", { timeout: 12_000 })
		.then((el) => el.textContent()).catch(() => null);
	check("the clue reaches the other client", (clueLanded || "").trim() === "SIGNAL", String(clueLanded));

	const agentIdx = giverKey.findIndex((r) => r === "agent");
	check("the clue-giver's own key names an agent to aim at", agentIdx >= 0);
	await guesserSeat.page.locator(".sn-board .sn-card").nth(agentIdx).click().catch(() => {});
	const flipped = await Promise.all([alpha, beta].map(({ page }) => page
		.waitForFunction((i) => document.querySelectorAll(".sn-board .sn-card")[i]
			?.classList.contains("sn-found"), agentIdx, { timeout: 12_000 })
		.then(() => true).catch(() => false)));
	check("A GUESS IS ANSWERED BY THE CLUE-GIVER'S KEY, and covers the card for both",
		flipped.every(Boolean),
		`flipped ${JSON.stringify(flipped)} at position ${agentIdx} — if only the guesser's `
		+ "own key were consulted this word would not be an agent at all");
	check("the agent counter moved on both clients",
		(await Promise.all([alpha, beta].map(({ page }) =>
			page.locator(".sn-metric-v b").first().textContent()))).every((v) => v.trim() === "1"));

	// A correct guess does not spend a token; ending the turn spends exactly one.
	check("a correct guess spends no timer token",
		await guesserSeat.page.locator(".sn-token.sn-spent").count() === 0);
	await guesserSeat.page.locator(".sn-btn", { hasText: "End turn" }).click().catch(() => {});
	await guesserSeat.page.waitForSelector(".sn-token.sn-spent", { timeout: 10_000 }).catch(() => {});
	const spent = await Promise.all([alpha, beta].map(({ page }) => page.locator(".sn-token.sn-spent").count()));
	check("ending the turn spends exactly one token, on both clients",
		spent.every((n) => n === 1), JSON.stringify(spent));
	check("the clue console has moved to the other seat",
		await guesserSeat.page.locator(".sn-input").count() === 1
		&& await giver.page.locator(".sn-input").count() === 0);
	check("the log records the turn", await guesserSeat.page.locator(".sn-log-line").count() >= 3);

	// ── Geometry, at the three product widths ────────────────────────────
	// CLEARANCE, not "does it overflow": a 1px tolerance rates "fits by
	// 0.7px" and "fits" identically, and the runner's fonts are ~27% wider
	// than a dev box's — the measured cause of every Pages failure in the
	// 26 days to 2026-09-14. The word box is allowed to WRAP, which is the
	// font-independent lever; what is asserted is that it still sits inside
	// its card afterwards, with the worst margin printed either way.
	for (const vp of [{ width: 2560, height: 1600 }, { width: 1440, height: 900 }, { width: 390, height: 844 }]) {
		await guesserSeat.page.setViewportSize(vp);
		await settle(guesserSeat.page, () => guesserSeat.page.evaluate(() =>
			Math.round(document.querySelector(".sn-board").getBoundingClientRect().width)));
		const g = await guesserSeat.page.evaluate(() => {
			const cards = [...document.querySelectorAll(".sn-board .sn-card")];
			let overX = 0, worstY = Infinity, measured = 0;
			for (const c of cards) {
				const face = c.querySelector(".sn-face-front");
				const w = face?.querySelector(".sn-word");
				if (!w || !face) continue;
				const fb = face.getBoundingClientRect(), wb = w.getBoundingClientRect();
				if (!fb.width || !wb.width) continue;   // mid-rerender: NaN passes every >
				measured++;
				// HORIZONTAL IS BY CONSTRUCTION, and is checked as such. The word
				// box is a centred flex item that may legitimately reach both card
				// edges, so its side clearance measured 1.0px at 390px — a bound on
				// THAT is a coin flip under a font 27% wider than this box's. What
				// cannot happen while `overflow-wrap:anywhere` holds is the TEXT
				// overflowing its own box, so that is what is asserted; it goes
				// non-zero the moment someone takes the wrap rule away.
				overX = Math.max(overX, w.scrollWidth - w.clientWidth);
				worstY = Math.min(worstY, fb.bottom - wb.bottom, wb.top - fb.top);
			}
			const board = document.querySelector(".sn-board").getBoundingClientRect();
			return { measured, overX, worstY: +worstY.toFixed(2),
				docW: document.documentElement.scrollWidth, innerW: window.innerWidth,
				boardW: Math.round(board.width), consoleBottom: Math.round(
					document.querySelector(".sn-console")?.getBoundingClientRect().bottom || 0) };
		});
		// THE ROSTER BEFORE THE GEOMETRY. getComputedStyle/getBoundingClientRect
		// on a node caught mid-rerender reports zeros, and NaN passes every `>`
		// comparison — a check that measured 3 cards and passed would look
		// identical to one that measured 25.
		check(`${vp.width}px measures all 25 words`, g.measured === 25, JSON.stringify(g));
		check(`${vp.width}px no word overflows its own box`, g.overX === 0,
			`${g.overX}px of unbreakable text over ${g.measured} cards`);
		// VERTICAL IS THE REAL ONE: a longer word takes another LINE, and the
		// runner's fonts are wider than this box's, so CI genuinely wraps more.
		// Asserted as CLEARANCE with a bound above the measured 3.85px-per-side
		// dev/CI glyph spread rather than as "did it overflow" — a 0-tolerance
		// check rates "fits by 0.7px" and "fits" identically, which is the
		// distinction that failed eight Pages deploys in a row.
		check(`${vp.width}px every word clears the bottom of its card`, g.worstY >= 4,
			`worst vertical clearance ${g.worstY}px over ${g.measured} cards`);
		check(`${vp.width}px SecretNames does not scroll sideways`,
			g.docW <= vp.width + 1, JSON.stringify(g));
	}
	// The console is the only control a phone player needs to reach, so it is
	// pinned to the bottom edge rather than parked under a board that is
	// taller than the viewport.
	await guesserSeat.page.setViewportSize({ width: 390, height: 844 });
	const sticky = await guesserSeat.page.evaluate(() => {
		window.scrollTo(0, 0);
		const c = document.querySelector(".sn-console");
		return { pos: getComputedStyle(c).position, bottom: Math.round(c.getBoundingClientRect().bottom),
			vh: window.innerHeight };
	});
	check("the phone console stays on screen", sticky.pos === "sticky" && sticky.bottom <= sticky.vh + 1,
		JSON.stringify(sticky));

	check("no page errors across a full SecretNames turn", errors.length === 0,
		errors[0]?.slice(0, 180) || "");
	await alpha.ctx.close();
	await beta.ctx.close();
}
