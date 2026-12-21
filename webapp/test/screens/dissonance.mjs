import { PORT, API_PORT, sleep, until, browser, shell } from "./harness.mjs";

// Dissonance's cheapest legal bid, used by both blocks below. It is a helper and
// not four inline clicks because of a RACE that bites intermittently: the
// denomination buttons are disabled per LEVEL, so clicking a level and then
// immediately reading `:not([disabled])` can pick from the PREVIOUS render.
// The Bid button then stays disabled — and as the opener there is no Pass, so
// the harness spun in the auction until its loop ran out, and the failure
// surfaced as "no tricks were ever played" rather than as a stuck auction.
// Settle between clicks, and confirm the button really is live.
const disBidCheaply = async (page) => {
	// NO LEVELS LEFT IS A REAL STATE, not a broken selector. Denominations are
	// per-player no-repeat, so once this seat has named all five it can only
	// pass. Reaching for a level anyway burned a 5s actionability timeout an
	// iteration, and the CALLER's "are we bidding" test keyed on the same
	// element, so the harness sat out its whole deadline in the auction and
	// reported it as "no tricks were ever played".
	//
	// `:not([disabled])` IS LOAD-BEARING SINCE THE PAD BECAME FIXED. The
	// grid now always renders the whole ladder and disables the rungs that
	// do not outrank the standing bid, so `button` alone matches keys that
	// can never be clicked — and `.first()` is usually one of them. Playwright
	// waits out its full actionability timeout on a disabled button, which is
	// the exact hang described above, arrived at from the other direction.
	const levels = page.locator(".dis-bidgrid button:not([disabled])");
	if (await levels.count() === 0) {
		await page.getByRole("button", { name: /^Pass$/ }).first()
			.click({ timeout: 5_000 }).catch(() => {});
		return "";
	}
	await levels.first().click({ timeout: 5_000 }).catch(() => {});
	await sleep(150);
	// WHAT THE SELECTED BID IS WORTH, read HERE and returned to the caller.
	// The pick row is filled from local state the instant a rung is chosen,
	// so it is populated on every bid this harness makes -- where the
	// STANDING contract's row depends on whether a bid has landed yet, i.e.
	// on which seat opened, which is random. A check that sampled the
	// standing row at one instant duly failed in CI and skipped the deploy.
	const picked = await page.locator(".dis-worth-pick").first()
		.textContent().catch(() => "");
	const denoms = page.locator(".dis-denoms button:not([disabled])");
	const n = await denoms.count();
	for (let d = 0; d < n; d++) {
		await denoms.nth(d).click({ timeout: 5_000 }).catch(() => {});
		await sleep(150);
		const bid = page.getByRole("button", { name: /^Bid / }).first();
		if (await bid.count() && await bid.isEnabled()) {
			await bid.click({ timeout: 5_000 }).catch(() => {});
			return (picked || "").replace(/\s+/g, " ").trim();
		}
	}
	// Nothing legal at that level — pass if the rules allow it. The opener
	// cannot, but by then some denomination above will have worked.
	await page.getByRole("button", { name: /^Pass$/ }).first()
		.click({ timeout: 5_000 }).catch(() => {});
	return (picked || "").replace(/\s+/g, " ").trim();
};

// ── the landscape row on a REAL Adventures board (ph. 7) ──────────────────
// The empty-state pin above is the layout-shift guard; it says nothing about
// whether the row WORKS, and a component that throws on its first real
// landscape would satisfy it perfectly. Adventures ships 20 Events, so the
// row is now reachable by any player and owes a real render.
//
// ─── Lobby History pages 10 at a time, and stops at 50 ───────────────────
// `useProgressiveList` (shared/lobby.jsx) is wired identically into all four
// lobbies, so covering it once covers the logic; each game's wiring is one
// line. Driven against a STUBBED /games/history rather than a seeded DB: the
// point is the reveal, and 55 synthetic rows make both the page size and the
// HISTORY_MAX cap exact instead of dependent on what this box has played.
// ── The paper scorecard ────────────────────────────────────────────────
// Dissonance's lobby keeps a manual score-keeper for a game played with real
// cards, and it is the one screen that COMPUTES a payout rather than quoting
// one the server settled. Nothing at runtime would notice it drifting from
// the engine, so this drives a real round through it and checks the two
// things a wrong price list would break: that the arithmetic it PRINTS
// evaluates to the score it BANKS (no hardcoded prices in the harness --
// the line is evaluated, so the assertion survives any re-pricing), and that
// the Null consolation flips who scores.
export async function dissonanceScorecard(log) {
	const ctx = await browser.newContext();
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "card-harness", name: "Cardy", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};

	await page.goto(`http://localhost:${PORT}/dissonance`, { waitUntil: "networkidle" });
	await page.waitForSelector(".lby-create-row", { timeout: 25_000 }).catch(() => {});
	// The slot carries its OWN class: `.lby-rules` is how the rules block
	// counts Rules buttons, and a second button wearing it would read there
	// as a duplicate rather than as the scorecard.
	const rules = await page.locator(".lby-rules").count().catch(() => 0);
	const extra = await page.locator(".lby-extra").count().catch(() => 0);
	check("the dissonance lobby offers Rules AND a Scorecard", rules === 1 && extra === 1,
		`rules ${rules} extra ${extra}`);
	if (!extra) { await ctx.close(); return; }

	await page.locator(".lby-extra").click({ timeout: 10_000 }).catch(() => {});
	await page.waitForSelector(".dsc-entry", { timeout: 10_000 }).catch(() => {});
	check("the scorecard opens", await page.locator(".dsc-entry").count() === 1);

	const names = page.locator(".dsc-player input");
	await names.nth(0).fill("Alice");
	await names.nth(1).fill("Bob");
	const field = (label) => page.locator(".dsc-field").filter({ hasText: label });
	const bump = async (label, n, which) => {
		for (let i = 0; i < n; i++) {
			await field(label).locator(".dsc-step button").nth(which).click({ timeout: 5_000 });
		}
	};
	// A made contract, Kontra'd, with a one-rung leap and two overtricks --
	// which is every term the price list has in one round.
	await page.locator(".dsc-field .dis-bidgrid button", { hasText: /^4$/ }).first().click();
	await page.locator(".dsc-field .dis-denoms button").nth(3).click();
	await bump("Final jump", 1, 1);
	await page.getByRole("button", { name: /Not doubled/ }).click();
	await bump("Declarer's points", 6, 1);

	const shown = (await page.locator(".dsc-preview").innerText()).replace(/\s+/g, " ");
	// THE PRINTED LINE, EVALUATED. `×` to `*` and the unicode minus to ASCII
	// is the whole translation -- if the panel ever prints a term it did not
	// charge, or charges one it did not print, these stop agreeing.
	const m = shown.match(/scores (\d+)/);
	const maths = (await page.locator(".dsc-pre-maths").innerText())
		.replace(/×/g, "*").replace(/−/g, "-");
	let evaluated = null;
	try { evaluated = Function(`"use strict"; return (${maths});`)(); } catch { /* below */ }
	check("the scorecard's arithmetic reaches the score it shows",
		!!m && evaluated === Number(m[1]), `${shown} => ${maths} = ${evaluated}`);

	await page.getByRole("button", { name: "Add round" }).click();
	const banked = await page.locator(".dsc-table .dsc-row").nth(1).innerText().catch(() => "");
	check("the round lands on the card with that score",
		!!m && banked.replace(/\s+/g, " ").includes(m[1]), `${banked} vs ${m?.[1]}`);

	// NULL. A declarer on a non-positive total may have won no scoring trick
	// at all, which the points alone cannot settle -- so the toggle appears
	// there and nowhere else, and it moves the score to the other side.
	await page.locator(".dsc-field .dis-bidgrid button", { hasText: /^5$/ }).first().click();
	await page.locator(".dsc-field .dis-denoms button").nth(0).click();
	await bump("Declarer's points", 3, 0);
	const set = await page.locator(".dsc-pre-line").innerText();
	const nullBtn = page.getByRole("button", { name: /Won no \+\d+ trick/ });
	check("a non-positive total offers the Null consolation",
		await nullBtn.count() === 1);
	await nullBtn.click({ timeout: 5_000 }).catch(() => {});
	const nul = await page.locator(".dsc-pre-line").innerText();
	// Alice is still the declarer here (adding a round resets the contract,
	// not the seat), so being set pays BOB and the consolation pays ALICE.
	check("Null pays the DECLARER instead of setting them",
		set.includes("Bob") && nul.includes("Alice"), `${set} -> ${nul}`);

	// It is a card for a game that outlasts a tab.
	await page.getByRole("button", { name: "Add round" }).click();
	await page.reload({ waitUntil: "networkidle" });
	await page.waitForSelector(".lby-extra", { timeout: 25_000 }).catch(() => {});
	await page.locator(".lby-extra").click({ timeout: 10_000 }).catch(() => {});
	await page.waitForSelector(".dsc-table", { timeout: 10_000 }).catch(() => {});
	const rows = await page.locator(".dsc-table .dsc-row").count().catch(() => 0);
	check("the card survives a reload", rows === 3, `rows ${rows} (1 head + 2)`);

	// ── AND IT IS REACHABLE WITH THE BACKEND GONE ──────────────────────
	// The card is for a table with real cards, where there may be no signal
	// at all — so the claim under test is not "the modal renders" but "you
	// can GET to it with nothing answering". The Dissonance lobby cannot be
	// reached then (it sits behind the boot ping); the offline hub can, and
	// that is why the card is duplicated there. Blocking the API origin is
	// the honest simulation: the 5173 bundle still serves, nothing else does.
	await page.route(`http://localhost:${API_PORT}/**`, (r) => r.abort());
	await page.goto(`http://localhost:${PORT}/offline`, { waitUntil: "domcontentloaded" });
	await page.waitForSelector(".offline-hub", { timeout: 25_000 }).catch(() => {});
	check("the offline hub opens with the backend unreachable",
		await page.locator(".offline-hub").count() === 1);
	await page.getByRole("button", { name: /^Open$/ }).first()
		.click({ timeout: 10_000 }).catch(() => {});
	await page.waitForSelector(".dsc-entry", { timeout: 10_000 }).catch(() => {});
	check("...and the paper scorecard opens there too",
		await page.locator(".dsc-entry").count() === 1);
	// IT ALSO HAS TO BE DRESSED. The card borrows the board's bid keys, and
	// the board's stylesheet is not loaded here — that is the entire reason
	// bidpad.css and scorecard.css exist as their own files. A DOM-only check
	// passes just as happily over an unstyled card, so measure the two rules
	// that can only come from those sheets: the pad's fifth-width key, and
	// the card's own flex row.
	const dressed = await page.evaluate(() => {
		const key = document.querySelector(".dsc-pads .dis-bidgrid button");
		const row = document.querySelector(".dsc-players");
		const pad = document.querySelector(".dsc-pads .dis-bidgrid");
		if (!key || !row || !pad) return { missing: true };
		return {
			keyW: key.getBoundingClientRect().width,
			padW: pad.getBoundingClientRect().width,
			display: getComputedStyle(row).display,
			radius: getComputedStyle(key).borderTopLeftRadius,
		};
	});
	check("...wearing the board's own bid keys, five to a row",
		!dressed.missing && dressed.display === "flex" && dressed.radius === "9px"
		&& dressed.keyW > 0 && dressed.keyW < dressed.padW / 4,
		JSON.stringify(dressed));

	check("no page errors on the scorecard", errors.length === 0,
		errors[0]?.slice(0, 160) || "");
	await ctx.close();
}

