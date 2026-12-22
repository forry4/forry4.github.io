import { PORT, sleep, LOBBY_PAGES, browser, shell } from "./harness.mjs";

// ── The shared lobby Rules button + how-to-play modal ─────────────────────
// One kit, every lobby — so it is worth driving all of them rather than one. The
// four contracts that regress silently:
//   1. every lobby actually PASSES onRules (the button is opt-in, so a game
//      that forgets it renders a perfectly fine lobby with no way in);
//   2. the BODY is the scroller, not the page — `.rl-body` has min-height:0
//      and one stray CSS edit turns the panel into a page-height modal whose
//      "Got it" button sits below the fold (the shape every per-game copy of
//      this modal used to have);
//   3. on a phone the create row SCROLLS SIDEWAYS instead of wrapping, and
//      the page itself must not scroll sideways with it.
//   4. keyboard focus enters the dialog, stays trapped there, and returns to
//      the Rules trigger after Escape closes it.
export async function rulesModal(log) {
	const ctx = await browser.newContext();
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "rules-harness", name: "Rules", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};

	for (const route of ["/spender", "/coc", "/werewolf", "/duel", "/dontminion", "/dissonance", "/ragtag", "/orbit", "/blackcastle", "/secretnames", "/pinch", "/pipmarket"]) {
		await page.goto(`http://localhost:${PORT}${route}`, { waitUntil: "networkidle" });
		await page.waitForSelector(".lby-rules", { timeout: 25_000 }).catch(() => {});
		const hasBtn = await page.locator(".lby-rules").count().catch(() => 0);
		check(`${route} lobby offers a Rules button`, hasBtn === 1, `count ${hasBtn}`);
		if (!hasBtn) continue;

		// ON ONE ROUTE, OPEN IT WITH requestAnimationFrame DEAD. Focus used to be
		// taken in a rAF, which is what raced this gate red on CI while passing
		// here every time — and rAF is throttled to a standstill in a background
		// tab, so the same defect kept a real keyboard user outside the dialog for
		// as long as the tab stayed hidden. A timing assertion cannot catch that;
		// removing the frame entirely can. Stubbed around this one click only, so
		// nothing else in the run loses its frames.
		const noFrames = route === "/spender";
		if (noFrames) await page.evaluate(() => {
			window.__rAF = window.requestAnimationFrame;
			window.requestAnimationFrame = () => 0;
		});
		await page.locator(".lby-rules").click({ timeout: 10_000 }).catch(() => {});
		await page.waitForSelector(".rl-body", { timeout: 10_000 }).catch(() => {});
		const geom = await page.evaluate(() => {
			const panel = document.querySelector(".rl-panel");
			const body = document.querySelector(".rl-body");
			const done = document.querySelector(".rl-done");
			if (!panel || !body || !done) return null;
			return {
				panelH: panel.getBoundingClientRect().height,
				viewH: window.innerHeight,
				bodyScrolls: body.scrollHeight > body.clientHeight + 1,
				doneBottom: done.getBoundingClientRect().bottom,
				sections: document.querySelectorAll(".rl-sec").length,
			};
		});
		check(`${route} rules open with real content`, !!geom && geom.sections >= 4,
			JSON.stringify(geom));
		if (!geom) continue;
		check(`${route} rules scroll INSIDE the panel`,
			geom.bodyScrolls && geom.panelH <= geom.viewH,
			`panel ${Math.round(geom.panelH)} view ${geom.viewH} scrolls ${geom.bodyScrolls}`);
		check(`${route} rules keep the close button on screen`,
			geom.doneBottom <= geom.viewH, `bottom ${Math.round(geom.doneBottom)}`);
		// WAIT for focus, do not SAMPLE it. Reading activeElement once raced the
		// modal's own focus call and went red on 7 of 9 lobbies on CI while
		// passing every time here; whether a check like that is green is a
		// measure of the runner's load, not of the product. The wait is bounded,
		// so a modal that never takes focus still fails — just not by luck.
		const focusedIn = () => page.evaluate(() => {
			const el = document.activeElement;
			return { inPanel: !!document.querySelector(".rl-panel")?.contains(el),
				active: el ? `${el.tagName.toLowerCase()}.${el.className || "(none)"}` : "(null)" };
		});
		await page.waitForFunction(() => document.querySelector(".rl-panel")?.contains(document.activeElement),
			null, { timeout: 5_000 }).catch(() => {});
		const entered = await focusedIn();
		check(`${route} rules receive keyboard focus${noFrames ? " without an animation frame" : ""}`,
			entered.inPanel, `active ${entered.active}`);
		if (noFrames) await page.evaluate(() => { window.requestAnimationFrame = window.__rAF; });
		await page.locator(".rl-done").focus();
		await page.keyboard.press("Tab");
		const wrapped = await focusedIn();
		check(`${route} rules trap keyboard focus`,
			wrapped.active.includes("rl-x"), `Tab from .rl-done landed on ${wrapped.active}`);

		await page.keyboard.press("Escape");
		await page.waitForSelector(".rl-panel", { state: "detached", timeout: 5_000 })
			.catch(() => {});
		const stillOpen = await page.locator(".rl-panel").count().catch(() => 1);
		check(`${route} rules close on Escape`, stillOpen === 0, `count ${stillOpen}`);
		await page.waitForFunction(() => document.activeElement?.classList.contains("lby-rules"),
			null, { timeout: 5_000 }).catch(() => {});
		const restored = await focusedIn();
		check(`${route} rules restore focus after close`,
			restored.active.includes("lby-rules"), `focus returned to ${restored.active}`);
	}

	// PHONES: EVERY CONTROL IS REACHABLE. This replaces a pair of checks that
	// asserted the row OVERFLOWS and stayed on one line — the sideways-scroller
	// behaviour, which fitted nothing and merely moved Rules 280px past the right
	// edge of a 390px screen where nothing on the page said it was there. The row
	// is an explicit two-row grid at this width now (see the stylesheet), so what
	// is worth asserting is the property the old pair was a proxy for: nothing is
	// clipped, nothing is stranded, and the page still does not scroll sideways.
	// Verified non-vacuous by restoring `flex-wrap:nowrap;overflow-x:auto` — the
	// outside check fails and names Rules.
	await page.setViewportSize({ width: 380, height: 760 });
	await page.goto(`http://localhost:${PORT}/dissonance`, { waitUntil: "networkidle" });
	await page.waitForSelector(".lby-create-row", { timeout: 25_000 }).catch(() => {});
	const row = await page.evaluate(() => {
		const el = document.querySelector(".lby-create-row");
		if (!el) return null;
		const rb = el.getBoundingClientRect();
		const outside = [...el.children]
			.map((c) => [c.className, c.getBoundingClientRect()])
			.filter(([, b]) => b.right > rb.right + 1 || b.left < rb.left - 1
				|| b.right > window.innerWidth + 1 || b.left < -1)
			.map(([cls, b]) => `${cls} ${Math.round(b.left)}..${Math.round(b.right)}`);
		return {
			n: el.children.length, outside,
			clipped: el.scrollWidth > el.clientWidth + 1,
			pageWide: document.documentElement.scrollWidth > window.innerWidth + 1,
		};
	});
	// Dissonance on purpose: it is the game with the SIXTH control (Scorecard), so
	// it is the widest the row ever gets and the one that failed hardest before.
	check("every phone create-row control is inside the viewport",
		!!row && row.outside.length === 0 && row.n >= 5, JSON.stringify(row));
	check("...with nothing clipped off the row", !!row && !row.clipped, JSON.stringify(row));
	check("...and without making the PAGE scroll sideways", !!row && !row.pageWide,
		JSON.stringify(row));
	check("no page errors in the rules pass", errors.length === 0,
		errors[0]?.slice(0, 160) || "");
	await ctx.close();
}

