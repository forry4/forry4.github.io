import { PORT, sleep, browser, shell } from "./harness.mjs";

// Rag Tag: create a game against the bot and play a whole round through --
// draft, who-leads, the fight animation, and a BUILD! submission. The point
// is that this game is SIMULTANEOUS, so there is no "your turn" to wait on:
// every prompt appears because the server said `you_owe`, and a client that
// re-derived it would show the wrong one. Only a real play-through catches
// that; mounting the route proves nothing about it.
export async function ragtagFight(log) {
	const ctx = await browser.newContext();
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "ragtag-harness", name: "RagHarness", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text()}`); });
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(`ragtag: ${name}`); log(`  FAIL ${name}  ${detail}`); }
	};

	await page.goto(`http://localhost:${PORT}/ragtag`, { waitUntil: "networkidle" });
	await page.waitForSelector(".lby-create-row", { timeout: 25_000 }).catch(() => {});
	check("lobby reachable by URL", await page.locator(".lby-create-row").count() > 0);

	// The rules panel, and the claim is that NO PART OF IT IS BLANK. Rag Tag
	// passed bare strings to `RulesFacts`, whose items are read as {k, v}, so
	// three of its sections rendered as EMPTY boxes -- present, correctly
	// styled, and saying nothing. That is the failure this check exists for,
	// and it is a property of every item list in the panel rather than of the
	// facts strip: `RulesDefs` reads {t, d} and fails the same silent way.
	//
	// The check used to read `.rl-fact` alone. The rulesets now open on Goal of
	// the Game with no facts strip at all (this file's panel has none), so that
	// selector matches nothing -- and `length > 0` would have failed for the
	// RIGHT reason on the WRONG claim. It walks the definition lists instead,
	// which is where the same bug lives and which this panel is mostly made of.
	await page.locator(".lby-create-row button", { hasText: /rules/i }).first()
		.click({ timeout: 10_000 }).catch(() => {});
	await sleep(500);
	const panelText = await page.evaluate(() => {
		const words = (el) => (el.textContent || "").trim();
		// Every item list entry, both halves, plus the facts strip if a panel
		// ever grows one back. A blank one is the bug; an ABSENT one is not.
		return {
			secs: document.querySelectorAll(".rl-sec").length,
			cells: [...document.querySelectorAll(".rl-dl dt, .rl-dl dd, .rl-fact")]
				.map(words),
			emptySecs: [...document.querySelectorAll(".rl-sec")]
				.filter((s) => words(s).length < 20).map((s) => words(s).slice(0, 30)),
		};
	});
	const blank = panelText.cells.filter((t) => t.length < 3);
	check("the rules panel opens, and no part of it is blank",
		panelText.secs > 5 && panelText.cells.length > 10
		&& blank.length === 0 && panelText.emptySecs.length === 0,
		`${panelText.secs} sections, ${panelText.cells.length} list cells, `
		+ `${blank.length} blank, empty sections ${JSON.stringify(panelText.emptySecs)}`);
	await page.keyboard.press("Escape").catch(() => {});
	await sleep(300);

	await page.locator(".lby-cta").click({ timeout: 15_000 }).catch(() => {});
	await page.waitForSelector(".cm-create", { timeout: 15_000 }).catch(() => {});
	await page.locator(".cm-create").click({ timeout: 15_000 }).catch(() => {});

	// Draft: two picks, and the second hand is the one the bot passed across.
	//
	// The picks are DELIBERATE, not "whatever is first". Two of the board-panel
	// checks below are conditional on who was drafted — a ring is only drawn by
	// a fighter who has one, and only the Fey Folk have Characters — and a
	// conditional nothing reached is a green tick over an untested claim. That
	// used to be covered by the draft being random: see it eventually, over many
	// runs. The deal is SEEDED now (see GAMES_DEAL_SEED above), which buys the
	// determinism this gate needed and takes "eventually" away with it — an
	// unlucky seed would park those two checks at zero for good. So reach for the
	// fighters that exercise them instead of hoping, and ASSERT below that both
	// were reached. Which fighter is drafted is not what this block tests; what
	// their board panel renders is.
	const WANTED = [/fey folk/i, /joan/i];
	let drafted = 0;
	for (let round = 0; round < 2; round++) {
		await page.waitForSelector(".rt-prompt .rt-pick", { timeout: 25_000 }).catch(() => {});
		const picks = page.locator(".rt-prompt .rt-pick");
		const n = await picks.count();
		if (n === 0) break;
		const labels = await picks.allInnerTexts().catch(() => []);
		const wanted = labels.findIndex((t) => WANTED.some((re) => re.test(t)));
		await picks.nth(wanted >= 0 ? wanted : 0).click().catch(() => {});
		drafted += 1;
		await sleep(700);
	}
	check("drafted two fighters", drafted === 2, `made ${drafted} pick(s)`);

	// The Fey Folk ask for a Character before anything else; if they were
	// drafted the same prompt shape answers it, so this loop covers both.
	for (let i = 0; i < 3; i++) {
		const heading = await page.locator(".rt-prompt h3").first().innerText().catch(() => "");
		if (!/Who leads/i.test(heading) && await page.locator(".rt-prompt .rt-pick").count() > 0
			&& /Character/i.test(heading)) {
			await page.locator(".rt-prompt .rt-pick").first().click().catch(() => {});
			await sleep(600);
		} else break;
	}

	// Who leads.
	await page.waitForSelector(".rt-prompt .rt-pick", { timeout: 20_000 }).catch(() => {});
	const leadHd = await page.locator(".rt-prompt h3").first().innerText().catch(() => "");
	check("asked who leads", /leads/i.test(leadHd), `heading was "${leadHd}"`);
	await page.locator(".rt-prompt .rt-pick").first().click().catch(() => {});

	// The fight resolves server-side and arrives as beats. It is played back
	// BY HAND -- one click a turn -- so the two things worth gating are that
	// it does NOT advance on its own, and that the next decision is held back
	// until the last turn is on screen. Both are behaviour a passing render
	// test would happily miss.
	await page.waitForSelector(".rt-stage", { timeout: 25_000 }).catch(() => {});
	check("the stage appears", await page.locator(".rt-stage").count() > 0);

	const turnsThisRound = await page.locator(".rt-steps .rt-step").count();
	check("a step marker per turn", turnsThisRound >= 2, `${turnsThisRound} markers`);

	// A TURN is played out one ACTION at a time -- a card that attacks, heals and
	// burns is one decision and three things to watch, and it used to land in a
	// single frame, every bar, total and token jumping to the sum together. The two
	// halves of that are asserted separately because they fail differently: the
	// ribbon has to GROW inside one turn (the actions arrive), and the turn counter
	// has to HOLD (a turn boundary is still a click, so the fight cannot run away
	// from the player). One check waiting on both would prove neither.
	const liveLines = () => page.locator(".rt-ribbon .rt-rib").count();
	const firstTurnText = await page.locator(".rt-turnno").first().innerText().catch(() => "");
	const ribbonAtOnce = await liveLines();
	const actLabel = await page.locator(".rt-actno").first().innerText().catch(() => "");
	await sleep(2200);
	const ribbonLater = await liveLines();
	const stillTurnText = await page.locator(".rt-turnno").first().innerText().catch(() => "");
	check("the fight does not advance a TURN on its own",
		firstTurnText === stillTurnText && /1\b/.test(stillTurnText),
		`was "${firstTurnText}", now "${stillTurnText}"`);
	// Gated on the counter READ AT THE START, not merely on its presence: a turn
	// with one action has nothing to stagger, and a harness that arrived late
	// enough to find the turn already finished would otherwise fail for being
	// slow. "action 1 of 4" is the only state that proves anything here.
	const acts = /action (\d+) of (\d+)/.exec(actLabel);
	if (acts && Number(acts[1]) < Number(acts[2])) {
		check("the actions of a turn arrive one at a time, not all at once",
			ribbonLater > ribbonAtOnce,
			`${ribbonAtOnce} -> ${ribbonLater} ribbon lines; counter was "${actLabel}"`);
	}

	// Whatever turn is on the stage, let it FINISH playing before reading anything
	// off the boards. Every check below compares two board states, and one read
	// mid-action is a false failure that looks exactly like the bug this block
	// exists to catch.
	const settled = async () => {
		await sleep(150);            // let the click render before believing the DOM
		for (let i = 0; i < 40; i++) {
			if (await page.locator(".rt-actno-live").count() === 0) return;
			await sleep(250);
		}
	};
	await settled();

	const cardNames = await page.locator(".rt-card-name").allInnerTexts().catch(() => []);
	check("both revealed cards are named",
		cardNames.filter((t) => t && t !== "—").length >= 2,
		JSON.stringify(cardNames));

	// The log runs up to AND INCLUDING the turn on the stage, and marks that one.
	// It used to stop one turn short to avoid printing the same sentences twice;
	// that reads as "the log is always one turn behind" while you play, so the
	// live turn is marked instead.
	const logLines = await page.locator(".rt-log-line").count();
	check("the battle log is present", await page.locator(".rt-log").count() === 1);
	check("the log includes the turn on the stage",
		await page.locator(".rt-log-turn.rt-log-now").count() === 1,
		`${await page.locator(".rt-log-turn.rt-log-now").count()} marked rows`);

	// Nothing may ask for the next decision while turns remain unwatched.
	if (turnsThisRound > 1) {
		const heldHd = await page.locator(".rt-prompt h3").count();
		check("the next decision waits for the replay to finish", heldHd === 0,
			`a prompt was already showing: "${await page.locator(".rt-prompt h3").first().innerText().catch(() => "")}"`);
	}

	const healthNow = async () => (await page.locator(".rt-fighter .rt-hp b")
		.allInnerTexts().catch(() => [])).join("|");
	
	// THE CARDS FLIP BEFORE ANYTHING MOVES. Each beat carries the board as it
	// stood when the cards were turned over, and the turn walks forward from
	// there -- so the frame right after "Next turn" must still show the board
	// that turn INHERITED. Reading it here is the only moment that state is
	// observable, and before per-event state existed there was no such frame at
	// all: the whole turn landed at once.
	const beforeNext = await healthNow();
	await page.locator(".rt-ctl-go").click({ timeout: 10_000 }).catch(() => {});
	const atFlip = await healthNow();
	check("the next turn flips its cards before it moves the boards",
		atFlip === beforeNext, `"${beforeNext}" became "${atFlip}" on the flip`);
	await settled();
	const afterNext = await page.locator(".rt-turnno").first().innerText().catch(() => "");
	check("Next turn advances the fight", afterNext !== stillTurnText,
		`still "${afterNext}"`);
	const logAfter = await page.locator(".rt-log-line").count();
	check("the turn just watched lands in the log", logAfter > logLines,
		`${logLines} -> ${logAfter}`);

	// THE FIGHTER BOARDS STEP WITH THE CURSOR. The server resolves a whole round in
	// one go, so reading the boards off live state made every health bar jump to its
	// end-of-round value the moment the round landed, while the cards and the log
	// walked through it turn by turn. Both branches are asserted: if the round cost
	// somebody health the readouts MUST differ, and if it cost nobody any they must
	// not -- a one-sided check here would pass on a quiet round without proving
	// anything.
	// "To the end" is picked BY ITS TEXT, not by position: the control row is
	// [Back, Next turn / Finish turn, To the end] only while there is something
	// left to watch, and collapses to just [Back] once there is not -- so `.last()`
	// silently becomes Back on a two-turn round and both reads land on the same
	// turn. The middle button changes its own text mid-turn, which is a second
	// reason not to reach for it by position. It also has to be put BACK at the end
	// afterwards, because the next decision is deliberately held until the last
	// ACTION of the last turn is on screen, and leaving the cursor at turn 1
	// strands the whole BUILD step.
	const toEnd = async () => {
		const btn = page.locator(".rt-ctl", { hasText: "To the end" });
		if (await btn.count()) { await btn.first().click().catch(() => {}); await sleep(400); }
	};
	// Back and "To the end" REVIEW: they land on a turn already resolved rather
	// than replaying it, so neither needs settling for.
	const toStart = async () => {
		for (let i = 0; i < 12; i++) {
			const back = page.locator(".rt-ctl").first();
			if (await back.isDisabled().catch(() => true)) break;
			await back.click().catch(() => {});
			await sleep(150);
		}
	};
	// WHETHER the boards should differ between turn 1 and the end is not something the
	// round tally can answer: a round can spend all its health on turn 1 -- Protect the
	// Innocent's self-damage is a starting card, so it usually does -- and then the
	// board after turn 1 ALREADY is the end-of-round board, correctly. Gating on the
	// tally called that a failure. What settles it is the LOG, which now runs up to the
	// live turn: if it grows more health lines between turn 1 and the end, health moved
	// after turn 1 and the boards must move with it; if it does not, they must not.
	// Scoped to the LIVE round's section: archived rounds keep their own lines, and
	// counting those would make the two reads differ for a reason that is not this.
	const hpLines = async () => (await page.locator(".rt-log-live .rt-log-line").allInnerTexts()
		.catch(() => [])).filter((t) => /\b(takes|recovers)\s+\d+/.test(t)).length;
	await toEnd();
	const endHealth = await healthNow();
	const endHp = await hpLines();
	const tally = await page.locator(".rt-resolved").first().innerText().catch(() => "");
	await toStart();
	const startHealth = await healthNow();
	const startHp = await hpLines();
	check("the round tally is on screen at the end", tally.length > 0,
		`tally was "${tally.replace(/\n/g, " ")}"`);
	const movedLater = endHp > startHp;
	check(movedLater
		? "the boards show THIS turn, not the end of the round"
		: "the boards hold still when no health moves after turn 1",
		movedLater ? startHealth !== endHealth : startHealth === endHealth,
		`turn 1 "${startHealth}" (${startHp} hp lines) vs end "${endHealth}" `
		+ `(${endHp} hp lines); tally "${tally.replace(/\n/g, " ")}"`);
	await toEnd();

	// The detail modal. Right-click is the desktop half of the gesture
	// (shared/gestures.js); the touch half is a timer, because iOS Safari does
	// not fire `contextmenu` on a long press. What matters here is that the
	// gesture reaches a fighter AND a card, and that it does not also trigger
	// whatever the plain click on that element was wired to do.
	// ALL FOUR fighters on the board, not just the first. Every sentence in
	// this modal is GENERATED from op names, token ids and track ids, and every
	// one of those lookups has a fallback that renders the raw JSON key -- that
	// is how "+1 navigation", "Starts with 1 presence" and a legend entry whose
	// whole text was the word "icon" all shipped looking deliberate for months.
	// Which fighters are on the board is random, so sweeping the four is what
	// turns one sample into four; the checks below are written to hold for any
	// fighter, and the exhaustive per-roster gate is the Python
	// `games/rag_tag/tests/test_words.py`. This is the render-level half: a raw
	// key reaching the page through JSX rather than through a missing entry.
	const seenBoards = [];
	const boardFails = { leak: [], key: [], rate: [], head: [], dial: [], roster: [],
		profile: [] };
	// Which fighters get drafted is random, so the two CONDITIONAL checks below
	// (a ring must be drawn as one; a board with Characters must show them all)
	// see nothing at all unless Joan or the Fey Folk turn up. A conditional that
	// nothing reached is a green tick over an untested claim, so the run SAYS how
	// many boards each one actually looked at rather than leaving it to be
	// assumed. The unconditional checks above hold for all four every run.
	const exercised = { ring: 0, roster: 0, special: 0 };
	const nFighters = await page.locator(".rt-fighter").count();
	for (let i = 0; i < nFighters; i++) {
		await page.locator(".rt-fighter").nth(i).click({ button: "right" }).catch(() => {});
		await sleep(350);
		const who = await page.locator(".rt-modal h2").first().innerText().catch(() => "");
		if (!who) continue;
		seenBoards.push(who);
		const body = await page.locator(".rt-modal-body").first().innerText().catch(() => "");
		const leak = body.match(/\b[a-z]+_[a-z_]+\b/g) || [];
		if (leak.length) boardFails.leak.push(`${who}: ${leak.slice(0, 3).join()}`);
		// The key names only the kinds of space THIS board has, and each entry is
		// a sentence rather than a label -- the old one named all four kinds on
		// every board and its longest entry was one word.
		const rows = await page.locator(".rt-modal-key li").allInnerTexts().catch(() => []);
		if (!rows.length || !rows.every((t) => t.split(/\s+/).length > 4)) {
			boardFails.key.push(`${who}: ${JSON.stringify(rows.map((t) => t.slice(0, 18)))}`);
		}
		// Every board carries a complexity rating, so this one is never vacuous.
		// It rendered as the raw 1-5 beside "of 5 to learn" -- a scale the reader
		// has never been shown either end of. It is dots plus a WORD now, in the
		// rating block, so check the word is there and that no unexplained "N of
		// 5" survives anywhere in the panel. Match only the literal phrasing --
		// "N / 5" collides with the Fey Folk's honest "3 / 4 / 5 health".
		const cx = (await page.locator(".rt-modal .rt-rate-cx .rt-rate-n").first()
			.innerText().catch(() => "")).trim();
		const dots = await page.locator(".rt-modal .rt-rate-cx .rt-dot").count();
		if (!/^[A-Z][a-z]+$/.test(cx) || dots !== 5 || /\bof 5\b/.test(body)) {
			boardFails.rate.push(`${who}: "${cx}", ${dots} dots`);
		}
		// The Fighters' Guide half: an epithet, a paragraph, and five rating
		// bars. Every board has one, so this is never vacuous -- and it is the
		// only part of the modal that answers the question the DRAFT asks.
		const bars = await page.locator(".rt-modal .rt-rate").count();
		const blurb = (await page.locator(".rt-modal .rt-profile").first()
			.innerText().catch(() => "")).trim();
		if (bars !== 6 || blurb.length < 80) {
			boardFails.profile.push(`${who}: ${bars} bars, ${blurb.length}-char blurb`);
		}
		const heads = await page.locator(".rt-modal h3").allInnerTexts().catch(() => []);
		if (!heads.some((h) => /health track/i.test(h))
			|| await page.locator(".rt-modal .rt-strip .rt-cell").count() === 0) {
			boardFails.head.push(`${who}: ${JSON.stringify(heads)}`);
		}
		// CONDITIONAL, and that is the point: a fighter without a ring or without
		// Characters cannot fail these, but one WITH them cannot pass by omission
		// either. Joan's dial rendered as a row of boxes -- the one shape a ring
		// is not -- and the Fey Folk's three Characters had their health nowhere.
		const ringHd = await page.locator(".rt-special-hd", { hasText: "in a ring" }).count();
		if (ringHd > 0) {
			exercised.ring += 1;
			if (await page.locator(".rt-dial").count() === 0) boardFails.dial.push(who);
		}
		const tracks = await page.locator(".rt-modal-track-block").count();
		const onBoard = await page.locator(".rt-fighter").nth(i)
			.locator(".rt-rost").count();
		if (onBoard > 0) {
			exercised.roster += 1;
			if (onBoard !== tracks) {
				boardFails.roster.push(`${who}: ${onBoard} on the card, ${tracks} tracks`);
			}
		}
		await page.keyboard.press("Escape").catch(() => {});
		await sleep(150);
	}
	// A Fighter with a special track must DRAW it on the card. It used to be a
	// chip with an integer in it, which says where the marker is and nothing
	// about where it is going -- the whole point of a track. Conditional on the
	// draft, so it reports what it saw.
	const withTrack = await page.locator(".rt-fighter .rt-sp").count();
	exercised.special = withTrack;
	check("right-click opens the details of every fighter on the board",
		seenBoards.length === nFighters && nFighters === 4,
		`opened ${seenBoards.length} of ${nFighters}: ${JSON.stringify(seenBoards)}`);
	await page.locator(".rt-fighter").first().click({ button: "right" }).catch(() => {});
	await sleep(350);
	check("...and the details name its cards",
		await page.locator(".rt-modal-chip").count() > 0);
	check("...and none of them prints a raw data key", boardFails.leak.length === 0,
		JSON.stringify(boardFails.leak));
	check("...and each board key explains the kinds of space it draws",
		boardFails.key.length === 0, JSON.stringify(boardFails.key));
	check("...and each opens with a profile and five rated bars",
		boardFails.profile.length === 0, JSON.stringify(boardFails.profile));
	check("...and each rates the fighter in words, not on an unexplained scale",
		boardFails.rate.length === 0, JSON.stringify(boardFails.rate));
	check("...and each draws its health track under its own heading",
		boardFails.head.length === 0, JSON.stringify(boardFails.head));
	check("...and a track the panel calls a ring is DRAWN as one",
		boardFails.dial.length === 0, JSON.stringify(boardFails.dial));
	check("...and a fighter with Characters shows every one of them on its card",
		boardFails.roster.length === 0, JSON.stringify(boardFails.roster));
	// The two checks above are conditional, so they pass by DEFAULT on a board
	// that cannot fail them. While the draft was random this was reported and
	// left to the reader; with a seeded deal the draft is fixed, so a run that
	// reaches neither would report zero forever and nobody would look. The
	// draft above steers toward both — this is the half that fails if that ever
	// stops working, which is the only way the steering can be trusted.
	check("...and the two conditional board checks actually reached a board",
		exercised.ring > 0 && exercised.roster > 0,
		`boards opened: ${seenBoards.join(", ")} — ${exercised.ring} with a ring,`
		+ ` ${exercised.roster} with Characters (both must be > 0; if the seeded`
		+ ` draft stopped offering them, change GAMES_DEAL_SEED in this file)`);
	log(`  ..   boards opened: ${seenBoards.join(", ")}`
		+ ` (${exercised.ring} with a ring, ${exercised.roster} with Characters,`
		+ ` ${exercised.special} drawing a special track)`);
	await page.keyboard.press("Escape").catch(() => {});
	await sleep(300);
	check("Escape closes it", await page.locator(".rt-modal").count() === 0);

	await page.locator(".rt-card").first().click({ button: "right" }).catch(() => {});
	await sleep(400);
	const cardInfo = await page.locator(".rt-modal h2").first().innerText().catch(() => "");
	check("right-click on a played card opens its details", cardInfo.length > 0,
		`modal title was "${cardInfo}"`);
	const cardText = await page.locator(".rt-modal-body").first()
		.innerText().catch(() => "");
	const cardLeak = cardText.match(/\b[a-z]+_[a-z_]+\b/g) || [];
	check("...and the card text never prints a raw data key", cardLeak.length === 0,
		`leaked ${JSON.stringify(cardLeak.slice(0, 4))} in "${cardInfo}"`);
	check("...and it explains a mechanic the face does not",
		/how it works/i.test(cardText), `text was "${cardText.slice(0, 90)}"`);
	await page.locator(".rt-modal-close").click({ timeout: 5_000 }).catch(() => {});
	await sleep(300);
	check("the close button closes it", await page.locator(".rt-modal").count() === 0);

	// BUILD!: pick a card, pick a slot, lock it in.
	await page.waitForSelector(".rt-prompt h3", { timeout: 30_000 }).catch(() => {});
	const buildHd = await page.locator(".rt-prompt h3").first().innerText().catch(() => "");
	check("reached the BUILD! step", /Build/i.test(buildHd), `heading was "${buildHd}"`);
	const offered = await page.locator(".rt-prompt .rt-pick").count();
	check("three cards offered", offered === 3, `offered ${offered}`);

	// There is no disabled "Lock it in" any more: a grey slab with a button's
	// box read as the CTA you were waiting to be allowed to press. Until the
	// choice is complete the panel states the REQUIREMENT instead, and the
	// button does not exist at all.
	check("no button before the choice is complete",
		await page.locator(".rt-go").count() === 0);
	const needTxt = await page.locator(".rt-need").first().innerText().catch(() => "");
	check("the panel says what is still missing", /pick a card/i.test(needTxt),
		`said "${needTxt}"`);

	await page.locator(".rt-prompt .rt-pick").first().click().catch(() => {});
	await page.waitForSelector(".rt-drop", { timeout: 10_000 }).catch(() => {});
	const slots = await page.locator(".rt-slots .rt-drop").count();
	check("a labelled drop zone above, between and below every card",
		slots >= 3, `${slots} drop zones`);
	await page.locator(".rt-slots .rt-drop").first().click().catch(() => {});
	await page.locator(".rt-go").click({ timeout: 10_000 }).catch(() => {});

	// The round turns over, and the finished round stays in the log.
	await sleep(2500);
	const roundText = await page.locator(".rt-stage-hd .rt-round").first().innerText().catch(() => "");
	check("a second round began", /2/.test(roundText), `stage header was "${roundText}"`);
	// The log now includes the turn on the stage, so round 2 opens with a live
	// section already. Step one turn anyway and assert the PAIR: the finished
	// round kept, and the live one it is building beneath it.
	await page.locator(".rt-ctl-go").click({ timeout: 8_000 }).catch(() => {});
	await sleep(600);
	const rounds = await page.locator(".rt-log-round h4").allInnerTexts().catch(() => []);
	// ABANDON ASKS FIRST. Rag Tag fired it straight off the menu item, so the
	// click that opened the menu could end the fight; every other game confirms.
	// Driven rather than read because the whole point is the interaction: the
	// menu opens, the item opens a dialog, and BACKING OUT leaves you playing.
	await page.locator(".gm-btn").first().click({ timeout: 10_000 }).catch(() => {});
	await sleep(200);
	// The item's own text includes its icon span, so an anchored match misses
	// it. Select the menu item by class and filter on the label.
	const abItem = page.locator(".gm-item.gm-danger", { hasText: "Abandon game" }).first();
	const hasItem = await abItem.count() > 0;
	await abItem.click({ timeout: 5_000 }).catch(() => {});
	await sleep(250);
	const asked = await page.locator(".rt-confirm").count() > 0;
	check("abandoning asks before it ends the fight",
		hasItem && asked, `menu item ${hasItem}, dialog ${asked}`);
	// the danger action has to LOOK like one -- this variant was written above
	// the base rule at equal specificity and came out painted like Keep playing
	const dangerCol = await page.locator(".rt-confirm .rt-ctl-danger").first()
		.evaluate((e) => getComputedStyle(e).color).catch(() => "");
	check("...and the destructive button is painted as one",
		!!dangerCol && dangerCol !== await page.locator(".rt-confirm .rt-ctl:not(.rt-ctl-danger)")
			.first().evaluate((e) => getComputedStyle(e).color).catch(() => ""),
		`danger colour ${dangerCol}`);
	await page.locator(".rt-confirm .rt-ctl", { hasText: "Keep playing" }).first()
		.click({ timeout: 5_000 }).catch(() => {});
	await sleep(300);
	check("...and backing out leaves the fight running",
		await page.locator(".rt-confirm").count() === 0
		&& await page.locator(".rt-side").count() > 0);

	check("the log keeps the finished round and starts the live one",
		rounds.length >= 2 && /1/.test(rounds[0]), JSON.stringify(rounds));

	check("no page errors", errors.length === 0, errors[0]?.slice(0, 200) || "");
	await ctx.close();
}