export async function dissonanceSkat(log) {
	const ctx = await browser.newContext();
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "skat-harness", name: "Skat", guest: true, is_admin: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};

	await page.goto(`http://localhost:${PORT}/dissonance`, { waitUntil: "networkidle" });
	await page.waitForSelector(".dis", { timeout: 25_000 }).catch(() => {});
	// The per-frame panel recorder, installed HERE because the reported blink
	// is skat, ROUND 1 — the configuration this block previously drove only
	// as far as one completed trick, so the END of a skat round had no
	// browser coverage at all. Same open-ended signature as the classic one:
	// markers plus a text digest, so an unpredicted intruder names itself.
	await page.evaluate(() => {
		window.__panels = [];
		let lastPanel = null;
		const panelNow = () => {
			const has = (s) => !!document.querySelector(s);
			const marks = [
				has(".dis-valgrid") || has(".dis-bidgrid") ? "AUCTION" : "",
				has(".dis-denoms") ? "denoms" : "",
				has(".dis-clears") ? "clears" : "",
				has(".dis-reveal") ? "reveal" : "",
				has(".dis-result") ? "RESULT" : "",
				has(".dis-trick") ? "board" : "",
			].filter(Boolean).join("+");
			const mid = document.querySelector(".dis-mid, .dis-centre, .dis-table");
			const txt = (mid?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 60);
			return `${marks || "(no marker)"} :: ${txt}`;
		};
		// `__ticks`/`__lastTick` exist so a FAILURE can name which of the two
		// things went wrong. A recorder driven by rAF stops dead in a tab the
		// browser stops painting, and "the board never reached RESULT" and
		// "the recorder stopped watching" produce the byte-identical symptom
		// of a tail with no RESULT in it. Only the recorder's own last tick
		// tells them apart, and it is the difference between a product bug
		// and a harness one.
		window.__ticks = 0;
		window.__lastTick = 0;
		const tick = () => {
			window.__ticks += 1;
			window.__lastTick = Math.round(performance.now());
			const p = panelNow();
			if (p !== lastPanel) { window.__panels.push([window.__lastTick, p]); lastPanel = p; }
			requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	});
	await page.getByRole("button", { name: /new game|create/i }).first()
		.click({ timeout: 15_000 }).catch(() => {});
	await page.waitForSelector(".cm-seg", { timeout: 15_000 }).catch(() => {});
	// The modal is the shared shape every other game uses: segmented rows,
	// then one deferred "Create Game" in the footer. Selecting an option must
	// NOT create the room on its own.
	for (const label of [/^VS AI$/, /^Normal$/, /^Skat$/]) {
		await page.locator(".cm-seg .cm-seg-btn", { hasText: label }).first()
			.click({ timeout: 10_000 }).catch(() => {});
	}
	const picked = await page.evaluate(() =>
		[...document.querySelectorAll(".cm-seg .cm-seg-btn.sel")].map((b) => b.textContent.trim()));
	check("the create modal carries opponent, difficulty and auction",
		["VS AI", "Normal", "Skat"].every((x) => picked.includes(x)), JSON.stringify(picked));
	const stillOpen = await page.locator(".cm-panel").count();
	check("picking an option does not create the game on its own", stillOpen === 1);

	await page.locator(".cm-create").first().click({ timeout: 15_000 }).catch(() => {});
	// A skat room deals immediately vs the bot, straight into the number
	// ladder — a grid that classic mode never renders.
	const ladder = await page.waitForSelector(".dis-valgrid button", { timeout: 25_000 })
		.then(() => true).catch(() => false);
	check("a skat room deals into the number ladder", ladder);

	if (ladder) {
		const rungs = await page.evaluate(() =>
			[...document.querySelectorAll(".dis-valgrid button")].map((b) => +b.textContent));
		check("the ladder is ascending and server-supplied, not a 1..12 level row",
			rungs.length > 12 && rungs.every((v, i) => i === 0 || v > rungs[i - 1]),
			JSON.stringify(rungs.slice(0, 8)));

		await page.locator(".dis-valgrid button").first().click().catch(() => {});
		// Selecting a number shows what it could BUY — the mode's whole
		// argument, and the one thing /catalog is fetched for.
		const clears = await page.waitForSelector(".dis-clears .dis-clear", { timeout: 10_000 })
			.then(() => true).catch(() => false);
		check("a selected number shows every game that clears it", clears);

		// A SELECTED BID MUST BE READABLE. This shipped broken in both
		// auction modes and nothing could see it: `.on` pairs `background:
		// var(--accent)` with a near-black `color`, and --accent was defined
		// nowhere a board could reach — so an undefined var() made only the
		// BACKGROUND declaration invalid, leaving dark text on the unchanged
		// dark button. Markup, geometry and class names were all perfect; the
		// number was simply invisible. Contrast is the only thing that sees
		// it, so measure that rather than the class.
		const readable = await page.evaluate(() => {
			const on = document.querySelector(".dis-valgrid button.on");
			if (!on) return { err: "no selected rung" };
			const cs = getComputedStyle(on);
			const parse = (c) => (c.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
			// Alpha 0 means the declaration was dropped, so the button is
			// still painting whatever is behind it — report it as such
			// rather than measuring a transparent colour as if it were one.
			const a = Number((cs.backgroundColor.match(/[\d.]+/g) || [])[3] ?? 1);
			const lum = (rgb) => {
				const [r, g, b] = rgb.map((v) => {
					const s = v / 255;
					return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
				});
				return 0.2126 * r + 0.7152 * g + 0.0722 * b;
			};
			const L1 = lum(parse(cs.backgroundColor));
			const L2 = lum(parse(cs.color));
			const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
			return { bg: cs.backgroundColor, fg: cs.color, alpha: a,
				ratio: Math.round(ratio * 100) / 100 };
		});
		check("a selected bid is painted, not left transparent",
			readable.alpha > 0, JSON.stringify(readable));
		// 3:1 is the large/bold-text floor. The broken build measured ~1.3.
		check("...and its number contrasts with what it sits on",
			readable.ratio >= 3, JSON.stringify(readable));

		// ...AND IT MUST SURVIVE :hover, ON EVERY FAMILY OF SELECTABLE
		// BUTTON. The check above tested only `.dis-valgrid` and passed
		// while the SUIT row was visibly broken on a phone: the hover fill
		// out-specified `.on` (`:not(:disabled)` contributes its argument,
		// so (0,3,1) beat (0,2,1)) and repainted the selected button grey,
		// leaving `.on`'s near-black glyph on it. `:hover` LATCHES to the
		// last thing tapped on iOS, so that was permanent, not transient —
		// reported from a phone with the number green and the suit not.
		// valgrid was the one family that happened to be safe, purely
		// because its hover rule ties on specificity and loses on source
		// order, which is exactly why testing one family proved nothing.
		// Hover is the only way to see it: idle, all four are correct.
		for (const fam of [".dis-valgrid button.on", ".dis-bidgrid button.on",
			".dis-denoms button.on", ".dis-ann.on"]) {
			const el = await page.$(fam);
			if (!el) continue;              // not every family is on screen in every phase
			const before = await el.evaluate((e) => getComputedStyle(e).backgroundColor);
			await el.hover();
			const after = await el.evaluate((e) => getComputedStyle(e).backgroundColor);
			check(`a selected ${fam} keeps its colour under :hover`,
				after === before, `${fam}: ${before} -> ${after}`);
		}

		// GRAND has to be among them. It is served like every other
		// denomination (a base in /catalog, a row in `declare`), so a
		// frontend that quietly dropped it — a label array one short, a
		// filter that stopped at no-trump — would render a perfectly normal
		// hint with a game missing from it and nothing red anywhere.
		const clearLabels = await page.evaluate(() =>
			[...document.querySelectorAll(".dis-clears .dis-clear")].map((s) => s.textContent.trim()));
		check("the clears hint offers Grand alongside the suits",
			clearLabels.some((s) => s.includes("Grand")), JSON.stringify(clearLabels));
		check("no clears entry renders an unnamed denomination",
			clearLabels.length > 0 && clearLabels.every((s) => /\d+(♣|♦|♥|♠|NT|Grand)$/.test(s)),
			JSON.stringify(clearLabels));

		await page.getByRole("button", { name: /^Bid \d+$/ }).first()
			.click({ timeout: 10_000 }).catch(() => {});
		// The bot answers, and the round moves on — to its own bid, or to
		// the talon prompt if it passed. Either way the auction is NOT stuck.
		// The check below wants log >= 2, so wait for exactly that, capped at
		// the 2500ms this used to sleep flat.
		await until(page,
			() => document.querySelectorAll(".dis-bidlog div").length >= 2, 2500);
		const moved = await page.evaluate(() => ({
			log: document.querySelectorAll(".dis-bidlog div").length,
			phase: !!document.querySelector(".dis-auction, .dis-result"),
		}));
		check("the bot answers a number bid", moved.log >= 2 && moved.phase,
			JSON.stringify(moved));
	}

	// Drive the room to a completed trick. Skat puts FOUR phases between the
	// last bid and trick 1 (talon, declare, Kontra, Re), each with its own
	// control, so a loop that only clicks cards never reaches play at all —
	// which is exactly what this check caught the first time it ran. Take
	// whichever control is on screen.
	// The sleeps here are POLLING CADENCE, not settle windows: every exit in
	// both loops below is evidence (.dis-lasttrick / .dis-result appearing),
	// and a click landing on a not-yet-updated control is validated away by
	// the server. Full-tilt play is already proven territory — the beat block
	// deliberately runs at 90-260ms — so these run at the same pace rather
	// than the 450/500ms they idled at when the block was written.
	const step = async (name) => {
		const b = page.getByRole("button", { name }).first();
		if (await b.count() === 0) return false;
		await b.click({ timeout: 5_000 }).catch(() => {});
		await sleep(220);
		return true;
	};
	let grandPicked = false;
	for (let i = 0; i < 120; i++) {   // 2x the old 60: same wall-clock at half the sleep
		if (await page.locator(".dis-lasttrick").count() > 0) break;
		if (await step(/^Play Hand/)) continue;           // talon
		// Pick GRAND at the declaration when it is offered, so this gate
		// plays a real Grand round rather than only rendering its label:
		// the tens are trump and belong to no suit, which is the one
		// contract where follow-suit differs, and it is worth having a
		// browser drive it end to end against the live engine.
		if (!grandPicked && await step(/^Grand×\d+$/)) {
			grandPicked = true;
			continue;
		}
		if (await step(/^Declare$/)) continue;            // declaration
		if (await step(/^Let it stand$/)) continue;       // defender declines Kontra
		if (await step(/^Accept$/)) continue;             // declarer declines Re
		if (await step(/^Pass$/)) continue;               // settle the auction
		const card = page.locator(".dis-seat .dis-card.play").last();
		if (await card.count() > 0) {
			await card.click({ timeout: 5_000 }).catch(() => {});
			await sleep(220);
			continue;
		}
		await sleep(250);
	}
	const lt = await page.evaluate(() => {
		const el = document.querySelector(".dis-lasttrick");
		if (!el) return null;
		return {
			cards: el.querySelectorAll(".dis-card").length,
			marksWinner: !!el.querySelector(".dis-lt-play.won"),
		};
	});
	check("the previous trick stays visible beside the board",
		!!lt && lt.cards === 2 && lt.marksWinner, JSON.stringify(lt));
	check("no page errors in the skat auction", errors.length === 0,
		errors[0]?.slice(0, 160) || "");

	// THE DESKTOP BOARD IS THREE COLUMNS, and which side each lands on is a
	// GEOMETRIC fact, not a source-order one: the DOM is board, info, match
	// (the order a phone stacks and a screen reader hears), and the wide
	// grid places the match to the LEFT explicitly. A regression there
	// auto-places the match under the table and looks like a stray panel
	// rather than a broken layout, so it is measured by x-coordinate.
	//
	// The felt FILLING its column is the other half. It briefly sized itself
	// to its seven cards, which left the surplus width as bare page — and a
	// `container-type: size` table whose width stops being definite collapses
	// to its padding (31px in a 1616px column, twice now: once from an auto
	// margin, once from a malformed CSS comment that dropped the whole
	// declaration). A ratio catches both, and nothing else in the gate would.
	const cols = await page.evaluate(() => {
		const box = (s) => {
			const el = document.querySelector(s);
			if (!el) return null;
			const r = el.getBoundingClientRect();
			return { x: Math.round(r.x), w: Math.round(r.width) };
		};
		const t = box(".dis-table"), i = box(".dis-side-info"), m = box(".dis-side-match");
		const main = box(".dis-main");
		return { t, i, m, main, width: window.innerWidth,
			scrolls: document.documentElement.scrollHeight
				> document.documentElement.clientHeight + 1 };
	});
	check("the match column sits left of the felt, the round's info right of it",
		!!cols.t && !!cols.i && !!cols.m
			&& cols.m.x + cols.m.w <= cols.t.x + 1
			&& cols.i.x >= cols.t.x + cols.t.w - 1,
		JSON.stringify(cols));
	// >= 45% of the grid, not of the window: two panel columns are entitled
	// to the rest. A collapsed table reads ~2%.
	check("...and the felt fills the column it was given",
		!!cols.t && !!cols.main && cols.t.w >= cols.main.w * 0.45,
		JSON.stringify(cols));
	check("the desktop board does not scroll", cols.scrolls === false,
		JSON.stringify(cols));
	// THE TRICK LINE vs THE NAME UNDER A CARD. The line used to be absolutely
	// positioned over the bottom of the trick band, 4px clear of a ~14px
	// label, so "Trick 5 of 13 · −1" drew straight through "Bot". Only
	// geometry can see it — the text is all present and all "visible".
	//
	// It needs a card ON THE TABLE, which is not a state the board sits in:
	// a trick clears itself. So play one and measure inside the hold, and
	// treat "never got a reading" as a FAILURE rather than skipping — a null
	// here would be a green tick over a check that never ran.
	let trickLine = null;
	for (let i = 0; i < 14 && trickLine === null; i++) {
		trickLine = await page.evaluate(() => {
			const info = document.querySelector(".dis-trickinfo");
			const label = document.querySelector(".dis-tp .muted");
			if (!info || !label) return null;
			const a = info.getBoundingClientRect(), b = label.getBoundingClientRect();
			return { overlaps: !(a.bottom <= b.top + 1 || a.top >= b.bottom - 1),
				gap: Math.round((a.top - b.bottom) * 10) / 10 };
		});
		if (trickLine !== null) break;
		const c = page.locator(".dis-seat .dis-card.play").last();
		if (await c.count() > 0) await c.click({ timeout: 3_000 }).catch(() => {});
		await sleep(150);
	}
	check("the trick line does not draw over the name under a played card",
		trickLine !== null && trickLine.overlaps === false,
		JSON.stringify(trickLine));
	// PLAY'S TEXT RIDES THE RAIL ON A WIDE DESKTOP (2026-08-12): the trick
	// counter, the contract chip and the turn bar sit BESIDE the felt's
	// cards, not between the seats — the same placement the auction and the
	// report get. Geometry again: the playside's left edge must clear the
	// hand row's right edge, or it is back in the middle paying for itself
	// out of the card budget.
	const rail = await page.evaluate(() => {
		const ps = document.querySelector(".dis-playside");
		const hand = document.querySelector(".dis-table .dis-seat .dis-hand");
		if (!ps || !hand) return null;
		const a = ps.getBoundingClientRect(), b = hand.getBoundingClientRect();
		return { psX: Math.round(a.x), handRight: Math.round(b.x + b.width),
			chip: !!ps.querySelector(".dis-chip"), info: !!ps.querySelector(".dis-trickinfo"),
			beside: a.x >= b.x + b.width - 1 };
	});
	check("play's trick line, contract chip and turn bar sit beside the cards",
		rail !== null && rail.beside === true && rail.chip && rail.info,
		JSON.stringify(rail));
	// THE BIDDING AND THE ROUND'S TRICKS live in the two panels, and both
	// are the only place either can be read: the bid log used to sit inside
	// the auction panel and vanished the moment the auction ended.
	const logs = await page.evaluate(() => ({
		bids: document.querySelectorAll(".dis-p-contract .dis-bidlog > div").length,
		tricks: document.querySelectorAll(".dis-p-points .dis-th-row").length,
		firstTrick: document.querySelector(".dis-p-points .dis-th-row")?.innerText
			?.replace(/\s+/g, " ").trim() || "",
	}));
	check("the bidding is still on screen after the auction has ended",
		logs.bids >= 2, JSON.stringify(logs));
	// LIVE PANELS FIRST. Last trick changes every trick; Contract settles once
	// a round. Ordering is DOM order in the JSX, so it is one line to get
	// wrong and invisible to everything else in this file.
	const order = await page.evaluate(() => {
		const y = (s) => { const e = document.querySelector(s); if (!e) return null;
			return Math.round(e.getBoundingClientRect().y); };
		return { last: y(".dis-p-last"), contract: y(".dis-p-contract"),
			points: y(".dis-p-points") };
	});
	check("the last trick sits above the contract, which sits above the points",
		order.last !== null && order.contract !== null && order.points !== null
			&& order.last < order.contract && order.contract < order.points,
		JSON.stringify(order));
	check("...and every completed trick is listed with who took it and what it paid",
		logs.tricks >= 1 && /^#\d+ .+ [+−-]?\d+$/.test(logs.firstTrick),
		JSON.stringify(logs));

	// Everything the board tells you must survive a PHONE. The side panel is
	// where the last trick, the talon and the move log live, and the mobile
	// sheet used to display:none the whole column — so three things a player
	// paid the auction to see were desktop-only, silently.
	await page.setViewportSize({ width: 390, height: 844 });
	await sleep(400);
	const onPhone = await page.evaluate(() => {
		const vis = (sel) => {
			const el = document.querySelector(sel);
			if (!el) return null;
			const r = el.getBoundingClientRect();
			return getComputedStyle(el).display !== "none" && r.width > 0 && r.height > 0;
		};
		return {
			side: vis(".dis-side"),
			lastTrick: vis(".dis-p-last"),
			contractChip: vis(".dis-chip"),
			lastTrickCards: document.querySelectorAll(".dis-lasttrick .dis-card").length,
			// These two USED to be dropped on a phone as duplicates of the
			// chip and the seat rows. They are not duplicates any more —
			// they carry the bidding and the round's trick history, which
			// live nowhere else — so a phone must show them.
			contractPanel: vis(".dis-p-contract"),
			pointsPanel: vis(".dis-p-points"),
			phoneBids: document.querySelectorAll(".dis-p-contract .dis-bidlog > div").length,
			phoneTricks: document.querySelectorAll(".dis-p-points .dis-th-row").length,
			pageScrollsSideways: document.documentElement.scrollWidth
				> document.documentElement.clientWidth + 1,
		};
	});
	check("the last trick survives a phone",
		onPhone.side === true && onPhone.lastTrick === true
			&& onPhone.lastTrickCards === 2,
		JSON.stringify(onPhone));
	check("the contract is on screen on a phone", onPhone.contractChip === true,
		JSON.stringify(onPhone));
	check("...and the bidding and the trick history survive a phone too",
		onPhone.contractPanel === true && onPhone.pointsPanel === true
			&& onPhone.phoneBids >= 2 && onPhone.phoneTricks >= 1,
		JSON.stringify(onPhone));
	check("the phone board does not scroll sideways",
		onPhone.pageScrollsSideways === false, JSON.stringify(onPhone));
	// The board must FILL the phone, not size itself to its content and leave
	// a third of the screen dead below it.
	const fill = await page.evaluate(() => {
		const t = document.querySelector(".dis-table");
		if (!t) return null;
		return { table: Math.round(t.getBoundingClientRect().height),
			view: window.innerHeight };
	});
	check("the board fills the phone rather than sizing to its content",
		!!fill && fill.table >= fill.view * 0.8, JSON.stringify(fill));

	// PLAY ROUND 1 OUT — the reported configuration. This runs LAST in the
	// block on purpose: it ends on the result panel, and every check above
	// needs a live mid-play board. (Putting it earlier broke "the contract is
	// on screen on a phone", which is a fair description of what a finished
	// game looks like.)
	// 400 x 120ms keeps the WALL-CLOCK budget the loop had at 200 x 260ms —
	// halving the sleep without touching the bound would have silently halved
	// the deadline instead, which reads as "round never finished" on a slow box.
	for (let i = 0; i < 400; i++) {
		if (await page.locator(".dis-result").count() > 0) break;
		const card = page.locator(".dis-seat .dis-card.play").last();
		if (await card.count() > 0) {
			await card.click({ timeout: 5_000 }).catch(() => {});
			await sleep(120);
			continue;
		}
		await sleep(120);
	}
	// WHAT THE BOARD IS ACTUALLY DOING when the loop gives up, read from the
	// live DOM rather than inferred from the recorder's tail. A tail with no
	// RESULT in it has three quite different causes — the round never
	// finished, the round finished but the recorder had stopped watching, or
	// the socket died under us — and the tail alone reads identically for all
	// three. This string is the whole diagnosis on a CI box nobody can
	// attach a debugger to, so it carries the state, not just the symptom.
	const endState = await page.evaluate(() => {
		const txt = (s) => document.querySelector(s)?.innerText?.replace(/\s+/g, " ").trim() || null;
		return {
			ticks: window.__ticks || 0,
			lastTick: window.__lastTick || 0,
			now: Math.round(performance.now()),
			// now - lastTick is the tell: ~0 means the recorder was still
			// watching and the board really is stuck; seconds mean the
			// browser stopped painting this tab and the recorder is blind.
			recorderStaleMs: Math.round(performance.now()) - (window.__lastTick || 0),
			resultInDom: !!document.querySelector(".dis-result"),
			trickInfo: txt(".dis-trickinfo"),
			turnbar: txt(".dis-turnbar"),
			playable: document.querySelectorAll(".dis-seat .dis-card.play").length,
			handCards: document.querySelectorAll(".dis-table .dis-seat .dis-hand .dis-card").length,
			onTable: document.querySelectorAll(".dis-trick .dis-card").length,
			reconnecting: !!document.querySelector(".banner"),
		};
	});
	// THE RECORDER IS AN ASYNCHRONOUS OBSERVER OF A SYNCHRONOUS FACT, AND
	// READING IT THE INSTANT THE DOM CHANGES READS IT BEFORE IT HAS LOOKED.
	// The loop above breaks on a `.dis-result` COUNT, which sees the DOM
	// React has already committed; the rAF tick that RECORDS that state runs
	// at the next frame. On this box that is ~16ms and the two are
	// indistinguishable. On a loaded 4-core CI runner it is not, and reading
	// `__panels` in between produced a tail that stops on the last board
	// state and a check that failed with the round having finished
	// perfectly — Pages run for a547428d, where the gate came in at 178s
	// against 180-189s on the four passing runs before it, i.e. the loop had
	// NOT burned its 48s budget waiting for a board that never moved. It was
	// the observer that was late, not the game.
	//
	// So: wait for the recorder to catch up, and ask the DOM — not the
	// recorder — whether the round actually finished. 5s against a ~16ms
	// nominal frame is the CLEARANCE this check had none of.
	const sawResult = await until(page,
		() => (window.__panels || []).some(([, p]) => p.includes("RESULT")), 5_000);
	const skatPanels = await page.evaluate(() => window.__panels || []);
	const sRes = skatPanels.findIndex(([, p]) => p.includes("RESULT"));
	const detail = `state=${JSON.stringify(endState)} tail=${JSON.stringify(skatPanels.slice(-6))}`;
	// THE PRODUCT QUESTION, off the DOM, which cannot race.
	check("a skat round 1 plays out to its result panel",
		endState.resultInDom === true, detail);
	// THE INSTRUMENT'S OWN LIVENESS, asserted rather than assumed: the
	// transition check below is vacuous whenever the recorder never saw
	// RESULT, and a silently blind recorder is a green tick over coverage
	// that did not happen. `recorderStaleMs` in the detail says whether it
	// was still ticking, which is the one thing the old tail could not.
	check("...and the frame recorder watched it happen", sawResult && sRes >= 0, detail);
	// The transition assertion, in the configuration the blink was reported
	// in. It names whatever it finds rather than testing a guess.
	const sBefore = sRes > 0 ? skatPanels[sRes - 1][1] : null;
	check("nothing gets a frame between the last trick and the skat result",
		sRes <= 0 || sBefore.includes("board"),
		`the frame before RESULT showed: ${sBefore} | tail=${JSON.stringify(skatPanels.slice(-8))}`);
	await ctx.close();

	// ── MINOR mode, same failure class as skat's opening check: a room FLAG
	// picked in the create modal (the Renaissance lesson — a mounted screen
	// says nothing about whether picking "Minor" deals a minor game). What
	// separates a minor room from a classic one on screen is the LADDER: the
	// classic bid grid capped at level 6, straight off the server's option
	// list — so that cap is the deal-really-happened marker, the way skat's
	// value ladder is above.
	const mctx = await browser.newContext();
	await mctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "minor-harness", name: "Minor", guest: true, is_admin: true })));
	const mpage = await mctx.newPage();
	const merrors = [];
	mpage.on("pageerror", (e) => merrors.push(String(e)));
	await mpage.goto(`http://localhost:${PORT}/dissonance`, { waitUntil: "networkidle" });
	await mpage.waitForSelector(".dis", { timeout: 25_000 }).catch(() => {});
	await mpage.getByRole("button", { name: /new game|create/i }).first()
		.click({ timeout: 15_000 }).catch(() => {});
	await mpage.waitForSelector(".cm-seg", { timeout: 15_000 }).catch(() => {});
	for (const label of [/^VS AI$/, /^Easy$/, /^Minor$/]) {
		await mpage.locator(".cm-seg .cm-seg-btn", { hasText: label }).first()
			.click({ timeout: 10_000 }).catch(() => {});
	}
	const mpicked = await mpage.evaluate(() =>
		[...document.querySelectorAll(".cm-seg .cm-seg-btn.sel")].map((b) => b.textContent.trim()));
	check("the create modal offers Minor as a third mode",
		mpicked.includes("Minor"), JSON.stringify(mpicked));
	await mpage.locator(".cm-create").first().click({ timeout: 15_000 }).catch(() => {});
	const mgrid = await mpage.waitForSelector(".dis-bidgrid button", { timeout: 25_000 })
		.then(() => true).catch(() => false);
	check("a minor room deals into the classic bid grid", mgrid);
	if (mgrid) {
		// WHO OPENS IS RANDOM (seats are shuffled at the deal), so the grid is
		// either the opener's full ladder or an overtake range above the bot's
		// opening bid. Each case has its own minor-only marker: the full
		// ladder reads exactly 1..6 where classic's reads 1..10, and once the
		// bot's contract stands the side panel prices Null against "no +1
		// trick" where classic says +2. Assert whichever case this deal is.
		// The Null price is read off the CONTRACT PANEL's text, not off a
		// `.dis-scorerow`: the classic/minor panel was condensed to a
		// headline plus one money line (2026-08-12), so the price moved out
		// of a row and this read "" — the gate failed on a room that was
		// perfectly correct. The panel is the stable thing to ask; where
		// inside it the price sits is layout.
		const m = await mpage.evaluate(() => ({
			levels: [...document.querySelectorAll(".dis-bidgrid button")].map((b) => +b.textContent),
			nullRow: document.querySelector(".dis-p-contract")?.textContent || "",
		}));
		const openerCase = Math.min(...m.levels) === 1 && Math.max(...m.levels) === 6;
		const overtakeCase = m.nullRow.includes("+1") && Math.max(...m.levels) <= 6;
		check("the room is really minor: a 1..6 ladder or a +1-trick Null price",
			openerCase || overtakeCase, JSON.stringify(m));
	}
	check("no page errors creating a minor room", merrors.length === 0,
		merrors[0]?.slice(0, 160) || "");
	await mctx.close();

	// ── DUMMY mode, the same Renaissance lesson a third time, and with more
	// to prove than the others: this room flag does not just re-price the
	// game, it deals a THIRD HAND and makes the trick three cards wide. A
	// mounted board says nothing about whether that shape survives the
	// create modal, the deal, the wire and the renderer -- and none of it is
	// covered by the Rust parity fixtures, which are two-seat.
	const dctx = await browser.newContext();
	await dctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "dummy-harness", name: "Dummy", guest: true })));
	const dpage = await dctx.newPage();
	const derrors = [];
	dpage.on("pageerror", (e) => derrors.push(String(e)));
	await dpage.goto(`http://localhost:${PORT}/dissonance`, { waitUntil: "networkidle" });
	await dpage.waitForSelector(".dis", { timeout: 25_000 }).catch(() => {});
	await dpage.getByRole("button", { name: /new game|create/i }).first()
		.click({ timeout: 15_000 }).catch(() => {});
	await dpage.waitForSelector(".cm-seg", { timeout: 15_000 }).catch(() => {});
	for (const label of [/^VS AI$/, /^Easy$/, /^Dummy$/]) {
		await dpage.locator(".cm-seg .cm-seg-btn", { hasText: label }).first()
			.click({ timeout: 10_000 }).catch(() => {});
	}
	const dpicked = await dpage.evaluate(() =>
		[...document.querySelectorAll(".cm-seg .cm-seg-btn.sel")].map((b) => b.textContent.trim()));
	check("the create modal offers Dummy as a fourth mode",
		dpicked.includes("Dummy"), JSON.stringify(dpicked));
	await dpage.locator(".cm-create").first().click({ timeout: 15_000 }).catch(() => {});
	const dealt = await dpage.waitForSelector(".dis-bidgrid button, .dis-dummy", { timeout: 25_000 })
		.then(() => true).catch(() => false);
	check("a dummy room deals", dealt);
	// THE THIRD SEAT IS THE MARKER, and it has to be on screen: the whole
	// mechanic is that you can read and play a hand that is not yours.
	const dseat = await dpage.evaluate(() => {
		const el = document.querySelector(".dis-dummy");
		if (!el) return null;
		const r = el.getBoundingClientRect();
		return {
			visible: getComputedStyle(el).display !== "none" && r.height > 0,
			name: el.querySelector(".dis-seatname")?.textContent || "",
			faceUp: el.querySelectorAll(".dis-hand .dis-card:not(.back)").length,
			backs: el.querySelectorAll(".dis-hand .dis-card.back").length,
			piles: el.querySelectorAll(".dis-pile").length,
			seats: document.querySelectorAll(".dis-seat").length,
		};
	});
	check("the dummy is on the board, face up, with its own piles",
		!!dseat && dseat.visible && dseat.faceUp === 7 && dseat.backs === 0
		&& dseat.piles === 3 && dseat.seats === 3, JSON.stringify(dseat));
	check("...and it says whose hand it is", /dummy/i.test(dseat?.name || ""),
		JSON.stringify(dseat?.name));
	// Play a few tricks out and watch the trick grow to THREE cards. Two
	// would mean the dummy is decorative -- rendered but not dealt into the
	// trick, which is exactly what a half-wired third seat looks like.
	let widest = 0;
	for (let i = 0; i < 120; i++) {
		widest = Math.max(widest, await dpage.evaluate(() =>
			document.querySelectorAll(".dis-trick .dis-tp").length));
		if (widest >= 3) break;
		const card = dpage.locator(".dis-seat .dis-card.play").first();   // a seat's, never a panel's
		if (await card.count() > 0) {
			await card.click({ timeout: 5_000 }).catch(() => {});
			await sleep(120);
			continue;
		}
		// Still bidding — dummy mode runs CLASSIC's auction (level, then
		// denomination, then Bid), so the shared helper drives it rather
		// than a hand-rolled click that only looked like it worked.
		if (await dpage.locator(".dis-bidgrid button").count() > 0) {
			await disBidCheaply(dpage);
			await sleep(200);
			continue;
		}
		// The defender's Double sits between the auction and trick 1.
		const stand = dpage.getByRole("button", { name: /^Let it stand$/ }).first();
		if (await stand.count() > 0) {
			await stand.click({ timeout: 5_000 }).catch(() => {});
		}
		await sleep(150);
	}
	check("a trick in a dummy room is three cards wide", widest >= 3,
		`widest trick seen: ${widest}`);
	check("the trick line counts to the mode's own length",
		/of 13\b/.test(await dpage.locator(".dis-trickinfo").first()
			.textContent().catch(() => "")),
		await dpage.locator(".dis-trickinfo").first().textContent().catch(() => ""));
	// THE WIDE DECK REACHED THE BROWSER. Dummy deals 40 cards -- the base 32
	// plus a 5 and a 6 in each suit, at ids 32..39 -- and a client that
	// still decoded ids as `suit*8 + rank` would render those eight as suit
	// 4 and 5, i.e. a blank glyph and an undefined rank, not an error. 39 of
	// the 40 are dealt, so a board mid-round holds at least seven of the
	// eight; asserting one is enough to catch a decoder that cannot see
	// them at all.
	const lows = await dpage.evaluate(() => {
		const seen = new Set();
		for (const el of document.querySelectorAll(".dis-card .dis-r"))
			seen.add(el.textContent.trim());
		return [...seen];
	});
	check("the wide deck's 5s and 6s render as themselves",
		lows.includes("5") || lows.includes("6"), JSON.stringify(lows));
	check("...and no card renders with an unknown rank or suit",
		lows.every((r) => ["5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"]
			.includes(r)), JSON.stringify(lows));
	// A DUMMY ROOM HAS NO TALON, and `shown` is an empty array there --
	// which is TRUTHY, so the panel rendered under a heading promising
	// cards with nothing beneath it.
	check("no talon panel in a room that has no talon",
		await dpage.locator(".dis-p-talon").count() === 0);
	// THE PHONE LAYOUT, measured rather than eyeballed. Three seats plus
	// the auction panel do not fit a pinned viewport, and the card size
	// budget divided by a hardcoded FOUR card rows -- so every card came
	// out half again too tall and the seats drew straight over the
	// auction. The assertion is geometric: no two sections of the table
	// may overlap, and no card may escape its own seat.
	await dpage.setViewportSize({ width: 390, height: 844 });
	await sleep(400);
	const phone = await dpage.evaluate(() => {
		const kids = [...(document.querySelector(".dis-table")?.children || [])]
			.map((el) => {
				const r = el.getBoundingClientRect();
				return { cls: String(el.className).slice(0, 20), top: r.top, bot: r.bottom };
			})
			.filter((k) => k.bot > k.top);
		const overlaps = [];
		for (let i = 1; i < kids.length; i++) {
			if (kids[i].top < kids[i - 1].bot - 1) {
				overlaps.push(`${kids[i - 1].cls}/${kids[i].cls}`);
			}
		}
		let escaped = 0;
		for (const seat of document.querySelectorAll(".dis-seat")) {
			const sr = seat.getBoundingClientRect();
			for (const c of seat.querySelectorAll(".dis-card")) {
				const cr = c.getBoundingClientRect();
				if (cr.bottom > sr.bottom + 1 || cr.top < sr.top - 1) escaped++;
			}
		}
		return {
			overlaps, escaped, sections: kids.length,
			sideways: document.documentElement.scrollWidth
				> document.documentElement.clientWidth + 1,
		};
	});
	check("the three-seat board does not overlap itself on a phone",
		phone.overlaps.length === 0 && phone.sections >= 4, JSON.stringify(phone));
	check("...and no card escapes its own seat", phone.escaped === 0,
		JSON.stringify(phone));
	check("...and the phone board does not scroll sideways",
		phone.sideways === false, JSON.stringify(phone));
	check("no page errors creating and playing a dummy room", derrors.length === 0,
		derrors[0]?.slice(0, 160) || "");
	await dctx.close();
}