export async function historyRecovery(log) {
	const ctx = await browser.newContext({viewport:{width:1440,height:900}});
	const user = {id:"history-recovery", name:"History", session_token:"initial"};
	await ctx.addInitScript((user) => {
		if (!localStorage.getItem("spender_user")) localStorage.setItem("spender_user", JSON.stringify(user));
	}, user);
	const page = await ctx.newPage(), errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};
	const json = (data, status=200) => ({status, contentType:"application/json", body:JSON.stringify(data)});
	const game = {id:"PAST01", player1_name:"History",player2_name:"Bot",you_are_p1:true,outcome:"won",turns:8,
		players:["History","Bot"],opponents:["Bot"],your_vp:30,you_won:true,winners:["History"],
		standings:[{name:"History",vp:30,you:true,won:true},{name:"Bot",vp:10,you:false,won:false}],updated_at:1750000000};
	let mode = "populated", session = "valid", historyCalls = 0, lastToken, releaseOld;
	await page.route("**/auth/session*", (r) => session === "offline" ? r.abort()
		: r.fulfill(json(session === "expired" ? {ok:false} : {ok:true,user})));
	await page.route("**/auth/login", (r) => {
		session="valid"; mode="populated";
		return r.fulfill(json({ok:true,user,session_token:"renewed"}));
	});
	await page.route("**/games/history*", async (r) => {
		historyCalls++; lastToken=r.request().headers().authorization;
		if (mode === "offline") return r.abort();
		if (mode === "server-error") return r.fulfill(json({games:[]},503));
		if (mode === "malformed") return r.fulfill(json({message:"Try again"}));
		if (mode === "delayed") {
			await new Promise(resolve => {releaseOld=resolve;});
			return r.fulfill(json({games:[]}));
		}
		return r.fulfill(json(mode === "populated" ? {games:[game]} : {games:[]}));
	});
	const rows = () => page.locator('.lby-col-history .lby-card').count();
	const cached = (namespace) => page.evaluate(ns => JSON.parse(localStorage.getItem(`lbyc.${ns}.history-recovery.history`) || "null"),namespace);
	const refresh = async () => {
		const before = historyCalls;
		await page.getByRole('button',{name:'Refresh',exact:true}).click();
		const sent = Date.now() + 10_000;
		while (historyCalls===before && Date.now() < sent) await sleep(20);
		// Long enough for a WRONG change to show before the "preserves" checks
		// read; a check that expects a change waits for it itself (below).
		await sleep(100);
	};
	await page.goto(`http://localhost:${PORT}/orbit`, {waitUntil:'networkidle'});
	await page.waitForSelector('.lby-col-history .lby-card');
	await page.evaluate(() => {window.__historyDocument = "same document";});
	for (const failure of ['server-error','malformed','offline']) {
		mode=failure; await refresh();
		check(`History preserves visible and cached games after ${failure}`, await rows()===1 && (await cached('orbit'))?.length===1);
	}
	mode='empty'; session='offline'; await refresh();
	check("An unverified empty history preserves the list and the login", await rows()===1 && await page.locator('.auth-card').count()===0);
	mode='delayed'; session='valid'; await refresh();
	mode='populated'; await refresh();
	// The NEWER result must be on screen before the older response is let go —
	// otherwise this measures the populated fetch still landing, not the race.
	await page.waitForFunction(() => document.querySelectorAll('.lby-col-history .lby-card').length===1,
		null, {timeout:10_000}).catch(() => {});
	session='expired'; releaseOld(); await sleep(150);
	await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
	check("An older empty response cannot erase a newer result or expire its login", await rows()===1 && await page.locator('.auth-card').count()===0);
	mode='empty'; await refresh();
	await page.waitForSelector('.auth-notice');
	check("Expired history refresh asks for sign-in and preserves the cached history", (await cached('orbit'))?.length===1 && new URL(page.url()).pathname==='/login');
	await page.locator('#auth-name').fill('History'); await page.locator('#auth-pass').fill('testpass');
	await page.locator('#auth-pass').press('Enter');
	await page.waitForSelector('.orbit .lby-col-history .lby-card');
	check("Signing back in restores history at the same route without a page refresh", await rows()===1 && new URL(page.url()).pathname==='/orbit' && await page.evaluate(() => window.__historyDocument === "same document") && lastToken==='Bearer renewed');
	// A real storage event from another tab updates the mounted shell as well
	// as the token used by the next refresh.
	const sibling = await ctx.newPage();
	await sibling.route('**/*',r=>r.fulfill({status:200,contentType:'text/html',body:'<title>Session renewal</title>'}));
	await sibling.goto(`http://localhost:${PORT}/`);
	await sibling.evaluate(user=>localStorage.setItem('spender_user',JSON.stringify({...user,session_token:'another-tab'})),user);
	await refresh();
	check("History reload uses a renewed login from another tab", lastToken==='Bearer another-tab' && await rows()===1);
	await sibling.close();
	mode='empty'; await refresh();
	// A POSITIVE change, so wait for it: an empty list is only accepted after a
	// second request (/auth/session) confirms the login, and a fixed 100ms after
	// the first one read the list mid-way under long frames.
	await page.waitForFunction(() => document.querySelectorAll('.lby-col-history .lby-card').length===0
		&& JSON.parse(localStorage.getItem('lbyc.orbit.history-recovery.history') || 'null')?.length===0,
		null, {timeout:10_000}).catch(() => {});
	check("A valid empty history still clears the list and cache", await rows()===0 && (await cached('orbit'))?.length===0);
	// Each game's existing refresh button must use the same failure policy.
	for (const [route, namespace] of [['spender','spender'],['coc','coc'],['duel','duel'],['dontminion','dontminion'],['dissonance','dissonance'],['ragtag','ragtag']]) {
		mode='populated';
		await page.goto(`http://localhost:${PORT}/${route}`,{waitUntil:'networkidle'});
		await page.waitForSelector('.lby-col-history .lby-card');
		mode='server-error'; await refresh();
		check(`${route} history refresh preserves the last successful list`, await rows()===1 && (await cached(namespace))?.length===1);
	}
	check("History recovery produces no page errors", errors.length===0,errors[0]||"");
	await ctx.close();
}

export async function lobbyHistory(log) {
	const ctx = await browser.newContext();
	// a session_token so the lobby actually fetches history (a guest is short-
	// circuited to an empty list), and a SHORT viewport so the initial 10 rows
	// push the sentinel below the fold — otherwise a tall window can see the
	// end of the list immediately and legitimately reveals the next page at
	// mount, which would make "shows 10" flaky rather than wrong.
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "hist-harness", name: "Histy", session_token: "stub" })));
	const page = await ctx.newPage();
	await page.setViewportSize({ width: 1280, height: 500 });
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};

	// The shell validates the stored session on load and a definitively-dead
	// token clears the login — but a NETWORK error never does (deliberate), so
	// aborting is how the seeded user survives without guessing the payload.
	await page.route("**/auth/session*", (r) => r.abort());
	const TOTAL = 55;     // > HISTORY_MAX, so the cap is exercised too
	await page.route("**/games/history*", (r) => r.fulfill({
		status: 200, contentType: "application/json",
		body: JSON.stringify({
			ok: true,
			games: Array.from({ length: TOTAL }, (_, i) => ({
				id: `G${String(i).padStart(3, "0")}`,
				players: ["Histy", "Bot 1"], opponents: ["Bot 1"],
				your_vp: 30, scores: { Histy: 30, "Bot 1": 10 },
				standings: [{ name: "Histy", vp: 30, you: true, won: true },
					{ name: "Bot 1", vp: 10, you: false, won: false }],
				you_won: true, winners: ["Histy"], updated_at: 1750000000 - i * 60,
				// EVERY OTHER ROW IS A HUMAN GAME, with no tier at all. The
				// bot chip is only correct if it renders for one and not the
				// other: a version that printed the game's DEFAULT difficulty
				// (which every save blob carries, bot or not) labels every
				// vs-friend row too, and reads exactly as right.
				...(i % 2 ? {} : { ai_difficulty: "bmplus" }),
			})),
		}),
	}));

	await page.goto(`http://localhost:${PORT}/dontminion`, { waitUntil: "networkidle" });
	await page.waitForSelector(".dm", { timeout: 25_000 }).catch(() => {});
	const rows = () => page.locator(".lby-col-history .lby-card").count();
	await page.waitForFunction(
		() => document.querySelectorAll(".lby-col-history .lby-card").length > 0,
		null, { timeout: 20_000 }).catch(() => {});
	const first = await rows();
	check("History shows the first page only, not every finished game",
		first === 10, JSON.stringify({ first, of: TOTAL }));

	// WHICH BOT THE ROW WAS PLAYED AGAINST, end to end: the wire id the
	// server sends -> `LobbyBotTier` -> this game's own words for it.
	// Dontminion is the one whose tiers are NAMES rather than difficulty
	// rungs, so it is also the case that proves the label comes from the
	// game's map and not from title-casing the id ("Bmplus").
	const tiers = await page.evaluate(() => {
		const rows = [...document.querySelectorAll(".lby-col-history .lby-card")];
		return {
			rows: rows.length,
			chips: rows.filter((el) => el.querySelector(".lby-bot-tier")).length,
			words: [...new Set(rows.map((el) =>
				el.querySelector(".lby-bot-tier")?.textContent.replace(/\s+/g, " ").trim())
				.filter(Boolean))],
		};
	});
	check("a History row names the bot it was played against, and a human game names none",
		tiers.rows === 10 && tiers.chips === 5
		&& JSON.stringify(tiers.words) === JSON.stringify(["· Money+ AI"]),
		JSON.stringify(tiers));

	// scrolling the end of the list into view reveals the next page
	await page.locator(".lby-col-history .lby-more").scrollIntoViewIfNeeded()
		.catch(() => {});
	await sleep(500);
	const second = await rows();
	check("...and reaching the end of it reveals another page",
		second > first && second % 10 === 0,
		JSON.stringify({ first, second }));

	// keep going until it stops growing — it must stop at HISTORY_MAX, never
	// at the 55 the server sent
	let last = second;
	for (let i = 0; i < 12; i++) {
		const sentinel = page.locator(".lby-col-history .lby-more");
		if (await sentinel.count() === 0) break;
		await sentinel.scrollIntoViewIfNeeded().catch(() => {});
		await sleep(350);
		const n = await rows();
		if (n === last) break;
		last = n;
	}
	check("...and stops at HISTORY_MAX rather than at everything the server sent",
		last === 50 && TOTAL > 50, JSON.stringify({ last, sent: TOTAL }));
	check("no page errors paging through History", errors.length === 0,
		errors[0] || "");
	await ctx.close();
}

