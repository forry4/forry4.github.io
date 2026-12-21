import { writeFileSync } from "node:fs";
import path from "node:path";
import { linuxNumericFont } from "../font-profiles.mjs";
import { PORT, resultsDir, sleep, until, browser, shell } from "./harness.mjs";

// Orbit's hand is presentation-sorted by planet then printed cost, and the
// deal is NOT seeded, so this is read off whatever was dealt rather than
// compared against a fixed hand. Both keys come from the rendered face — the
// planet from the card's own `or-<planet>` class (the colour IS the planet
// here) and the cost from the price chip — so it checks what a player sees
// rather than the array the component was handed.
const OR_PLANETS = ["mercury", "venus", "terra", "mars", "jupiter"];

async function orbitHandIsSorted(page, scope) {
	const cards = await page.evaluate(({ scope, planets }) =>
		[...document.querySelectorAll(`${scope} .or-agent`)].map((el) => ({
			planet: planets.findIndex((p) => el.classList.contains(`or-${p}`)),
			cost: Number(el.querySelector(".or-card-price b")?.textContent),
		})), { scope, planets: OR_PLANETS });
	// An EMPTY read is a failure (wrong scope, or a hand that did not render);
	// a one-card hand is trivially ordered and must not be reported as one.
	if (!cards.length) return false;
	if (cards.some((c) => c.planet < 0 || !Number.isFinite(c.cost))) return false;
	return cards.every((c, i) => i === 0
		|| c.planet > cards[i - 1].planet
		|| (c.planet === cards[i - 1].planet && c.cost >= cards[i - 1].cost));
}