// ── QUARTET, the fifth mode: four hands, two players ───────────────────────
// The Renaissance lesson a fourth time, and this mode has the most to prove
// of any of them. It deals FOUR hands off a 52-card deck, plays NINE tricks
// of four, adds a phase between the auction and trick 1, and ends with three
// cards still in every hand. None of that is covered by the Rust parity
// fixtures (two-seat), and `client_searchable` is false so no browser search
// touches it either -- what is here plus `test_quartet.py` is the coverage.
export async function dissonanceQuartet(log) {
	const ctx = await browser.newContext();
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "quartet-harness", name: "Quartet", guest: true, is_admin: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	await page.goto(`http://localhost:${PORT}/dissonance`, { waitUntil: "networkidle" });
	await page.waitForSelector(".dis", { timeout: 25_000 }).catch(() => {});
	await page.getByRole("button", { name: /new game|create/i }).first()
		.click({ timeout: 15_000 }).catch(() => {});
	await page.waitForSelector(".cm-seg", { timeout: 15_000 }).catch(() => {});
	for (const label of [/^VS AI$/, /^Easy$/, /^Quartet$/]) {
		await page.locator(".cm-seg .cm-seg-btn", { hasText: label }).first()
			.click({ timeout: 10_000 }).catch(() => {});
	}
	const picked = await page.evaluate(() =>
		[...document.querySelectorAll(".cm-seg .cm-seg-btn.sel")].map((b) => b.textContent.trim()));
	check("the create modal offers Quartet as a fifth mode",
		picked.includes("Quartet"), JSON.stringify(picked));
	await page.locator(".cm-create").first().click({ timeout: 15_000 }).catch(() => {});
	const dealt = await page.waitForSelector(".dis-bidgrid button, .dis-qmine", { timeout: 25_000 })
		.then(() => true).catch(() => false);
	check("a quartet room deals", dealt);

	// FOUR SEATS, and the redaction visible on the board: your own two hands
	// face up, the opponent's two face down. Publishing either of theirs
	// would delete the finesse, which is the mode's whole point, so this is
	// a rules assertion as much as a rendering one.
	const board = await page.evaluate(() => {
		const seat = (sel) => {
			const el = document.querySelector(sel);
			if (!el) return null;
			const r = el.getBoundingClientRect();
			return {
				visible: getComputedStyle(el).display !== "none" && r.height > 0,
				name: el.querySelector(".dis-seatname")?.textContent || "",
				faceUp: el.querySelectorAll(".dis-hand .dis-card:not(.back)").length,
				backs: el.querySelectorAll(".dis-hand .dis-card.back").length,
			};
		};
		return {
			mine: seat(".dis-qmine"), opp: seat(".dis-qopp"),
			seats: document.querySelectorAll(".dis-seat").length,
			piles: document.querySelectorAll(".dis-pile").length,
		};
	});
	check("the board draws four seats", board.seats === 4, JSON.stringify(board));
	check("the hand opposite you is face up, and is yours to play",
		!!board.mine && board.mine.visible && board.mine.faceUp === 12
		&& board.mine.backs === 0, JSON.stringify(board.mine));
	check("...and BOTH of the opponent's hands stay face down",
		!!board.opp && board.opp.backs === 12 && board.opp.faceUp === 0,
		JSON.stringify(board.opp));
	check("quartet deals no piles", board.piles === 0, JSON.stringify(board));

	// ── SORTED BY SUIT, AND FANNED ONLY AS MUCH AS THE ROW NEEDS ─────────
	// Card ids stopped being sortable when the deck grew: the base 32 are
	// `suit * 8 + rank`, but the wide deck's 5s and 6s sit at 32..39 and the
	// full deck's 2/3/4 at 40..51, appended so nothing older moved. Sorted
	// by id a quartet hand reads 7..A of every suit, THEN the 5s and 6s of
	// every suit, then the 2s/3s/4s -- four suits interleaved three times.
	const hand = await page.evaluate(() => {
		const seat = document.querySelector(".dis-qmine");
		const cards = [...seat.querySelectorAll(".dis-hand .dis-card")];
		const suits = cards.map((c) => c.querySelector(".dis-s")?.textContent?.trim() || "?");
		const r = cards.map((c) => c.getBoundingClientRect());
		const cw = r[0]?.width || 0;
		const steps = r.slice(0, -1).map((x, i) => r[i + 1].left - x.left);
		return { n: cards.length, suits,
			rows: new Set(r.map((x) => Math.round(x.top))).size,
			strip: steps.length && cw
				? Math.round(100 * (steps.reduce((a, b) => a + b, 0) / steps.length) / cw)
				: null };
	});
	// Each suit must appear as ONE contiguous run -- that is what "sorted by
	// suit" means, and it does not depend on which suit order is chosen.
	const runs = hand.suits.filter((s, i) => s !== hand.suits[i - 1]);
	check("a hand is sorted into suits", runs.length === new Set(runs).size,
		JSON.stringify(hand.suits));
	// A WRAPPED HAND IS THE FAILURE THIS GUARDS. It is invisible in a
	// screenshot -- it just looks like a fan -- and it doubles the seat's
	// height, which is what pushed a player's own hand off the screen.
	check("...and it lays out on a single row", hand.rows === 1,
		JSON.stringify({ rows: hand.rows, n: hand.n }));
	// ...without burying the cards to do it. The fan is solved from the row
	// space, so it is only ever as much overlap as the row actually needs.
	check("...without overlapping more than it has to",
		hand.strip !== null && hand.strip >= 35,
		`visible strip ${hand.strip}% of a card`);

	// Drive: auction -> the COMMIT phase -> double -> tricks. A phase with
	// no handler on the client is exactly where a room stalls forever, and
	// commit is the one phase no other mode has.
	let sawCommit = false;
	let widest = 0;
	const pipOrders = new Set();
	// SAMPLED DURING PLAY, not read at the end: the loop is long enough to
	// finish the round, and once the result panel is up `.dis-trickinfo` is
	// gone -- so reading it afterwards measures nothing and reports "".
	//
	// AND IT IS READ THROUGH `evaluate`, NOT `locator.textContent()`, which
	// is what hung this block for 24 minutes. A Playwright locator
	// AUTO-WAITS for its element: on a selector matching nothing,
	// `.textContent()` blocks for the full 30s default before rejecting,
	// and `.catch()` does not skip the wait -- it only swallows the result.
	// Inside a loop that runs long after the round has ended, that is 30s
	// an iteration. `evaluate` reads the DOM as it is right now and returns
	// immediately. (The `.count() > 0` guards below are safe for the same
	// reason -- `count()` does not auto-wait.)
	let trickLine = "";
	// A WALL-CLOCK BUDGET, not just an iteration count. Every click here
	// carries an actionability timeout, so a board that goes un-clickable
	// turns 160 iterations into 13 minutes -- which is exactly what a bad
	// CSS change did once, and it stalled the whole gate rather than
	// failing it. The loop is a best-effort drive; running out of budget
	// simply means the checks below report what they found.
	const deadline = Date.now() + 90_000;
	for (let i = 0; i < 160 && Date.now() < deadline; i++) {
		const snap = await page.evaluate(() => ({
			width: document.querySelectorAll(".dis-trick .dis-tp").length,
			info: document.querySelector(".dis-trickinfo")?.textContent || "",
			pips: [...document.querySelectorAll(".dis-seatname .dis-qorder")]
				.map((e) => e.textContent),
		}));
		widest = Math.max(widest, snap.width);
		trickLine = snap.info || trickLine;
		if (snap.pips && snap.pips.length === 4) pipOrders.add(snap.pips.join(""));
		if (await page.locator(".dis-bidgrid button").count() > 0) {
			await disBidCheaply(page);
			await sleep(200);
			continue;
		}
		// The commit panel: pick which hand leads, then confirm.
		const lead = page.getByRole("button", { name: /leads$/ }).first();
		if (await lead.count() > 0) {
			// THE SCREEN A PLAYER GOT STUCK ON. The two lead buttons were
			// `btn dis-annbtn` with no `btn-ghost`, and `.btn` is
			// `border: none` while `.dis-annbtn` only sets a border COLOUR
			// -- so they rendered as bare accent text that did not read as
			// buttons, with no selected state, while the go button stayed
			// disabled until one was picked. Three things have to hold. They are
			// the game kit's `.btn-outline` now (`.active` when picked), so
			// "painted" is a real border, read as computed style rather than as
			// whichever construction drew it.
			if (!sawCommit) {
				const pre = await page.evaluate(() => {
					const b = document.querySelector(".dis-auction .dis-annbtn");
					const go = document.querySelector(".dis-gobtn");
					const cs = b && getComputedStyle(b);
					return { border: cs ? `${cs.borderTopWidth} ${cs.borderTopStyle} ${cs.borderTopColor}` : "",
						ring: cs ? cs.boxShadow : "",
						goDisabled: !!go?.disabled, goText: go?.textContent.trim() || "" };
				});
				const bordered = /^[1-9][\d.]*px solid (?!rgba\([^)]*, 0\))/.test(pre.border);
				check("the lead buttons are painted, not bare text",
					bordered || /inset/.test(pre.ring), JSON.stringify(pre).slice(0, 160));
				check("...and the go button says what is missing until one is picked",
					pre.goDisabled && /which hand leads/i.test(pre.goText),
					JSON.stringify(pre));
			}
			sawCommit = true;
			await lead.click({ timeout: 5_000 }).catch(() => {});
			// WAIT FOR THE CONDITION, don't sleep a guessed interval. A fixed 200ms
			// made this check intermittently red — observed selected:true with
			// goDisabled:true, i.e. the click had landed and the button had simply
			// not re-rendered yet — and an intermittently red gate here is a failed
			// Pages deploy, which is this harness's most expensive failure mode. The
			// cap is generous and the assertion below is unchanged, so a button that
			// genuinely never frees still fails.
			// TWO races, not one: the button's `disabled` clears on the next render, and
			// its fill arrives over a CSS transition — read at t=0 the background is
			// still the transparent it is animating FROM, which is exactly the value
			// this check treats as "not visibly selected".
			await until(page, () => {
				const go = document.querySelector(".dis-gobtn");
				const sel = document.querySelector(".dis-annbtn.active");
				if (!sel || !go || go.disabled) return false;
				return getComputedStyle(sel).backgroundColor !== "rgba(0, 0, 0, 0)";
			}, 5_000);
			const post = await page.evaluate(() => {
				const sel = document.querySelector(".dis-annbtn.active");
				const go = document.querySelector(".dis-gobtn");
				return { selected: !!sel,
					filled: sel ? getComputedStyle(sel).backgroundColor : "",
					goDisabled: !!go?.disabled,
					pips: [...document.querySelectorAll(".dis-seatname .dis-qorder")]
						.map((e) => e.textContent) };
			});
			check("picking a hand visibly selects it and frees the go button",
				post.selected && !post.goDisabled
				&& !/rgba\(0, 0, 0, 0\)/.test(post.filled), JSON.stringify(post));
			check("...and the four seats number themselves 1-4 in play order",
				post.pips.length === 4
				&& new Set(post.pips).size === 4
				&& post.pips.slice().sort().join("") === "1234", JSON.stringify(post.pips));
			await page.getByRole("button", { name: /^Play it as dealt$/ }).first()
				.click({ timeout: 5_000 }).catch(() => {});
			await sleep(200);
			continue;
		}
		const stand = page.getByRole("button", { name: /^Let it stand$/ }).first();
		if (await stand.count() > 0) {
			await stand.click({ timeout: 5_000 }).catch(() => {});
			await sleep(150);
			continue;
		}
		// A SEAT'S card, never any `.play` card on the page. The commit panel's
		// swap cards are clickable too, and this branch runs AFTER the lead
		// check — so when the panel rendered between the two reads, the loop
		// picked a swap card instead of a lead, and a take with no give leaves
		// the go button disabled for good (every later pass then failed the same
		// check). Long frames widen that window (SCREENS_SLOW_FRAMES=50 hit it
		// every run); the other Dissonance blocks were always scoped this way.
		const card = page.locator(".dis-seat .dis-card.play").first();
		if (await card.count() > 0) {
			// CLICK THE VISIBLE STRIP, NOT THE CENTRE. A fanned hand lays each
			// card partly under the one before it -- that is the point of a
			// fan -- so with twelve cards the covered part reaches past the
			// middle and the centre belongs to the neighbour. Playwright
			// clicks centres by default and waits out its actionability
			// timeout when the point is covered, so the whole board read as
			// unclickable and no trick ever formed.
			// A human is unaffected: they tap what they can SEE, and the
			// visible strip is exactly the part that belongs to that card.
			const b = await card.boundingBox().catch(() => null);
			await card.click({
				timeout: 5_000,
				...(b ? { position: { x: Math.max(2, b.width - 6), y: b.height / 2 } } : {}),
			}).catch(() => {});
			await sleep(120);
			continue;
		}
		await sleep(150);
	}
	check("the commit phase is reachable and answerable in the browser", sawCommit);
	// THE NUMBERS HAVE TO FOLLOW THE LEAD. Whoever wins a trick leads the
	// next one, so the 1..4 on the seats re-orders as the round goes -- a
	// static numbering would be worse than none, since it would say the
	// wrong thing for most of the round.
	check("the play-order numbers re-order as the lead moves",
		pipOrders.size > 1,
		`orders seen: ${[...pipOrders].join("  ")}`);
	check("a trick in a quartet room is four cards wide", widest >= 4,
		`widest trick seen: ${widest}`);
	check("the trick line counts to the mode's own length -- nine, not thirteen",
		/of 9\b/.test(trickLine), JSON.stringify(trickLine));

	// THE FULL DECK REACHED THE BROWSER. Quartet deals all 52 -- the 2, 3
	// and 4 live at ids 40..51, appended so nothing older moved -- and a
	// client still decoding on the old block boundaries would draw them
	// with a blank glyph and an undefined rank rather than throwing. The
	// same failure the wide deck's 5s and 6s were guarded against.
	const ranks = await page.evaluate(() => {
		const seen = new Set();
		for (const el of document.querySelectorAll(".dis-card .dis-r"))
			seen.add(el.textContent.trim());
		return [...seen];
	});
	const ALL = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
	// COMMENTED OUT, deliberately, 2026-08-27 — do not restore as-is.
	//
	//   check("the full deck's low ranks render as themselves",
	//     ranks.some((r) => ["2", "3", "4"].includes(r)), JSON.stringify(ranks));
	//
	// It is a SAMPLED assertion over a random deal: it needs a 2, 3 or 4 to
	// land in the hands this seat can see, and when none does it fails while
	// nothing is wrong. Observed failing deals include
	// ["J","Q","5","A","6","K","8","9","7"] and
	// ["5","7","10","9","J","Q","K","6","A","8"]. It was failing often enough
	// to block three consecutive pushes, and a gate that cries wolf is worse
	// than no gate — it trains everyone to reach for --no-verify.
	//
	// Little is lost: the check below is what actually guards the thing this
	// pair exists for. A client still decoding on the OLD block boundaries
	// draws the 2/3/4 (ids 40..51) with a blank glyph and an undefined rank,
	// and `every(r => ALL.includes(r))` catches exactly that — on ANY deal,
	// not just one that happened to contain a low card. The commented line
	// only added "and we specifically saw one".
	//
	// TO RESTORE IT PROPERLY it needs a deterministic deal rather than a
	// bigger sample: seed the room, or assert against the DEALT hand from the
	// server payload instead of what this seat can see.
	check("no card renders with an unknown rank",
		ranks.length > 0 && ranks.every((r) => ALL.includes(r)), JSON.stringify(ranks));

	// A QUARTET ROOM HAS NO TALON -- its four out-cards are pure secrecy and
	// nobody is ever shown them. `shown` is an empty array, which is TRUTHY,
	// and that is how dummy mode once rendered a heading over nothing.
	check("no talon panel in a room that has no talon",
		await page.locator(".dis-p-talon").count() === 0);

	// ── ALL FOUR HANDS HAVE TO BE ON THE SCREEN ──────────────────────────
	// Four twelve-card hands is nearly twice the board any other mode draws,
	// and the first cut of this layout put a player's OWN hand below the
	// bottom of the viewport at every desktop size -- while every card on it
	// rendered perfectly, so nothing threw and no existing check noticed.
	// Geometry is the only thing that can see it.
	//
	// Measured at the desktop sizes, where a board is expected to fit whole.
	// Phones are allowed to scroll vertically (the three-seat board already
	// does) -- what is NOT allowed anywhere is a hand clipped inside its own
	// seat, a sideways scroll, or two sections drawn on top of each other.
	for (const [label, w, h] of [["desktop", 1440, 900], ["laptop", 1280, 800]]) {
		await page.setViewportSize({ width: w, height: h });
		await sleep(400);
		const geo = await page.evaluate(() => {
			const seats = [...document.querySelectorAll(".dis-seat")].map((el) => {
				const b = el.getBoundingClientRect();
				let escaped = 0;
				for (const c of el.querySelectorAll(".dis-card")) {
					const cr = c.getBoundingClientRect();
					if (cr.bottom > b.bottom + 1 || cr.top < b.top - 1) escaped++;
				}
				return { off: b.top < -1 || b.bottom > innerHeight + 1, escaped,
					h: Math.round(b.height) };
			});
			// AN OVERLAP NEEDS BOTH AXES. The railed desktop layout puts the
			// auction panel in its own COLUMN beside the seats, so a y-only
			// test reports every desktop board as broken.
			const kids = [...(document.querySelector(".dis-table")?.children || [])]
				.map((el) => el.getBoundingClientRect())
				.filter((b) => b.height > 0 && b.width > 0);
			let overlaps = 0;
			for (let i = 0; i < kids.length; i++)
				for (let j = i + 1; j < kids.length; j++) {
					const a = kids[i], b = kids[j];
					if (a.left < b.right - 1 && b.left < a.right - 1
						&& a.top < b.bottom - 1 && b.top < a.bottom - 1) overlaps++;
				}
			return { seats, overlaps,
				sideways: document.documentElement.scrollWidth
					> document.documentElement.clientWidth + 1 };
		});
		check(`all four hands are on screen at ${label} ${w}x${h}`,
			geo.seats.length === 4 && geo.seats.every((s) => !s.off),
			JSON.stringify(geo.seats));
		check(`...and no card escapes its seat at ${label}`,
			geo.seats.every((s) => s.escaped === 0), JSON.stringify(geo.seats));
		check(`...and no two sections overlap at ${label}`, geo.overlaps === 0,
			String(geo.overlaps));
		check(`...and the board does not scroll sideways at ${label}`,
			geo.sideways === false);
	}
	// On a phone the board may scroll, but nothing may be clipped or run off
	// the side -- the same bar the three-seat board is held to.
	//
	// MEASURED ON A LIVE BOARD, not on the round-end panel. By this point the
	// round is usually over, and quartet is the only mode whose hands still
	// HOLD cards then (every other plays all thirteen), so its seats are the
	// only ones with anything to spill when the result panel takes the
	// space -- a phone-only, round-end-only overflow of the reveal. Dealing
	// the next round puts a real board back, which is the state a player
	// spends the round in and the one worth guarding.
	const next = page.getByRole("button", { name: /next round/i }).first();
	if (await next.count() > 0) {
		await next.click({ timeout: 5_000 }).catch(() => {});
		await sleep(600);
	}
	await page.setViewportSize({ width: 390, height: 844 });
	await sleep(400);
	const ph = await page.evaluate(() => {
		let escaped = 0;
		const per = [];
		for (const seat of document.querySelectorAll(".dis-seat")) {
			const sr = seat.getBoundingClientRect();
			let n = 0;
			for (const c of seat.querySelectorAll(".dis-card")) {
				const cr = c.getBoundingClientRect();
				if (cr.bottom > sr.bottom + 1 || cr.top < sr.top - 1) n++;
			}
			escaped += n;
			per.push({ cls: (String(seat.className).match(/dis-q\w+/) || ["own"])[0],
				n, cards: seat.querySelectorAll(".dis-card").length,
				h: Math.round(sr.height) });
		}
		return { escaped, per,
			phase: (document.querySelector(".dis-table")?.className || "")
				.match(/ph-\w+/)?.[0] || "?",
			seats: document.querySelectorAll(".dis-seat").length,
			sideways: document.documentElement.scrollWidth
				> document.documentElement.clientWidth + 1 };
	});
	check("the four-hand board still draws four seats on a phone",
		ph.seats === 4, JSON.stringify(ph));
	check("...with no card escaping its seat", ph.escaped === 0, JSON.stringify(ph));
	check("...and no sideways scroll", ph.sideways === false, JSON.stringify(ph));

	check("no page errors creating and playing a quartet room",
		errors.length === 0, errors[0]?.slice(0, 160) || "");
	await ctx.close();
}