// ── Every lobby column spans the phone ────────────────────────────────────
// The base rules pin each column with two classes; the phone reset used one,
// and specificity beats source order, so Active stayed in column 2 of a
// one-column grid — rendered shrunk to content against the right edge. The
// existing tier checks all measured the GRID, which was correctly 1fr; only
// the column's own box shows it. Checked on every game that pins columns.
export async function phoneLobbyColumns(log) {
	const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "phone-harness", name: "Phone", session_token: "stub" })));
	const page = await ctx.newPage();
	// One game in progress and one finished, in a row shape every lobby can read: a section
	// with nothing in it has no tab, so a lobby with no games has no bar to walk.
	let stocked = true;
	await page.route("**/auth/session*", (r) => r.abort());
	await page.route(/\/games(\/(mine|active|history))?(\?.*)?$/, (r) => {
		const list = /\/games\/(\w+)/.exec(r.request().url())?.[1];
		const row = { id: "PHONE1", name: "Phone", host_id: "phone-harness", host_name: "Phone", status: list === "history" ? "over" : "playing",
			player1_id: "phone-harness", player1_name: "Phone", player2_id: "other", player2_name: "Lee",
			players: ["Phone", "Lee"], player_names: ["Phone", "Lee"], opponents: ["Lee"], opponent: "Lee", opponent_name: "Lee",
			your_turn: true, scores: { Phone: 3, Lee: 1 }, standings: [{ name: "Phone", vp: 3, you: true, won: true }, { name: "Lee", vp: 1, you: false, won: false }],
			winners: ["Phone"], you_won: true, your_vp: 3, opp_vp: 1, updated_at: 1750000000 };
		return r.fulfill({ status: 200, contentType: "application/json",
			body: JSON.stringify({ ok: true, games: list && stocked ? [row] : [] }) });
	});
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};

	// EVERY game that pins columns, off the shared LOBBY_PAGES roster — kept in
	// step with the Python contract test, which derives the same roster from the
	// tree. This list used to be typed out here and had drifted: Black Castle was
	// missing, so the newest lobby was the one nothing measured on a phone. CoC
	// earns its place specifically: it is the one whose own sheet is concatenated
	// BEFORE the shared one, so it resolves these ties in the opposite order.
	//
	// The TABS are read off the page rather than assumed to be the usual three.
	// Where Wolf has no History (it is a one-night party game), and a hardcoded
	// "History" click there resolves to nothing, silently re-measuring the
	// previous tab and passing — a check that cannot fail, which is the shape
	// this harness has been bitten by before.
	for (const { path: route, marker } of LOBBY_PAGES) {
		await page.goto(`http://localhost:${PORT}${route}`, { waitUntil: "networkidle" });
		await page.waitForSelector(marker, { timeout: 25_000 }).catch(() => {});
		await page.waitForSelector(".lby-tabs", { timeout: 15_000 }).catch(() => {});
		const tabs = await page.locator(".lby-tab").allTextContents()
			.then((xs) => xs.map((s) => s.trim().split(/\s/)[0]).filter(Boolean))
			.catch(() => []);
		check(`${route} renders its phone tab bar`, tabs.length >= 2, JSON.stringify(tabs));
		for (const tab of tabs) {
			await page.locator(".lby-tab", { hasText: new RegExp(`^${tab}`) }).first()
				.click({ timeout: 8_000 }).catch(() => {});
			await sleep(180);
			const m = await page.evaluate(() => {
				const cols = document.querySelector(".lby-cols");
				if (!cols) return null;
				const vis = [...cols.children].find((c) => getComputedStyle(c).display !== "none");
				if (!vis) return null;
				const cb = cols.getBoundingClientRect(), vb = vis.getBoundingClientRect();
				return {
					gridW: Math.round(cb.width), colW: Math.round(vb.width),
					leftGap: Math.round(vb.left - cb.left),
					rightGap: Math.round(cb.right - vb.right),
					col: getComputedStyle(vis).gridColumnStart,
				};
			});
			// Three things, each catching a different half of the defect:
			// track 1 (an implicit track is the bug itself), most of the
			// width (not shrunk to content), and CENTRED — a column pushed
			// against one edge is what the phone actually showed. Gaps are
			// compared rather than required to be zero, because a game may
			// legitimately pad its own column (Dontminion uses 18px).
			check(`${route} ${tab} spans the phone`,
				!!m && m.col === "1" && m.colW >= m.gridW * 0.85
					&& Math.abs(m.leftGap - m.rightGap) <= 2,
				JSON.stringify(m));
		}
	}
	// With nothing in progress and no history there is one section, so no bar, and Open says its name.
	stocked = false;
	await page.evaluate(() => { const u = localStorage.getItem("spender_user"); localStorage.clear(); localStorage.setItem("spender_user", u); });
	await page.goto(`http://localhost:${PORT}/orbit`, { waitUntil: "networkidle" });
	await page.waitForSelector(".lby-col-open .lby-empty", { timeout: 15_000 }).catch(() => {});
	const bare = await page.evaluate(() => ({ tabs: document.querySelectorAll(".lby-tab").length,
		shown: [...document.querySelectorAll(".lby-cols > *")].filter((c) => c.offsetHeight).map((c) => c.className),
		head: document.querySelector(".lby-col-open .lby-section-hd")?.offsetHeight || 0 }));
	check("an empty lobby on a phone is Open alone, under its heading, with no tab bar",
		bare.tabs === 0 && bare.shown.length === 1 && /lby-col-open/.test(bare.shown[0]) && bare.head > 0, JSON.stringify(bare));
	check("no page errors in the phone lobby", errors.length === 0,
		errors[0]?.slice(0, 160) || "");
	await ctx.close();
}

// ── NO FIELD ON THE SITE MAY BE UNDER 16px ────────────────────────────────
// iOS Safari scales the WHOLE PAGE up when a focused text control computes under
// 16px, and it does not scale back on blur — the page keeps that scale and Safari
// restores it on the next load of the same URL. So the symptom arrives detached
// from its cause: the lobby's room-code field (`.lby-code`, which carried no
// `font-size` at all and so rendered at the UA default 13.333px) was reported as
// "sometimes when I load in the game looks like this on mobile", with a screenshot
// of a lobby zoomed ~1.2x and panned to its right stop — Back button, emblem and
// the first letter of its own wordmark off the left edge.
//
// WHY NOTHING CAUGHT IT. The page was not overflowing and nothing was mis-laid-out;
// it was correctly laid out at 390px and then displayed bigger than 390px. Every
// geometry check in this file measures CSS pixels inside the layout viewport, which
// is exactly the frame the zoom does not change, so `rulesModal`'s "the page does
// not scroll sideways" and `phoneLobbyColumns` were green throughout and would stay
// green if it regressed. Nor can a stylesheet scan see it: the defect was a rule
// with no `font-size` property, so there was nothing to read, and what matters is
// the CASCADED value anyway (`.bgf-search input` is `font:inherit` and lands on 16
// only because of what it inherits). A rendered page resolving the cascade is the
// only place this is visible — hence one gate rather than this repo's usual two.
//
// SCOPE: the control types Safari zooms for, which is text ENTRY — so the buttons
// next to a field are exempt (they are .82rem in the create row on purpose), and so
// are `range`/checkbox/radio/colour inputs, which is why BGG Filter's ten sliders
// sitting at the UA default are not a finding.
// THE ROSTER IS ASSERTED BEFORE THE SIZES, because a surface that failed to render
// contributes zero controls and would otherwise pass this loudly — the same shape as
// the `NaN` geometry checks and the hardcoded `range(13)` parametrize elsewhere in
// the repo. Verified non-vacuous by reverting `.lby-code`: it fails and names all
// nine lobbies plus the scorecard.
export async function formControlZoom(log) {
	const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "zoom-harness", name: "Zoomy", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};

	// Read the live controls and let the browser resolve the cascade. `type` is
	// read off the element rather than the attribute so a bare <input> reports
	// the "text" it actually behaves as.
	const FIELDS = (pg) => pg.evaluate(() => {
		const NO_ZOOM = new Set(["button", "submit", "reset", "checkbox", "radio",
			"range", "color", "file", "image", "hidden"]);
		return [...document.querySelectorAll("input,select,textarea,[contenteditable]:not([contenteditable=false])")]
			.filter((el) => !NO_ZOOM.has((el.type || "text").toLowerCase()))
			.map((el) => ({
				what: `${el.tagName.toLowerCase()}${el.type ? `[${el.type}]` : ""}`
					+ `.${(typeof el.className === "string" && el.className) || "(no class)"}`,
				px: Math.round(parseFloat(getComputedStyle(el).fontSize) * 100) / 100,
			}));
	});

	// Every surface that HAS a field, and each one's floor. `min` is what makes a
	// surface that did not render fail here instead of contributing nothing.
	// The lobby roster is LOBBY_PAGES (top of file) so a tenth game joins on its own.
	const SURFACES = [
		...LOBBY_PAGES.map((g) => ({
			name: `${g.path} lobby`, path: g.path, wait: ".lby-code", min: 1,
		})),
		// The scorecard is a modal, and it is the reason this walk is not
		// lobbies-only: a control behind a click is a control nothing measures.
		{ name: "/dissonance scorecard", path: "/dissonance", wait: ".lby-extra", min: 3,
			open: async (pg) => {
				await pg.locator(".lby-extra").click({ timeout: 10_000 }).catch(() => {});
				await pg.waitForSelector(".dsc-player input", { timeout: 10_000 }).catch(() => {});
			} },
		// Sign-in is a guest's page (an account is sent on to the menu), and the
		// seeded identity here is a guest, so it is walked like any other path.
		{ name: "the sign-in screen", path: "/login", wait: ".auth-field", min: 2 },
		{ name: "/bridge", path: "/bridge", wait: ".br-lookup input", min: 2 },
		{ name: "/bggfilter", path: "/bggfilter", wait: ".bgf-search input", min: 1 },
		{ name: "/steamfilter", path: "/steamfilter", wait: ".stf-search input", min: 1 },
		// The guide's whole-site search plus a tab's own filter, and the charts' number fields.
		{ name: "/astral/auras", path: "/astral/auras", wait: ".aag-find input", min: 2 },
		{ name: "/astral/charts", path: "/astral/charts", wait: ".aag-nf input", min: 7 },
		// The champion search and the list's own filter.
		{ name: "/lolstats/champions", path: "/lolstats/champions", wait: ".lol-find input", min: 2 },
		{ name: "/animefilter", path: "/animefilter", wait: ".anf-search input", min: 1 },
		// A champion's page: the search and the pair table's filter.
		{ name: "/lolstats/champions#Azir", path: "/lolstats/champions#Azir", wait: "#lol-pair-filter", min: 2 },
		// BOOKS IS THE ONE HOLE, AND IT IS THE PAGE'S, NOT THIS WALK'S. `/books`
		// renders no field at all to this harness — the editor needs `can_edit`
		// from the server and even the search box is behind a populated list — so
		// its `.bk-in` fields (fixed alongside `.lby-code`, same defect) are held
		// by reading the sheet and nothing else. Whoever gives this gate a
		// registered identity and a seeded shelf should add the surface here; it
		// is deliberately NOT listed with a min of 0, which would be a green tick
		// over a page that was never looked at.
		// NOTES is owner-only, so it is not walked here either: `notesEditor` seeds an
		// owner, stubs the API and measures all four of its typing surfaces instead.
	];

	const seen = [];
	for (const s of SURFACES) {
		const pg = page;
		await pg.goto(`http://localhost:${PORT}${s.path}`, { waitUntil: "networkidle" });
		await pg.waitForSelector(s.wait, { timeout: 25_000 }).catch(() => {});
		if (s.open) await s.open(pg);
		const fields = await FIELDS(pg);
		check(`${s.name} presents its fields to be measured`, fields.length >= s.min,
			`found ${fields.length} of ${s.min} expected: ${JSON.stringify(fields)}`);
		const small = fields.filter((f) => !(f.px >= 16));   // NaN fails this, as it must
		check(`${s.name}: no field under 16px`, small.length === 0,
			small.map((f) => `${f.what} = ${f.px}px`).join(", "));
		seen.push(...fields);
	}

	// One more roster guard, one level up: if the walk itself broke — a renamed
	// wait selector, a backend that never answered — every surface above would
	// report its own failure, but a future edit that trims SURFACES to nothing
	// would not. The floor is one field per lobby plus the five the other three
	// surfaces carry between them (2 scorecard names, 2 auth fields, 1 search);
	// the tree measures 15 against a floor of 14.
	check("the walk measured a real number of fields across the site",
		seen.length >= LOBBY_PAGES.length + 5, `measured ${seen.length}`);
	check("no page errors while measuring fields", errors.length === 0,
		errors[0]?.slice(0, 160) || "");
	await ctx.close();
}