// ── Orbit: real room, mulligan, one complete player action ────────────────
export async function orbitPlay(log) {
	const ctx = await browser.newContext({ viewport: { width: 1280, height: 960 } });
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "orbit-harness", name: "Orbiter", guest: true })));
	// EVERY SCREEN ORBIT PAINTS, IN ORDER, FROM THE FIRST FRAME. A one-frame
	// wrong screen is invisible to a `waitForSelector` — by the time anything
	// can be queried it is already gone — so the deep-link check below needs a
	// record kept as it happens rather than a state read afterwards.
	await ctx.addInitScript(() => {
		window.__orbitFrames = [];
		const tick = () => {
			const root = document.querySelector(".orbit");
			let painted = "none";
			if (root) {
				if (root.querySelector(".lby-cols, .lby-create-row")) painted = "LOBBY";
				else if (root.querySelector(".lby-loading")) painted = "connecting";
				else if (root.querySelector(".or-mulligan")) painted = "mulligan";
				else if (root.querySelector(".or-influence")) painted = "game";
				else if (root.querySelector(".or-wait")) painted = "waiting";
				else painted = "other";
			}
			const seen = window.__orbitFrames;
			if (!seen.length || seen[seen.length - 1] !== painted) seen.push(painted);
			requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	});
	const page = await ctx.newPage();
	let socket, latestFrame, fixtureMode = false;
	const fixtureReplies = [];
	await page.routeWebSocket("**/orbit/ws/**", (ws) => {
		socket = ws;
		const server = ws.connectToServer();
		ws.onMessage((message) => {
			if (fixtureMode) fixtureReplies.push(JSON.parse(String(message)));
			else server.send(message);
		});
		server.onMessage((message) => {
			const data = JSON.parse(String(message));
			if (data.room?.game) latestFrame = data;
			if (!fixtureMode) ws.send(message);
		});
	});
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};
	// NOTHING BELOW WAITS ON THE CLOCK FOR SOMETHING IT CAN WAIT ON DIRECTLY. A
	// fixture reaches the page over an asynchronous socket, and Orbit starts a card
	// flight TWO animation frames after the render that caused it — so "sleep 100ms,
	// then wait until no flight is running" passed on a quiet machine and, on a
	// loaded one, read before the flight EXISTED. The flight then landed in the
	// middle of the next check: the recruit trio (a flight during "unconfirmed
	// state", two draw flights where one belongs, and a draw "landing" 33px from a
	// slot that had since moved) was one stale draw flight, not three bugs.
	// `frames` are the page's own: registered after the render's, they run after
	// its two-frame hop, so a flight it schedules exists before they resolve.
	const frames = (n = 4) => page.evaluate((n) => new Promise((done) => {
		const step = (k) => (k ? requestAnimationFrame(() => step(k - 1)) : done());
		step(n);
	}), n);
	const noFlights = async () => {
		await frames();
		await page.waitForFunction(() => !document.querySelector(".or-card-flight"));
	};
	// `finish()` ends a flight, but its ghost leaves the DOM in the onfinish that
	// follows — so a "duplicate does not replay" count taken straight after could
	// see the ghost it just finished.
	const finishFlights = async () => {
		await page.evaluate(() => document.querySelectorAll(".or-card-flight")
			.forEach((node) => node.getAnimations().forEach((a) => a.finish())));
		await page.waitForFunction(() => !document.querySelector(".or-card-flight"));
	};
	const repliesReach = async (n, ms = 5_000) => {
		const end = Date.now() + ms;
		while (fixtureReplies.length < n && Date.now() < end) await sleep(20);
		return fixtureReplies.length >= n;
	};
	// Proof that a fixture which only changed the public columns has rendered:
	// every column cell carries its card ids in `data-motion-value`.
	const columnsShow = () => page.waitForFunction((want) => Object.entries(want).every(([key, ids]) =>
		(document.querySelector(`[data-motion-key="${key}"]`)?.dataset.motionValue ?? ids) === ids),
	Object.fromEntries(Object.entries(gameView.players).flatMap(([pid, player]) => Object.entries(player.columns || {})
		.map(([planet, cards]) => [`column-${pid}-${planet}`, cards.map((card) => card.id).join(",")]))));

	await page.goto(`http://localhost:${PORT}/orbit`, { waitUntil: "networkidle" });
	const lobby = await page.waitForSelector(".orbit .lby-create-row", { timeout: 25_000 })
		.then(() => true).catch(() => false);
	check("Orbit lobby is reachable", lobby);
	await page.locator(".lby-cta").click({ timeout: 10_000 }).catch(() => {});
	const modal = await page.waitForSelector(".cm-panel", { timeout: 10_000 })
		.then(() => true).catch(() => false);
	const opponentLabels = await page.locator(".cm-row").first().locator(".cm-seg-btn").allTextContents().catch(() => []);
	const difficultyLabels = await page.locator(".cm-row").nth(1).locator(".cm-seg-btn").allTextContents().catch(() => []);
	check("Orbit offers friend or AI with easy/normal/hard/expert difficulty", modal
		&& await page.locator(".cm-seg-btn").count() === 6
		&& JSON.stringify(opponentLabels) === JSON.stringify(["VS Friend", "VS AI"])
		&& JSON.stringify(difficultyLabels) === JSON.stringify(["Easy", "Normal", "Hard", "Expert"])
		&& await page.locator(".cm-hint").count() === 0
		&& !(await page.locator(".cm-panel").textContent()).includes("Technology board"),
		JSON.stringify({ opponentLabels, difficultyLabels }));
	const friendOpponent = page.locator(".cm-seg-btn", { hasText: "VS Friend" });
	const aiOpponent = page.locator(".cm-seg-btn", { hasText: "VS AI" });
	const easyDifficulty = page.locator(".cm-seg-btn", { hasText: "Easy" });
	const normalDifficulty = page.locator(".cm-seg-btn", { hasText: "Normal" });
	const hardDifficulty = page.locator(".cm-seg-btn", { hasText: "Hard" });
	await easyDifficulty.click({ timeout: 10_000 }).catch(() => {});
	check("Orbit can select the easy AI tier",
		await page.locator(".cm-summary b").textContent().catch(() => "") === "vs Easy AI");
	await normalDifficulty.click({ timeout: 10_000 }).catch(() => {});
	check("Orbit can select the normal AI tier",
		await page.locator(".cm-summary b").textContent().catch(() => "") === "vs Normal AI");
	await hardDifficulty.click({ timeout: 10_000 }).catch(() => {});
	check("Orbit can select the Hard AI tier",
		await page.locator(".cm-summary b").textContent().catch(() => "") === "vs Hard AI");
	await friendOpponent.click({ timeout: 10_000 }).catch(() => {});
	check("Orbit can switch to a friend game",
		await page.locator(".cm-summary b").textContent().catch(() => "") === "vs Friend"
		&& await page.locator(".cm-row").count() === 1);
	await aiOpponent.click({ timeout: 10_000 }).catch(() => {});
	await hardDifficulty.click({ timeout: 10_000 }).catch(() => {});
	await page.locator(".cm-create").click({ timeout: 10_000 }).catch(() => {});

	const mulligan = await page.waitForSelector(".or-mulligan", { timeout: 30_000 })
		.then(() => true).catch(() => false);
	check("a vs-AI room deals a four-card opening hand", mulligan
		&& await page.locator(".or-mulligan .or-agent").count() === 4);
	// THE OPENING MULLIGAN MARKS FOR REMOVAL, NOT FOR KEEPING. It reused the
	// hand's `.selected` treatment — lit, ringed, an accent bar along the top
	// edge — so the cards a first-time player had chosen to throw away were
	// the four brightest things on the first screen of their first game, in
	// the same language every other screen uses for "this is the card I am
	// playing". Assert the DIRECTION, not just the class: faded, pushed DOWN
	// (`.selected` lifts), and carrying neither the class nor the lit bar.
	const orderLabels = await page.locator('.or-player').evaluateAll((rails) => rails.map((el) => ({
		pid:el.dataset.motionKey.slice(5), label:el.querySelector('.or-player-order')?.textContent,
	})));
	check("opening replacements identify first and second player from turn order",
		orderLabels.length === 2 && orderLabels.every((r) => r.label === (latestFrame.room.game.order[0] === r.pid ? "First player" : "Second player")), JSON.stringify(orderLabels));
	const mulliganPick = page.locator(".or-mulligan .or-agent").first();
	await mulliganPick.click({ timeout: 10_000 }).catch(() => {});
	// `.or-agent` transitions transform and box-shadow over 140ms, and a
	// computed style read inside that window is a MIDPOINT — the first cut of
	// this check read dy 0 and a half-faded shadow and reported the rule as
	// not applying at all. A FIXED sleep past the 140ms was the next cut, and it
	// is a coincidence rather than a wait: on a loaded CI runner (Pages run for
	// 671d369b) the read landed with the shadow at 0.015px — ~99% of the way —
	// and failed a deploy that touched no Orbit code. So wait for the card's own
	// transitions to FINISH (getAnimations covers CSS transitions), bounded.
	const settled = (loc) => loc.evaluate((el) => Promise.race([
		Promise.all(el.getAnimations().map((a) => a.finished.catch(() => {}))),
		new Promise((r) => setTimeout(r, 3000)),
	])).catch(() => {});
	// the click's class change must COMMIT before its transitions exist to await
	await page.waitForFunction(() => document.querySelectorAll(".or-mulligan .or-agent.discarding").length === 1,
		null, { timeout: 5_000 }).catch(() => {});
	await settled(mulliganPick);
	const marked = await page.evaluate(() => {
		const el = document.querySelector(".or-mulligan .or-agent.discarding");
		if (!el) return null;
		const cs = getComputedStyle(el);
		const dy = Number((cs.transform.match(/matrix\(([^)]*)\)/)?.[1] || "").split(",")[5]);
		return {
			opacity: Number(cs.opacity), dy, boxShadow: cs.boxShadow,
			alsoSelected: el.classList.contains("selected"),
			tagged: !!el.querySelector(".or-discard-tag"),
			discarding: document.querySelectorAll(".or-mulligan .or-agent.discarding").length,
			highlighted: document.querySelectorAll(".or-mulligan .or-agent.selected").length,
		};
	});
	check("a mulligan pick reads as removal — faded and pushed down, never lit and lifted",
		!!marked && marked.opacity < 0.75 && marked.dy > 0 && !marked.alsoSelected
		&& marked.boxShadow === "none" && marked.tagged
		&& marked.discarding === 1 && marked.highlighted === 0, JSON.stringify(marked));
	if (process.env.ORBIT_SHOTS) {
		// The opening mulligan with one card marked — the frame a visual review
		// has to see, because "faded" is a comparison against the cards beside
		// it and a default board shows neither state.
		await page.screenshot({ path: "test-results/orbit-mulligan-marked.png", fullPage: true });
	}
	await mulliganPick.click({ timeout: 10_000 }).catch(() => {});
	await page.waitForFunction(() => document.querySelectorAll(".or-mulligan .or-agent.discarding").length === 0,
		null, { timeout: 5_000 }).catch(() => {});
	await settled(mulliganPick);
	check("un-marking a mulligan pick puts it back",
		await page.locator(".or-mulligan .or-agent.discarding").count() === 0
		&& Number(await mulliganPick.evaluate((el) => getComputedStyle(el).opacity)) === 1);
	// The hand is SORTED, so this holds for whatever four Agents were dealt —
	// which is the only kind of assertion Orbit's unseeded deal can carry.
	check("the opening hand is ordered by planet, then by cost",
		await orbitHandIsSorted(page, ".or-mulligan"));
	await page.locator(".or-mulligan .or-primary").click({ timeout: 10_000 }).catch(() => {});
	const board = await page.waitForSelector(".or-influence", { timeout: 30_000 })
		.then(() => true).catch(() => false);
	check("the five-planet and three-track boards render", board
		&& await page.locator(".or-track").count() === 5
		&& await page.locator(".or-tech-col").count() === 3);
	check("the Orbit banner shows the game name without the room id",
		(await page.locator(".or-game .lby-title").textContent().catch(() => "")).trim() === "Orbit");

	// A DEEP LINK NEVER PAINTS THE LOBBY FIRST. Opening /orbit/<room> — which
	// is what a player gets when a game is already open and they come back
	// through the sign-in screen — used to render one full frame of the LOBBY
	// before the resume effect ran: `connecting` started false and was set in
	// a `useEffect`, which runs AFTER paint, so the first frame satisfied
	// `screen === "lobby" && !connecting` and drew the whole lobby on top of
	// a game in progress. Measured at 13ms, which is long enough to see and
	// far too short for any selector-based check to catch, hence the frame
	// recorder above. The URL is known before React renders anything, so the
	// first frame is the "Connecting…" panel it was always meant to be.
	const roomUrl = page.url();
	check("a game deep link is a room URL", /\/orbit\/[A-Z0-9]+$/.test(roomUrl), roomUrl);
	await page.reload({ waitUntil: "domcontentloaded" });
	await page.waitForSelector(".or-influence", { timeout: 30_000 }).catch(() => {});
	// SAME ZERO-CLEARANCE RACE AS dissonanceSkat'S (see the reliability log,
	// 2026-09-18): `waitForSelector` returns on the DOM React has committed,
	// and the rAF tick that RECORDS that frame runs afterwards. Reading the
	// log in between asserts the recorder's latency, not the product. Wait
	// for the observer, bounded, then read it.
	await until(page, () => (window.__orbitFrames || []).includes("game"), 5_000);
	const painted = await page.evaluate(() => window.__orbitFrames || []);
	check("a deep link resumes the game without flashing the lobby",
		painted.length > 0 && !painted.includes("LOBBY") && painted.includes("game"),
		JSON.stringify(painted));
	const influenceCopy = await page.locator(".or-influence").textContent();
	check("the influence board omits the redundant planet control heading",
		!influenceCopy.includes("Planet control") && await page.locator(".or-influence-head").count() === 0,
		influenceCopy.slice(0, 120));

	// WHOSE IS IT. Both rails carry a Leader chip (including the "No badge"
	// state — it used to render only under its owner, so no badge and no chip
	// looked the same), and the technology board names both seats in its key
	// rather than printing two unlabelled pips.
	const seating = await page.evaluate(() => ({
		badges: [...document.querySelectorAll(".or-player .or-leader")].map((el) => el.textContent.trim()),
		key: [...document.querySelectorAll(".or-tech-key b")].map((el) => el.textContent.trim()),
		mine: document.querySelectorAll(".or-player.mine .or-played-agents").length,
		glyphs: /[☿♀⊕♂♃]/.test(document.querySelector(".or-table").textContent),
	}));
	check("both seats show a Leader badge state and are named on the tech key",
		seating.badges.length === 2 && seating.badges.every((text) => text.length > 0)
		&& seating.key.length === 2 && seating.mine === 1 && !seating.glyphs,
		JSON.stringify(seating));

	// A technology bonus token sits on the LEVEL-2 space of its own track,
	// which is the space that pays it, and opens its effect when pressed.
	const tokens = await page.evaluate(() => [...document.querySelectorAll(".or-tech-col")]
		.map((col) => {
			const rows = [...col.querySelectorAll(".or-tech-row")];
			const withToken = rows.findIndex((row) => row.querySelector(".or-tech-token"));
			return withToken < 0 ? null : rows[withToken].querySelector(".or-tech-lv").textContent.trim();
		}));
	check("each technology track's bonus token sits on its level-2 space",
		tokens.length === 3 && tokens.every((level) => level === "2"), JSON.stringify(tokens));

	// FIVE SPACES, ALL THE SAME SIZE. A `min-height` let each space grow to
	// its own text and the ladder came out visibly ragged; and the seat marker
	// belongs ON the level a player is at, not in a sixth "level 0" row bolted
	// under the track. Both are geometry, so both are checkable.
	const ladder = await page.evaluate(() => {
		const cols = [...document.querySelectorAll(".or-tech-col")];
		const heights = new Set();
		const levels = cols.map((col) => [...col.querySelectorAll(".or-tech-lv")]
			.map((el) => el.textContent.trim()).join(""));
		for (const el of document.querySelectorAll(".or-tech-space")) {
			heights.add(Math.round(el.getBoundingClientRect().height));
		}
		return { levels, heights: [...heights] };
	});
	check("every technology track is the same five spaces, 5 down to 1",
		ladder.levels.length === 3 && ladder.levels.every((seq) => seq === "54321"),
		JSON.stringify(ladder.levels));
	check("...and every space on them is exactly the same height",
		ladder.heights.length === 1, JSON.stringify(ladder.heights));
	const techText = await page.evaluate(() => [...document.querySelectorAll(".or-tech-text")].map((el) => {
		const style = getComputedStyle(el);
		return { lines: style.webkitLineClamp, align: style.alignSelf };
	}));
	check("desktop technology descriptions use the complete rung without a line clamp",
		techText.length === 15 && techText.every(({ align }) => align === "center"),
		JSON.stringify(techText));
	await page.locator(".or-tech-token").first().click({ timeout: 10_000 }).catch(() => {});
	const tokenInfo = await page.evaluate(() => {
		const panel = document.querySelector(".or-info");
		return panel ? panel.textContent.replace(/\s+/g, " ").trim() : "";
	});
	check("pressing a bonus token opens a modal naming its effect",
		/bonus token/i.test(tokenInfo) && /(Credits|Zenithium|influence|Leader|Mobilize|Exile|Transfer)/.test(tokenInfo),
		tokenInfo.slice(0, 120));
	await page.keyboard.press("Escape").catch(() => {});
	await page.waitForSelector(".or-info", { state: "detached", timeout: 5_000 }).catch(() => {});

	// Seating is random, so wait through the bot's opening action. A PLAYABLE
	// hand card is the server's legal-move list arriving at this seat. It is
	// `.playable`, not `:not(:disabled)`: a card you cannot play is still one
	// you can open and read, so no hand card is ever disabled any more.
	const card = page.locator(".or-hand-zone .or-agent.playable").first();
	const gotTurn = await card.waitFor({ state: "visible", timeout: 30_000 })
		.then(() => true).catch(() => false);
	check("the random opponent yields a legal player turn", gotTurn);
	if (gotTurn) await card.click().catch(() => {});
	const actionCopy = await page.locator(".or-action-bar button").allTextContents().catch(() => []);
	check("all three card uses show their exact price or faction",
		actionCopy.length === 3
		&& actionCopy.some((text) => text.includes("Credits"))
		&& actionCopy.some((text) => text.includes("Zenithium"))
		&& actionCopy.some((text) => text.includes("Leader")),
		JSON.stringify(actionCopy));
	check("the Become Leader use names its faction bonus",
		actionCopy.some((text) => /Become Leader · \w+ \(gain 1 Zenithium\)|Become Leader · \w+ \(gain 3 Credits\)|Become Leader · \w+ \(mobilize 2\)/.test(text)),
		JSON.stringify(actionCopy));
	// STEERED to Recruit, and asserted below rather than sampled: the deal is
	// seeded, so "some games recruit" would be "this game never recruits" for
	// good, and the placed-Agent panel is exactly what the phone checks read.
	const recruit = page.locator(".or-action-bar button:not(:disabled)", { hasText: "Recruit" });
	const action = await recruit.count().catch(() => 0)
		? recruit.first() : page.locator(".or-action-bar button:not(:disabled)").first();
	const actionReady = await action.waitFor({ state: "visible", timeout: 10_000 })
		.then(() => true).catch(() => false);
	check("a selected Agent offers a server-legal action", actionReady);
	const logBefore = await page.locator(".or-log p").count().catch(() => 0);
        const playedTurn = latestFrame.room.game.turn_number;
	if (actionReady) await action.click().catch(() => {});

        // Automatic responses can leave a brief gap with no decision buttons.
        // Wait for the authoritative end of the turn, including its hand refill.
        // A button counted here can be gone by the click (an automatic response
        // resolves under it), and an unbounded click then waits Playwright's full
        // 30s and THROWS, taking the whole block with it — seen at
        // SCREENS_SLOW_FRAMES=150. Short, caught clicks; the loop simply retries.
        // And a deadline rather than 80 passes, for the same reason as everywhere.
        const chainBy = Date.now() + 20_000;
        while (latestFrame.room.game.turn_number === playedTurn && Date.now() < chainBy) {
            const choice = page.locator(".or-decision button").first();
            if (await choice.count()) await choice.click({ timeout: 2_000 }).catch(() => {});
            await sleep(100);
        }
        check("the real action finishes its full decision chain", latestFrame.room.game.turn_number > playedTurn);
	await page.waitForFunction((n) => document.querySelectorAll(".or-log p").length > n,
		logBefore, { timeout: 20_000 }).catch(() => {});
	const logAfter = await page.locator(".or-log p").count().catch(() => 0);
	check("the action resolves and is broadcast into the log", logAfter > logBefore,
		`${logBefore} -> ${logAfter}`);

	// THE LOG NARRATES, IT DOES NOT JUST NAME THE CARD. A real turn has to
	// have written down where the disc went, what the play cost and who drew
	// what — the whole point of the entry being a list of parts rather than
	// one sentence. Asserted against a SEEDED deal, so these are properties
	// any Orbit turn has, never this particular hand's.
	const narration = await page.evaluate(() => {
		const lines = [...document.querySelectorAll(".or-log p")].map((p) => p.textContent);
		const all = lines.join("\n");
		return {
			lines: lines.length,
			turnMarks: document.querySelectorAll(".or-log-line.turn-start").length,
			seated: document.querySelectorAll(".or-log-line.mine, .or-log-line.theirs").length,
			refs: document.querySelectorAll(".or-log-ref").length,
			disc: /influence on .+ the disc moves/i.test(all),
			draw: /draws \d+ Agent/i.test(all),
			money: /(Credits|Zenithium)/.test(all),
		};
	});
	check("the log narrates disc movement, resources and the end-of-turn draw",
		narration.disc && narration.draw && narration.money && narration.turnMarks >= 2,
		JSON.stringify(narration));
	check("...and marks whose action each line was", narration.seated > 0, JSON.stringify(narration));
	// A NAME IN THE LOG IS A DOOR. Pressing an Agent named in a past entry
	// opens the very same detail modal the table opens, so reading back is
	// never "which card was that?".
	check("the log names Agents as pressable references", narration.refs > 0,
		JSON.stringify(narration));
	if (narration.refs > 0) {
		await page.locator(".or-log-card").first().click({ timeout: 10_000 }).catch(() => {});
		const fromLog = await page.evaluate(() => {
			const panel = document.querySelector(".or-info");
			return panel ? { eyebrow: panel.querySelector(".or-eyebrow")?.textContent.trim(),
				cost: panel.querySelectorAll(".or-info-cost").length,
				defs: panel.querySelectorAll(".or-info-defs dt").length,
				defsHeading: panel.querySelector(".or-info-defs h3")?.textContent.trim(),
				usesNote: /one card, three uses/i.test(panel.textContent || "") } : null;
		});
		check("pressing a card named in the log opens that Agent's card",
			!!fromLog && /agent/i.test(fromLog.eyebrow || "") && fromLog.cost === 1,
			JSON.stringify(fromLog));
		// EVERY term the printed sentence uses is defined under it. Checked on
		// whatever card the seeded game happened to play, because the property
		// holds for all 90: no rules string in the game matches zero entries.
		check("...with its rules jargon explained beneath the printed text",
			!!fromLog && fromLog.defs > 0, JSON.stringify(fromLog));
		check("...with a Keywords heading and no three-use note",
			!!fromLog && fromLog.defsHeading === "Keywords" && !fromLog.usesNote,
			JSON.stringify(fromLog));
		await page.keyboard.press("Escape").catch(() => {});
		await page.waitForSelector(".or-info", { state: "detached", timeout: 5_000 }).catch(() => {});
	}
	const geometry = await page.evaluate(() => {
		const influence = document.querySelector(".or-influence").getBoundingClientRect();
		const jupiter = document.querySelector(".or-track.or-jupiter").getBoundingClientRect();
		return {
			wide: document.documentElement.scrollWidth > window.innerWidth + 1,
			cards: document.querySelectorAll(".or-hand-zone .or-agent").length,
			// TEN CELLS, FIVE PER SEAT, AT EVERY WIDTH. There used to be two
			// treatments of this one fact — a pair of full-width panels below
			// the influence board on a tall desktop, and five counts folded
			// into the player boxes everywhere else — which is why this gate
			// carried a "never both at once" check. There is one treatment now.
			played: document.querySelectorAll(".or-played-agent").length,
			visiblePlayed: [...document.querySelectorAll(".or-played-agent")]
				.filter((el) => el.getBoundingClientRect().width > 0).length,
			retiredPanels: document.querySelectorAll(".or-columns, .or-slot").length,
			jupiterGap: Math.round(influence.bottom - jupiter.bottom),
			detachedStackControls: document.querySelectorAll(".or-stack").length,
		};
	});
	check("the complete public table and private hand remain on the page",
		!geometry.wide && geometry.cards > 0 && geometry.played === 10,
		JSON.stringify(geometry));
	check("the planet panel ends cleanly after its tracks",
		geometry.jupiterGap >= 0 && geometry.jupiterGap <= 24, JSON.stringify(geometry));
	check("placed Agents use one card-stack face, not a detached stack control",
		geometry.detachedStackControls === 0, JSON.stringify(geometry));
	check("placed Agents live in the player box at every width, with no second treatment",
		geometry.visiblePlayed === 10 && geometry.retiredPanels === 0, JSON.stringify(geometry));
	// THE FACE IS THE NAME, THE COUNT AND THE TOP AGENT'S COST — and nothing
	// else. The cost is there because the RULES read it: `card_cost` pays
	// Credits equal to the printed cost of the Agent an effect exiles,
	// transfers or discards, and both seats' column tops are the pool those
	// effects draw from, so answering "what does taking their Mars top pay?"
	// used to mean opening a modal per column mid-decision. The faction glyph
	// and the rules sentence stay OUT: a full card face in a 30px box is the
	// treatment this row replaced, so the check bounds it from both sides.
	// An EMPTY planet keeps its cell — collapsing it would break the column
	// alignment the row exists for — and shows neither a name nor a zero.
	const placedFaces = await page.evaluate(() => {
		const cells = [...document.querySelectorAll(".or-played-agent")];
		const filled = cells.filter((cell) => !cell.classList.contains("empty"));
		const box = (el) => el.getBoundingClientRect();
		return {
			cells: cells.length,
			filled: filled.length,
			extraFacts: document.querySelectorAll(".or-played-agent .or-agent-text, .or-played-agent .or-agent-foot").length,
			// The price is the hand card's struck coin — a round gold disc with
			// the number ON it — never the Credit icon beside a digit, which is
			// how the player's own purse is written one line up and is what
			// made the column read as "costs N".
			coins: filled.filter((cell) => {
				const cost = cell.querySelector(".or-played-cost");
				if (!cost || cost.querySelector(".or-resource-icon")) return false;
				const style = getComputedStyle(cost);
				return /radial-gradient/.test(style.backgroundImage) && parseFloat(style.borderTopLeftRadius) >= box(cost).height / 2;
			}).length,
			quantities: filled.filter((cell) => /^×[0-9]+$/.test(cell.querySelector(".or-played-quantity")?.textContent || "")).length,
			complete: filled.every((cell) => !!cell.querySelector(".or-played-name")?.textContent.trim()
				&& /^[0-9]+$/.test(cell.querySelector(".or-played-count")?.textContent.trim() || "")),
			costs: filled.map((cell) => cell.querySelector(".or-played-cost")?.textContent.trim()),
			emptyQuiet: cells.filter((cell) => cell.classList.contains("empty"))
				.every((cell) => !cell.querySelector(".or-played-count")),
			// The price takes its width out of the NAME's, so the thing to
			// guard is what is left for the name — a face reduced to two
			// letters and an ellipsis is not a name, and the single clipped
			// line means it fails silently rather than growing.
			nameWidth: Math.min(...filled.map((cell) => Math.round(box(cell.querySelector(".or-played-name")).width))),
			// A price that overflows its own cell is worse than no price: it
			// is the one addition to this box that can push the name out.
			spills: filled.filter((cell) => {
				const cost = cell.querySelector(".or-played-cost");
				return !cost || box(cost).right > box(cell).right + 1
					|| box(cost).bottom > box(cell).bottom + 1;
			}).length,
			// ...AND BY HOW MUCH IT FITS. A 1px tolerance rates "fits by
			// 0.69px" and "fits" the same, and that is exactly how the 320px
			// cell shipped: green here, 2px over on the runner's wider fonts.
			// The margin has to clear a real font difference, not a hair.
			costClear: Math.min(...filled.map((cell) => {
				const cost = cell.querySelector(".or-played-cost");
				return cost ? box(cell).right - box(cost).right : Infinity;
			})),
		};
	});
	check("a played Agent shows its name and top cost beside its stack count",
		placedFaces.cells === 10 && placedFaces.filled > 0 && placedFaces.extraFacts === 0
		&& placedFaces.coins === placedFaces.filled && placedFaces.quantities === placedFaces.filled
		&& placedFaces.complete && placedFaces.emptyQuiet && placedFaces.nameWidth >= 44
		&& placedFaces.costs.every((c) => /^[0-9]+$/.test(c || ""))
		&& placedFaces.spills === 0 && placedFaces.costClear >= 2,
		JSON.stringify(placedFaces));

	// THE ROW IS THE PLANET BOARD'S OWN EDGE — one cell per planet, on the
	// same five columns, so a stack sits directly under (yours) or over
	// (theirs) the track it belongs to. That adjacency is the ONLY label the
	// row has, which makes it a geometry contract rather than a preference:
	// `.or-influence` and `.or-played-agents` have to resolve the same inline
	// padding and the same gutter (`--or-board-pad` / `--or-board-gap`), and
	// a tier that restates one without the other reads fine at Mercury and
	// drifts half a cell by Jupiter. Measured against the TRACK COLUMN's
	// centre, not the disc's: on a phone the bonus token takes a sub-column
	// beside the track, so the disc is deliberately off-centre within it.
	const alignment = await page.evaluate(() => {
		const centre = (el) => { const b = el.getBoundingClientRect(); return b.left + b.width / 2; };
		const tracks = [...document.querySelectorAll(".or-influence .or-track")].map(centre);
		return [...document.querySelectorAll(".or-player")].map((rail) => {
			const cells = [...rail.querySelectorAll(".or-played-agent")].map(centre);
			return { cells: cells.length, drift: Math.round(Math.max(...cells.map((c, i) => Math.abs(c - tracks[i])))) };
		});
	});
	check("each seat's played Agents sit on the planet board's own five columns",
		alignment.length === 2 && alignment.every((rail) => rail.cells === 5 && rail.drift <= 4),
		JSON.stringify(alignment));
	check("your hand is ordered by planet, then by cost",
		await orbitHandIsSorted(page, ".or-hand-zone"));
	// Stress the presentation through a room update, after the real action.
	// Fixture moves are never sent to the server.
	fixtureMode = true;
	const fixture = structuredClone(latestFrame);
	fixture.type = "room_update";
	const gameView = fixture.room.game;
	const self = gameView.players["orbit-harness"];
	while (self.hand.length < 6) self.hand.push({ ...self.hand[0], id: 1000 + self.hand.length });
	self.columns[self.hand[0].planet] = [self.hand[0], self.hand[1]];
	for (const player of Object.values(gameView.players)) player.technology.robot = 1;
	gameView.leader = { owner: "orbit-harness", level: 2 };
	// Both hand-limit cases on one frame: the Gold badge holder at 6 of 6, and
	// the badge-less seat holding 5 against a limit of 4, which is legal.
	const opponent = Object.entries(gameView.players).find(([id]) => id !== "orbit-harness")[1];
	opponent.hand = Array.from({ length: 5 }, () => ({ hidden: true }));
	gameView.pending = null;
	gameView.pending_pid = null;
	gameView.turn_pid = "orbit-harness";
	gameView.legal_moves = [{ action: "recruit", card_id: self.hand[0].id }];
	gameView.log = Array.from({ length: 80 }, (_, i) => ({ turn: i + 1, message: `History ${i + 1}: Orbiter gains influence on Mercury.` }));
	socket.send(JSON.stringify(fixture));
	await page.waitForFunction(() => document.querySelectorAll(".or-log p").length === 80);
	// Every player box and the hand header use the same `N / N cards` shape,
	// including when a hand is exactly at its limit. All THREE shapes are
	// steered onto frames rather than sampled, because the seeded deal would
	// otherwise park one of them at "never" for good.
	const readCounters = () => page.evaluate(() => ({
		rails: [...document.querySelectorAll(".or-player")].map((rail) => ({
			badge: rail.querySelector(".or-leader").textContent.trim(),
			cards: rail.querySelector(".or-hand-count").textContent.replace(/\s+/g, " ").trim(),
		})),
		hand: document.querySelector(".or-player.mine .or-hand-count").textContent.replace(/\s+/g, " ").trim(),
		duplicateHeader: !!document.querySelector(".or-hand-head"),
		legacy: document.querySelector(".or-log p").textContent.includes("History 1"),
	}));
	const counters = await readCounters();
	check("the player box owns the hand count, with no duplicate hand heading", !counters.duplicateHeader);
	const badged = counters.rails.find((rail) => /gold/i.test(rail.badge));
	const plain = counters.rails.find((rail) => /no badge/i.test(rail.badge));
	// AT the limit: both counts include the limit so the two player boxes have
	// the same readable contract.
	check("a seat sitting at its hand limit prints the count and ratio",
		!!badged && badged.cards === "6 / 6 cards" && counters.hand === "6 / 6 cards",
		JSON.stringify(counters));
	// ABOVE it: the ratio remains the same compact contract; the tint and title
	// still explain that the hand is legally over its limit.
	check("...a seat over its limit still shows the count and ratio",
		!!plain && plain.cards === "5 / 4 cards", JSON.stringify(counters));
	// BELOW it, mid-turn: the ratio says how many come back at end of turn.
	self.hand = self.hand.slice(0, 4);
	gameView.legal_moves = [{ action: "recruit", card_id: self.hand[0].id }];
	socket.send(JSON.stringify(fixture));
	await page.waitForFunction(() => document.querySelectorAll(".or-hand-zone .or-agent").length === 4);
	const below = await readCounters();
	check("...and a seat below it shows the limit it will draw back up to",
		below.hand === "4 / 6 cards", JSON.stringify(below));
	// Restore the six-card frame the rest of this block is written against.
	while (self.hand.length < 6) self.hand.push({ ...self.hand[0], id: 1000 + self.hand.length });
	socket.send(JSON.stringify(fixture));
	await page.waitForFunction(() => document.querySelectorAll(".or-hand-zone .or-agent").length === 6);
	check("a log entry written before the parts format still renders",
		counters.legacy, JSON.stringify(counters.legacy));
	await page.locator(".or-hand-zone .or-agent").first().click();
	const selectedStyle = await page.locator(".or-hand-zone .or-agent.selected").first().evaluate((el) => ({
		planet: [...el.classList].find((name) => ["or-mercury", "or-venus", "or-terra", "or-mars", "or-jupiter"].includes(name)),
		color: getComputedStyle(el).color,
		outline: getComputedStyle(el).outlineColor,
		border: getComputedStyle(el).borderTopColor,
	}));
	check("a selected card is highlighted in its planet color",
		!!selectedStyle.planet && selectedStyle.color === selectedStyle.outline
		&& selectedStyle.color === selectedStyle.border, JSON.stringify(selectedStyle));
	const stacked = ".or-played-agent:not(.empty)";
	for (const selector of [".or-hand-zone .or-agent", ".or-influence button.or-bonus", ".or-tech-token", ".or-tech-space", stacked]) {
		await page.locator(selector).first().click({ button: "right" });
		check(`right-click opens details for ${selector}`, await page.locator(".or-info").isVisible());
		await page.keyboard.press("Escape");
	}
	await page.locator(stacked).first().click({ button: "right" });
	await page.locator(".or-info-list button").first().click({ button: "right" });
	check("right-click opens an Agent within a column", await page.locator(".or-info-cost").count() === 1);
	await page.keyboard.press("Escape");
	await page.locator(".or-log > div").evaluate((el) => { el.scrollTop = 0; });
	gameView.log.push({ turn: 81, message: "Newest move stays visible" });
	socket.send(JSON.stringify(fixture));
	await page.waitForFunction(() => document.querySelectorAll(".or-log p").length === 81);
	check("a new log entry scrolls to the latest move", await page.locator(".or-log > div").evaluate(
		(el) => el.scrollHeight > el.clientHeight && Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop) <= 2));
	const checkTrackPresentation = async (label) => {
		const trackStyle = await page.evaluate(() => {
			const goalsExtend = [...document.querySelectorAll(".or-track-spaces")].every((track) => {
				const r = track.getBoundingClientRect();
				const goals = [...track.querySelectorAll(".goal")];
				const line = getComputedStyle(track, "::before");
				const vertical = parseFloat(line.borderLeftWidth) > 0 && parseFloat(line.borderTopWidth) === 0;
				const horizontal = parseFloat(line.borderTopWidth) > 0 && parseFloat(line.borderLeftWidth) === 0;
				const centers = goals.map((el) => {
					const box = el.getBoundingClientRect();
					return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
				});
				const lineBox = vertical
					? { start: r.top + r.height / 18, end: r.bottom - r.height / 18 }
					: { start: r.left + r.width / 18, end: r.right - r.width / 18 };
				return line.content !== "none" && (vertical || horizontal)
					&& (vertical
						? centers[0].y <= lineBox.start + 3 && centers[1].y >= lineBox.end - 3
						: centers[0].x <= lineBox.start + 3 && centers[1].x >= lineBox.end - 3);
			});
			const occupied = document.querySelector(".or-tech-space.mine.theirs");
			// YOUR LADDER IS LIT, THEIRS IS NOT (2026-09-22; this used to assert
			// no lighting at all). Every rung at or below your level carries
			// `.reached`, none above it does — whatever the opponent's dot says —
			// and a lit rung has to LOOK different from an unlit one, or the class
			// is decoration nobody sees. Glow stays banned on every space.
			const ladders = [...document.querySelectorAll(".or-tech-col")].map((col) => {
				const rows = [...col.querySelectorAll(".or-tech-row")];
				const level = (row) => Number(row.querySelector(".or-tech-lv").textContent);
				const mine = rows.find((row) => row.querySelector(".or-tech-seats i.mine"));
				const myLevel = mine ? level(mine) : 0;
				return rows.length === 5 && rows.every((row) => row.classList.contains("reached") === (level(row) <= myLevel));
			});
			const reachedSpace = document.querySelector(".or-tech-row.reached .or-tech-space");
			const unreachedSpace = document.querySelector(".or-tech-row:not(.reached) .or-tech-space");
			const middle = [...document.querySelectorAll(".or-space.middle")]
				.map((el) => getComputedStyle(el, "::before"))
				.map((style) => ({ width: parseFloat(style.width), height: parseFloat(style.height) }));
			const regular = [...document.querySelectorAll(".or-space:not(.middle):not(.goal)")]
				.map((el) => getComputedStyle(el, "::before"))
				.map((style) => ({ width: parseFloat(style.width), height: parseFloat(style.height) }));
			return { goalsExtend, dots: occupied.querySelectorAll(".or-tech-seats i").length,
				noGlow: [...document.querySelectorAll(".or-tech-space")].every((el) => getComputedStyle(el).boxShadow === "none"),
				yourLadderLit: ladders.length === 3 && ladders.every(Boolean) && !!reachedSpace && !!unreachedSpace
					&& getComputedStyle(reachedSpace).borderTopColor !== getComputedStyle(unreachedSpace).borderTopColor,
				middle: middle.length === 5 && middle.every(({ width, height }) => width > regular[0].width && height > regular[0].height) };
		});
		check(`${label}: track lines stop at both goal spots and technology lights only your own ladder, without glow`,
			trackStyle.goalsExtend && trackStyle.dots === 2 && trackStyle.noGlow && trackStyle.yourLadderLit && trackStyle.middle, JSON.stringify(trackStyle));
	};
	await checkTrackPresentation("Desktop");
	// The desktop targets are product sizes, not incidental screenshots.
	// At 2560 the shared page measure used to put the menu/name more than 500px
	// from their edges; at 1920 the board ran about 160px below the fold. Keep
	// both contracts measurable while the compact board evolves.
	for (const viewport of [{ width: 2560, height: 1600 }, { width: 1920, height: 1080 }, { width: 1366, height: 768 }, { width: 1280, height: 800 }, { width: 1024, height: 768 }]) {
		await page.setViewportSize(viewport);
		await sleep(200);
		const desktop = await page.evaluate(() => {
			const hand = document.querySelector(".or-hand-zone").getBoundingClientRect();
			const logBox = document.querySelector(".or-log").getBoundingClientRect();
			const cards = [...document.querySelectorAll(".or-hand-zone .or-agent")].map((el) => el.getBoundingClientRect());
			const menu = document.querySelector(".lby-head-left .gm-btn").getBoundingClientRect();
			const user = document.querySelector(".lby-head-right").getBoundingClientRect();
			const techHeights = [...document.querySelectorAll(".or-tech-space")]
				.map((el) => Math.round(el.getBoundingClientRect().height));
			const slotHeights = [...document.querySelectorAll(".or-played-agent")]
				.map((el) => Math.round(el.getBoundingClientRect().height));
			const influence = document.querySelector(".or-influence").getBoundingClientRect();
			const other = document.querySelector(".or-player.theirs").getBoundingClientRect();
			const mine = document.querySelector(".or-player.mine").getBoundingClientRect();
			const verticalTracks = [...document.querySelectorAll(".or-track")].every((row) => {
				const track = row.querySelector(".or-track-spaces").getBoundingClientRect();
				const token = row.querySelector(".or-bonus").getBoundingClientRect();
				return track.height > track.width && token.left > track.right && token.left - track.right < 35;
			});
			return {
				verticalTable: verticalTracks && other.bottom <= influence.top && mine.top >= influence.bottom,
				wide: document.documentElement.scrollWidth > innerWidth + 1,
				tall: document.documentElement.scrollHeight > innerHeight + 1,
				scrollHeight: document.documentElement.scrollHeight,
				menuLeft: Math.round(menu.left),
				userRight: Math.round(user.right),
				viewportWidth: innerWidth,
				techHeights: [...new Set(techHeights)],
				maxSlotHeight: Math.max(...slotHeights),
				logBottom: logBox.bottom,
				handBottom: hand.bottom,
				logBesideHand: logBox.left >= hand.right,
				sixFit: cards.length === 6 && cards.every((r) => r.left >= hand.left && r.right <= hand.right),
				uniformCards: Math.max(...cards.map((r) => r.width)) - Math.min(...cards.map((r) => r.width)) < 1,
				hint: document.querySelector(".or-player.mine .or-player-hint")?.textContent.trim(),
				handSubhead: document.querySelectorAll(".or-hand-head h2").length,
				// THE THREE PANELS THAT COMPETE FOR ONE COLUMN OF HEIGHT, and
				// the reason all three are measured together: the technology
				// ladder, the log and the planet board were each sized in
				// isolation and the sum was whatever it came out to. Pinning
				// the log at a fixed height and stretching technology cropped
				// LEVELS 1 AND 2 off the bottom of every track (rungs are
				// `minmax(0, 1fr)`, the text inside them is not, and `.or-tech`
				// is `overflow: hidden`); the board then took what was left,
				// which at 1920x937 was its 240px floor. So: nothing clipped,
				// a log worth reading, and a board that gets the give.
				techClipped: (() => {
					const panel = document.querySelector(".or-tech").getBoundingClientRect();
					return [...document.querySelectorAll(".or-tech-space")]
						.filter((el) => el.getBoundingClientRect().bottom > panel.bottom + 1)
						.map((el) => el.querySelector(".or-tech-lv")?.textContent.trim());
				})(),
				logHeight: Math.round(logBox.height),
				influenceHeight: Math.round(document.querySelector(".or-influence").getBoundingClientRect().height),
			};
		});
		check(`Orbit fills ${viewport.width}x${viewport.height} without page scrolling`,
			!desktop.wide && !desktop.tall, JSON.stringify(desktop));
		check(`desktop ${viewport.width}px follows the phone's vertical table with nearby bonuses`, desktop.verticalTable, JSON.stringify(desktop));
		check(`the log ends with the play area beside six equal cards at ${viewport.width}px`,
			desktop.logBesideHand && Math.abs(desktop.logBottom - desktop.handBottom) <= 2
			&& (viewport.width < 1500 || desktop.sixFit) && desktop.uniformCards, JSON.stringify(desktop));
		check(`the ${viewport.width}px game header reaches both screen edges`,
			desktop.menuLeft <= 22 && desktop.userRight >= desktop.viewportWidth - 22,
			JSON.stringify(desktop));
		check(`technology gets taller readable rungs and placed-Agent rows stay compact at ${viewport.width}px`,
			desktop.techHeights.length <= 2 && desktop.techHeights[0] >= 46
			&& desktop.maxSlotHeight <= 40, JSON.stringify(desktop));
		check(`every technology rung stays inside its panel at ${viewport.width}px`,
			desktop.techClipped.length === 0, JSON.stringify(desktop));
		// The floor is TIERED because the budget is: a 768px-tall window has
		// ~700px for a header-less table, of which the hand and its reserved
		// control strip take a fixed 300. The numbers are what the layout can
		// actually deliver once technology is content-sized and the log takes
		// the remainder — 203px of track at 1366x768 against 154 before, 479
		// at 1920x1080 against 354 — so they catch the squeeze coming back
		// rather than describing an ideal nothing reaches.
		check(`the log and the planet board both get a readable share at ${viewport.width}px`,
			desktop.logHeight >= 240 && desktop.influenceHeight >= (viewport.height >= 1000 ? 300 : 195),
			JSON.stringify(desktop));
		check("the turn hint lives beside your player name, not above the hand",
			!!desktop.hint && desktop.handSubhead === 0,
			JSON.stringify(desktop));
		if (process.env.ORBIT_SHOTS) {
			await page.screenshot({ path: `test-results/orbit-${viewport.width}x${viewport.height}-after.png`, fullPage: true });
		}
	}
	await page.setViewportSize({ width: 390, height: 844 });
	await sleep(250);
	const phone = await page.evaluate(() => {
		const inside = (el) => {
			const r = el.getBoundingClientRect();
			return r.left >= -1 && r.right <= window.innerWidth + 1;
		};
		const sections = [...document.querySelectorAll(
			".or-influence, .or-tech, .or-score-rail, .or-hand-zone, .or-decision")];
		const other = document.querySelector(".or-player.theirs").getBoundingClientRect();
		const influence = document.querySelector(".or-influence").getBoundingClientRect();
		const mine = document.querySelector(".or-player.mine").getBoundingClientRect();
		return {
			wide: document.documentElement.scrollWidth > window.innerWidth + 1,
			outside: sections.filter((section) => !inside(section)).map((section) => section.className),
			order: other.bottom <= influence.top + 1 && mine.top >= influence.bottom - 1,
			// What actually sticks out, so a red run names it. A box inside a
			// scroller or a clipping ancestor (the hand scrolls sideways by design)
			// cannot widen the page, so only an unclipped one is reported.
			past: [...document.querySelectorAll(".or-game *")].filter((el) => {
				const r = el.getBoundingClientRect();
				if (!(r.width > 0 && r.right > window.innerWidth + 1)) return false;
				for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) {
					const cs = getComputedStyle(a);
					if (cs.overflowX !== "visible" || cs.position === "fixed") return false;
				}
				return true;
			}).slice(0, 6).map((el) => `${String(el.className?.baseVal ?? el.className) || el.tagName} r=${Math.round(el.getBoundingClientRect().right)}`),
		};
	});
	check("the playable board stays inside a phone viewport",
		!phone.wide && phone.outside.length === 0, JSON.stringify(phone));
	check("the influence board sits between the opponent and your player boxes on a phone",
		phone.order, JSON.stringify(phone));

	// A SECTION CAN SIT INSIDE THE VIEWPORT AND STILL HIDE ITS CONTENT: the
	// check above measures the panel's own box, and the influence rows, the
	// technology grid and both placed-Agent grids used to satisfy it while
	// scrolling sideways INSIDE themselves, which put two of five planets and
	// a third of every track behind a horizontal drag on a page that scrolls
	// vertically. Assert the inner boxes are not scrollers, and that all five
	// planet columns are actually on screen. The HAND is exempt and stays a
	// scroller on purpose — full-size cards, and up to six of them.
	const inner = await page.evaluate(() => {
		const scrollers = [...document.querySelectorAll(
			".or-influence, .or-track, .or-track-spaces, .or-tech-grid, .or-played-agents")]
			.filter((el) => el.scrollWidth > el.clientWidth + 1)
			.map((el) => `${el.className}:${el.scrollWidth}>${el.clientWidth}`);
		const cells = [...document.querySelectorAll(".or-played-agent")];
		const offscreen = cells.filter((cell) => {
			const r = cell.getBoundingClientRect();
			return r.left < -1 || r.right > window.innerWidth + 1 || r.width < 8;
		}).length;
		// The player-box row is the only placed-Agent treatment there is, so
		// the top Agent's cost has to be here or it does not exist at this
		// size. An occupied cell shows both numbers; an empty one is disabled
		// and shows neither.
		const occupied = cells.filter((cell) => !cell.disabled);
		const railCosts = {
			occupied: occupied.length,
			priced: occupied.filter((cell) => /^\d+$/.test(
				cell.querySelector(".or-played-cost")?.textContent.trim() || "")).length,
			emptyPriced: cells.filter((cell) => cell.disabled && cell.querySelector(".or-played-cost")).length,
			// Two numbers in a 70px cell is the whole risk here. The NAME is
			// display:none at this width and reports an empty box, so a child
			// with no box is skipped rather than read as sitting at the page
			// origin -- which is a spill on every cell, for every seat.
			spills: cells.filter((cell) => [...cell.children].some((kid) => {
				const k = kid.getBoundingClientRect(), c = cell.getBoundingClientRect();
				if (!k.width && !k.height) return false;
				return k.right > c.right + 1 || k.bottom > c.bottom + 1 || k.left < c.left - 1;
			})).length,
			// The same margin, for the same reason, on the narrowest cell in
			// the game. See the note beside `costClear` above.
			clearance: Math.min(...cells.flatMap((cell) => {
				const c = cell.getBoundingClientRect();
				return [...cell.children].map((kid) => kid.getBoundingClientRect())
					.filter((k) => k.width > 0)
					.flatMap((k) => [k.left - c.left, c.right - k.right]);
			}), Infinity),
		};
		const bonuses = [...document.querySelectorAll(".or-bonus")].map((el) => {
			const r = el.getBoundingClientRect();
			return { w: Math.round(r.width), h: Math.round(r.height) };
		});
		const tokenOverlaps = [...document.querySelectorAll(".or-influence .or-track")]
			.filter((row) => {
				const a = row.querySelector(".or-bonus").getBoundingClientRect();
				const b = row.querySelector(".or-track-spaces").getBoundingClientRect();
				return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
			}).length;
		const bonusRight = [...document.querySelectorAll(".or-influence .or-track")].every((row) => {
			const bonus = row.querySelector(".or-bonus").getBoundingClientRect();
			const track = row.querySelector(".or-track-spaces").getBoundingClientRect();
			return bonus.left >= track.right - 1
				&& bonus.top + bonus.height / 2 >= track.top
				&& bonus.top + bonus.height / 2 <= track.bottom;
		});
		const trackCentered = [...document.querySelectorAll(".or-influence .or-track")].every((row) => {
			const track = row.querySelector(".or-track-spaces").getBoundingClientRect();
			const name = row.querySelector(".or-track-name").getBoundingClientRect();
			return Math.abs(track.left + track.width / 2 - (name.left + name.width / 2)) <= 1;
		});
		const influence = document.querySelector(".or-influence").getBoundingClientRect();
		const trackHeights = [...document.querySelectorAll(".or-influence .or-track-spaces")]
			.map((el) => Math.round(el.getBoundingClientRect().height));
		return { scrollers, cells: cells.length, offscreen, railCosts, bonuses, tokenOverlaps, bonusRight,
			trackCentered, trackHeights, influenceHeight: Math.round(influence.height) };
	});
	check("no board on a phone hides content behind a sideways scroll",
		inner.scrollers.length === 0, JSON.stringify(inner.scrollers));
	check("all five played-Agent counts are on screen for both seats",
		inner.cells === 10 && inner.offscreen === 0, JSON.stringify(inner));
	check("the phone played-Agent cell carries the top Agent's cost without spilling",
		inner.railCosts.occupied > 0
		&& inner.railCosts.priced === inner.railCosts.occupied
		&& inner.railCosts.emptyPriced === 0 && inner.railCosts.spills === 0
		&& inner.railCosts.clearance >= 2,
		JSON.stringify(inner.railCosts));
	check("bonus tokens are uniformly compact and clear of every planet track",
		inner.bonuses.every(({ w, h }) => Math.abs(w - h) <= 1 && w <= 30)
		&& inner.tokenOverlaps === 0 && inner.bonusRight && inner.trackCentered, JSON.stringify(inner));
	check("phone influence rails retain their height with a compact turn narration footer",
		inner.trackHeights.length === 5 && Math.min(...inner.trackHeights) > 160 && inner.influenceHeight <= 250,
		JSON.stringify(inner));

	// PHONE HIERARCHY. Technology starts as three tiny progress summaries,
	// expands back to all fifteen real spaces, and the Log comes after the
	// hand instead of interrupting the board before the player's controls.
	const collapsedTech = await page.evaluate(() => {
		const body = document.querySelector(".or-tech-body");
		const hand = document.querySelector(".or-hand-zone").getBoundingClientRect();
		const logBox = document.querySelector(".or-log").getBoundingClientRect();
		const summaries = [...document.querySelectorAll(".or-tech-summary-row")];
		return {
			bodyHidden: getComputedStyle(body).display === "none",
			summaries: summaries.length,
			levels: summaries.map((row) => [...row.querySelectorAll(":scope > span > b")]
				.map((el) => el.textContent.trim())),
			logAfterHand: logBox.top >= hand.bottom - 1,
			logHeight: Math.round(logBox.height),
		};
	});
	check("technology collapses on a phone to both players' level on all three tracks",
		collapsedTech.bodyHidden && collapsedTech.summaries === 3
		&& collapsedTech.levels.every((levels) => levels.length === 2
			&& levels.every((level) => /^\d+$/.test(level))), JSON.stringify(collapsedTech));
	check("the Log is the final board section on a phone",
		collapsedTech.logAfterHand, JSON.stringify(collapsedTech));
	check("the mobile Log has the taller reading viewport",
		collapsedTech.logHeight >= 195, JSON.stringify(collapsedTech));
	if (process.env.ORBIT_SHOTS) {
		await page.screenshot({ path: "test-results/orbit-390x844-after.png", fullPage: true });
	}
	await page.locator(".or-tech-toggle").click({ timeout: 10_000 }).catch(() => {});
	await sleep(100);
	const expandedTech = await page.evaluate(() => ({
		bodyVisible: getComputedStyle(document.querySelector(".or-tech-body")).display !== "none",
		spaces: [...document.querySelectorAll(".or-tech-space")]
			.filter((el) => el.getBoundingClientRect().height > 0).length,
		expanded: document.querySelector(".or-tech-toggle")?.getAttribute("aria-expanded"),
	}));
	check("the compact technology summary expands to the complete ladder",
		expandedTech.bodyVisible && expandedTech.spaces === 15 && expandedTech.expanded === "true",
		JSON.stringify(expandedTech));
	await checkTrackPresentation("Phone");
	await page.locator(".or-tech-toggle").click({ timeout: 10_000 }).catch(() => {});

	// Every readable face opens the same modal, so neither treatment loses rules
	// text. This runs at the phone size, where the rail count is the face: press
	// one, then a card in the column it opens, and its own effect comes back.
	const slot = page.locator(".or-player.mine .or-played-agent:not(:disabled)").first();
	const hasSlot = await slot.count().catch(() => 0);
	if (hasSlot) {
		await slot.click({ timeout: 10_000 }).catch(() => {});
		const columnInfo = await page.locator(".or-info-list button").count().catch(() => 0);
		if (columnInfo) await page.locator(".or-info-list button").first().click().catch(() => {});
		const cardInfo = await page.evaluate(() => {
			const panel = document.querySelector(".or-info");
			return panel ? panel.textContent.replace(/\s+/g, " ").trim() : "";
		});
		check("pressing a placed Agent opens its full card text",
			/Agent/.test(cardInfo) && /Credits/.test(cardInfo) && cardInfo.length > 60,
			cardInfo.slice(0, 120));
		await page.keyboard.press("Escape").catch(() => {});
	} else {
		check("pressing a placed Agent opens its full card text", false,
			"the turn played produced no recruited Agent to press");
	}
	// Public room frames drive motion for BOTH seats; duplicate broadcasts must
	// not replay it. Pin transition time rather than racing the screenshot clock.
	await page.setViewportSize({ width: 390, height: 844 });
	await page.evaluate(() => window.scrollTo(0, 0));
	const opponentId = Object.keys(gameView.players).find((id) => id !== "orbit-harness");
	gameView.influence.mercury = 0;
	socket.send(JSON.stringify(fixture));
	await sleep(750);
	for (const [pid, seat] of [["orbit-harness", "mine"], [opponentId, "theirs"]]) {
		gameView.turn_pid = pid;
		gameView.legal_moves = pid === "orbit-harness" ? [{ action: "recruit", card_id: self.hand[0].id }] : [];
		gameView.players[pid].credits += 3;
		gameView.players[pid].zenithium += 2;
		gameView.influence.mercury = seat === "mine" ? 2 : -2;
		gameView.log.push({ turn: ++gameView.turn_number, pid, message: `${fixture.room.players[pid]} gains 3 Credits and 2 Zenithium; Mercury moves toward them.` });
		socket.send(JSON.stringify(fixture));
		// FREEZE ON SIGHT. The disc's slide and the pieces' flight are ~1s long, and
		// every step between this wait and the reads below costs frames — at long
		// frames (SCREENS_SLOW_FRAMES=150) they had FINISHED by the time they were
		// read, and a finished animation leaves `getAnimations()`, so the pieces'
		// read threw and took the rest of the block with it. Pausing them in the
		// same frame the deltas appear pins what the checks below measure.
		// The pieces can mount a frame after the deltas, so wait for BOTH (3 credits
		// + 2 zenithium) before freezing; bounded and caught, so a miss is a failed
		// check below rather than a thrown block.
		await page.waitForFunction((seat) => {
			if (document.querySelectorAll(`.or-player.${seat} .or-resource-delta`).length !== 2) return false;
			const pieces = document.querySelectorAll(`.or-player.${seat} .or-resource-piece`);
			if (pieces.length < 5) return false;
			document.querySelector(".or-mercury .or-disc")?.getAnimations().forEach((a) => a.pause());
			pieces.forEach((n) => n.getAnimations().forEach((a) => a.pause()));
			return true;
		}, seat, { timeout: 10_000 }).catch(() => {});
		const moving = await page.locator(".or-mercury .or-disc").evaluate((el) => {
			const motion = el.getAnimations().find((a) => a.transitionProperty === "top");
			if (!motion) return false;
			motion.pause(); motion.currentTime = 220;
			return motion.effect.getTiming().duration >= 900;
		});
		check(`${seat}: influence slides between authoritative positions`, moving);
		check(`${seat}: resource gains and current actor are visible`, await page.locator(`.or-player.${seat} .or-resource-delta.gain`).count() === 2
			&& await page.locator(`.or-player.${seat}.active`).count() === 1);
            check(`${seat}: each gained resource unit flies into its pile`,
                await page.locator(`.or-player.${seat} .or-resource.credits .or-resource-piece`).count() === 3
                && await page.locator(`.or-player.${seat} .or-resource.zenithium .or-resource-piece`).count() === 2);
            const stack = await page.locator(`.or-player.${seat} .or-resource-piece`).first().evaluate((node) => {
                const a = node.getAnimations()[0]; if (!a) return false;   // fail the check, never the block
                a.pause(); const d = a.effect.getTiming().duration;
                const at = (t) => { a.currentTime = t; const r = node.getBoundingClientRect(); return {x:r.x,y:r.y}; };
                const start = at(0), end = at(d * .8);
                const base = node.closest('.or-resource').querySelector(':scope > .or-resource-icon').getBoundingClientRect();
                a.finish(); return start.y < end.y && Math.abs(end.x-base.x)<2 && Math.abs(end.y-base.y)<2;
            });
            check(`${seat}: resource pieces land on the existing icon`, stack);
		if (process.env.ORBIT_SHOTS) await page.screenshot({ path: `test-results/orbit-motion-${seat}.png`, fullPage: true });
		await page.locator(".or-mercury .or-disc").evaluate((el) => el.getAnimations().forEach((a) => a.finish()));
		// The deltas fade over 2.38s; wait for them to LEAVE (bounded) rather than
		// for a 3.1s guess, so the duplicate below is judged on a clean rail.
		await page.waitForFunction(() => !document.querySelector(".or-resource-delta"), null, { timeout: 10_000 }).catch(() => {});
		socket.send(JSON.stringify(fixture));
		await sleep(100);
		await frames();
		check(`${seat}: duplicate broadcast does not replay resource effects`, await page.locator(".or-resource-delta").count() === 0);
	}
	check("turn recap is removed and the full log remains readable",
		await page.locator(".or-activity, .or-recap").count() === 0
		&& /Mercury moves/.test(await page.locator(".or-log").innerText()));
	// A first recruit must not resize either player's row. Also exercise the
	// widest real column (18 Agents) with a two-digit top cost at phone widths.
	const orbitCatalog = await page.evaluate(() => JSON.parse(localStorage.getItem("orbit_catalog")));
	const savedColumns = Object.fromEntries(Object.entries(gameView.players)
		.map(([pid, player]) => [pid, structuredClone(player.columns)]));
	// `spills` answers "did it overflow"; `clearance` answers "by how much did
	// it fit", and only the second tells a sound layout from one sitting a
	// hair inside the edge. The 320px cell cleared its border box by 1.69px,
	// i.e. 0.69px past the 1px tolerance below, and duly overflowed on CI's fonts -- a
	// pass that was really a coin flip on font metrics, and unreadable as one
	// from a green tick. Reporting the narrowest margin makes it assertable.
	const slotGeometry = () => page.evaluate(() => ({
		rows: [...document.querySelectorAll(".or-played-agents")].map((el) => el.getBoundingClientRect().height),
		cells: [...document.querySelectorAll(".or-played-agent")].map((el) => el.getBoundingClientRect().height),
		spills: [...document.querySelectorAll(".or-played-agent")].filter((el) => {
			const box = el.getBoundingClientRect();
			return [...el.children].some((child) => {
				const r = child.getBoundingClientRect();
				return r.width > 0 && (r.left < box.left + 1 || r.right > box.right - 1 || r.bottom > box.bottom - 1);
			});
		}).length,
		// HORIZONTAL ONLY, deliberately. Width is the axis that overflowed and the
		// axis a two-digit pair actually contends for; the vertical box is fixed
		// at 26px and stays covered by `spills` above. Asserting a margin on an
		// axis whose slack has not been measured across platforms is how a gate
		// starts failing for a reason that is not the bug.
		clearance: [...document.querySelectorAll(".or-played-agent")].flatMap((el) => {
			const box = el.getBoundingClientRect();
			return [...el.children].map((child) => child.getBoundingClientRect()).filter((r) => r.width > 0)
				.flatMap((r) => [r.left - box.left, box.right - r.right]);
		}).reduce((a, b) => Math.min(a, b), Infinity),
	}));
	// THE CELL IS THE TOP CARD OF A PILE: every Agent under it shows as a
	// card edge above the cell, one per Agent up to two. The edges are
	// pseudo-elements, so no child-box check here can see them — read the
	// computed style instead. The loop below sets Jupiter to ONE Agent and
	// then to EIGHTEEN, so both directions are proven at every width (a lone
	// Agent draws no pile, a deep column draws exactly two) and a rule that
	// paints edges on every cell, or on none, cannot pass. The topmost edge
	// must also clear the row's own rule: the row reserves that room, which
	// is why the row heights above do not move, and an edge that pokes
	// through it reads as a stray line across the panel.
	const pileOf = () => page.evaluate(() => [...document.querySelectorAll(".or-played-agent:not(.empty)")].map((cell) => {
		const count = Number(cell.querySelector(".or-played-count")?.textContent);
		const drawn = ["::before", "::after"].map((p) => getComputedStyle(cell, p))
			.filter((s) => s.content !== "none" && s.display !== "none" && parseFloat(s.height) > 0);
		const c = cell.getBoundingClientRect();
		const rule = cell.parentElement.getBoundingClientRect().top + parseFloat(getComputedStyle(cell.parentElement).borderTopWidth);
		const topmost = Math.min(Infinity, ...drawn.map((s) => c.top + parseFloat(getComputedStyle(cell).borderTopWidth) + parseFloat(s.top)));
		return { count, edges: drawn.length, clear: drawn.length ? Math.round((topmost - rule) * 10) / 10 : null };
	}));
	for (const viewport of [{ width: 320, height: 844 }, { width: 390, height: 844 },
		{ width: 768, height: 1024 }, { width: 1366, height: 768 }, { width: 1920, height: 1080 }]) {
		await page.setViewportSize(viewport);
		for (const player of Object.values(gameView.players)) player.columns = Object.fromEntries(OR_PLANETS.map((p) => [p, []]));
		socket.send(JSON.stringify(fixture));
		await page.waitForFunction(() => document.querySelectorAll(".or-played-agent.empty").length === 10);
		const empty = await slotGeometry();
		for (const count of [1, 18]) {
			for (const player of Object.values(gameView.players)) {
				const column = Object.values(orbitCatalog.cards).filter((card) => card.planet === "jupiter");
				column.sort((a, b) => a.cost - b.cost);
				player.columns.jupiter = column.slice(-count);
			}
			socket.send(JSON.stringify(fixture));
			await page.waitForFunction((count) => [...document.querySelectorAll(".or-played-count")]
				.filter((el) => Number(el.textContent) === count).length === 2, count);
			const filled = await slotGeometry();
			const pile = await pileOf();
			check(`${viewport.width}px: ${count} played Agent${count === 1 ? "" : "s"} show${count === 1 ? " no pile" : " as two card edges"} above the top card, inside the row`,
				pile.length >= 2 && pile.some((p) => p.count === count)
				&& pile.every((p) => Number.isFinite(p.count) && p.edges === Math.min(p.count - 1, 2)
					&& (p.clear === null || p.clear >= 1)),
				JSON.stringify(pile));
			// WHERE the two numbers sit, not just that they fit. The cell is the
			// top card of a pile, so the PRICE leads, in the corner where every
			// hand card carries it, and the count — which is about the pile, not
			// the card — trails at the far edge. On a phone the name is gone and
			// the two go to OPPOSITE EDGES, so the five cells read as two aligned
			// columns down the row; on a pointer width the name rejoins and sits
			// against the price, keeping the two facts about the top card
			// together. Both are easy to undo with a `justify-content` or a
			// `text-align` and neither would fail any other check in this file.
			const order = await page.evaluate(() => {
				const cell = [...document.querySelectorAll(".or-played-agent")]
					.find((el) => el.querySelector(".or-played-quantity") && el.querySelector(".or-played-cost"));
				if (!cell) return null;
				const c = cell.getBoundingClientRect();
				const q = cell.querySelector(".or-played-quantity").getBoundingClientRect();
				const p = cell.querySelector(".or-played-cost").getBoundingClientRect();
				const nameEl = cell.querySelector(".or-played-name");
				const nameShown = nameEl && getComputedStyle(nameEl).display !== "none";
				const n = nameShown ? nameEl.getBoundingClientRect() : null;
				return {
					priceFirst: p.right <= q.left, nameShown,
					priceInset: p.left - c.left, countInset: c.right - q.right,
					// how far the name's INK sits from the price it belongs with
					nameGap: n ? n.left - p.right : null,
					width: c.width,
				};
			});
			if (count === 18) {
				const phone = viewport.width <= 980;
				check(`${viewport.width}px: the price leads and the count trails${phone ? ", pinned to opposite edges" : ", with the name against the price"}`,
					!!order && order.priceFirst && order.nameShown === !phone
					// edge-pinned on a phone: both insets are just the cell padding
					&& (!phone || (order.countInset <= 4 && order.priceInset <= 4))
					// ...and on a pointer width the name closes up to the price
					&& (phone || (order.nameGap !== null && order.nameGap >= 0 && order.nameGap <= 6)),
					JSON.stringify(order));
			}
			check(`${viewport.width}px: ${count} played Agents keep the empty row's size and all numbers fit`,
				JSON.stringify(empty.rows) === JSON.stringify(filled.rows)
				&& JSON.stringify(empty.cells) === JSON.stringify(filled.cells)
				&& filled.spills === 0 && filled.clearance >= 2,
				JSON.stringify({ empty, filled }));
			if (viewport.width === 320 && count === 18) {
				// Keep the native-font check above, then exercise the actual Linux
				// metrics that failed after passing on Windows. No extra backend,
				// game, or CI rerun: only this settled position changes font.
				const font = await linuxNumericFont(page, ".or-played-quantity, .or-played-cost");
				try {
					const linux = await slotGeometry();
					const fits = linux.rows.length === 2 && linux.cells.length === 10
						&& JSON.stringify(empty.rows) === JSON.stringify(linux.rows)
						&& JSON.stringify(empty.cells) === JSON.stringify(linux.cells)
						&& linux.spills === 0 && Number.isFinite(linux.clearance) && linux.clearance >= 2;
					check("320px Linux font: 18 played Agents and two-digit prices fit", fits,
						JSON.stringify({ empty, native: filled, linux }));
					writeFileSync(path.join(resultsDir, "orbit-linux-font.json"), JSON.stringify({ empty, native: filled, linux }, null, 2));
					if (!fits || process.env.ORBIT_SHOTS) {
						writeFileSync(path.join(resultsDir, "orbit-linux-font.html"), await page.content());
						await page.screenshot({ path: path.join(resultsDir, "orbit-linux-font.png"), fullPage: true });
					}
				} finally {
					await font.evaluate((el) => el.remove());
				}
			}
		}
	}
	for (const [pid, columns] of Object.entries(savedColumns)) gameView.players[pid].columns = columns;
	socket.send(JSON.stringify(fixture));
	for (const width of [320, 360, 390, 430, 768, 900]) {
		await page.setViewportSize({ width, height: 844 });
		const fit = await page.evaluate(() => ({
			page: document.documentElement.scrollWidth <= innerWidth,
			resources: [...document.querySelectorAll(".or-resource")].every((el) => el.getBoundingClientRect().right <= innerWidth),
			icons: document.querySelectorAll(".or-resources .or-resource-icon").length === 4,
			tech: [...document.querySelectorAll(".or-tech-summary-row strong")].every((el) => el.scrollWidth <= el.clientWidth + 1),
		}));
		check(`${width}px: resources, faction names and custom icons fit`, fit.page && fit.resources && fit.icons && fit.tech, JSON.stringify(fit));
		if (process.env.ORBIT_SHOTS) await page.screenshot({ path: `test-results/orbit-polish-${width}.png`, fullPage: true });
	}
	await page.setViewportSize({ width: 390, height: 844 });
	gameView.influence.mercury = gameView.order[0] === "orbit-harness" ? 3 : -3;
	socket.send(JSON.stringify(fixture));
	await sleep(400);
	if (process.env.ORBIT_SHOTS) await page.locator(".or-influence").screenshot({ path: "test-results/orbit-capture-before.png" });
	self.captured.push("mercury"); gameView.influence.mercury = null;
	socket.send(JSON.stringify(fixture));
	await page.waitForSelector(".or-mercury .or-disc.captured");
	check("capture exits toward your goal rather than sliding back to centre", await page.locator(".or-mercury .or-disc").evaluate((el) => {
		el.getAnimations().forEach((a) => { a.pause(); a.currentTime = 140; });
		return parseFloat(el.style.getPropertyValue("--or-position")) > 90;
	}));
	if (process.env.ORBIT_SHOTS) await page.locator(".or-influence").screenshot({ path: "test-results/orbit-capture-middle.png" });
	await page.locator(".or-mercury .or-disc").evaluate((el) => el.getAnimations().forEach((a) => a.finish()));
	if (process.env.ORBIT_SHOTS) await page.locator(".or-influence").screenshot({ path: "test-results/orbit-capture-end.png" });
	gameView.influence.mercury = 0;
	socket.send(JSON.stringify(fixture));
	await page.waitForSelector(".or-mercury .or-disc.returning");
	check("replacement disc appears at centre without a reverse-movement animation", await page.locator(".or-mercury .or-disc").evaluate((el) => el.getAnimations().length === 0 && el.style.getPropertyValue("--or-position") === "50%"));
	// Decision fixtures use the real catalog names and task metadata. Test the
	// instruction and the available responses, not merely that a box appeared.
	const planetNames = ["mercury", "venus", "terra", "mars", "jupiter"];
	const planetMoves = planetNames.map((planet) => ({ action: "choose", planet }));
	const decisions = [
		["influence", 109, { type: "influence", amount: 2 }, planetMoves, "gain 2 influence"],
		["split", 110, { type: "split_influence", amounts: [1, 1], selected: ["mercury"] }, planetMoves.slice(1), "Planet 2 of 2"],
		["own-exile", 102, { type: "exile", owner: "self", count: 2, done: 1, reward: { resource: "credits", amount: 10 } }, planetMoves.slice(1), "your top Agent"],
		["enemy-exile", 510, { type: "exile", owner: "opponent", count: 1 }, planetMoves, "opponent’s top Agent"],
		["optional-exile", 310, { type: "optional_exile_each", planets: ["mercury", "venus", "mars", "jupiter"], index: 0, reward: "influence" }, [{ action: "choose", accept: true }, { action: "choose", accept: false }], "Gain 1 Mercury influence"],
		["spend", 218, { type: "spend_tier", resource: "zenithium", exclude: "venus" }, [{ action: "choose", cost: 1, amount: 1 }, { action: "choose", cost: 2, amount: 2 }, { action: "choose", cost: 0, amount: 0 }], "Spend Zenithium"],
		["adjacent", 314, { type: "adjacent_three", center: 2, neighbor: 1 }, planetMoves.slice(1, 4), "2 influence there and 1 on each neighbour"],
	];
	for (const width of [320, 390, 1920, 2560]) {
		await page.setViewportSize({ width, height: width === 1920 ? 1080 : width === 2560 ? 1600 : 844 });
		await page.evaluate(() => scrollTo(0, 0));
		let boardBefore;
		if (width >= 1920) boardBefore = await page.locator(".or-influence").boundingBox();
		for (const [kind, cardId, task, moves, expected] of decisions) {
			gameView.turn_pid = "orbit-harness";
			gameView.pending_pid = "orbit-harness";
			gameView.pending = { source: orbitCatalog.cards[String(cardId)].name, task };
			gameView.legal_moves = moves;
                // Every offered column has a real public Agent to choose.
                for (const player of [self, opponent]) for (const planet of planetNames) {
                    player.columns[planet] = [Object.values(orbitCatalog.cards).find((card) => card.planet === planet)];
                }

			socket.send(JSON.stringify(fixture));
			await page.waitForFunction((expected) => document.querySelector(".or-decision")?.textContent.includes(expected), expected);
			if (width >= 1920) {
				const fit = await page.evaluate(() => {
					const inside = (node) => { const r = node.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 1 && r.left >= 0 && r.right <= innerWidth; };
					const hand = document.querySelector(".or-hand-zone").getBoundingClientRect();
					return { pageFits: document.documentElement.scrollHeight <= innerHeight + 1,
						visible: [...document.querySelectorAll(".or-influence, .or-decision, .or-hand-zone .or-agent, .or-decision button")].every(inside),
						controlsFit: document.querySelector(".or-decision").getBoundingClientRect().bottom <= hand.bottom,
						// The overshoot, not just the verdict: the hand zone is a FIXED
						// reserve (see `.or-live .or-hand-zone`), so a failure here is a
						// number to re-cut that reserve by, and reading it off a screenshot
						// is how it got mis-cut in the first place.
						overshoot: Math.round(document.querySelector(".or-decision").getBoundingClientRect().bottom - hand.bottom),
						spacing: Math.round(document.querySelector(".or-track-spaces").getBoundingClientRect().height / 9) };
				});
				const boardNow = await page.locator(".or-influence").boundingBox();
				check(`${width}px ${kind}: the full hand, decision and spaced tracks fit together`, fit.pageFits && fit.visible && fit.controlsFit && fit.spacing >= 27, JSON.stringify(fit));
				check(`${width}px ${kind}: decisions keep the board stationary`, Math.abs(boardNow.y - boardBefore.y) < 1 && Math.abs(boardNow.height - boardBefore.height) < 1);
			}
			check(`${width}px ${kind}: instruction names the action and source`, (await page.locator(".or-decision").innerText()).includes(gameView.pending.source));
			if (kind === "own-exile" && width === 390) {
				const beforeHold = fixtureReplies.length;
				const choice = page.locator(".or-decision button").first();
				await choice.scrollIntoViewIfNeeded();
				const box = await choice.boundingBox();
				const touch = await ctx.newCDPSession(page);
				await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
				await sleep(800);
				const openedDuringHold = await page.locator(".or-info").count();
				await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
				await touch.detach();
				check("holding a decision Agent opens its card without submitting the choice", fixtureReplies.length === beforeHold && await page.locator(".or-info-cost").count() === 1, JSON.stringify({ box, openedDuringHold, replies: fixtureReplies.slice(beforeHold) }));
				await page.mouse.click(5, 5);
				check("a fresh backdrop press dismisses the inspected card", await page.locator(".or-info").count() === 0);
			}
			if (kind === "influence") {
				const rects = await page.locator(".or-decision button").evaluateAll((nodes) => nodes.map((node) => { const r = node.getBoundingClientRect(); return { y: r.y, left: r.left, right: r.right }; }));
				check(`${width}px: all five planet choices fit in one row`, rects.length === 5 && rects.every((r) => r.y === rects[0].y && r.left >= 0 && r.right <= width));
			}
			await page.locator(".or-decision").scrollIntoViewIfNeeded();
			if (process.env.ORBIT_SHOTS) await page.screenshot({ path: `test-results/orbit-decision-${kind}-${width}.png` });
		}
	}
	// Measure every printed card, not just six copies of whichever random
	// card opened this game. A fitting outer face can still clip its prose.
	const savedHand = self.hand;
	gameView.pending = null; gameView.pending_pid = null; gameView.legal_moves = [];
	await page.emulateMedia({ reducedMotion: "reduce" });
	for (const viewport of [{ width: 1920, height: 1080 }, { width: 2560, height: 1600 },
		{ width: 1366, height: 768 }, { width: 320, height: 844 }, { width: 390, height: 844 }, { width: 768, height: 1024 }]) {
		await page.setViewportSize(viewport);
		const clipped = [];
		const measurements = [];
		const cards = Object.values(orbitCatalog.cards);
		for (let offset = 0; offset < cards.length; offset += 6) {
			self.hand = cards.slice(offset, offset + 6);
			socket.send(JSON.stringify(fixture));
			// WAIT FOR THE WHOLE BATCH, NOT ITS FIRST CARD. Waiting on hand[0]
			// returns the moment React commits the first face, and the other
			// five are then measured mid-render: they report empty computed
			// styles (NaN) or a pre-fit geometry. It reproduced as a rare
			// failure naming cards 201/301/401/501 -- every one of them the
			// FIRST id of its own batch, which is the tell that the wait, not
			// the layout, was what moved.
			await page.waitForFunction((ids) => ids.every((id) =>
				!!document.querySelector(`.or-hand [data-card-id="${id}"]`)), self.hand.map((c) => c.id));
			measurements.push(...await page.locator(".or-hand-zone .or-agent").evaluateAll((nodes) => nodes.map((node) => {
				const text = node.querySelector(".or-agent-text");
				const height = node.getBoundingClientRect().height;
				const head = node.querySelector(".or-agent-top").getBoundingClientRect();
				const gap = text.getBoundingClientRect().top - head.bottom;
				node.style.height = "auto"; node.style.alignSelf = "start"; text.style.flex = "none";
				const needed = node.getBoundingClientRect().height;
				node.style.height = ""; node.style.alignSelf = ""; text.style.flex = "";
				// ONE LINE, MEASURED AS ONE LINE. A title that wrapped would be
				// ~2x its own line-height, so comparing the rendered height
				// against the line box catches a wrap whatever caused it --
				// a name longer than the fitter's floor, a font whose glyphs
				// are wider here than on the dev box, or the fitter simply
				// not running. `scrollWidth` then catches the other failure
				// in the same place: fitted down but still overflowing.
				const name = node.querySelector("strong");
				const nameSpan = name.querySelector("span");
				const nameCs = getComputedStyle(name);
				return { id: node.dataset.cardId, height, needed, gap, line: parseFloat(getComputedStyle(text).lineHeight),
					nameH: name.getBoundingClientRect().height,
					nameLine: parseFloat(nameCs.lineHeight) || parseFloat(nameCs.fontSize) * 1.18,
					nameFs: parseFloat(nameCs.fontSize),
					nameOver: nameSpan ? nameSpan.scrollWidth - nameSpan.clientWidth : 0 };
			})));
			clipped.push(...await page.locator(".or-hand-zone .or-agent").evaluateAll((nodes) => nodes.flatMap((node) => {
				const text = node.querySelector(".or-agent-text"), foot = node.querySelector(".or-agent-foot");
				const range = document.createRange(); range.selectNodeContents(text);
				const ink = range.getBoundingClientRect(), box = node.getBoundingClientRect();
				// SAY WHICH BOUND BROKE AND BY HOW MUCH. A bare list of card ids
				// names the cards and not the defect, which leaves the reader to
				// re-derive it -- and on CI, where these numbers are the only
				// evidence and the run log needs a sign-in to read, that is the
				// difference between a fixable failure and a rerun. `transform` is
				// here because these are BOUNDING rects: a card measured mid-flight
				// reports a scaled box against unscaled tolerances, so a non-`none`
				// transform means the measurement, not the layout, is what is wrong.
				const footBox = foot.getBoundingClientRect(), why = [];
				if (ink.bottom > footBox.top + 1) why.push(`text over foot by ${(ink.bottom - footBox.top).toFixed(2)}`);
				if (footBox.bottom > box.bottom - 2) why.push(`foot past card by ${(footBox.bottom - box.bottom).toFixed(2)}`);
				if (text.scrollWidth > text.clientWidth + 1) why.push(`text ${text.scrollWidth - text.clientWidth}px too wide`);
				if (parseFloat(getComputedStyle(text).fontSize) < 11.5) why.push(`font shrank to ${getComputedStyle(text).fontSize}`);
				return why.length
					? [`${node.dataset.cardId}: ${why.join(", ")} (transform ${getComputedStyle(node).transform})`]
					: [];
			})));
		}
		check(`${viewport.width}px: all 90 card sentences fit at full text size`, cards.length === 90 && clipped.length === 0, JSON.stringify(clipped));
		// A WRAPPED TITLE IS CHARGED TO EVERY CARD, because the hand reserves
		// one height for all 90 faces — so this is a check about the whole
		// hand's height, not about one long name. The floor is asserted from
		// the other side too: shrinking is only an acceptable answer to a long
		// name while the result is still readable.
		// A NON-FINITE MEASUREMENT MUST FAIL, NOT VANISH. `getComputedStyle` on a
		// node that has left the DOM returns empty strings, so a card caught
		// mid-rerender reports NaN -- and every test below is a `>` comparison,
		// which NaN answers `false`. Those rows sailed through all three checks
		// while proving nothing, and the count drifting 90 -> 89 was the only
		// outward sign. Assert the roster, then the geometry.
		const unmeasured = measurements.filter((m) => !Number.isFinite(m.nameFs) || !Number.isFinite(m.nameH));
		const seen = new Set(measurements.map((m) => m.id));
		const wrapped = measurements.filter((m) => m.nameH > m.nameLine * 1.5);
		const overflowed = measurements.filter((m) => m.nameOver > 1);
		const tiniest = measurements.reduce((a, b) => a.nameFs < b.nameFs ? a : b, { nameFs: Infinity });
		check(`${viewport.width}px: every card title is one line, shrunk to fit if need be`,
			unmeasured.length === 0 && seen.size === cards.length
			&& wrapped.length === 0 && overflowed.length === 0 && tiniest.nameFs >= 8,
			JSON.stringify({ unmeasured: unmeasured.length, seen: seen.size, of: cards.length,
				wrapped: wrapped.slice(0, 4), overflowed: overflowed.slice(0, 4), tiniest }));
		const tallest = measurements.reduce((a, b) => a.needed > b.needed ? a : b);
		// The reserved height must be EARNED by the longest face rather than
		// guessed high, but the slack it leaves can only be judged to the
		// nearest LINE: `needed` moves in whole wrapped lines, and which word
		// a sentence breaks on is the font's decision, not the layout's. This
		// bound was a flat 14px against ~4-5px of real slack, so a face that
		// wrapped one line shorter on CI's fonts than on a dev box read as
		// ~19px of waste and failed a layout that was in fact correct --
		// a platform difference reported as a regression. Allowing one line
		// plus the measured slack still catches what the check is for (a
		// height padded out by a line or more of dead space); it only stops
		// asserting that two font stacks break the same sentence alike.
		check(`${viewport.width}px: compact cards fit the longest face with tight title spacing`,
			measurements.every((m) => m.needed <= m.height + 1 && m.gap <= 5)
			&& tallest.height - tallest.needed <= tallest.line + 6,
			JSON.stringify({ ...tallest, slack: +(tallest.height - tallest.needed).toFixed(2) }));
		// Review the longest face beside four other planets, with an actual
		// pointer selection. Its hover shadow must retain the selected edge.
		self.hand = [orbitCatalog.cards[tallest.id], ...OR_PLANETS.filter((planet) => planet !== orbitCatalog.cards[tallest.id].planet)
			.map((planet) => cards.find((card) => card.planet === planet))];
		gameView.turn_pid = "orbit-harness";
		gameView.legal_moves = self.hand.map((card) => ({ action: "recruit", card_id: card.id }));
		socket.send(JSON.stringify(fixture));
		await page.waitForFunction((id) => !!document.querySelector(`.or-hand [data-card-id="${id}"]`), tallest.id);
		const selected = page.locator(`.or-hand [data-card-id="${tallest.id}"]`);
		await selected.click();
		const hovered = await selected.evaluate((el) => {
			const s = getComputedStyle(el);
			return { shadow: s.boxShadow, color: s.color, border: s.borderTopColor, outline: s.outlineWidth, transform: s.transform };
		});
		await page.mouse.move(0, 0);
		const idleShadow = await selected.evaluate((el) => getComputedStyle(el).boxShadow);
		check(`${viewport.width}px: selection keeps its planet-colored inset edge under the pointer`,
			hovered.shadow === idleShadow && hovered.shadow.includes("inset") && hovered.shadow.includes(hovered.color)
			&& hovered.border === hovered.color && hovered.outline === "0px" && hovered.transform === "none", JSON.stringify(hovered));
		if (process.env.ORBIT_SHOTS) await page.screenshot({ path: `test-results/orbit-cards-${viewport.width}.png`, fullPage: true });
		await page.keyboard.press("Tab");
		await page.keyboard.press("Shift+Tab");
		await selected.hover();
		check(`${viewport.width}px: keyboard focus keeps a separate visible ring even under the pointer`,
			await selected.evaluate((el) => document.activeElement === el && getComputedStyle(el).outlineWidth === "2px"
				&& getComputedStyle(el).outlineColor === getComputedStyle(el).color));
		await selected.click();
	}
	self.hand = savedHand;
	socket.send(JSON.stringify(fixture));
	await page.emulateMedia({ reducedMotion: "no-preference" });
	await page.setViewportSize({ width: 1920, height: 1080 });
	await page.evaluate(() => scrollTo(0, 0));
	// ORBIT_SLOW_FRAMES=<ms> makes every frame from here on take at least that long,
	// which is what a stalling compositor does to a loaded runner (and what this
	// laptop's GPU does on its own now and then). It turned the fixed-sleep races
	// below from a 1-in-6 flake into a deterministic failure: at 150ms the old
	// waits failed 9 checks, the frame-counted ones none. Off unless set.
	if (process.env.ORBIT_SLOW_FRAMES) await page.evaluate((ms) => {
		const slow = () => { const until = performance.now() + ms; while (performance.now() < until); requestAnimationFrame(slow); };
		requestAnimationFrame(slow);
	}, Number(process.env.ORBIT_SLOW_FRAMES));
	for (const action of ["recruit", "technology", "leader"]) {
		const played = orbitCatalog.cards["109"];
		self.hand = [played, orbitCatalog.cards["210"], orbitCatalog.cards["314"], orbitCatalog.cards["502"]];
		gameView.turn_pid = "orbit-harness";
		gameView.legal_moves = [{ action, card_id: played.id }];
		socket.send(JSON.stringify(fixture));
		await page.waitForSelector('.or-hand [data-card-id="109"]');
		await noFlights();
		await page.locator('.or-hand [data-card-id="109"]').click();
		const beforeRequest = fixtureReplies.length;
		await page.locator(".or-action-bar button:enabled").click();
		const sentMove = await repliesReach(beforeRequest + 1);
		await frames();
		const unconfirmed = await page.locator(".or-card-flight").count();
		check(`${action}: clicking sends the move without animating unconfirmed state`, sentMove && unconfirmed === 0,
			JSON.stringify({ sentMove, flights: unconfirmed }));
		self.hand = [orbitCatalog.cards["110"], ...self.hand.slice(1)];
		if (action === "recruit") self.columns[played.planet].push(played);
		if (action === "technology") self.technology[played.faction] = 2;
		gameView.log.push({ turn: gameView.turn_number, pid: "orbit-harness", action,
			parts: ["Orbiter ", { c: played.id, v: played.name }, ` ${action}.`] });
		socket.send(JSON.stringify(fixture));
		await page.waitForSelector(`.or-card-flight[data-flight="${action}"]`);
		const travel = await page.evaluate((action) => {
			const flight = document.querySelector(`.or-card-flight[data-flight="${action}"]`);
			const animation = flight.getAnimations()[0]; animation.pause();
			const at = (time) => { animation.currentTime = time; const r = flight.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
			const duration = animation.effect.getTiming().duration;
			const start = at(0), middle = at(duration * .5), end = at(duration - 1);
			const key = action === "recruit" ? "column-orbit-harness-mercury" : action === "technology" ? "tech-rung-robot-2" : "leader-orbit-harness";
			const target = document.querySelector(`[data-motion-key="${key}"]`);
			const r = target.getBoundingClientRect();
			animation.currentTime = duration * .5;
			return { shrinking: start.w > middle.w && middle.w > end.w,
				landed: Math.abs(end.x + end.w / 2 - r.x - r.width / 2) < 2 && Math.abs(end.y + end.h / 2 - r.y - r.height / 2) < 2,
				start, middle, end };
		}, action);
		check(`${action}: a confirmed card shrinks into its actual destination`, travel.shrinking && travel.landed, JSON.stringify(travel));
		check(`${action}: the replacement card draws into the hand`, await page.locator('.or-card-flight[data-flight="draw"]').count() === 1);
		// A draw begins entirely off-screen, then travels directly into its
		// sorted slot without materialising on top of an existing hand card.
		const dealt = await page.evaluate(() => {
			const flight = document.querySelector('.or-card-flight[data-flight="draw"]');
			const animation = flight.getAnimations()[0]; animation.pause();
			const at = (time) => { animation.currentTime = time; const r = flight.getBoundingClientRect(); return { x:r.x, y:r.y, right:r.right }; };
			const slot = document.querySelector(`.or-hand [data-card-id="${flight.dataset.arrivalCard}"]`).getBoundingClientRect();
			const duration = animation.effect.getTiming().duration;
			const start = at(0), middle = at(duration * .5), end = at(duration - 1);
			animation.currentTime = duration * .25;
			return { start, middle, end, slotX:slot.x, slotY:slot.y };
		});
		check(`${action}: the drawn card enters from off-screen left and settles in its own slot`,
			dealt.start.right < 0 && dealt.start.x < dealt.middle.x && dealt.middle.x < dealt.end.x
			&& Math.abs(dealt.end.x-dealt.slotX) < 1 && Math.abs(dealt.end.y-dealt.slotY) < 1, JSON.stringify(dealt));
		if (process.env.ORBIT_SHOTS) await page.screenshot({ path: `test-results/orbit-card-flight-${action}.png` });
		await finishFlights();
		socket.send(JSON.stringify(fixture));
		await page.waitForTimeout(80);
		await frames();
		check(`${action}: duplicate broadcasts do not replay card travel`, await page.locator(".or-card-flight").count() === 0);
	}

        // A phone decision sits ABOVE the hand. Removing it and dealing in the
        // same snapshot used to freeze the flight at the old vertical position.
        for (const width of [320, 390, 430]) {
            await page.setViewportSize({width, height:844});
            gameView.pending_pid = "orbit-harness";
            gameView.pending = {source:"Draw fixture", task:{type:"influence", amount:1}};
            gameView.legal_moves = planetMoves;
            self.hand = [orbitCatalog.cards["210"], orbitCatalog.cards["314"]];
            socket.send(JSON.stringify(fixture));
            await page.waitForSelector('.or-decision');
            await page.locator('.or-hand').scrollIntoViewIfNeeded();
            await noFlights();
            gameView.pending = null; gameView.pending_pid = null; gameView.legal_moves = [];
            self.hand = [orbitCatalog.cards["110"], ...self.hand, orbitCatalog.cards["502"]];
            socket.send(JSON.stringify(fixture));
            await page.waitForSelector('.or-card-flight[data-flight="draw"]');
            const endpoints = await page.evaluate(() => [...document.querySelectorAll('.or-card-flight[data-flight="draw"]')].map((node) => {
                const a = node.getAnimations()[0]; a.pause();
                const {duration,delay} = a.effect.getTiming();
                const target = document.querySelector(`.or-hand [data-card-id="${node.dataset.arrivalCard}"]`);
                a.currentTime = delay;
                const start = node.getBoundingClientRect();
                a.currentTime = delay + duration * .37;
                const dealt = node.getBoundingClientRect();
                a.currentTime = delay + duration - 1;
                const end = node.getBoundingClientRect(), r = target.getBoundingClientRect();
                return {duration, yError:Math.abs(end.y-r.y), xError:Math.abs(end.x-r.x),
                    dealtYError:Math.abs(dealt.y-r.y), startRight:start.right};
            }));
            check(`${width}px: two drawn cards keep the hand's final height throughout dealing`, endpoints.length === 2
                && endpoints.every((r) => r.duration === 1275 && r.yError < 1 && r.xError < 1 && r.dealtYError < 1 && r.startRight < 0), JSON.stringify(endpoints));
            if (process.env.ORBIT_SHOTS) await page.screenshot({path:`test-results/orbit-mobile-draw-${width}.png`});
            await finishFlights();
            socket.send(JSON.stringify(fixture));
            await page.waitForTimeout(100);
            await frames();
            check(`${width}px: duplicate draw snapshot does not replay`, await page.locator('.or-card-flight').count() === 0);
        }
        // Public column membership drives the three new flight types for both seats.
        for (const width of [390, 1920]) for (const pid of ["orbit-harness", opponentId]) {
            await page.setViewportSize({width,height:width===1920?1080:844});
            await page.evaluate(() => scrollTo(0,0));
            const other = pid === "orbit-harness" ? opponentId : "orbit-harness";
            const card = orbitCatalog.cards["410"];
            for (const player of Object.values(gameView.players)) for (const planet of planetNames) player.columns[planet] = [];
            socket.send(JSON.stringify(fixture));
            await columnsShow();
            await noFlights();
            for (const kind of ["mobilize", "transfer", "exile"]) {
                if (kind === "mobilize") gameView.players[other].columns.mars.push(card);
                if (kind === "transfer") { gameView.players[other].columns.mars = []; gameView.players[pid].columns.mars.push(card); }
                if (kind === "exile") gameView.players[pid].columns.mars = [];
                socket.send(JSON.stringify(fixture));
                await page.waitForSelector(`.or-card-flight[data-flight="${kind}"]`);
                const travel = await page.evaluate(({kind,pid,other}) => {
                    const node = document.querySelector(`.or-card-flight[data-flight="${kind}"]`);
                    const a = node.getAnimations()[0]; a.pause();
                    const d = a.effect.getTiming().duration;
                    const at = (t) => { a.currentTime=t; const r=node.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; };
                    const start=at(0), end=at(d-1);
                    const centre=(key) => { const r=document.querySelector(`[data-motion-key="${key}"]`).getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; };
                    const source=centre(`column-${kind==='transfer'?other:pid}-mars`);
                    const target=centre(`column-${kind==='mobilize'?other:pid}-mars`);
                    const left=document.querySelector('.or-influence').getBoundingClientRect().left;
                    a.currentTime=d*.5;
                    return {duration:d, sourceError:Math.hypot(start.x-source.x,start.y-source.y), targetError:Math.hypot(end.x-target.x,end.y-target.y), startsLeft:start.x<left, endsLeft:end.x<left};
                }, {kind,pid,other});
                check(`${width}px ${pid} ${kind}: card travels between the correct public locations`, travel.duration === 1020
                    && (kind==='mobilize'?travel.startsLeft&&travel.targetError<2:kind==='exile'?travel.sourceError<2&&travel.endsLeft:travel.sourceError<2&&travel.targetError<2), JSON.stringify(travel));
                if(process.env.ORBIT_SHOTS) await page.screenshot({path:`test-results/orbit-${kind}-${pid}-${width}.png`});
                await finishFlights();
                socket.send(JSON.stringify(fixture)); await page.waitForTimeout(80); await frames();
                check(`${kind}: duplicate column snapshot does not replay`, await page.locator('.or-card-flight').count() === 0);
            }
        }
        // SCROLLING MID-FLIGHT MUST NOT ABANDON THE CARD. A ghost is
        // `position: fixed`, so its viewport coordinates go stale the moment the
        // page moves under it — and below 981px the whole table IS the page
        // scroller, which is why this only ever showed up on a phone. The old
        // answer was to cancel every running flight on any scroll at all, so a
        // card played and then scrolled past simply evaporated in mid-air.
        // SURVIVING IS HALF THE ASSERTION: a ghost left behind at the viewport
        // offset it was measured in is still on the screen and still wrong, so
        // the landing is re-checked against the destination's NEW position. And
        // the scroll is asserted to have moved that destination before either —
        // on a table that happened not to overflow, every bound below would hold
        // over a page that never scrolled.
        for (const width of [390, 430]) {
            await page.setViewportSize({width, height:844});
            await page.evaluate(() => scrollTo(0,0));
            for (const player of Object.values(gameView.players)) for (const planet of planetNames) player.columns[planet] = [];
            gameView.pending = null; gameView.pending_pid = null; gameView.legal_moves = [];
            self.hand = [orbitCatalog.cards["210"], orbitCatalog.cards["314"], orbitCatalog.cards["502"]];
            socket.send(JSON.stringify(fixture));
            await columnsShow();
            await noFlights();
            gameView.players[opponentId].columns.mars.push(orbitCatalog.cards["410"]);
            socket.send(JSON.stringify(fixture));
            await page.waitForSelector('.or-card-flight[data-flight="mobilize"]');
            const ridden = await page.evaluate(async (opponentId) => {
                const node = document.querySelector('.or-card-flight[data-flight="mobilize"]');
                const a = node.getAnimations()[0]; a.pause(); a.currentTime = a.effect.getTiming().duration - 1;
                const cell = () => document.querySelector(`[data-motion-key="column-${opponentId}-mars"]`).getBoundingClientRect();
                const error = () => { const r = node.getBoundingClientRect(), t = cell();
                    return Math.hypot(r.x + r.width/2 - t.x - t.width/2, r.y + r.height/2 - t.y - t.height/2); };
                const room = document.documentElement.scrollHeight - innerHeight;
                const before = {error: error(), cellY: cell().y};
                scrollTo(0, room);
                // scroll events dispatch in the rendering step, BEFORE that frame's rAF
                // callbacks — two frames cover it without guessing at a duration
                await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
                return {room, before, after: {error: error(), cellY: cell().y},
                    scrolled: scrollY, alive: document.querySelectorAll('.or-card-flight').length};
            }, opponentId);
            check(`${width}px: a card in flight rides the scroll instead of vanishing`,
                ridden.room > 120 && ridden.scrolled > 120
                && Math.abs(ridden.before.cellY - ridden.after.cellY - ridden.scrolled) < 1
                && ridden.alive === 1 && ridden.before.error < 2 && ridden.after.error < 2, JSON.stringify(ridden));
            if (process.env.ORBIT_SHOTS) await page.screenshot({path:`test-results/orbit-scrolled-flight-${width}.png`});
            // A RESIZE IS STILL FATAL, and that split is the whole design: a
            // scroll only MOVES a destination, so the travel vector still holds
            // and the flight can ride it out, while a resize RE-MEASURES it and
            // there is nothing left to follow. Without this the fix would read
            // identically to having deleted the guard.
            await page.evaluate(() => document.querySelectorAll('.or-card-flight').forEach((n) => n.getAnimations().forEach((a) => a.finish())));
            await page.evaluate(() => scrollTo(0,0));
            gameView.players[opponentId].columns.mars = [];
            socket.send(JSON.stringify(fixture));
            await columnsShow();
            await noFlights();
            gameView.players[opponentId].columns.mars.push(orbitCatalog.cards["410"]);
            socket.send(JSON.stringify(fixture));
            await page.waitForSelector('.or-card-flight[data-flight="mobilize"]');
            const cellWidth = () => page.locator(`[data-motion-key="column-${opponentId}-mars"]`).evaluate((n) => n.getBoundingClientRect().width);
            const narrow = await cellWidth();
            // PAUSED, so the flight cannot end by itself: only the resize can remove it,
            // and the wait below may then be as patient as the machine needs.
            await page.evaluate(() => document.querySelectorAll('.or-card-flight').forEach((n) => n.getAnimations().forEach((a) => a.pause())));
            await page.setViewportSize({width: width + 200, height: 844});
            await page.waitForFunction(() => !document.querySelector('.or-card-flight'), null, { timeout: 5_000 }).catch(() => {});
            check(`${width}px: a resize still drops a flight whose destination was re-measured`,
                await cellWidth() > narrow + 1 && await page.locator('.or-card-flight').count() === 0,
                JSON.stringify({narrow, wide: await cellWidth()}));
            for (const player of Object.values(gameView.players)) for (const planet of planetNames) player.columns[planet] = [];
            socket.send(JSON.stringify(fixture));
            await columnsShow();
            await frames();
            await finishFlights();
        }
        await page.setViewportSize({width:1920, height:1080});
        await page.evaluate(() => scrollTo(0,0));
        await page.waitForFunction(() => !document.querySelector('.or-card-flight'));
	await page.emulateMedia({ reducedMotion: "reduce" });
	self.hand = savedHand;
	socket.send(JSON.stringify(fixture));
	await page.waitForTimeout(80);
	check("reduced motion updates the hand without card flights", await page.locator(".or-card-flight").count() === 0);
	await page.emulateMedia({ reducedMotion: "no-preference" });
	// The bot's wait state belongs in its seat rail. A full-width status slab
	// makes the board feel like it is jumping between unrelated screens.
	const botSeat = Object.keys(gameView.players).find((id) => id !== "orbit-harness");
	fixture.room.ai_player = botSeat;
	gameView.phase = "playing";
	gameView.pending = null;
	gameView.pending_pid = null;
	gameView.turn_pid = botSeat;
	gameView.legal_moves = [];
	socket.send(JSON.stringify(fixture));
	await page.waitForFunction(() => document.querySelector(".or-player.theirs .or-player-hint")?.textContent.includes("Thinking"));
	check("bot thinking stays in the opponent rail", await page.locator(".or-status").count() === 0
		&& (await page.locator(".or-player.theirs .or-player-hint").innerText()).includes("Thinking"));
	gameView.pending_pid = botSeat;
	gameView.pending = { source: "Bot effect", task: { type: "influence", amount: 1 } };
	gameView.turn_pid = botSeat;
	socket.send(JSON.stringify(fixture));
	await page.waitForFunction(() => document.querySelector(".or-player.theirs .or-player-hint")?.textContent.includes("Resolving"));
	check("bot effect resolution stays in the opponent rail", await page.locator(".or-status").count() === 0
		&& (await page.locator(".or-player.theirs .or-player-hint").innerText()).includes("Resolving"));
	gameView.pending_pid = "orbit-harness";
	gameView.turn_pid = "orbit-harness";
	gameView.pending.task = { type: "optional_exile_each", planets: ["venus", "jupiter"], index: 0, reward: "zenithium" };
	gameView.legal_moves = [{ action: "choose", accept: false }];
	const repliesBefore = fixtureReplies.length;
	socket.send(JSON.stringify(fixture));
	await repliesReach(repliesBefore + 1);
	await frames();
	check("an empty column advances the sole legal response without a fake choice", await page.locator(".or-decision").count() === 0 && fixtureReplies.slice(repliesBefore).some((r) => r.move?.action === "choose" && r.move.accept === false));
	socket.send(JSON.stringify(fixture));
	await sleep(100);
	check("a duplicate forced-choice frame is submitted only once", fixtureReplies.length === repliesBefore + 1);

        self.hand = [orbitCatalog.cards["110"], orbitCatalog.cards["210"], orbitCatalog.cards["314"]];
        gameView.pending.task = {type:"discard_hand",count:"all",reward:null};
        let discarded = 0;
        while (self.hand.length && discarded < 4) {
            gameView.legal_moves = self.hand.map((card) => ({action:"choose",card_id:card.id}));
            const before = fixtureReplies.length;
            socket.send(JSON.stringify(fixture));
            await repliesReach(before + 1);
            await frames();
            const replies = fixtureReplies.slice(before);
            check(`whole-hand discard ${++discarded}: automatically sends one legal card`, replies.length === 1
                && gameView.legal_moves.some((move) => move.card_id===replies[0]?.move?.card_id) && await page.locator('.or-decision').count()===0);
            socket.send(JSON.stringify(fixture)); await page.waitForTimeout(80);
            check('duplicate whole-hand discard does not resubmit', fixtureReplies.length===before+1);
            self.hand = self.hand.filter((card) => card.id !== replies[0]?.move?.card_id);
        }
        self.hand = savedHand;
        gameView.pending.task = {type:"discard_hand",count:1,reward:null};
        gameView.legal_moves = self.hand.map((card) => ({action:"choose",card_id:card.id}));
        const beforePartial = fixtureReplies.length;
        socket.send(JSON.stringify(fixture));
        await page.waitForFunction(() => document.querySelectorAll('.or-decision').length === 1, null, { timeout: 5_000 }).catch(() => {});
        await page.waitForTimeout(120);
        check('discarding only part of the hand remains a choice', await page.locator('.or-decision').count()===1 && fixtureReplies.length===beforePartial);
        for (const type of ['transfer','exile']) {
            gameView.pending.task = {type,owner:'opponent',count:1,reward:'matching_influence'};
            gameView.legal_moves = planetMoves;
            socket.send(JSON.stringify(fixture));
            await page.waitForFunction(() => document.querySelector('.or-decision h2')?.textContent.includes('and gain 1 influence'));
            check(`${type}: title explains both taking the opposing Agent and gaining influence`,
                (await page.locator('.or-decision h2').innerText()).includes('opponent’s top Agent'));
        }
        gameView.pending.task = {type:'two_adjacent',amount:1};
        gameView.legal_moves = planetNames.slice(0,-1).flatMap((planet,i) => [[planet,planetNames[i+1]],[planetNames[i+1],planet]].map((planets) => ({action:'choose',planets})));
        for (const planet of planetNames) gameView.influence[planet]=0;
        socket.send(JSON.stringify(fixture));
        await page.waitForFunction(() => document.querySelectorAll('.or-decision .or-choice-grid button').length === 4, null, { timeout: 5_000 }).catch(() => {});
        check('adjacent planets appear as four unique pairs', await page.locator('.or-decision .or-choice-grid button').count()===4);
        const beforePair = fixtureReplies.length;
        await page.locator('.or-decision .or-choice-grid button').first().click();
        await repliesReach(beforePair + 1);
        check('ordinary adjacent pair submits an exact legal choice directly', fixtureReplies.length===beforePair+1
            && gameView.legal_moves.some((move) => JSON.stringify(move)===JSON.stringify(fixtureReplies.at(-1).move)));
        gameView.influence.mercury = gameView.order[0]==='orbit-harness'?3:-3;
        socket.send(JSON.stringify(fixture));
        // the capture must be ON THE BOARD before the pick, or the pick is judged
        // against the old influence and submits directly
        await page.waitForFunction(() => /3 toward/.test(document.querySelector('.or-mercury .or-disc')?.getAttribute('aria-label') || ''), null, { timeout: 5_000 }).catch(() => {});
        const beforeOrder = fixtureReplies.length;
        await page.locator('.or-decision .or-choice-grid button').first().click();
        await page.waitForFunction(() => document.querySelector('.or-decision h2')?.textContent.includes('first'), null, { timeout: 5_000 }).catch(() => {});
        check('a capture offers order only after selecting its pair', fixtureReplies.length===beforeOrder && (await page.locator('.or-decision h2').innerText()).includes('first'));
        await page.locator('.or-decision .or-choice-grid button').last().click();
        await repliesReach(beforeOrder + 1);
        check('capture order preserves the reverse server-legal choice', fixtureReplies.at(-1).move.planets.join(',')==='venus,mercury');
	gameView.pending = null;
	gameView.pending_pid = null;
	gameView.legal_moves = [];
	for (const [condition, captured] of [["Absolute", ["mars", "mars", "mars"]], ["Democratic", planetNames.slice(0, 4)], ["Popular", ["mars", "mars", "terra", "terra", "venus"]]]) {
		gameView.phase = "over"; gameView.winner = "orbit-harness"; self.captured = captured;
		socket.send(JSON.stringify(fixture));
		await page.waitForFunction((condition) => document.querySelector(".or-result h1")?.textContent.includes(condition), condition);
		check(`${condition}: result names the actual victory condition`, !(await page.locator(".or-result").innerText()).includes("senate"));
		await page.locator(".or-result").scrollIntoViewIfNeeded();
		if (process.env.ORBIT_SHOTS) await page.screenshot({ path: `test-results/orbit-result-${condition}.png` });
	}
	gameView.winner = opponentId; opponent.captured = ["mars", "mars", "mars"];
	socket.send(JSON.stringify(fixture));
	await page.waitForFunction((name) => document.querySelector(".or-result h1")?.textContent === `${name} wins by Absolute victory`, fixture.room.players[opponentId]);
	check("the losing player sees the opponent named as winner", !(await page.locator(".or-result").innerText()).includes("controls the senate"));
	gameView.phase = "playing"; gameView.winner = null;
	socket.send(JSON.stringify(fixture));
	await page.emulateMedia({ reducedMotion: "reduce" });
	gameView.influence.mercury = 0;
	gameView.players[opponentId].credits -= 2;
	socket.send(JSON.stringify(fixture));
	await page.waitForSelector(".or-resource-delta.spent");
	check("reduced motion preserves the signed resource cue without moving the board", await page.evaluate(() =>
		getComputedStyle(document.querySelector(".or-disc")).transitionDuration === "0s"
		&& document.querySelector(".or-resource-delta.spent").getAnimations().length === 0
            && [...document.querySelectorAll(".or-resource-pieces")].every((el) => getComputedStyle(el).display === "none")));
	await page.emulateMedia({ reducedMotion: "no-preference" });
	const oldSocket = socket;
	await socket.close({ code: 1001, reason: "visual reconnect check" });
	await page.waitForSelector(".or-connection.lost");
	const reconnectDeadline = Date.now() + 15000;
	while (socket === oldSocket && Date.now() < reconnectDeadline) await sleep(100);
	check("Orbit retries its dropped connection", socket !== oldSocket);
	gameView.players[opponentId].credits += 9;
	gameView.influence.mercury = 3;
	socket.send(JSON.stringify(fixture));
	await page.waitForSelector(".or-connection:not(.lost)");
	check("the restored snapshot does not animate outage changes as new moves", await page.evaluate(() =>
		document.querySelectorAll(".or-resource-delta").length === 0
		&& document.querySelector(".or-mercury .or-disc").getAnimations().length === 0));
	check("no page errors while playing Orbit", errors.length === 0,
		errors[0]?.slice(0, 200) || "");
	await ctx.close();
}