// ── Dissonance's client-searched tiers, in the browser ──────────────────────
// Dissonance is the only game here whose CARD PLAY runs client-side, and the
// whole path is invisible to Python: a module Worker loads wasm-pack glue, the
// glue fetches a .wasm from /wasm/, the page announces `client_ai_ready`, and
// the server then ships one armed decision at a time. Every failure in that
// chain degrades SILENTLY to the server's heuristic bot — a missing artifact,
// a stale filename, a CSP, a worker that throws — so the room keeps playing
// and keeps saying Hard. That is precisely why it needs a played game rather
// than a mounted screen.
//
// IT DRIVES **EXPERT**, NOT HARD, AND THAT IS STRICTLY MORE COVERAGE FOR THE
// SAME MINUTES. Expert is Hard plus a minimax over the auction, riding on the
// same armed request and the same wasm export — so an Expert game exercises
// every step Hard does AND the auction search on top. Hard's own difference
// is the ABSENCE of the `auction.search` block, which is a Python assertion
// (`test_expert.py`) and needs no browser. Playing both here would double the
// most expensive block in the gate to re-check the cheap half.
export async function dissonanceHard(log) {
	const ctx = await browser.newContext();
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "hard-harness", name: "Hard", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	const searches = [];
	// THE FORK, read off the socket itself. `ai_search` frames arriving but no
	// answers going back means the BROWSER failed; no frames at all means the
	// server never armed, which is a completely different fix. Guessing between
	// those two cost a whole session once.
	// DECISIONS, not frames. The armed request lives in ROOM STATE so every
	// re-broadcast re-ships it — that durability is the point of it, and it
	// means one decision can arrive on any number of frames. Counting frames
	// made `armed` a function of how many moves the harness happened to send
	// while the bot was thinking, so a perfectly-working tier that answered
	// all four of its decisions read as "answered 4 of 6 armed".
	const frames = { ai_search: 0, room_update: 0 };
	const decisions = new Set();
	const restated = new Set();   // any "needs/must take N pts" seen in play
	let ctSeen = false;           // ...and whether the contract box ever rendered
	const worthBad = new Set();   // any malformed "makes N · down for N"
	let worthSeen = false;        // ...and whether a priced row was ever shown
	//   (latched from the BID PICKER, which fills from local state on every
	//    bid, and from the standing-contract row sampled below)
	page.on("websocket", (ws) => {
		ws.on("framereceived", ({ payload }) => {
			if (typeof payload !== "string") return;
			if (payload.includes('"ai_search"')) {
				frames.ai_search++;
				for (const m of payload.matchAll(/"decision":\s*(\d+)/g)) decisions.add(m[1]);
			}
			if (payload.includes('"room_update"')) frames.room_update++;
		});
		ws.on("socketerror", (e) => errors.push(`ws: ${e}`));
	});
	page.on("pageerror", (e) => errors.push(String(e)));
	// Every console line, not just ours: a module worker that throws while
	// loading reports there and nowhere else.
	page.on("console", (m) => {
		const t = m.text();
		if (t.includes("client-AI")) searches.push(t);
		if (m.type() === "error" || /wasm|worker/i.test(t)) errors.push(`[${m.type()}] ${t.slice(0, 200)}`);
	});
	// Each answered decision logs its worker count, world count and latency —
	// the only visible sign the client tier ran, and the detail a failure here
	// needs (every other path is a silent return to the server bot).
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};

	await page.goto(`http://localhost:${PORT}/dissonance`, { waitUntil: "networkidle" });
	await page.waitForSelector(".dis", { timeout: 25_000 }).catch(() => {});
	// Count the protocol rather than infer it from the board: a game that
	// plays out perfectly is exactly what the fallback looks like.
	await page.evaluate(() => {
		window.__acts = [];
		const send = WebSocket.prototype.send;
		WebSocket.prototype.send = function (d) {
			try { window.__acts.push(JSON.parse(d).action); } catch {}
			return send.call(this, d);
		};
	});

	await page.getByRole("button", { name: /new game|create/i }).first()
		.click({ timeout: 15_000 }).catch(() => {});
	await page.waitForSelector(".cm-seg", { timeout: 15_000 }).catch(() => {});
	for (const label of [/^VS AI$/, /^Expert$/, /^Classic$/]) {
		await page.locator(".cm-seg .cm-seg-btn", { hasText: label }).first()
			.click({ timeout: 10_000 }).catch(() => {});
	}
	const picked = await page.evaluate(() =>
		[...document.querySelectorAll(".cm-seg .cm-seg-btn.sel")].map((b) => b.textContent.trim()));
	check("Expert is offered in the create modal", picked.includes("Expert"), JSON.stringify(picked));
	await page.locator(".cm-create").first().click({ timeout: 15_000 }).catch(() => {});
	await page.waitForSelector(".dis-bidgrid, .dis-trick", { timeout: 25_000 }).catch(() => {});

	// STOPS ON EVIDENCE, not on a finished game. What this block is for is
	// whether the browser answers the bot's decisions at all; six answers say
	// that as well as thirteen do, and playing the rest costs minutes of gate
	// time on a box already running the beat block's game and four WASM
	// workers. One round-trip per iteration for the same reason — at three or
	// four the loop spent its budget on latency and timed out mid-auction,
	// which reads identically to "the client never answered".
	const deadline = Date.now() + 240_000;
	const answered = async () => (await page.evaluate(
		() => window.__acts.filter((a) => a === "ai_move").length));
	while (Date.now() < deadline) {
		if (await answered() >= 4) break;
		const st = await page.evaluate(() => {
			const q = (s) => document.querySelector(s);
			if (q(".dis-result")) return { over: true };
			// THE DOUBLE PROMPT, when the BOT declared and this seat is the
			// defender. Unhandled it is a 240s stall that reports as "no
			// tricks were ever played" — and it went unseen from the day
			// Double shipped, because disBidCheaply overtakes through five
			// denominations before passing, so the harness almost always
			// wins the auction and the prompt goes to the server bot
			// instead. The deals where the bot outlasts all five overtakes
			// are real, just rare: two CI runs in a row finally drew one.
			// Decline, which is also what the server tier always answers.
			const dbl = [...document.querySelectorAll(".dis-auction button")]
				.find((b) => /^Let it stand$/.test(b.textContent.trim()));
			if (dbl) { dbl.click(); return { acted: true }; }
			// Stand pat FIRST: the swap panel shares `.dis-auction`.
			const pat = [...document.querySelectorAll("button")]
				.find((b) => /stand pat/i.test(b.textContent));
			if (pat) { pat.click(); return { acted: true }; }
			// Bidding needs BOTH signals, because each one alone has a state where
			// it is absent. The level grid disappears once this seat has named
			// all five denominations (per-player no-repeat) and only Pass is
			// left; and at the OPENING bid there is no Pass at all — the opener
			// must bid — while Bid stays disabled until a level and a
			// denomination are picked. Keying on either one alone parks the
			// harness in the auction until its deadline, which then reports as
			// "no tricks were ever played".
			const bidding = q(".dis-auction") && (q(".dis-bidgrid button")
				|| [...document.querySelectorAll(".dis-auction button")]
					.some((b) => !b.disabled && /^(Pass|Bid )/.test(b.textContent.trim())));
			if (bidding) return { bidding: true };
			const seats = document.querySelectorAll(".dis-seat");
			const card = seats[seats.length - 1]?.querySelector(".dis-card.play");
			if (card) { card.click(); return { acted: true }; }
			return {};
		});
		if (st.over) break;
		// THE TARGET MUST NOT BE RESTATED IN WORDS (2026-08-17). In classic and
		// minor the target IS the level, already on screen as a glyph, so any
		// line spelling it out says the same number twice. It was removed from
		// the auction panel, reported still visible, and found in TWO more
		// places -- the in-play contract box ("needs 2 pts") and the phone chip
		// ("must take 2 pts"), different words each time. Grepping one phrasing
		// is what let it survive twice, so this reads RENDERED text.
		//
		// SAMPLED EVERY TURN rather than once: the contract box only exists
		// during play, so a single check placed in the auction block passed
		// against elements that were not on screen yet -- vacuous in exactly
		// the place the bug lived. `ctSeen` is the non-vacuity latch and is
		// asserted below, so "never looked" fails as loudly as "found one".
		const rest = await page.evaluate(() => {
			const sel = ".dis-ctsub, .dis-chip, .dis-ctline, .dis-contractrow";
			const els = [...document.querySelectorAll(sel)];
			const bad = [];
			for (const el of els) {
				const t = el.textContent.replace(/\s+/g, " ").trim();
				if (/needs \d+ pts?|must take \d+ pts?/.test(t)) bad.push(t);
			}
			const worth = [...document.querySelectorAll(".dis-worth")]
				.map((el) => el.textContent.replace(/\s+/g, " ").trim());
			return { n: els.length, box: !!document.querySelector(".dis-ctsub"), bad, worth };
		});
		if (rest.box) ctSeen = true;
		for (const b of rest.bad) restated.add(b);
		// WHAT A BID IS WORTH, latched. A standing bid exists at some point in
		// every game, so sampling the whole game reaches the populated form
		// without depending on which seat opened.
		for (const t of rest.worth) {
			if (!t) continue;
			worthSeen = true;
			if (!/makes \d+ · down for \d+/.test(t)) worthBad.add(t);
		}
		if (st.bidding) {
			const pick = await disBidCheaply(page);
			if (pick) {
				worthSeen = true;
				if (!/makes \d+ · down for \d+/.test(pick)) worthBad.add(pick);
			}
			await sleep(250);
			continue;
		}
		await sleep(st.acted ? 120 : 250);
	}

	const acts = await page.evaluate(() => {
		const c = {};
		for (const a of window.__acts) c[a] = (c[a] || 0) + 1;
		return c;
	});
	check("the page announces it can search", (acts.client_ai_ready || 0) >= 1,
		JSON.stringify(acts));
	// The bot has thirteen cards to play and a couple of them are forced (the
	// server applies those itself without asking), so most — not all — of the
	// game must come back from the browser. Zero means the wasm never loaded.
	// EVERY ARMED DECISION, not an absolute count. The server only arms a
	// decision where the bot has a CHOICE — under mandatory follow-suit most
	// plays are forced and it applies those itself — so how many arrive is a
	// property of the DEAL. An absolute threshold failed on deals with more
	// forced moves while the tier was working perfectly, and read exactly like
	// the tier being broken. One in flight is tolerated: the loop stops on its
	// own count, so the server can arm one more behind it.
	const armed = decisions.size;
	check("the browser answered every decision the server armed",
		armed >= 3 && (acts.ai_move || 0) >= armed - 1,
		`${armed} decisions on ${frames.ai_search} frames · ${JSON.stringify(acts)} `
		+ `searches=${JSON.stringify(searches.slice(0, 2))} err=${JSON.stringify(errors.slice(0, 2))}`);
	// Each answer logs its worker count, world count and latency. Zero of those
	// with a live `client_ai_ready` is the wasm loading and the SEARCH failing,
	// which is a different fix from the socket never being armed.
	check("...and the searches really ran in the browser", searches.length >= armed - 1,
		`${searches.length} logged of ${armed} armed: ${JSON.stringify(searches.slice(0, 2))}`);
	// THE AUCTION SPECIFICALLY. Card decisions and auction decisions come back
	// on the same socket action, so a tier whose auction search failed and
	// whose card search worked answers most of the game and reads green here.
	// That is the exact shape of the Grand outage: `options_from_json` rejected
	// denomination 6, every skat auction answered nothing, and the room played
	// out on the server bot still labelled Hard. Auction answers log an option
	// count; card answers log a card.
	check("...including the auction, which is the Expert tier's whole difference",
		searches.some((s) => /options in/.test(s)),
		`no auction answer among ${searches.length}: ${JSON.stringify(searches.slice(0, 3))}`);
	check("no page errors driving the client-side search",
		!errors.some((e) => !e.startsWith("[info]")), errors.slice(0, 3).join(" | ").slice(0, 300));
	// NON-VACUITY FIRST, because this is the check that was already vacuous
	// once: if the contract box never rendered, the scan above proved nothing
	// and must say so rather than pass.
	check("the in-play contract box actually rendered (else the scan below is empty)",
		ctSeen, "no .dis-ctsub was ever on screen during the game");
	check("...and the target is never restated in words beside its own glyph",
		restated.size === 0, JSON.stringify([...restated].slice(0, 3)));
	check("a bid is priced before it is made: makes N, down for N",
		worthSeen, "no .dis-worth row ever carried text during the game");
	check("...and every priced row it showed was well-formed",
		worthBad.size === 0, JSON.stringify([...worthBad].slice(0, 3)));
	await ctx.close();
}