// ── Dissonance's skat auction ───────────────────────────────────────────────
// Skat mode is a room FLAG chosen in the create modal, which is exactly the
// failure class this gate exists for: Dontminion's Renaissance set rendered
// fine and could not be CREATED, because a list in main.py was stale. A
// mounted /dissonance screen says nothing about whether picking "Skat" deals a
// skat game, so this drives the segment, the deal, and the first bid — the
// value ladder is a middle panel that does not exist in classic mode at all.
// ── The shared lobby chrome is the SAME chrome in every lobby ──────────────
// WHY THIS IS A RENDERED CHECK AND NOT A STATIC ONE. Every game's own sheet is
// concatenated AFTER the shared kit (`styles = baseCss + lobbyCss + … + cssText`),
// so a game rule that ties or beats a kit rule on specificity silently wins — in
// that one game, on that one page, where it reads as a bug in the game rather than
// as a stylesheet-ordering accident. `shared/tests/test_lobby_kit.py` reads the
// source as TEXT and can catch a game that restyles `.lby-*` by name; it could not
// have caught the drift that prompted this block, because the rule doing the damage
// never mentioned a kit class:
//
//     .blackcastle button,.blackcastle input{font-family:inherit}
//
// (0,1,1) against `.lby-back`/`.lby-act`/`.lby-cta`/`.cm-create` at (0,1,0), so every
// shared control in Black Castle lost its Cinzel and rendered in the game's Inter.
// Nothing in the source says "lby". Only the painted page does.
//
// The assertion is EQUALITY ACROSS GAMES, not a table of expected values, and that
// is deliberate: the invariant is "one kit, one look", so when the kit changes all
// nine move together and this stays true without being edited. A table would need
// updating on every design change and would rot into a second source of truth.
// COLOUR IS EXCLUDED on purpose — the accent is what a game is *supposed* to change,
// and homeScreen already holds each game's accent to its home card. What is compared
// is typography and box geometry: the things that make nine lobbies one product.
export async function lobbyChrome(log) {
	const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "chrome-harness", name: "Harness", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};

	// Each entry: the kit element, and the properties that must not vary. Sizes are
	// read as computed px, so a game that swaps rem for px still compares equal —
	// what is being asked is what the player sees.
	const PROBES = {
		".lby-back": ["fontFamily", "fontSize", "fontWeight", "letterSpacing", "textTransform", "padding", "borderRadius"],
		// A guest's Log in (the seeded identity here is one): the bar's other button.
		".lby-login": ["fontFamily", "fontSize", "fontWeight", "letterSpacing", "textTransform", "padding", "borderRadius"],
		".lby-hero-name": ["fontFamily", "fontSize", "fontWeight", "letterSpacing"],
		".lby-hero-emblem": ["display", "width", "height", "borderRadius"],
		".lby-hero-seats": ["fontFamily", "fontSize", "letterSpacing", "textTransform"],
		".lby-section-title": ["fontFamily", "fontSize", "letterSpacing", "textTransform"],
		".lby-cta": ["fontFamily", "fontSize", "fontWeight", "letterSpacing", "padding", "borderRadius"],
		".lby-rules": ["fontFamily", "fontSize", "padding"],
		".lby-rules-ic": ["width", "height"],
		".lby-empty": ["fontFamily", "fontSize", "borderRadius"],
	};

	const seen = {};
	for (const { id, path: route, marker } of LOBBY_PAGES) {
		await page.goto(`http://localhost:${PORT}${route}`, { waitUntil: "networkidle" });
		const there = await page.waitForSelector(marker, { timeout: 25_000 })
			.then(() => true).catch(() => false);
		await page.waitForSelector(".lby-create-row", { timeout: 15_000 }).catch(() => {});
		check(`${id}: lobby rendered`, there, marker);
		if (!there) continue;

		seen[id] = await page.evaluate((probes) => {
			const out = { style: {} };
			for (const [sel, props] of Object.entries(probes)) {
				const el = document.querySelector(sel);
				// A MISSING ELEMENT IS RECORDED, NOT SKIPPED. `getComputedStyle` on a
				// node that is not there throws, and a try/catch that quietly moved on
				// would rate "this game has no identity band" as agreement with the
				// games that do — the NaN lesson from dmCardFace, arrived at from the
				// other direction.
				out.style[sel] = el
					? props.map((p) => `${p}=${getComputedStyle(el)[p]}`).join(" ")
					: "MISSING";
			}
			// The header bar is BACK + IDENTITY. The wordmark belongs to the band
			// below it and Rules belongs to the create row, so a lobby passing
			// `title`/`onRules` to LobbyHeader prints each of them twice.
			out.headerTitle = (document.querySelector(".lby-title")?.textContent || "").trim();
			out.headerBtns = document.querySelectorAll(".lby-header .lby-headbtn").length;
			// Only the kit's own columns may be children of the kit's grid. Black
			// Castle had added a fourth — a marketing panel spanning 1/-1 — which no
			// other lobby has and which the phone tab bar cannot show or hide,
			// because it hides columns by their `lby-col-*` class names.
			out.strayCols = [...(document.querySelector(".lby-cols")?.children || [])]
				.filter((c) => !/\blby-col-/.test(c.className))
				.map((c) => c.className || c.tagName);
			// A TWO-LINE ROW AND AN EMPTY PLATE ARE ONE HEIGHT. They sit level across
			// the columns, and Duel's "saved on this device" row ended 10px short of
			// the plates either side of it: the plate padded one line out to 74px, the
			// row sized itself from its text to 65px. The row is built from the kit's
			// own classes, as every lobby's Open row and Duel's saved row are, so this
			// measures the SHEET each lobby actually carries.
			// Both are built here, in Open, the one column that is always drawn: on a shared
			// harness backend Open can hold a game, and an empty Active or History is hidden.
			const open = document.querySelector(".lby-cols > .lby-col-open");
			if (open) {
				const plate = document.createElement("div");
				plate.className = "lby-empty";
				plate.textContent = "No open games.";
				open.append(plate);
				const row = document.createElement("div");
				row.className = "lby-card";
				row.innerHTML = '<div class="lby-card-info"><div class="lby-card-title">Game ABCDEF</div>'
					+ '<div class="lby-card-meta">saved on this device</div></div>'
					+ '<div class="lby-card-actions"><button class="lby-act lby-act-primary">Resume</button></div>';
				plate.parentNode.insertBefore(row, plate);
				out.rowVsPlate = [row.getBoundingClientRect().height, plate.getBoundingClientRect().height];
				row.remove(); plate.remove();
			}
			return out;
		}, PROBES);

		check(`${id}: the header bar carries no wordmark of its own`,
			seen[id].headerTitle === "", seen[id].headerTitle);
		check(`${id}: the header bar carries no Rules button`,
			seen[id].headerBtns === 0, `${seen[id].headerBtns} found — Rules lives in the create row`);
		check(`${id}: the column grid holds only kit columns`,
			seen[id].strayCols.length === 0, seen[id].strayCols.join(" | "));
		const rp = seen[id].rowVsPlate;
		check(`${id}: a two-line row is as tall as the empty plate beside it`,
			!!rp && rp[0] > 0 && Math.abs(rp[0] - rp[1]) < 0.5,
			rp ? `row ${rp[0].toFixed(2)}px, plate ${rp[1].toFixed(2)}px` : "no empty plate in any column to compare against");

		// The Rules modal's icon slot, measured against the create row's. They render
		// the SAME glyph (`RULES_GLYPH`), and the kit sized only one of them: an
		// inline <svg> with a viewBox and no intrinsic width falls back to the SVG
		// default of 300x150, so every game's "How to play" opened under a book a
		// third of the panel tall. One game looked right — because it carried a
		// private copy of the missing rule in its own sheet, which is exactly how a
		// kit-level bug hides in plain sight in the other eight at once.
		await page.locator(".lby-rules").first().click({ timeout: 8_000 }).catch(() => {});
		const ic = await page.evaluate(() => {
			const el = document.querySelector(".rl-title-ic");
			if (!el) return null;
			const r = el.getBoundingClientRect();
			return { w: Math.round(r.width), h: Math.round(r.height) };
		}).catch(() => null);
		check(`${id}: the Rules modal's icon is a glyph, not a picture`,
			!!ic && ic.w > 0 && ic.w <= 24 && ic.h <= 24, JSON.stringify(ic));
		if (ic) seen[id].style[".rl-title-ic"] = `w=${ic.w} h=${ic.h}`;
		await page.locator(".rl-x").first().click({ timeout: 8_000 }).catch(() => {});
	}

	// Every game against the first one that rendered. The reference is named in the
	// failure detail so the diff reads as "orbit differs from spender HERE", which is
	// the sentence someone fixing it needs.
	const ids = Object.keys(seen);
	check("every lobby in the roster rendered", ids.length === LOBBY_PAGES.length,
		`${ids.length}/${LOBBY_PAGES.length}`);
	const ref = ids[0];
	for (const sel of [...Object.keys(PROBES), ".rl-title-ic"]) {
		const want = seen[ref]?.style[sel];
		const off = ids.filter((id) => seen[id].style[sel] !== want)
			.map((id) => `${id}: ${seen[id].style[sel]}`);
		check(`${sel} is the kit's in every lobby`, !!want && want !== "MISSING" && off.length === 0,
			off.length ? `${ref}: ${want}  ||  ${off.join("  ||  ")}` : `${ref}: ${want}`);
	}
	check("no page errors while walking the lobbies", errors.length === 0,
		errors[0]?.slice(0, 160) || "");
	await ctx.close();
}

// ── Every Extras page wears the one bar ─────────────────────────────────
// They had nine hand-built ones: flat, lit, sticky or not, the title left or missing. The
// text gate (shared/tests/test_lobby_chrome_is_shared.py) sees who mounts the shared bar;
// only a rendered page sees what a page's own sheet did to it.
export async function extrasBar(log) {
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(`extrasBar: ${name}`); log(`  FAIL ${name}  ${detail}`); }
	};
	const PAGES = { books: "Books", notes: "Notes", bridge: "Bridge", bggfilter: "BGG Filter", steamfilter: "Steam Filter",
		animefilter: "Anime Filter", lolstats: "LoL Stats", astral: "Astral Ascent Guide", boxpuzzles: "Box Puzzles", offline: "Offline" };
	const TABBED = ["bridge", "lolstats", "astral"];
	// What the page shows once its data is in, so nothing below is measured on a loader.
	const READY = { bggfilter: ".bgf-rank", steamfilter: ".stf-tags", animefilter: ".anf-tags", lolstats: ".lol-chip" };
	const INTRO = ["books", "bridge", ...Object.keys(READY)];
	for (const width of [1280, 390]) {
		const phone = width < 500;
		const ctx = await browser.newContext({ viewport: { width, height: 700 }, isMobile: phone, hasTouch: phone });
		await ctx.addInitScript(() => localStorage.setItem("spender_user", JSON.stringify({ id: "bar-harness", name: "Harness", guest: true })));
		const seen = {}, errors = [];
		const visit = async (id) => {
			const page = await ctx.newPage();
			page.on("pageerror", (e) => errors.push(`${id}: ${e}`));
			await page.goto(`http://localhost:${PORT}/${id === "astral" ? "astral/tiers" : id}`, { waitUntil: "load" });
			if (id === "astral") await page.waitForSelector(".lby-navtab small", { timeout: 20_000 }).catch(() => {});
			await page.waitForSelector(".lby-topbar .lby-back", { timeout: 20_000 }).catch(() => {});
			if (INTRO.includes(id)) await page.waitForSelector(".xt-intro", { timeout: 20_000 }).catch(() => {});
			if (READY[id]) await page.waitForSelector(READY[id], { timeout: 20_000 }).catch(() => {});
			await page.evaluate(() => document.fonts.ready);
			seen[id] = await page.evaluate((small) => {
				const get = (sel, props) => {
					const e = document.querySelector(sel);
					return e && props.map((p) => `${p}=${getComputedStyle(e)[p]}`).join(" ");
				};
				const type = ["fontFamily", "fontSize", "fontWeight", "letterSpacing", "textTransform", "color"];
				const bar = document.querySelector(".lby-topbar"), title = document.querySelector(".lby-title")?.getBoundingClientRect();
				const tab = document.querySelector('.lby-navtab[aria-selected="true"],.lby-navtab[aria-current="page"]')?.getBoundingClientRect();
				const lum = (c) => c.map((v) => (v /= 255) <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((n, v, i) => n + v * [.2126, .7152, .0722][i], 0);
				const rgb = (c) => c.match(/[\d.]+/g).slice(0, 3).map(Number);
				const fine = small && document.querySelector(small), ground = document.querySelector('[class$="-tablewrap"],.lol-controls');
				const chips = [...document.querySelectorAll(".xt-chip")].map((e) => e.offsetHeight).filter(Boolean), table = document.querySelector(".bgf-tablewrap");
				return {
					intro: get(".xt-intro", ["textAlign", "paddingTop"]), introType: get(".xt-intro p", ["fontFamily", "fontStyle"]),
					chip: chips.length ? Math.min(...chips) : null, cut: table ? table.scrollWidth - table.clientWidth : 0,
					contrast: fine && ground ? +((lum(rgb(getComputedStyle(fine).color)) + .05) / (lum(rgb(getComputedStyle(ground).backgroundColor)) + .05)).toFixed(2) : null,
					name: document.querySelector(".lby-title")?.textContent, bars: document.querySelectorAll(".lby-topbar").length,
					bar: get(".lby-header", ["paddingLeft", "backgroundImage", "borderBottomWidth", "borderBottomColor"]),
					title: get(".lby-title", type), back: get(".lby-back", [...type, "height", "borderRadius"]), tabs: get(".lby-navtab", type.slice(0, 5)),
					sticky: bar && getComputedStyle(bar).position, offCenter: title && Math.round(Math.abs(title.left + title.width / 2 - innerWidth / 2)),
					sideways: document.documentElement.scrollWidth - innerWidth, tabIn: !tab || (tab.left >= 0 && tab.right <= innerWidth),
				};
			}, READY[id]);
			await page.close();
		};
		const ids = Object.keys(PAGES);
		for (let i = 0; i < ids.length; i += 3) await Promise.all(ids.slice(i, i + 3).map(visit));
		const bad = (test) => ids.filter((id) => !test(seen[id], id)).map((id) => `${id}: ${JSON.stringify(seen[id])}`).join("  ||  ").slice(0, 900);
		const all = (name, test) => { const b = bad(test); check(`${width}px: ${name}`, !b, b); };
		all("each page has one shared bar with its own name", (s, id) => s.bars === 1 && s.name === PAGES[id]);
		for (const part of ["bar", "title", "back"]) all(`the ${part} looks the same on every page`, (s) => s[part] && s[part] === seen.books[part]);
		all("the bar stays put and the title is centered", (s) => s.sticky === "sticky" && s.offCenter <= 12);
		all("nothing scrolls sideways and the current tab is in view", (s) => s.sideways <= 0 && s.tabIn);
		const some = (name, list, test) => { const b = list.filter((id) => !test(seen[id])).map((id) => `${id}: ${JSON.stringify(seen[id])}`).join(" || ").slice(0, 900); check(`${width}px: ${name}`, !b, b); };
		some("the pages open the same way, with a line at the left", INTRO, (s) => s.intro && s.intro === seen.books.intro && /textAlign=(left|start)/.test(s.intro) && s.introType === seen.books.introType);
		some("the filter chips are tall enough to hit", ["lolstats", "steamfilter", "animefilter"], (s) => s.chip >= (phone ? 40 : 32));
		some("the small print can be read", Object.keys(READY), (s) => s.contrast >= 4.5);
		if (!phone) check("1280px: the BGG table shows its price without scrolling", seen.bggfilter.cut <= 0, `${seen.bggfilter.cut}px cut off`);
		check(`${width}px: the tab strip looks the same on the pages that have one`, TABBED.every((id) => seen[id].tabs && seen[id].tabs === seen.lolstats.tabs),
			TABBED.map((id) => seen[id].tabs).join(" || "));
		// A puzzle is a board, so it has the slim bar; its way out says the same as everyone's.
		const page = await ctx.newPage();
		await page.goto(`http://localhost:${PORT}/puzzles`, { waitUntil: "load" });
		await page.waitForSelector(".game .gem-stack", { timeout: 20_000 }).catch(() => {});
		const puz = await page.evaluate(() => {
			const bar = document.querySelector(".lby-bar-game"), r = [...(bar?.querySelectorAll("button") || [])].map((b) => b.getBoundingClientRect());
			return { back: bar?.querySelector(".lby-back")?.textContent, title: bar?.querySelector(".lby-title")?.textContent, buttons: r.length,
				off: r.some((a) => a.left < 0 || a.right > innerWidth), hit: r.some((a, i) => r.some((b, k) => k > i && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1)) };
		});
		check(`${width}px: a puzzle's bar says Back and Spender Puzzles, with every button clear`,
			puz.back === "← Back" && puz.title === "Spender Puzzles" && puz.buttons === 6 && !puz.off && !puz.hit, JSON.stringify(puz));
		check(`${width}px: no page errors`, !errors.length, errors[0]);
		await ctx.close();
	}
}