// ── Dissonance's completed-trick beat ───────────────────────────────────────
// A finished trick stays face up for TRICK_HOLD_MS before it moves to the
// side panel. It is a pure timing behaviour, so nothing in Python can see it
// and a mounted screen says nothing about it — and it shipped broken in two
// ways that only a played-out game exposes. (1) The hold stopped at phase
// `play`, so the trick that ENDS the game (the thirteenth, or the +2 that
// breaks a Null) was swapped for the result panel in the same frame: held
// 0ms, every other trick 700ms. (2) A player who answered inside the hold
// was leading the next trick behind a screen still showing the last one, so
// two finished tricks ran together with an 18ms frame between them.
// This plays a whole classic game AT FULL TILT — clicking the instant a card
// offers itself, which is the case that broke — and measures every dwell.
export async function dissonanceBeat(log) {
	const ctx = await browser.newContext();
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "hold-harness", name: "Hold", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};

	await page.goto(`http://localhost:${PORT}/dissonance`, { waitUntil: "networkidle" });
	await page.waitForSelector(".dis", { timeout: 25_000 }).catch(() => {});
	// Sample the middle of the board every frame and record each change. A
	// polling loop from Node cannot see a state that lasts one frame, which
	// is precisely the size of the bug.
	await page.evaluate(() => {
		window.__hold = [];
		// The RESULT PANEL is sampled on the same frames, because the end of
		// the game is where these two interact. `heldTrick` is set from an
		// effect, and React paints BEFORE effects run — so on the message
		// that ends the game the panel can paint for one frame before the
		// hold takes it back down, giving result -> last trick -> result.
		// One frame is invisible to any polling loop and easy to miss by
		// eye, which is exactly why it is recorded rather than watched.
		window.__resultFlips = [];
		// WHICH PANEL is on screen, every frame. A user reported a one-frame
		// blink of *something* just before the result — they explicitly were
		// NOT sure what, so this must not be built around a guess. It records
		// the known markers AND a short text digest of the centre panel, so
		// an intruder nobody predicted still identifies itself in the failure
		// message rather than only registering as "not what we expected".
		window.__panels = [];
		let lastPanel = null;
		const panelNow = () => {
			const has = (s) => !!document.querySelector(s);
			const marks = [
				has(".dis-valgrid") || has(".dis-bidgrid") ? "AUCTION" : "",
				has(".dis-denoms") ? "denoms" : "",
				has(".dis-clears") ? "clears" : "",
				has(".dis-reveal") ? "reveal" : "",
				has(".dis-result") ? "RESULT" : "",
				has(".dis-trick") ? "board" : "",
			].filter(Boolean).join("+");
			// The digest is what makes this open-ended: whatever paints, its
			// words come back with it.
			const mid = document.querySelector(".dis-mid, .dis-centre, .dis-table");
			const txt = (mid?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 60);
			return `${marks || "(no marker)"} :: ${txt}`;
		};
		const trickNow = () => {
			const t = document.querySelector(".dis-trick");
			return !t ? "-" : [...t.querySelectorAll(".dis-tp .dis-card")]
				.map((e) => e.textContent.trim()).join(" ") || "(none)";
		};
		// THE HOLD IS TIMED OFF THE DOM, NOT OFF FRAMES. A per-frame sampler
		// cannot tell "the hold was short" from "no frame was drawn": on
		// 2026-11-25 a CI runner under load drew nothing for ~750ms across the
		// end of one trick and the start of the next, so the sampler read
		// 1455ms then 144ms for two holds the timer had kept at 700 each
		// (1455 + 144 = two holds plus the click/bot gap). A MutationObserver
		// fires in the same task as React's commit, so its timestamp is when
		// the cards actually changed, frame or no frame -- and a starved
		// machine can only make the 700ms timer fire LATE, never early. Both
		// bugs this block exists for are DOM-level and still read here: the
		// last trick held 0ms, and two tricks run together with an 18ms gap.
		// The per-frame trace stays, for the panel/result checks (those are
		// about what PAINTED) and as the "as painted" margin in the name.
		window.__holdDom = [[performance.now(), trickNow()]];
		new MutationObserver(() => {
			const s = trickNow();
			const prev = window.__holdDom[window.__holdDom.length - 1][1];
			if (s !== prev) window.__holdDom.push([performance.now(), s]);
		}).observe(document.body, { childList: true, subtree: true, characterData: true });
		let last = null, lastRes = null;
		const tick = () => {
			const pnl = panelNow();
			if (pnl !== lastPanel) { window.__panels.push([Math.round(performance.now()), pnl]); lastPanel = pnl; }
			const s = trickNow();
			if (s !== last) { window.__hold.push([performance.now(), s]); last = s; }
			const res = !!document.querySelector(".dis-result");
			if (res !== lastRes) { window.__resultFlips.push([performance.now(), res]); lastRes = res; }
			requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	});

	await page.getByRole("button", { name: /new game|create/i }).first()
		.click({ timeout: 15_000 }).catch(() => {});
	await page.waitForSelector(".cm-seg", { timeout: 15_000 }).catch(() => {});
	for (const label of [/^VS AI$/, /^Normal$/, /^Classic$/]) {
		await page.locator(".cm-seg .cm-seg-btn", { hasText: label }).first()
			.click({ timeout: 10_000 }).catch(() => {});
	}
	await page.locator(".cm-create").first().click({ timeout: 15_000 }).catch(() => {});
	await page.waitForSelector(".dis-bidgrid, .dis-trick", { timeout: 25_000 }).catch(() => {});

	// THE AUCTION, MEASURED BEFORE A CARD IS PLAYED. Three claims, and they
	// are only checkable here — the panel is gone by trick 1.
	//
	//  * The ladder tops out at the mode's cap, in two rows of five. Classic
	//    ran 1..12 until 2026-08-10 (its parity ceiling); 11 and 12 were
	//    reachable but never bid, and twelve buttons is not a shape.
	//  * The panel sits BESIDE the cards on a desktop. It used to be a row
	//    between the two seats.
	//  * ...which is what lets the cards keep the PLAY size through every
	//    phase. They used to shrink for the auction and again for the
	//    round-end report, because the card budget was paying for the panel.
	const auc = await page.evaluate(() => {
		const x = (s) => { const e = document.querySelector(s); if (!e) return null;
			const r = e.getBoundingClientRect();
			return { x: Math.round(r.x), w: Math.round(r.width) }; };
		const grid = document.querySelector(".dis-bidgrid");
		const btn = grid ? grid.querySelector("button") : null;
		const card = document.querySelector(".dis-seat .dis-card");
		return {
			levels: [...document.querySelectorAll(".dis-bidgrid button")].map((b) => +b.textContent),
			btnW: btn ? btn.getBoundingClientRect().width : 0,
			gridW: grid ? grid.getBoundingClientRect().width : 0,
			gap: grid ? parseFloat(getComputedStyle(grid).columnGap) || 0 : 0,
			seat: x(".dis-seat"), panel: x(".dis-auction"),
			cardW: card ? Math.round(card.getBoundingClientRect().width) : 0,
		};
	});
	// WHO OPENS IS RANDOM (seats shuffle at the deal), so the full 1..10 is
	// only on screen when this seat opens; either way nothing above the cap
	// may be offered, and the keys are the same width in both cases.
	check("no bid above the mode's cap is ever offered",
		auc.levels.length > 0 && Math.max(...auc.levels) <= 10, JSON.stringify(auc));

	// THE STANDING-BID LINE (2026-08-17). It is ONE row -- "Ada 5♦" -- where it
	// used to be a contract row plus a separate "Ada needs 5 pts" beneath, and
	// the pre-bid state renders NOTHING where it used to say "no bid yet".
	//
	// OBSERVES ONLY. The first version of this bid, to force the standing
	// state -- which consumed this block's own turn and left the three level-pad
	// checks below reading an auction that had moved on. Never spend shared
	// state in a block that measures it.
	//
	// WHICH SEAT OPENS IS RANDOM, so both states are asserted rather than one
	// being waited for: empty when nothing stands, holder-plus-contract when
	// something does. The RESERVE is checked unconditionally off the computed
	// style, because that is the property that actually matters and it does not
	// depend on who opened -- an empty row now takes its height from
	// `min-height` alone, and if that is ever lost the row collapses to 0 and
	// the first bid of every auction shoves the keypad down. Which is exactly
	// the bug the old placeholders were shortened to avoid.
	const row = await page.evaluate(() => {
		const el = document.querySelector(".dis-contractrow");
		if (!el) return null;
		const c = el.querySelector(".dis-contract");
		return {
			reserve: parseFloat(getComputedStyle(el).minHeight) || 0,
			h: Math.round(el.getBoundingClientRect().height),
			text: el.textContent.trim(),
			holder: c?.querySelector(".dis-holder")?.textContent.trim() || "",
			chHeight: c ? Math.round(c.getBoundingClientRect().height) : 0,
			standing: !!document.querySelector(".dis-standing"),
		};
	});
	check("the contract row reserves its height in CSS, not with placeholder text",
		!!row && row.reserve >= 32, JSON.stringify(row));
	check(row?.text
		? "a standing bid is ONE line, holder and contract together"
		: "...and nothing at all is drawn before a bid stands",
		!!row && (row.text
			? (!!row.holder && row.chHeight <= row.reserve + 6)
			: row.h >= 32),
		JSON.stringify(row));
	check("...with no placeholder and no separate 'needs N pts' row",
		!!row && !/no bid yet|no contract yet|needs/.test(row.text) && !row.standing,
		JSON.stringify(row));

	// WHAT A BID IS WORTH, beside the keys (2026-08-17). Two rows: the
	// STANDING contract's price and the SELECTED bid's. The NUMBERS are
	// pinned against the engine in `tests/test_bid_worth.py`, which is where
	// arithmetic belongs; what can only fail here is the row rendering empty
	// or losing the height reserve it shares with the contract row above.
	const worth = await page.evaluate(() => {
		const rows = [...document.querySelectorAll(".dis-worth")];
		return {
			n: rows.length,
			reserved: rows.every((r) => r.getBoundingClientRect().height >= 12),
			texts: rows.map((r) => r.textContent.replace(/\s+/g, " ").trim()),
		};
	});
	// BOTH ROWS EXIST AND RESERVE THEIR HEIGHT. Whether they have TEXT here
	// depends on which seat opened, which is random -- so the populated form
	// is asserted in `dissonanceHard`, latched over a whole game, rather than
	// gambled on at one instant. (This check first demanded the text and CI
	// duly opened from the other seat, failing the render gate and skipping
	// the deploy: the feature was fine, the check was not.)
	check("the auction reserves a row for what a contract is worth",
		worth.n >= 1 && worth.reserved, JSON.stringify(worth));
	check("...and whatever it shows is a price, never a stray label",
		worth.texts.every((t) => t === "" || /makes \d+ · down for \d+/.test(t)),
		JSON.stringify(worth));

	// The ladder is centered FLEX at fifth-widths (2026-08-12), not a
	// 5-column grid — a responder's short legal set centers instead of
	// hugging the left edge beside dead tracks. Fifth-width keys are what
	// still make a full 1..10 ladder land as two rows of five.
	check("...and the keys are fifth-width, so a full ladder is two rows of five",
		auc.btnW > 0 && Math.abs(auc.btnW - (auc.gridW - 4 * auc.gap) / 5) <= 1.5,
		JSON.stringify(auc));
	check("the auction panel sits beside the cards, not between the seats",
		!!auc.panel && !!auc.seat && auc.panel.x >= auc.seat.x + auc.seat.w - 1,
		JSON.stringify(auc));

	// THE LEVEL PAD IS THE WHOLE LADDER AND IT DOES NOT MOVE (2026-08-14).
	// It used to render only the LEGAL levels, so the pad shrank and
	// re-flowed after every bid and the key under your thumb became a
	// different number — a misbid waiting to happen on a phone. Now every
	// rung is drawn and the illegal ones are disabled, which is how the
	// denominations were always drawn. Asserted as three facts: the pad is
	// the full ladder, an unreachable rung is present-but-disabled, and the
	// geometry is IDENTICAL across a bid landing (the property a shrinking
	// pad broke, and the only one a user actually feels).
	const padOf = () => page.evaluate(() => {
		const b = [...document.querySelectorAll(".dis-bidgrid button")];
		const one = b[0]?.getBoundingClientRect();
		// The panel's own children, so a failure NAMES the element that grew
		// rather than leaving a bare pixel delta to bisect by hand.
		const panel = document.querySelector(".dis-auction");
		const above = panel ? [...panel.children].map((c) =>
			`${c.className.split(" ")[0] || c.tagName}:${Math.round(c.getBoundingClientRect().height)}`
		).join(" ") : "";
		return {
			n: b.length,
			disabled: b.filter((x) => x.disabled).length,
			labels: b.map((x) => +x.textContent).join(","),
			x: one ? Math.round(one.x) : -1, y: one ? Math.round(one.y) : -1,
			above,
		};
	});
	const padBefore = await padOf();
	check("the level pad draws the whole 1..10 ladder, not just the legal set",
		padBefore.n === 10 && padBefore.labels === "1,2,3,4,5,6,7,8,9,10",
		JSON.stringify(padBefore));
	// The pad is SAMPLED THROUGH THE WHOLE GAME below rather than across one
	// driven bid, and the first version of this check is why: it bid once and
	// re-measured, but a single bid can END the auction (the bot passes), so
	// it read an empty pad and failed on a board that was perfectly correct.
	// The play loop already walks every auction state this room reaches --
	// several standing bids, both seats, and the next round's opening -- so
	// the samples come from there and the assertions run after it.
	// ...and NON-VACUITY, DETERMINISTICALLY. Asking the real auction to
	// visit two different legal sets is up to the deal: one run sampled
	// [0,0,1,2] and the next [4,4], so the same code failed on a board that
	// was correct — a flaky gate is worse than none. The claim is that the
	// pad's geometry does not depend on WHICH rungs are legal, so toggle
	// the disabled set in the DOM and re-measure: under the old
	// render-only-the-legal-set pad this was impossible to even ask, and
	// under this one it must be a no-op by construction.
	const pressure = await page.evaluate(() => {
		const g = document.querySelector(".dis-bidgrid");
		if (!g) return null;
		const btns = [...g.querySelectorAll("button")];
		if (!btns.length) return null;
		const geo = () => {
			const r = g.getBoundingClientRect(), b = btns[0].getBoundingClientRect();
			return [btns.length, Math.round(r.width), Math.round(r.height),
				Math.round(b.x), Math.round(b.y)].join("/");
		};
		const was = btns.map((b) => b.disabled);
		const before = geo();
		btns.forEach((b, i) => { b.disabled = i % 2 === 0; });
		const half = geo();
		btns.forEach((b) => { b.disabled = true; });
		const none = geo();
		btns.forEach((b, i) => { b.disabled = was[i]; });
		return { before, half, none, restored: geo() };
	});
	check("...and changing which rungs are legal cannot move the pad",
		!!pressure && pressure.before === pressure.half
		&& pressure.before === pressure.none
		&& pressure.before === pressure.restored,
		JSON.stringify(pressure));
	const padSamples = [padBefore];

	// EVERY BUTTON ON THIS BOARD IS VISIBLE, and `btn-ghost` was the one
	// variant that was not: the shared kit paints it `transparent` with
	// `--text-dim` text, which on the dark green board is an almost
	// invisible rectangle — the same failure as the nine bare `.btn`s this
	// file's CSS carries a note about, one variant along. Pass is the one
	// a player meets most, so it is the one gated. Nothing but a browser
	// can see this: the button renders, works, and reads fine in the DOM.
	// ASSERTED ON THE CLASS, VIA A PROBE, not on whichever button happens to
	// be on screen: at the opening there is no Pass at all (the opener must
	// bid), so the first version of this check read `null` and failed on a
	// perfectly good board. A probe mounted inside `.dis` measures the paint
	// the class actually applies, which is the thing that was broken.
	const ghost = await page.evaluate(() => {
		const host = document.querySelector(".dis");
		if (!host) return null;
		const b = document.createElement("button");
		b.className = "btn btn-ghost";
		b.textContent = "Pass";
		b.style.position = "absolute"; b.style.left = "-9999px";
		host.appendChild(b);
		const s = getComputedStyle(b);
		const alpha = (c) => {
			const m = c.match(/rgba?\(([^)]+)\)/);
			if (!m) return 1;
			const p = m[1].split(",").map((v) => parseFloat(v));
			return p.length > 3 ? p[3] : 1;
		};
		const out = {
			text: b.textContent.trim().slice(0, 12),
			bg: s.backgroundImage !== "none" ? "gradient" : s.backgroundColor,
			bgAlpha: s.backgroundImage !== "none" ? 1 : alpha(s.backgroundColor),
			borderAlpha: alpha(s.borderTopColor),
		};
		b.remove();
		return out;
	});
	check("a secondary button (Pass) is actually painted, not transparent",
		!!ghost && (ghost.bgAlpha > 0.05 || ghost.borderAlpha > 0.18),
		JSON.stringify(ghost));

	// THE RAIL CLASS AND THE RENDERED MIDDLE MUST AGREE. The desktop grid,
	// the card budget and the reserve all key on `dis-rail-*`, which the
	// renderer sets from the same conditions the middle's ternary branches
	// on -- two expressions of one fact, and the layout silently uses the
	// WRONG budget if they ever part (the class replaced `:has()`, which
	// could not drift because it read the DOM directly). Checked here and
	// again after the game is played out, so both the auction and the
	// play/report shapes are covered.
	const railAgrees = () => page.evaluate(() => {
		const t = document.querySelector(".dis-table");
		if (!t) return { err: "no table" };
		const cls = [...t.classList].find((c) => c.startsWith("dis-rail-"));
		const child = t.querySelector(":scope > .dis-result") ? "dis-rail-result"
			: t.querySelector(":scope > .dis-auction") ? "dis-rail-auction"
				: t.querySelector(":scope > .dis-playside") ? "dis-rail-play" : "none";
		return { cls, child, ok: cls === child };
	});
	const railAuc = await railAgrees();
	check("the table's rail class matches the middle it is rendering",
		railAuc.ok, JSON.stringify(railAuc));

	// A GAME SURFACE, NOT A DOCUMENT: no text selection anywhere on the
	// board, and no native tooltip on a card (hovering your own hand used
	// to pop "King of Spades" over the table a beat later). Inputs are the
	// deliberate exception — the lobby's room-code field is typed and
	// pasted into, and a field you cannot select in is broken.
	const sel = await page.evaluate(() => {
		// A FACE-UP card: the first `.dis-card` on the board is the
		// opponent's back, which carries no name by design.
		const card = document.querySelector(".dis-seat:last-of-type .dis-hand .dis-card")
			|| document.querySelector(".dis-card");
		const st = (e) => e ? getComputedStyle(e).userSelect : null;
		const inp = document.querySelector(".dis input");
		return { card: st(card), title: card?.getAttribute("title") ?? null,
			aria: !!card?.getAttribute("aria-label"), input: inp ? st(inp) : "n/a" };
	});
	check("nothing on the board is selectable, and a card has no tooltip",
		sel.card === "none" && sel.title === null && sel.aria, JSON.stringify(sel));

	// NO FACE-UP CARD IS DIMMED, in any form. Cards render identically whether
	// or not they are playable; legality lives in the `play` affordance and is
	// enforced server-side. Two earlier versions of this failed differently:
	// `opacity` let a pile's buried card show through its top (they sit
	// offset, so the two read as one smeared card), and the
	// `filter: brightness()` that replaced it kept the real problem, a hand
	// that read as two kinds of card. This guards the ABSENCE of all three.
	// Pure CSS, so nothing in Python sees it.
	//
	// SAMPLED DURING PLAY, not after. By the end of a round the piles are
	// empty and render placeholders -- no buried card behind anything, and
	// nothing dimmed -- so the check read as vacuous exactly when the round
	// ran to thirteen tricks and as fine when it settled early. It passed
	// locally on an early-settling deal and went red in CI on a complete one.
	let piles = null;
	const samplePiles = async () => {
		if (piles) return;
		const p = await page.evaluate(() => {
			const tops = [...document.querySelectorAll(".dis-piles .dis-pilewrap")]
				.map((w) => [...w.children].find((c) => c.classList.contains("dis-card")))
				.filter(Boolean);
			return {
				n: tops.length,
				dimmed: tops.filter((t) => t.classList.contains("dim")).length,
				seeThrough: tops.filter((t) => +getComputedStyle(t).opacity < 1).length,
				greyed: tops.filter((t) => getComputedStyle(t).filter !== "none").length,
				buried: document.querySelectorAll(".dis-buried").length,
			};
		});
		// Accept the first frame with a covered pile on the table. It must NOT
		// also require a dimmed top the way it used to: nothing is dimmed any
		// more, so that condition would never accept a sample and the check
		// would fail as "never caught a turn" rather than passing.
		if (p.n >= 3 && p.buried > 0) piles = p;
	};

	// ONE ROUND-TRIP PER ITERATION for the common case. This block runs right
	// after the Hard one, which leaves four WASM workers' worth of heat on the
	// box, and at three or four round-trips a turn the loop was spending its
	// budget on latency rather than on the game — it timed out during the
	// auction in CI while passing four times in a row locally. Reading the
	// state and playing a card in the same evaluate collapses that; the cards
	// are plain divs with an onClick, so there is no actionability to lose.
	const beatDeadline = Date.now() + 240_000;
	while (Date.now() < beatDeadline) {
		await samplePiles();
		const st = await page.evaluate(() => {
			const q = (s) => document.querySelector(s);
			if (q(".dis-result")) return { over: true };
			// THE DOUBLE PROMPT, when the BOT declared and this seat is the
			// defender. Unhandled it is a 240s stall that reports as "no
			// tricks were ever played" — and it went unseen from the day
			// Double shipped, because disBidCheaply overtakes through five
			// denominations before passing, so the harness almost always
			// wins the auction and the prompt goes to the server bot
			// instead. The deals where the bot outlasts all five overtakes
			// are real, just rare: two CI runs in a row finally drew one.
			// Decline, which is also what the server tier always answers.
			const dbl = [...document.querySelectorAll(".dis-auction button")]
				.find((b) => /^Let it stand$/.test(b.textContent.trim()));
			if (dbl) { dbl.click(); return { acted: true }; }
			// Stand pat FIRST: the swap panel shares `.dis-auction`.
			const pat = [...document.querySelectorAll("button")]
				.find((b) => /stand pat/i.test(b.textContent));
			if (pat) { pat.click(); return { acted: true }; }
			// Bidding needs BOTH signals, because each one alone has a state where
			// it is absent. The level grid disappears once this seat has named
			// all five denominations (per-player no-repeat) and only Pass is
			// left; and at the OPENING bid there is no Pass at all — the opener
			// must bid — while Bid stays disabled until a level and a
			// denomination are picked. Keying on either one alone parks the
			// harness in the auction until its deadline, which then reports as
			// "no tricks were ever played".
			const bidding = q(".dis-auction") && (q(".dis-bidgrid button")
				|| [...document.querySelectorAll(".dis-auction button")]
					.some((b) => !b.disabled && /^(Pass|Bid )/.test(b.textContent.trim())));
			if (bidding) return { bidding: true };
			const seats = document.querySelectorAll(".dis-seat");
			const card = seats[seats.length - 1]?.querySelector(".dis-card.play");
			if (card) { card.click(); return { acted: true }; }
			return {};
		});
		if (st.over) break;
		if (st.bidding) {
			// One sample per auction state the game passes through, so the
			// pad's invariants are asserted over real standing bids rather
			// than over one contrived one.
			padSamples.push(await padOf());
			await disBidCheaply(page); await sleep(250); continue;
		}
		await sleep(st.acted ? 90 : 200);
	}
	// THE PAD IS THE SAME TEN KEYS IN THE SAME PLACE, whatever is legal.
	const pads = padSamples.filter((p) => p.n > 0);
	check("...every auction state draws all ten rungs, in the same place",
		pads.length >= 2 && pads.every((p) => p.n === 10
			&& p.labels === "1,2,3,4,5,6,7,8,9,10"
			&& p.x === pads[0].x && p.y === pads[0].y),
		JSON.stringify(pads.slice(0, 4)));

	check("the piles were sampled with cards still on the table",
		!!piles && piles.buried > 0, JSON.stringify(piles));
	check("no face-up card is dimmed, greyed or see-through",
		!!piles && piles.dimmed === 0 && piles.seeThrough === 0
		&& piles.greyed === 0, JSON.stringify(piles));

	const trace = await page.evaluate(() => window.__hold);
	const domTrace = await page.evaluate(() => window.__holdDom);
	// Dwell of state i = when state i+1 replaced it. The last entry has no
	// successor, so it is dropped rather than guessed at.
	const dwellsOf = (tr) => tr.slice(0, -1).map((e, i) => ({
		cards: e[1], ms: Math.round(tr[i + 1][0] - e[0]) }))
		.filter((d) => d.cards.split(" ").length === 2);
	const shortestOf = (ds) => ds.reduce((a, b) => (b.ms < a.ms ? b : a), { ms: Infinity });
	// The ASSERTIONS read the DOM dwells (see `__holdDom`); the painted ones
	// are reported beside them, so a runner starving the renderer still shows.
	const dwells = dwellsOf(domTrace);
	const shortest = shortestOf(dwells);
	const painted = dwellsOf(trace);
	const shortestPainted = shortestOf(painted);
	// A failure here used to say only "0 finished tricks", which is the symptom
	// of three different causes (a stuck auction, a timed-out loop, a trick
	// area that stopped rendering) and told them apart not at all. Say where
	// it actually got to, so the next red run is one read rather than one
	// six-minute experiment.
	const stuck = await page.evaluate(() => ({
		mid: document.querySelector(".dis-auction, .dis-trick, .dis-result")?.className,
		turnbar: document.querySelector(".dis-turnbar")?.textContent,
		buttons: [...document.querySelectorAll(".dis-auction button")]
			.map((b) => `${b.textContent.trim().slice(0, 12)}${b.disabled ? "(off)" : ""}`).slice(0, 10),
		playable: document.querySelectorAll(".dis-card.play").length,
	}));
	check("a whole game was played out", dwells.length >= 8,
		`${dwells.length} finished tricks, ${trace.length} frames — ${JSON.stringify(stuck)}`);
	const railEnd = await railAgrees();
	check("...and the rail class still matches the middle at the report",
		railEnd.ok, JSON.stringify(railEnd));
	// THE CARDS ARE THE SAME SIZE AT THE END AS AT THE AUCTION. This is the
	// point of moving the panels into a rail: the board no longer redraws at
	// a different scale for the auction and again for the report, which it
	// did for as long as the middle column had to pay for them.
	const endW = await page.evaluate(() => {
		const c = document.querySelector(".dis-seat .dis-card");
		const p = document.querySelector(".dis-result");
		return { cardW: c ? Math.round(c.getBoundingClientRect().width) : 0,
			result: !!p, resultX: p ? Math.round(p.getBoundingClientRect().x) : null };
	});
	check("the cards never change size between the auction, play and the report",
		endW.cardW > 0 && endW.cardW === auc.cardW,
		JSON.stringify({ auction: auc.cardW, ...endW }));
	// The shortest dwell rides in the NAME, so it prints on success too, with
	// the shortest as PAINTED beside it. Timed off the DOM, load can only
	// lengthen a hold; the painted number is the one load erodes, and a gate
	// that shows that margin only once it has already failed gives no warning
	// that the runner is drifting.
	check(`every finished trick is held, even at full tilt (shortest ${shortest.ms}ms of 700, ${shortestPainted.ms}ms as painted)`,
		dwells.length >= 8 && shortest.ms >= 550,
		`shortest ${JSON.stringify(shortest)} of ${JSON.stringify(dwells.map((d) => d.ms))}`
		+ ` — as painted ${JSON.stringify(painted.map((d) => d.ms))}`);
	// The game-ending trick is the one this most easily loses: it arrives in
	// the same message as the result. Its dwell is the LAST two-card entry.
	check("the trick that ends the game is held too, not replaced by the result",
		dwells.length >= 8 && dwells[dwells.length - 1].ms >= 550,
		JSON.stringify(dwells[dwells.length - 1] || null));
	// ...AND THE RESULT PANEL MUST NOT FLASH BEFORE THAT HOLD. The check
	// above measures the hold once it starts, so it passes just as happily
	// when the panel painted a frame earlier and was yanked back down. That
	// is a visible blink of the final score before the last trick — the
	// user-reported "flash of something as the game ends". The panel should
	// appear exactly ONCE, so more than one on-flip is the bug.
	const flips = await page.evaluate(() => window.__resultFlips || []);
	const appearances = flips.filter(([, shown]) => shown).length;
	check("the result panel does not flash before the final trick's hold",
		appearances <= 1, `result panel appeared ${appearances}x: ${JSON.stringify(flips)}`);
	// WHAT PRECEDES THE RESULT MUST BE THE BOARD — whatever the intruder is.
	// Reported: "right before the contract made screen, a blink of something
	// for maybe one frame", with the reporter explicitly unsure what it was.
	// So this asserts the transition rather than the suspect: the last thing
	// on screen before the result should be the held final trick, and any
	// other state getting a frame in between fails and PRINTS ITSELF. The
	// flip-counter above cannot see this at all — the result still appears
	// exactly once either way. Not reproduced in classic vs bot over two
	// runs, so this is the net rather than a regression guard.
	const panels = await page.evaluate(() => window.__panels || []);
	const iRes = panels.findIndex(([, p]) => p.includes("RESULT"));
	const before = iRes > 0 ? panels[iRes - 1][1] : null;
	check("nothing gets a frame between the last trick and the result",
		iRes <= 0 || before.includes("board"),
		`the frame before RESULT showed: ${before} | tail=${JSON.stringify(panels.slice(-6))}`);
	// ── the round that just ended is one round of a MATCH ────────────────
	// A game is played to 100, so the result panel carries the running
	// standing and deals again rather than sending anyone to the lobby. One
	// round CAN settle it outright — a classic level-12 contract pays 144 —
	// so this must not assume there is a next round to play.
	const after = await page.evaluate(() => {
		const t = (s) => document.querySelector(s)?.textContent || "";
		return {
			match: t(".dis-match"),
			panel: t(".dis-p-match"),
			// The side panel's scorecard: one line per round banked. It is
			// fed by `match.rounds` off the wire, so a panel that renders
			// nothing is exactly what a field that never shipped looks like.
			card: [...document.querySelectorAll(".dis-mcard .dis-mrow")]
				.filter((r) => !r.classList.contains("dis-mrow-hd"))
				.map((r) => [...r.children].map((c) => c.textContent.trim())),
			next: [...document.querySelectorAll(".dis-result button")]
				.some((b) => /next round/i.test(b.textContent)),
			lobby: [...document.querySelectorAll(".dis-result button")]
				.some((b) => /back to lobby/i.test(b.textContent)),
		};
	});
	check("the result panel shows the match standing, not just the round",
		/Match to \d+/.test(after.match), JSON.stringify(after).slice(0, 200));
	// One round played, so one line — and it carries the four things the
	// running total on its own cannot say.
	check("the match panel lists the round that was just scored",
		after.card.length === 1 && after.card[0][0] === "1"
		&& after.card[0][1].length > 0
		// The declarer's trick points against their target. NEGATIVE is
		// ordinary — seven of thirteen tricks cost a point.
		&& /^-?\d+\/\d+$|^—$/.test(after.card[0][2])
		&& /^[+−]\d+$/.test(after.card[0][3]),
		JSON.stringify(after.card));
	check("a match still running offers the next round; a decided one does not",
		after.next !== /wins the match|Match drawn/.test(after.match) && after.lobby,
		JSON.stringify(after).slice(0, 200));
	if (after.next) {
		const before = await page.evaluate(() =>
			document.querySelector(".dis-p-match")?.textContent || "");
		await page.evaluate(() => [...document.querySelectorAll(".dis-result button")]
			.find((b) => /next round/i.test(b.textContent))?.click());
		let dealt = null;
		const dealBy = Date.now() + 15_000;
		while (!dealt && Date.now() < dealBy) {
			dealt = await page.evaluate(() => {
				const q = (s) => document.querySelector(s);
				if (q(".dis-result")) return null;      // still on the old round
				return q(".dis-auction")
					? { round: q(".dis-p-match")?.textContent || "" } : null;
			});
			if (!dealt) await sleep(250);
		}
		check("Next round deals again instead of ending the game", !!dealt,
			JSON.stringify(dealt));
		check("...and the match total carries across the deal",
			!!dealt && /Round 2/.test(dealt.round) && dealt.round !== before,
			`${before} -> ${dealt?.round}`);
		// The scorecard is the MATCH's, not the round's, so round 1's line
		// is still there while round 2 is being bid.
		const kept = await page.evaluate(() =>
			document.querySelectorAll(".dis-mcard .dis-mrow").length);
		check("...and round 1 stays on the scorecard through the next deal",
			kept === 2, `header + rows = ${kept}`);
	}

	// ── the DOUBLE-DUMMY figure ──────────────────────────────────────────
	// It lives in the ROUND'S STORY now (2026-08-13), not as a fifth column
	// on the scorecard — it prices one deal in one contract, so it belongs
	// where those hands are on screen. What is checked has not changed, and
	// both halves fail silently outside a browser: the figure RESOLVES (the
	// whole worker -> wasm -> odd_review chain degrades to a "Solving…" that
	// never fills, which is exactly what a missing export or a mis-shaped
	// deal looks like — and this room is vs the NORMAL bot, so the wasm
	// loads COLD here; the review must not lean on Hard's pool being
	// armed), and the answer is STABLE, since an exact solve must not move
	// across re-renders.
	{
		await page.evaluate(() => {
			const row = [...document.querySelectorAll(".dis-mcard .dis-mrow-open")][0];
			row?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
		});
		const ddText = () => page.evaluate(() => {
			const secs = [...document.querySelectorAll(".cm-panel .dis-story-sec")];
			const sec = secs.find((x) => /Double dummy/i.test(x.querySelector(".dis-story-hd")?.textContent || ""));
			const b = sec?.querySelector(".dis-story-ctline b");
			const t = b?.textContent.trim();
			return t && /^[+\u2212-]\d+$/.test(t) ? t : null;
		});
		const solved = await page.waitForFunction(() => {
			const secs = [...document.querySelectorAll(".cm-panel .dis-story-sec")];
			const sec = secs.find((x) => /Double dummy/i.test(x.querySelector(".dis-story-hd")?.textContent || ""));
			const b = sec?.querySelector(".dis-story-ctline b");
			const t = b?.textContent.trim();
			return t && /^[+\u2212-]\d+$/.test(t) ? t : null;
		}, null, { timeout: 25_000 }).then((h) => h.jsonValue()).catch(() => null);
		check("the round story's double-dummy figure resolves to a signed score",
			!!solved, String(solved));
		const cells = await page.evaluate(() => {
			// A ROW IS ONE LINE TALL. The scorecard's type grew from 0.72rem
			// to 0.8rem when the match got a column of its own, and the only
			// elastic field in the row is the declarer's name — which
			// ellipsises, so nothing can wrap. Measured rather than trusted:
			// this is exactly the change that would silently double a row.
			const cs = [...document.querySelectorAll(".dis-mcard .dis-mrow-ct")];
			const line = cs.length
				? Math.max(...cs.map((c) => c.getBoundingClientRect().height)) : 0;
			const card = document.querySelector(".dis-mcard");
			return {
				rows: document.querySelectorAll(".dis-mcard .dis-mrow:not(.dis-mrow-hd)").length,
				dd: document.querySelectorAll(".dis-mcard .dis-mrow-dd").length,
				hd: document.querySelector(".dis-mcard .dis-mrow-hd")?.children.length,
				lineH: Math.round(line),
				fontPx: card ? Math.round(parseFloat(getComputedStyle(card).fontSize)) : 0,
				// ...and the ROW still fits its column. The name ellipsises,
				// so a too-large type shows up here — the fixed-width number
				// columns push the grid past its box — long before it shows
				// up as a second line.
				overflowsX: card ? card.scrollWidth > card.clientWidth + 1 : null,
				// ...and the rows pack to the TOP. The card takes the slack in
				// its column now, and a grid stretches its auto rows by
				// default — which spread four played rounds evenly down a
				// 900px column instead of listing them.
				alignContent: card ? getComputedStyle(card).alignContent : null,
			};
		});
		check("a scorecard row is one line tall at the larger type",
			cells.fontPx >= 14 && cells.lineH > 0 && cells.lineH <= cells.fontPx * 1.7
				&& cells.overflowsX === false,
			JSON.stringify(cells));
		check("...and its rows pack to the top rather than spreading",
			cells.alignContent === "start", JSON.stringify(cells));
		check("every banked round is a four-column row",
			!!cells.rows && cells.dd === 0 && cells.hd === 4, JSON.stringify(cells));
		await sleep(700);
		const again = await ddText();
		check("...and the answer holds still across re-renders",
			again === solved, `first ${solved}, later ${again}`);
		// ...and it is NOT on the scorecard any more: a stale fifth column
		// there would mean the move half-happened.
		const noDd = await page.evaluate(() => ({
			cells: document.querySelectorAll(".dis-mcard .dis-mrow-dd").length,
			hd: document.querySelector(".dis-mcard .dis-mrow-hd")?.children.length,
		}));
		check("...and the scorecard is back to four columns without it",
			noDd.cells === 0 && noDd.hd === 4, JSON.stringify(noDd));
		await page.evaluate(() => {
			[...document.querySelectorAll(".cm-panel button, .cm-x, .cm-close")]
				.find((b) => /close|×/i.test(b.textContent || b.getAttribute("aria-label") || ""))?.click();
		});
		await sleep(300);

		// A scorecard row opens the ROUND STORY: the whole deal face up —
		// both hands, the piles, the talon with what the declarer was
		// shown, and the bidding. Right-click drives the same handler a
		// long-press fires (contextmenu), so it is the path asserted.
		await page.evaluate(() => {
			const row = [...document.querySelectorAll(".dis-mcard .dis-mrow-open")][0];
			row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
		});
		const story = await page.waitForFunction(() => {
			const panel = document.querySelector(".cm-panel .dis-story");
			if (!panel) return null;
			const cards = panel.querySelectorAll(".dis-card").length;
			const secs = [...panel.querySelectorAll(".dis-story-hd")].map((h) => h.textContent);
			return {
				cards,
				bids: panel.querySelectorAll(".dis-story-bid").length,
				shown: panel.querySelectorAll(".dis-story-shown").length,
				// A taken card sits in the declarer's hand row with its own
				// badge, so shown+took is the full "declarer saw three".
				took: panel.querySelectorAll(".dis-story-took").length,
				talon: secs.some((t) => /Out of play/i.test(t)),
				// The panel widened for the card rows; the create modal's
				// 372px would fold a seven-card hand onto three lines.
				wide: (document.querySelector(".cm-panel")?.getBoundingClientRect().width || 0) > 500,
			};
		}, null, { timeout: 8_000 }).then((h) => h.jsonValue()).catch(() => null);
		// 32 cards face up: 2×7 hands + 2×6 piles + 6 out. The declarer was
		// shown three of the six — outlined, and asserted by count.
		check("right-clicking a scorecard row lays the round out face up",
			!!story && story.cards === 32 && story.talon && story.bids >= 1 && story.wide,
			JSON.stringify(story));
		check("...with the three cards the declarer was shown outlined",
			!!story && story.shown + story.took === 3, JSON.stringify(story));

		// ── PAR ────────────────────────────────────────────────────────
		// The same deal solved in every denomination from BOTH sides: what
		// each player could have taken as declarer, and whether they could
		// have ducked to Null there. Twenty exact solves over a two-worker
		// pool, and every one of them is a synthetic contract whose payoff
		// IS the answer (`PAR_TERMS`) — so the failure this catches is the
		// chain going quiet: a reader that refuses the re-trumped deal, a
		// terms shape the wire drops, or a worker that never answers all
		// leave cells sitting on their placeholder forever, which reads as
		// a table that is merely still thinking.
		const par = await page.waitForFunction(() => {
			const t = document.querySelector(".cm-panel .dis-partable");
			if (!t) return null;
			const cells = [...t.querySelectorAll(".dis-parcell")];
			const nums = cells.map((c) => c.querySelector("b")?.textContent.trim());
			if (!cells.length || nums.some((n) => !n || !/^\d+$/.test(n))) return null;
			const rows = [...t.querySelectorAll(".dis-parden")].map((d) => d.textContent.trim());
			const playedIdx = cells.findIndex((c) => c.classList.contains("dis-parcell-played"));
			return {
				rows, cells: cells.length, nums,
				played: playedIdx >= 0 ? rows[Math.floor(playedIdx / 2)] : null,
				playedN: cells.filter((c) => c.classList.contains("dis-parcell-played")).length,
				// One number per column may be lit as that seat's best, and
				// it is only lit once the whole column has landed.
				top: cells.filter((c) => c.classList.contains("dis-parcell-top")).length,
				contract: document.querySelector(".cm-panel .dis-story-ctline b")?.textContent.trim(),
			};
		}, null, { timeout: 60_000 }).then((h) => h.jsonValue()).catch(() => null);
		check("the round story's par table solves every denomination from both sides",
			!!par && par.rows.length === 5 && par.cells === 10,
			JSON.stringify(par));
		// The contract that was really played is ringed, exactly once, in
		// its own denomination's row — the table's one anchor to the round
		// it is describing.
		check("...and rings the contract that was actually played",
			!!par && par.playedN === 1 && !!par.played
				&& (par.contract || "").includes(par.played),
			JSON.stringify(par));
		check("...and marks each side's best denomination",
			!!par && par.top >= 2, JSON.stringify(par));
		await page.evaluate(() => {
			document.querySelector(".cm-panel .cm-x")?.click();
		});
		const storyGone = await page.waitForFunction(
			() => !document.querySelector(".cm-panel .dis-story"),
			null, { timeout: 4_000 }).then(() => true).catch(() => false);
		check("...and the story closes", storyGone, "");
	}

	check("no page errors playing a game out", errors.length === 0,
		errors[0]?.slice(0, 160) || "");
	await ctx.close();
}