// ── THE GAME KIT, RENDERED: one look across every vs-AI board ──────────────
//
// `shared/tests/test_game_kit.py` reads the sheets and refuses a kit-owned property
// on any rule that names an element wearing a kit class. It cannot see what the
// lobbyChrome comment above describes: a game rule that never names the kit at all
// (`.blackcastle button{font-family:inherit}`) and still out-specifies it. Only the
// painted board can, so this block enters each game against a bot and compares the
// kit's COMPUTED style across them — equality, not a table of values, for the same
// reason as lobbyChrome. Colour is excluded: the four tokens are what a game is
// supposed to change. What is compared is typography and construction.
//
// SecretNames and Where Wolf? have no bot, so their boards are reached the way a
// table really fills: the host makes a friend room and two (or three) more browser
// contexts open its invite link. Every tier is Easy where the game offers one, so
// this lane-B block never arms a worker pool.
export async function gameKit(log) {
	const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "kit-harness", name: "Harness", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(`gameKit: ${name}`); log(`  FAIL ${name}  ${detail}`); }
	};
	const BOARDS = [
		{ id: "spender", path: "/spender", board: ".gem-stack" },
		{ id: "coc", path: "/coc", board: ".coc-board-hex" },
		{ id: "duel", path: "/duel", board: ".duel-gamescreen" },
		{ id: "dontminion", path: "/dontminion", board: ".dm-supply .dm-card" },
		{ id: "dissonance", path: "/dissonance", board: ".dis-bidgrid, .dis-trick" },
		{ id: "ragtag", path: "/ragtag", board: ".rt-prompt .rt-pick" },
		// The mulligan is one LIT panel and nothing else; keep the hand to reach the
		// table, whose log is the plain panel this block compares.
		{ id: "orbit", path: "/orbit", board: ".or-mulligan, .or-log",
			after: async (p) => {
				await p.locator(".or-mulligan .or-primary").first().click({ timeout: 3_000 }).catch(() => {});
				await p.waitForSelector(".or-log", { timeout: 20_000 }).catch(() => {});
			} },
		{ id: "blackcastle", path: "/blackcastle", board: ".bc-game-hero" },
		{ id: "pinch", path: "/pinch", board: ".pi-board-svg" },
		{ id: "pipmarket", path: "/pipmarket", board: ".pm-stall",
			pre: ["2 players", "1 bot"] },
	];
	// No bot: seated by friends through the invite link.
	const FRIENDS = [
		{ id: "secretnames", path: "/secretnames", seats: 2, board: ".sn-board" },
		{ id: "wherewolf", path: "/werewolf", seats: 3, board: ".ww.fg-table .ww-game" },
	];
	// What must not vary. Font sizes are computed px, so rem-vs-px compares equal.
	const PROBES = {
		".fg-table": ["fontFamily"],
		".lby-bar-game": ["height", "paddingLeft", "borderBottomWidth"],
		".lby-bar-game .lby-title": ["fontFamily", "fontSize", "fontWeight", "letterSpacing", "textTransform"],
		".fg-panel:not(.fg-lit)": ["borderTopWidth", "borderTopStyle", "borderRadius", "backgroundImage"],
		".fg-label:not(.fg-label-soft)": ["fontFamily", "fontSize", "fontWeight", "letterSpacing", "textTransform"],
		".fg-log-row": ["fontSize", "lineHeight"],
		".fg-table .btn-gold": ["fontFamily", "fontWeight", "letterSpacing", "borderTopWidth", "borderRadius"],
		".fg-table .btn-outline": ["fontFamily", "fontWeight", "letterSpacing", "borderTopWidth", "borderRadius"],
	};
	// Which kit pieces a game must actually wear. The house games carry the root
	// only (their panels are where the kit was derived FROM); the four that came
	// from other construction systems were moved onto the panel, label and buttons.
	const MUST = {
		".fg-table": [...BOARDS, ...FRIENDS].map((b) => b.id),
		".lby-bar-game": [...BOARDS, ...FRIENDS].map((b) => b.id),
		".lby-bar-game .lby-title": [...BOARDS, ...FRIENDS].map((b) => b.id),
		// Rag Tag is absent on purpose: its board opens on the DRAFT, whose only panel is
		// the lit prompt; its stage and log panels arrive with the first fight.
		".fg-panel:not(.fg-lit)": ["spender", "coc", "duel", "dontminion", "dissonance", "orbit",
			"blackcastle", "pinch", "pipmarket", "secretnames"],
		".fg-label:not(.fg-label-soft)": ["dissonance", "blackcastle", "pinch", "pipmarket", "secretnames"],
	};
	const measure = (pg) => pg.evaluate((probes) => {
		const out = {};
		for (const [sel, props] of Object.entries(probes)) {
			// The first VISIBLE match: a collapsed log or a hidden phone sheet
			// computes the same, but a display:none node is not what anyone sees.
			// A panel a game DISSOLVES on purpose at this width (Spender's bank and card
			// rows above 900px: no fill, a transparent edge, so the cards sit on the table)
			// is not a panel anyone sees, so it is not the one compared.
			const dissolved = (e) => sel.startsWith(".fg-panel") && getComputedStyle(e).backgroundImage === "none"
				&& /rgba\([^)]*,\s*0\)|transparent/.test(getComputedStyle(e).borderTopColor);
			const el = [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length && !dissolved(e));
			out[sel] = el ? props.map((p) => `${p}=${getComputedStyle(el)[p]}`).join(" ") : null;
		}
		return out;
	}, PROBES);

	const seen = {};
	for (const { id, path: route, board, pre = [], after } of BOARDS) {
		await page.goto(`http://localhost:${PORT}${route}`, { waitUntil: "networkidle" });
		await page.waitForSelector(".lby-cta", { timeout: 25_000 }).catch(() => {});
		await page.locator(".lby-cta").first().click({ timeout: 8_000 }).catch(() => {});
		await page.waitForSelector(".cm-panel", { timeout: 10_000 }).catch(() => {});
		await page.locator(".cm-panel .cm-seg-btn", { hasText: /^VS AI$/ }).first().click({ timeout: 1_500 }).catch(() => {});
		await page.locator(".cm-panel .cm-seg-btn", { hasText: /^Easy$/ }).first().click({ timeout: 1_500 }).catch(() => {});
		for (const label of pre) {
			await page.locator(".cm-panel .cm-seg-btn", { hasText: label }).first().click({ timeout: 3_000 }).catch(() => {});
		}
		await page.locator(".cm-create").first().click({ timeout: 8_000 }).catch(() => {});
		const there = await page.waitForSelector(board, { timeout: 30_000 }).then(() => true).catch(() => false);
		check(`${id}: a vs-AI board rendered`, there, board);
		if (!there) continue;
		if (after) await after(page);
		// Wait for the kit to be on the page, not for a duration.
		await page.waitForSelector(".fg-table", { timeout: 10_000 }).catch(() => {});
		await page.waitForTimeout(400);
		seen[id] = await measure(page);
	}

	for (const { id, path: route, seats, board } of FRIENDS) {
		await page.goto(`http://localhost:${PORT}${route}`, { waitUntil: "networkidle" });
		await page.waitForSelector(".lby-cta", { timeout: 25_000 }).catch(() => {});
		await page.locator(".lby-cta").first().click({ timeout: 8_000 }).catch(() => {});
		await page.waitForSelector(".cm-panel", { timeout: 10_000 }).catch(() => {});
		await page.locator(".cm-create").first().click({ timeout: 8_000 }).catch(() => {});
		await page.waitForSelector(".wr-code-btn", { timeout: 25_000 }).catch(() => {});
		const code = ((await page.locator(".wr-code-btn").first().textContent().catch(() => "")) || "")
			.replace(/[^A-Z0-9]/g, "");
		const guests = [];
		for (let i = 1; i < seats; i++) {
			const g = await browser.newContext({ viewport: { width: 1280, height: 900 } });
			await g.addInitScript((gid) => localStorage.setItem("spender_user",
				JSON.stringify({ id: gid, name: gid.replace(/-/g, ""), guest: true })), `kit-guest-${id}-${i}`);
			const gp = await g.newPage();
			await gp.goto(`http://localhost:${PORT}/join${route}?room=${code}`, { waitUntil: "load" });
			guests.push(g);
		}
		const full = await page.waitForFunction((n) =>
			document.querySelectorAll(".wr-seat:not(.wr-seat-open)").length >= n, seats, { timeout: 30_000 })
			.then(() => true).catch(() => false);
		await page.locator(".wr-start:not([disabled])").first().click({ timeout: 8_000 }).catch(() => {});
		const there = await page.waitForSelector(board, { timeout: 30_000 }).then(() => true).catch(() => false);
		check(`${id}: a ${seats}-seat board rendered through the invite link`, there,
			`code=${code || "(none)"} seated=${full}`);
		if (there) {
			await page.waitForTimeout(400);
			seen[id] = await measure(page);
		}
		for (const g of guests) await g.close();
	}

	const ids = Object.keys(seen);
	const roster = BOARDS.length + FRIENDS.length;
	check("every board in the roster rendered", ids.length === roster, `${ids.length}/${roster}`);
	for (const [sel, who] of Object.entries(MUST)) {
		const missing = who.filter((id) => seen[id] && !seen[id][sel]);
		check(`${sel} is worn on every board that must wear it`, missing.length === 0, missing.join(", "));
	}
	for (const sel of Object.keys(PROBES)) {
		const have = ids.filter((id) => seen[id][sel]);
		// A comparison over fewer than two boards proves nothing — say so.
		check(`${sel}: measured on at least two boards`, have.length >= 2, have.join(", "));
		const ref = have[0];
		const want = seen[ref]?.[sel];
		const off = have.filter((id) => seen[id][sel] !== want).map((id) => `${id}: ${seen[id][sel]}`);
		check(`${sel} is the kit's on every board (${have.length})`, off.length === 0,
			off.length ? `${ref}: ${want}  ||  ${off.join("  ||  ")}` : `${ref}: ${want}`);
	}
	check("no page errors across the boards", errors.length === 0, errors[0]?.slice(0, 160) || "");
	await ctx.close();
}

// ── The create modal opens on the tier you last PLAYED ───────────────────
// One game covers the behaviour (`useLastDifficulty` is shared, and each
// game's wiring is one line that `shared/tests/test_ai_difficulty_memory.py`
// checks statically). Duel, because its default is Hard and its Easy tier
// starts a game instantly, so the assertion is over two DIFFERENT tiers
// rather than over the default agreeing with itself.
export async function lastDifficulty(log) {
	const ctx = await browser.newContext();
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "lastdiff-harness", name: "Diff", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};
	const openModal = async () => {
		await page.goto(`http://localhost:${PORT}/duel`, { waitUntil: "networkidle" });
		await page.waitForSelector(".duel", { timeout: 25_000 }).catch(() => {});
		await page.getByRole("button", { name: /new game|create/i }).first()
			.click({ timeout: 15_000 }).catch(() => {});
		await page.waitForSelector(".cm-seg", { timeout: 15_000 }).catch(() => {});
		return page.evaluate(() =>
			[...document.querySelectorAll(".cm-seg .cm-seg-btn.sel")].map((b) => b.textContent.trim()));
	};

	// A first-time player gets the game's own default.
	const first = await openModal();
	check("a player with no history gets the game's default tier",
		first.includes("Hard") && !first.includes("Easy"), JSON.stringify(first));

	// Play one game against a DIFFERENT tier…
	for (const label of [/^VS AI$/, /^Easy$/]) {
		await page.locator(".cm-seg .cm-seg-btn", { hasText: label }).first()
			.click({ timeout: 10_000 }).catch(() => {});
	}
	await page.locator(".cm-create").first().click({ timeout: 15_000 }).catch(() => {});
	await page.waitForSelector(".duel-board", { timeout: 25_000 }).catch(() => {});

	// …and the next modal, on a FRESH page load, opens on it.
	const again = await openModal();
	check("the create modal reopens on the tier that was actually played",
		again.includes("Easy") && !again.includes("Hard"), JSON.stringify(again));

	// Browsing the picker is not playing: a tier merely clicked must not stick.
	await page.locator(".cm-seg .cm-seg-btn", { hasText: /^Expert$/ }).first()
		.click({ timeout: 10_000 }).catch(() => {});
	const afterBrowsing = await openModal();
	check("a tier only clicked, never played, does not become the default",
		afterBrowsing.includes("Easy") && !afterBrowsing.includes("Expert"),
		JSON.stringify(afterBrowsing));

	check("no page errors remembering the difficulty", errors.length === 0,
		errors[0]?.slice(0, 160) || "");
	await ctx.close();
}