// ── Offline vs-AI (Spender Duel) ──────────────────────────────────────────
// Duel's offline stack: per-decision bot loop + the root-parallel search pool
// (nets embedded in the wasm — no model fetch) + a card-catalog localStorage
// cache. Seats are dealt randomly, so the scenario just waits for OUR turn
// (the bot's opening decision, if it goes first, runs the offline search),
// takes one token, and requires the bot's reply with the network OFF.
/* DISSONANCE OFFLINE — the referee runs in the browser, not just the AI.
 *
 * This is the block that would catch the failure the whole feature is built
 * to avoid: `classic.rs` refereeing a round through the wasm, priced by
 * pricing.js, with nothing answering. The Rust parity gate proves the RULES
 * agree with the server; only a browser can prove the three pieces are
 * actually wired to each other, and the ways they can fail (a worker that
 * never loads, a view the board cannot render, a bot loop that never arms)
 * all look like a game that simply sits there.
 */
export async function offlineDissonance(log) {
	const ctx = await browser.newContext();
	await ctx.addInitScript((user) => {
		localStorage.setItem("spender_user", user);
	}, JSON.stringify({ id: "dis-offline-harness", name: "DisOff", guest: true }));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	let searched = false;
	const aiLines = [];
	page.on("console", (m) => {
		const t = m.text();
		// BOTH log prefixes: the card path says "dissonance", the auction
		// path still says "oddtrick" (an export-era name the artifact keeps).
		if (/client-AI/.test(t)) { searched = true; aiLines.push(t.slice(0, 120)); }
	});
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};

	await page.goto(`http://localhost:${PORT}/offline`, { waitUntil: "load" });
	await page.waitForSelector(".offline-panel", { timeout: 20_000 }).catch(() => {});

	// EVERY GAME IN THE PICKER IS REACHABLE ON A PHONE, and this is measured
	// rather than assumed because the failure is silent and total: the base
	// `.cm-seg` is `overflow:hidden` with `nowrap` buttons, so an option past
	// the fold cannot be scrolled to, swiped to, or seen. Adding Dissonance
	// made four options 485px wide in a 330px box at 390px — the last one
	// ending 154px past the edge — and the only symptom was a game that did
	// not appear to exist. A DOM check would have passed the whole time, so
	// this compares rectangles.
	await page.setViewportSize({ width: 390, height: 844 });
	await sleep(200);
	const picker = await page.evaluate(() => {
		const seg = document.querySelector(".cm-seg");
		if (!seg) return { missing: true };
		const box = seg.getBoundingClientRect();
		return {
			clipped: seg.scrollWidth > seg.clientWidth + 1,
			outside: [...seg.querySelectorAll(".cm-seg-btn")]
				.filter((b) => {
					const r = b.getBoundingClientRect();
					return r.right > box.right + 1 || r.left < box.left - 1;
				})
				.map((b) => b.textContent.trim()),
			n: seg.querySelectorAll(".cm-seg-btn").length,
		};
	});
	check("every offline game is reachable in the picker on a phone",
		!picker.missing && !picker.clipped && picker.outside?.length === 0 && picker.n >= 4,
		JSON.stringify(picker));
	await page.setViewportSize({ width: 1280, height: 900 });
	await sleep(200);

	await page.locator(".cm-seg button", { hasText: "Dissonance" }).click({ timeout: 10_000 }).catch(() => {});
	await page.locator(".cm-create", { hasText: "Start Game" }).click({ timeout: 10_000 }).catch(() => {});
	const mounted = await page.waitForSelector(".dis", { timeout: 25_000 })
		.then(() => true).catch(() => false);
	check("a local Dissonance game mounts the board", mounted);
	check("...at its /offline/<LOCALID> URL",
		/^\/offline\/LOCAL[A-Z0-9]+$/.test(new URL(page.url()).pathname),
		new URL(page.url()).pathname);
	if (!mounted) {
		check("no page errors dealing an offline round", errors.length === 0,
			errors[0]?.slice(0, 200) || "");
		await ctx.close();
		return;
	}

	// THE DEAL CAME OUT OF THE WASM, and it is a real one: two seats, seven
	// cards in the near hand and its three piles. A referee that answered
	// with an empty or half-built view would still "mount".
	const dealt = await page.evaluate(() => {
		const seats = [...document.querySelectorAll(".dis-table .dis-seat")];
		const near = seats[seats.length - 1];
		return {
			seats: seats.length,
			hand: near?.querySelectorAll(".dis-hand .dis-card").length ?? 0,
			piles: near?.querySelectorAll(".dis-pilewrap").length ?? 0,
		};
	});
	check("the local referee dealt a real hand", dealt.seats === 2 && dealt.hand === 7,
		JSON.stringify(dealt));

	// Drive the round the way `dissonanceBeat` does — the same button names
	// and the same `.dis-seat .dis-card.play` affordance, so this block is
	// testing the REFEREE rather than a second idea of how the board works.
	const step = async (name) => {
		const b = page.getByRole("button", { name }).first();
		if (await b.count() === 0) return false;
		await b.click({ timeout: 5_000 }).catch(() => {});
		await sleep(220);
		return true;
	};
	// THE NETWORK GOES OFF ONCE THE POOL HAS LOADED, not before, and that is
	// a property of the HARNESS rather than a softening of the claim.
	// localhost runs no service worker, so a page taken offline before its
	// workers have fetched `dissonance-worker.js` and the 300KB wasm can
	// never load them — the bot then answers nothing and the round stalls in
	// the auction, which is exactly what this block did on its first run and
	// is an artifact of the harness, not of the feature. In the product the
	// hub's Download button has already put both in the SW cache. Everything
	// after the flip — the referee, the search, the trick fold, the save —
	// runs with nothing answering.
	let offlineFrom = -1;
	let reachedPlay = false, played = 0;
	for (let i = 0; i < 160; i++) {
		if (offlineFrom < 0 && searched) {
			await ctx.setOffline(true);
			offlineFrom = i;
		}
		if (!reachedPlay && await page.locator(".dis-trickinfo").count() > 0) reachedPlay = true;
		if (played >= 3 && offlineFrom >= 0) break;
		// The bid pad first: either seat may open, so the harness bids
		// whenever it is offered one.
		if (await page.locator(".dis-bidgrid button:not([disabled])").count() > 0) {
			await disBidCheaply(page);
			await sleep(260);
			continue;
		}
		if (await step(/^Stand pat$/)) continue;          // decline the swap
		if (await step(/^Let it stand$/)) continue;       // decline the Double
		if (await step(/^Pass$/)) continue;               // settle the auction
		const card = page.locator(".dis-seat .dis-card.play").last();
		if (await card.count() > 0) {
			await card.click({ timeout: 5_000 }).catch(() => {});
			played += 1;
			await sleep(400);
			continue;
		}
		await sleep(400);                                  // the bot is thinking
	}
	// WHAT THE BOARD WAS SHOWING, so a stall says which phase it stalled in
	// rather than "false". A round that never leaves the auction and one
	// that never gets a card back from the bot are different bugs.
	const stuck = await page.evaluate(() => ({
		bidPad: !!document.querySelector(".dis-bidgrid"),
		myKeys: document.querySelectorAll(".dis-bidgrid button:not([disabled])").length,
		buttons: [...document.querySelectorAll("button")].map((b) => b.textContent.trim())
			.filter(Boolean).slice(0, 8),
		contract: document.querySelector(".dis-contract")?.textContent?.trim() || "",
		trick: document.querySelector(".dis-trickinfo")?.textContent?.trim() || "",
		playable: document.querySelectorAll(".dis-seat .dis-card.play").length,
		// THE REFEREE'S REFUSAL, if it made one: the driver surfaces an
		// illegal move as a toast rather than throwing, so without this a
		// rejected bot move looks exactly like a bot that never answered.
		toast: document.querySelector(".toast")?.textContent?.trim() || "",
	}));
	check("the round reaches trick 1", reachedPlay,
		JSON.stringify(stuck) + " ai=" + JSON.stringify(aiLines.slice(0, 3)));
	check("...and the network was off for it", offlineFrom >= 0,
		"the search pool never loaded, so the block never went offline");
	// EVERY CARD AFTER THE FIRST IS THE PROOF: to be offered a second one,
	// the referee had to apply ours, see whose turn it was, arm a decision,
	// take the search's answer and fold the trick — the whole loop, with
	// nothing answering.
	check("cards play through the local referee, and the bot answers", played >= 2,
		`played ${played} ${JSON.stringify(stuck)}`);
	const trickNo = await page.locator(".dis-trickinfo").first().textContent().catch(() => "");
	check("...and the round advances past trick 1 with no network",
		/Trick ([2-9]|1[0-3]) of 13/.test(trickNo), trickNo);
	check("...with the search really running in this browser", searched,
		"no [dissonance client-AI] line — the bot fell through to nothing");

	// A save survives a reload, which is the difference between a game and a
	// tab. (Back online only for the assets: localhost has no service worker.)
	await ctx.setOffline(false);
	await page.reload({ waitUntil: "load" }).catch(() => {});
	const resumed = await page.waitForSelector(".dis", { timeout: 25_000 })
		.then(() => true).catch(() => false);
	check("the local game resumes after a reload", resumed);

	// THE BOT DECLARES, which forces the one phase the round above only sampled.
	// A classic declarer always gets the SWAP, and offline once handed it to the
	// card search: the pool answered "play card N", the referee refused it in the
	// swap phase, nothing re-armed, and the round froze with no button to press
	// — the Pages failure on edd28958, which looked like a flake only because an
	// offline deal is random and the bot declares on some of them.
	// So these rounds bid only when forced (a classic opener may not pass) and
	// pass otherwise. WHO DECLARED is read off the prompt the human is given:
	// a human declarer gets the swap panel ("Stand pat"), a human DEFENDER gets
	// the Double ("Let it stand"). A round the human ends up declaring is thrown
	// away for a fresh deal; a round the bot declares must reach trick 1.
	// Asserted, not sampled: no bot-declared round in four deals is a failure.
	const botRound = { games: 0, humanDeclared: 0, botDeclared: false, reached: false, contract: "" };
	for (let game = 0; game < 4 && !botRound.reached; game++) {
		botRound.games += 1;
		await page.goto(`http://localhost:${PORT}/offline`, { waitUntil: "load" });
		await page.waitForSelector(".offline-panel", { timeout: 20_000 }).catch(() => {});
		await page.locator(".cm-seg button", { hasText: "Dissonance" }).click({ timeout: 10_000 }).catch(() => {});
		await page.locator(".cm-create", { hasText: "Start Game" }).click({ timeout: 10_000 }).catch(() => {});
		await page.waitForSelector(".dis", { timeout: 25_000 }).catch(() => {});
		const by = Date.now() + 60_000;
		while (Date.now() < by) {
			if (await page.locator(".dis-trickinfo").count() > 0) { botRound.reached = botRound.botDeclared; break; }
			if (await page.getByRole("button", { name: /^Stand pat$/ }).count() > 0) { botRound.humanDeclared += 1; break; }
			if (await page.locator(".dis-bidgrid").count() > 0) {
				const pass = page.getByRole("button", { name: /^Pass$/ }).first();
				if (await pass.count() > 0) await pass.click({ timeout: 5_000 }).catch(() => {});
				else await disBidCheaply(page);       // the opener must bid in classic
				await sleep(250);
				continue;
			}
			if (await step(/^Let it stand$/)) { botRound.botDeclared = true; continue; }
			await sleep(300);                              // the bot is thinking
		}
		botRound.contract = await page.evaluate(() => document.querySelector(".dis-contract")?.textContent?.trim() || "");
		// Out of time with a contract standing and no prompt for us: the auction
		// ended in the bot's favour and it never finished its own turn. That IS
		// the freeze (the swap comes before our Double prompt, so a bot stuck in
		// it never shows "Let it stand"). Say so, and stop dealing.
		if (!botRound.reached && Date.now() >= by && botRound.contract) { botRound.stalledAfter = botRound.contract; break; }
		if (botRound.botDeclared) break;                   // reached or stalled: that is the answer
	}
	check("when the bot declares, it takes its swap and the round reaches trick 1",
		botRound.botDeclared && botRound.reached, JSON.stringify(botRound));

	check("no page errors playing offline", errors.length === 0,
		errors[0]?.slice(0, 200) || "");
	await ctx.close();
}