// skat → Hard → beat stay contiguous and in order, preserving the adjacency the
// comments in those blocks were written against.
// `ragtagFight` is lane A, and LAST, for a reason that is not lane A's usual
// one: it arms no worker and measures no timing. It is here for BALANCE.
// Measured, the two lanes were A 117.9s / B 133.9s -- B was the wall clock
// even before this game existed, and its longest block (`dissonanceQuartet`,
// 34.5s) is also its latest, so it runs against lane A's heaviest tail.
// Adding a block to B made that worse and quartet began failing
// intermittently. Moved here the lanes read A 127.2 / B 124.6. It goes AFTER
// `dissonanceBeat` specifically so beat's dwell window is unchanged -- beat
// still runs at the same point in the run, with the same company, and the new
// work lands behind it.
// ─── A finished game leaves Active and joins History right away ──────────
// The lobby columns render from the localStorage cache first, and that cache
// was last written the last time the LOBBY was open — before this game
// started. So without `useFinishedGameSync` the game you just finished is
// still sitting under Active when you walk back in, and still missing from
// History, until the lobby's own fetch lands (tens of seconds on a cold
// backend).
//
// Asserted on the CACHE while still on the result screen: that is the copy
// the lobby paints first, and reading it BEFORE going back is the only thing
// that tells the fix apart from the on-entry fetch that would mask it. The
// walk back in is then done with both endpoints dead, so the columns can
// only be coming from what the finish wrote.
export async function lobbyFinishSync(log) {
	const ctx = await browser.newContext({ viewport: { width: 1280, height: 960 } });
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "finish-harness", name: "Finny", session_token: "stub" })));
	const page = await ctx.newPage();
	let socket, latestFrame, fixtureMode = false;
	await page.routeWebSocket("**/orbit/ws/**", (ws) => {
		socket = ws;
		const server = ws.connectToServer();
		ws.onMessage((message) => { if (!fixtureMode) server.send(message); });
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

	// A login the shell will not clear: it validates the stored session on
	// load, and a NETWORK error deliberately leaves the user alone where a
	// dead token would log them out. Without it this is a guest, and a guest
	// is short-circuited to an empty History.
	await page.route("**/auth/session*", (r) => r.abort());
	// The server's OWN view once the game is over — gone from Active, in
	// History. This is what the refresh under test has to go and fetch.
	let finishedId = null;
	const json = (body) => ({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
	await page.route("**/orbit/games/mine*", (r) => r.fulfill(json({ ok: true, games: [] })));
	await page.route("**/orbit/games/history*", (r) => r.fulfill(json({
		ok: true,
		games: finishedId ? [{
			id: finishedId, player1_name: "Finny", player2_name: "Bot",
			you_are_p1: true, outcome: "won", turns: 7, updated_at: 1750000000,
			// The tier this room was actually created at, below — the row the
			// server writes carries it, and the History line is the server's.
			ai_difficulty: "easy",
		}] : [],
	})));

	await page.goto(`http://localhost:${PORT}/orbit`, { waitUntil: "networkidle" });
	await page.waitForSelector(".orbit .lby-create-row", { timeout: 25_000 }).catch(() => {});
	await page.locator(".lby-cta").click({ timeout: 10_000 }).catch(() => {});
	await page.waitForSelector(".cm-panel", { timeout: 10_000 }).catch(() => {});
	await page.locator(".cm-seg-btn", { hasText: "VS AI" }).click({ timeout: 10_000 }).catch(() => {});
	await page.locator(".cm-seg-btn", { hasText: "Easy" }).click({ timeout: 10_000 }).catch(() => {});
	await page.locator(".cm-create").click({ timeout: 10_000 }).catch(() => {});
	await page.waitForSelector(".or-mulligan", { timeout: 30_000 }).catch(() => {});
	await page.locator(".or-mulligan .or-primary").click({ timeout: 10_000 }).catch(() => {});
	const playing = await page.waitForSelector(".or-influence", { timeout: 30_000 })
		.then(() => true).catch(() => false);
	const rid = latestFrame?.room?.room_id;
	check("a real Orbit room is in progress to finish", playing && !!rid, String(rid));
	if (!playing || !rid) { await ctx.close(); return; }

	// The Active row the lobby cached WHILE this game was in progress — the
	// row whose survival is the bug.
	const keys = () => page.evaluate(() => {
		const find = (suffix) => Object.keys(localStorage)
			.find((k) => k.startsWith("lbyc.orbit.") && k.endsWith(suffix)) || null;
		return { mine: find(".mine"), history: find(".history") };
	});
	const cacheKeys = await keys();
	check("the lobby cached its lists under a namespaced key",
		!!cacheKeys.mine && !!cacheKeys.history, JSON.stringify(cacheKeys));
	await page.evaluate(([key, id]) => localStorage.setItem(key, JSON.stringify([{
		id, player1_name: "Finny", player2_name: "Bot", you_are_p1: true,
		your_turn: true, turn: 4, updated_at: 1750000000,
	}])), [cacheKeys.mine, rid]);

	// Finish it.
	finishedId = rid;
	fixtureMode = true;
	const fixture = structuredClone(latestFrame);
	fixture.type = "room_update";
	fixture.room.status = "over";
	fixture.room.game.phase = "over";
	fixture.room.game.winner = Object.keys(fixture.room.game.players)[0];
	socket.send(JSON.stringify(fixture));
	const result = await page.waitForSelector(".or-result", { timeout: 15_000 })
		.then(() => true).catch(() => false);
	check("the finished game shows its result screen", result);

	const read = () => page.evaluate(([mineKey, histKey]) => ({
		mine: JSON.parse(localStorage.getItem(mineKey) || "[]"),
		history: JSON.parse(localStorage.getItem(histKey) || "[]"),
	}), [cacheKeys.mine, cacheKeys.history]);
	await page.waitForFunction(([mineKey, histKey, id]) => {
		const mine = JSON.parse(localStorage.getItem(mineKey) || "[]");
		const hist = JSON.parse(localStorage.getItem(histKey) || "[]");
		return !mine.some((g) => g.id === id) && hist.some((g) => g.id === id);
	}, [cacheKeys.mine, cacheKeys.history, rid], { timeout: 15_000 }).catch(() => {});
	const cached = await read();
	check("finishing drops the game from the cached Active list",
		!cached.mine.some((g) => g.id === rid), JSON.stringify(cached.mine));
	check("...and refreshes History with the server's row for it",
		cached.history.some((g) => g.id === rid), JSON.stringify(cached.history));

	// Back to the lobby with both endpoints DEAD, so the columns can only be
	// coming from what the finish wrote.
	await page.unroute("**/orbit/games/mine*");
	await page.unroute("**/orbit/games/history*");
	await page.route("**/orbit/games/mine*", (r) => r.abort());
	await page.route("**/orbit/games/history*", (r) => r.abort());
	await page.goto(`http://localhost:${PORT}/orbit`, { waitUntil: "networkidle" });
	await page.waitForSelector(".orbit .lby-col-history", { timeout: 25_000 }).catch(() => {});
	const columns = await page.evaluate(() => ({
		active: document.querySelectorAll(".lby-col-active .lby-card").length,
		history: [...document.querySelectorAll(".lby-col-history .lby-card")]
			.map((el) => el.textContent.replace(/\s+/g, " ").trim()),
	}));
	check("the lobby you return to files it under History, not Active",
		columns.active === 0 && columns.history.length === 1
		&& columns.history[0].includes("Won") && columns.history[0].includes("Bot"),
		JSON.stringify(columns));
	// The room was created at Easy and the row says so. It is the same path
	// the `lobbyHistory` block covers for Dontminion, run here against a row
	// that came through the finished-game refresh rather than a page load.
	check("...and the row says which bot it was",
		columns.history[0].includes("Easy AI"), JSON.stringify(columns));
	check("no page errors finishing a game and returning to the lobby",
		errors.length === 0, errors[0] || "");
	await ctx.close();
}

// ── ONE WAITING ROOM, THREE GAMES ─────────────────────────────────────────
// `spenderWaitingRoom` above proves the kit WORKS; this proves it is the SAME
// kit in games whose stylesheets are in a position to quietly replace it.
// Nine games each built this screen by hand and it drifted in every direction
// it could — five spellings of the Back button, a room code that was
// click-to-copy in two of them and inert text in six, and in Black Castle no
// way out of the room at all. `shared/tests/test_waiting_room_kit.py` holds
// the markup side of that with no browser; what it structurally cannot see is
// the CSS-ordering blind spot that `lobbyChrome` exists for, because six of
// the nine game sheets are concatenated AFTER the shared one:
//
//     .blackcastle button{font-family:inherit}
//
// is (0,1,1) against `.wr-start` at (0,1,0) and no scan of `.wr-*` selectors
// can find it. Only a rendered page can.
//
// THE THREE ARE CHOSEN, not sampled. Spender is the SHELL (its waiting room is
// a screen of the host app rather than a lazy chunk); Where Wolf is the one
// game whose catalogue id is not its path segment (`wherewolf` vs
// `/werewolf`), which is the exact thing a hand-built invite URL gets wrong in
// one game out of nine; Black Castle is the sheet that already had to be
// taught to leave the kit's controls alone, and its `:not()` allowlist is a
// thing someone has to remember to widen.
export async function waitingRoomKit(log) {
	const ctx = await browser.newContext();
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "wrkit-harness", name: "WrKit", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(`waitingRoom: ${name}`); log(`  FAIL ${name}  ${detail}`); }
	};

	const ROOMS = [
		{ id: "spender", route: "spender", friend: async () => {
			// Opponent segment: the first option is "VS Friend".
			await page.locator(".cm-seg button").first().click({ timeout: 10_000 }).catch(() => {});
		} },
		{ id: "wherewolf", route: "werewolf", friend: async () => {} },
		{ id: "blackcastle", route: "blackcastle", friend: async () => {
			// Black Castle defaults to two bots, which deals immediately and never
			// shows a waiting room. "None" is what a friend table is here.
			await page.locator(".cm-row", { hasText: "Bots" })
				.locator(".cm-seg-btn", { hasText: /^None$/ }).first()
				.click({ timeout: 10_000 }).catch(() => {});
		} },
	];

	// The kit's own typography and geometry, read off each game's rendered page.
	// Collected first and compared across games afterwards, because the claim is
	// SAMENESS — a per-game bound would pass three differently-wrong pages.
	const measured = {};
	for (const room of ROOMS) {
		await page.goto(`http://localhost:${PORT}/${room.route}`, { waitUntil: "networkidle" });
		await page.waitForSelector(".lby-cta", { timeout: 25_000 }).catch(() => {});
		await page.locator(".lby-cta").click({ timeout: 15_000 }).catch(() => {});
		await page.waitForSelector(".cm-panel", { timeout: 15_000 }).catch(() => {});
		await room.friend();
		await page.locator(".cm-create").click({ timeout: 15_000 }).catch(() => {});

		const reached = await page.waitForSelector(".wr-panel", { timeout: 30_000 })
			.then(() => true).catch(() => false);
		check(`${room.id} reaches the shared waiting room`, reached,
			`url ${new URL(page.url()).pathname}`);
		if (!reached) continue;

		const code = (await page.locator(".wr-code-btn").innerText().catch(() => "")).trim();
		const shown = (await page.locator(".wr-invite-url").innerText().catch(() => ""))
			.replace(/[⁦⁩]/g, "").trim();
		// THE ROUTE, not the catalogue id. Where Wolf is `wherewolf` in
		// shared/catalog.js and `/werewolf` in the URL, and an invite link built
		// from the wrong one of those is a 404 in exactly one game.
		check(`${room.id}'s invite link names its own route and room`,
			shown.endsWith(`/join/${room.route}?room=${code}`),
			`shown ${JSON.stringify(shown)} code ${JSON.stringify(code)}`);

		const back = (await page.locator(".lby-back").first().innerText().catch(() => "")).trim();
		check(`${room.id} offers the one way out, spelled the one way`,
			back === "← Back", `says ${JSON.stringify(back)}`);

		measured[room.id] = await page.evaluate(() => {
			const read = (sel, props) => {
				const el = document.querySelector(sel);
				if (!el) return null;
				const cs = getComputedStyle(el);
				return Object.fromEntries(props.map((p) => [p, cs[p]]));
			};
			return {
				// NaN passes every `>` comparison and an absent node reads as empty
				// strings, so the roster is asserted before the values are compared
				// (the lesson from the card-geometry block).
				start: read(".wr-start, .wr-status", ["fontFamily", "letterSpacing"]),
				invite: read(".wr-invite-btn", ["fontFamily", "minHeight"]),
				codeBtn: read(".wr-code-btn", ["fontFamily", "letterSpacing", "textTransform"]),
				seat: read(".wr-seat", ["fontFamily", "borderRadius"]),
				seats: document.querySelectorAll(".wr-seat").length,
			};
		}).catch(() => null);
		check(`${room.id} renders every part of the kit`,
			!!measured[room.id] && ["start", "invite", "codeBtn", "seat"]
				.every((k) => measured[room.id][k]) && measured[room.id].seats >= 2,
			JSON.stringify(measured[room.id]));

		// Leave through the kit's own button, so the next room starts from a lobby.
		await page.locator(".lby-back").first().click({ timeout: 10_000 }).catch(() => {});
		await sleep(500);
	}

	// The half a stylesheet scan cannot see: three rendered pages, one typeface.
	const ids = Object.keys(measured).filter((id) => measured[id]?.start);
	check("the waiting room was measured in every game", ids.length === ROOMS.length,
		`measured ${JSON.stringify(ids)}`);
	const PART_CLASS = { start: ".wr-start", invite: ".wr-invite-btn", codeBtn: ".wr-code-btn", seat: ".wr-seat" };
	for (const [part, cls] of Object.entries(PART_CLASS)) {
		const seen = [...new Set(ids.map((id) => JSON.stringify(measured[id][part])))];
		check(`${cls} is identical in all three games`, seen.length === 1,
			JSON.stringify(Object.fromEntries(ids.map((id) => [id, measured[id][part]]))));
	}

	check("no page errors in the waiting room", errors.length === 0, errors[0]?.slice(0, 180) || "");
	await ctx.close();
}
