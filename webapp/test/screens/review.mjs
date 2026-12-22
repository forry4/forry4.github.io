import { PORT, API_PORT, browser, shell, until } from "./harness.mjs";

// ── REVIEWING A FINISHED GAME IS ONE THING, IN EVERY GAME ─────────────────
// Each game is really played (over its own socket, as a registered account), conceded, and
// then walked the way a player would: result → Review game → the board under the shared bar →
// Back → the lobby → its History row → Review → Results → the lobby. The kit's own code is
// shared, so what this catches is a game that forgot a piece of it, or whose result and board
// ignore it: all of those render perfectly well.
const GAMES = [
	{ id: "spender", ws: "/ws", board: ".gem-stack" },
	{ id: "coc", board: ".coc-bonusbar" },
	{ id: "duel", board: ".duel-cols", play: true },
	{ id: "dontminion", board: ".dm-main" },
	{ id: "dissonance", board: ".dis-trick" },
	{ id: "orbit", board: ".or-influence" },
	{ id: "ragtag", board: ".rt-unfought" },
	{ id: "blackcastle", board: ".bc-board" },
	{ id: "pinch", board: ".pi-center" },
	{ id: "pipmarket", board: ".pm-market-zone" },
	{ id: "secretnames", board: ".sn-main", friend: true },
];

/** One seat at a real table: waits for a room message that satisfies `when`. */
async function seat(url) {
	const ws = new WebSocket(url), waits = [];
	let room = null, error = "";
	ws.onmessage = (e) => {
		const m = JSON.parse(e.data);
		if (m.type === "error") error = m.message;
		if (m.room) room = m.room;
		for (const w of [...waits]) if (room && w.when(room)) { waits.splice(waits.indexOf(w), 1); w.done(room); }
	};
	await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error(`no socket at ${url}`)); });
	return {
		send: (m) => ws.send(JSON.stringify(m)), close: () => ws.close(),
		room: (when, ms = 15_000) => room && when(room) ? Promise.resolve(room) : new Promise((done, no) => {
			waits.push({ when, done });
			setTimeout(() => no(new Error(`${url.split("/").slice(3).join("/")}: ${error || "nothing came"}`)), ms);
		}),
	};
}

async function finishedGame(g, me) {
	const rid = `RV${g.id.slice(0, 5)}`.toUpperCase();
	const at = (pid) => `ws://localhost:${API_PORT}${g.ws || `/${g.id}/ws`}/${rid}/${pid}`;
	const host = await seat(at(me.id));
	host.send({ action: "create", name: me.name, session_token: me.session_token, vs_ai: !g.friend,
		num_bots: 1, max_players: 2, ai_difficulty: g.id === "dontminion" ? "bigmoney" : "easy" });
	let friend = null;
	if (g.friend) {
		await host.room(() => true);
		friend = await seat(at("review-friend"));
		friend.send({ action: "join", name: "Friend" });
		await host.room((r) => Object.keys(r.players || {}).length === 2);
		host.send({ action: "start" });
	}
	await host.room((r) => r.status === "playing" && r.game);
	if (g.play) {   // a few of our own moves, for the steps to walk
		const moves = (r) => (r.game.log || []).length;
		for (let n = 0; n < 2; n++) {
			const r = await host.room((x) => x.game.turn === me.id && !x.game.pending_pid);
			const before = moves(r), cell = r.game.board.findIndex((t) => t && t !== "gold");
			host.send({ action: "move", move: { type: "take", cells: [cell] } });
			await host.room((x) => moves(x) > before);
		}
	}
	host.send({ action: "abandon" });
	await host.room((r) => r.status === "over");
	host.close(); friend?.close();
	return rid;
}

export async function gameReview(log) {
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};
	const reg = await fetch(`http://localhost:${API_PORT}/auth/register`, { method: "POST",
		headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: `rev${Date.now() % 1e8}`, password: "test-pass-1" }) }).then((r) => r.json());
	const me = { ...(reg.user || {}), session_token: reg.session_token || reg.user?.session_token };
	check("a player signs up", !!(me.id && me.session_token), JSON.stringify(reg).slice(0, 200));
	if (!me.session_token) return;
	const looks = {};
	const walk = async (g) => {
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
		try {
			const rid = await finishedGame(g, me);
			await ctx.addInitScript((u) => localStorage.setItem("spender_user", JSON.stringify(u)), me);
			const page = await ctx.newPage(), errors = [];
			page.on("pageerror", (e) => errors.push(String(e)));
			const sees = (sel, ms = 20_000) => page.waitForSelector(sel, { timeout: ms }).then(() => true).catch(() => false);
			const title = () => page.locator(".rv-head .lby-title").innerText().catch(() => "");
			const back = () => page.locator(".rv-head .lby-back").click({ timeout: 5_000 }).catch(() => {});
			const steps = [];
			const step = async (name, ok) => { if (!ok) steps.push(name); return ok; };

			await page.goto(`http://localhost:${PORT}/${g.id}/${rid}`, { waitUntil: "load" });
			await step("the result offers Review game and Back to lobby", await sees(".rv-actions .rv-open", 30_000) && await sees(".rv-actions .rv-exit", 1_000));
			if (process.env.REVIEW_SHOTS) await page.screenshot({ path: `${process.env.REVIEW_SHOTS}/rv-${g.id}-result.png` });
			await page.locator(".rv-open").click({ timeout: 5_000 }).catch(() => {});
			await step("Review shows the board under the review bar", await sees(".rv-head") && /— Review$/i.test(await title()) && await sees(`${g.board}:visible`));
			await step("...in place of the result", await page.locator(".rv-actions").count() === 0);
			if (process.env.REVIEW_SHOTS) await page.waitForTimeout(500).then(() => page.screenshot({ path: `${process.env.REVIEW_SHOTS}/rv-${g.id}-review.png` }));
			if (g.play) {
				const where = () => page.locator(".rv-where").innerText().catch(() => "");
				await sees(".rv-steps");
				const seen = [await where()];
				await page.keyboard.press("ArrowLeft"); seen.push(await where());
				await page.keyboard.press("Home"); seen.push(await where());
				await page.keyboard.press("ArrowRight"); seen.push(await where());
				await page.locator(".rv-steps button", { hasText: "Final" }).click({ timeout: 5_000 }).catch(() => {}); seen.push(await where());
				await step(`the steps answer the buttons and the arrow keys (${seen.join(", ")})`,
					seen[0] === "Final" && /^Move \d+ \/ \d+$/.test(seen[1]) && seen[2] === "Start" && /^Move 1 /.test(seen[3]) && seen[4] === "Final");
			}
			await page.setViewportSize({ width: 390, height: 780 });
			const phone = await page.evaluate(() => {
				const bar = document.querySelector(".rv-head"), box = (e) => e.getBoundingClientRect();
				const on = [...bar.querySelectorAll("button, .lby-title, .rv-where")].filter((e) => box(e).width);
				return { n: on.length, right: Math.round(Math.max(...on.map((e) => box(e).right))), h: box(bar).height,
					over: on.some((e, k) => k && box(e).left < box(on[k - 1]).right - 1 && box(on[k - 1]).left < box(e).right - 1) };
			}).catch(() => ({ n: 0 }));
			await step(`the bar fits a phone ${JSON.stringify(phone)}`, phone.n >= 2 && phone.right <= 390 && phone.h <= 60 && !phone.over);
			if (process.env.REVIEW_SHOTS) await page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.REVIEW_SHOTS}/ph-${g.id}.png` }));
			await page.setViewportSize({ width: 1280, height: 800 });
			looks[g.id] = await page.evaluate(() => [".rv-head .lby-title", ".rv-head .lby-back"].map((s) => {
				const c = getComputedStyle(document.querySelector(s)); return [c.fontFamily.split(",")[0], c.fontSize, c.fontWeight].join(" ");
			}).join(" | ")).catch(() => "missing");
			await back();
			await step("Back returns to the result", await sees(".rv-actions .rv-exit", 8_000));
			await page.locator(".rv-exit").click({ timeout: 5_000 }).catch(() => {});
			const row = page.locator(".lby-col-history .lby-act", { hasText: /^Review$/ }).first();
			await step("the lobby's History row has a Review button", await row.waitFor({ timeout: 20_000 }).then(() => true).catch(() => false));
			await row.click({ timeout: 5_000 }).catch(() => {});
			await step("it opens straight on the board", await sees(".rv-head .rv-results") && await sees(`${g.board}:visible`) && await page.locator(".rv-actions").count() === 0);
			await page.locator(".rv-results").click({ timeout: 5_000 }).catch(() => {});
			await step("Results shows the result", await sees(".rv-actions .rv-open", 8_000));
			await page.locator(".rv-exit").click({ timeout: 5_000 }).catch(() => {});
			await row.click({ timeout: 20_000 }).catch(() => {});
			await sees(".rv-head");
			await back();
			await step("Back from a History review is the lobby", await sees(".lby-create-row", 8_000));
			await step(`no page errors (${errors[0] || ""})`, !errors.length);
			check(`${g.id}: a finished game is reviewed the shared way`, !steps.length, steps.join("; "));
		} catch (e) {
			check(`${g.id}: a finished game is reviewed the shared way`, false, String(e).slice(0, 200));
		} finally { await ctx.close(); }
	};
	const left = [...GAMES];
	await Promise.all([0, 1, 2].map(async () => { while (left.length) await walk(left.shift()); }));
	const want = looks.spender;
	check("the review bar's type is the same in every game", Object.keys(looks).length === GAMES.length && Object.values(looks).every((v) => v === want), JSON.stringify(looks));

	// Where Wolf has no bot and no History, so its finished table is handed to the page.
	const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
	await ctx.addInitScript(() => localStorage.setItem("spender_user", JSON.stringify({ id: "w1", name: "Ann", guest: true })));
	const page = await ctx.newPage();
	const names = { w1: "Ann", w2: "Bo", w3: "Cy" }, order = Object.keys(names);
	const cards = { w1: ["robber", "werewolf"], w2: ["werewolf", "robber"], w3: ["seer", "seer"] };
	await page.routeWebSocket(/werewolf\/ws\//, (ws) => ws.onMessage(() => ws.send(JSON.stringify({ type: "room_update", room: {
		room_id: "RVWOLF", players: names, host: "w1", status: "over", max_players: 10, min_players: 3, reconnect_tokens: {},
		game: { phase: "over", order, names, center: ["villager", "drunk", "mason"], center_count: 3, deck: [], roles_in_play: [], you: "w1", your_dealt_role: "robber",
			players: Object.fromEntries(order.map((p) => [p, { name: names[p], ready: true, dealt_role: cards[p][0], card: cards[p][1] }])),
			votes: { w1: "w2", w2: "w1", w3: "w1" }, locked: {}, acted: {}, deaths: ["w1"], revealed: ["w1"], vote_tally: { w1: 2, w2: 1 }, winners: ["w2", "w3"], winning_teams: ["village"], headline: "The village wins" },
	} }))));
	await page.goto(`http://localhost:${PORT}/werewolf/RVWOLF`, { waitUntil: "load" });
	await page.locator(".rv-open").click({ timeout: 20_000 }).catch(() => {});
	const night = () => page.evaluate(() => ({ title: document.querySelector(".rv-head .lby-title")?.textContent, votes: document.querySelectorAll(".ww-arrows line").length,
		dealt: [...document.querySelectorAll(".ww-was")].map((e) => e.textContent), result: !!document.querySelector(".ww-win") }));
	await until(page, () => !!document.querySelector(".rv-head"), 8_000);
	const w = await night();
	if (process.env.REVIEW_SHOTS) await page.screenshot({ path: `${process.env.REVIEW_SHOTS}/rv-werewolf-review.png` });
	check("Where Wolf's review shows the votes, and who was dealt what", /— Review$/.test(w.title || "") && w.votes === 3 && w.dealt.join() === "dealt Robber,dealt Werewolf" && !w.result, JSON.stringify(w));
	await page.locator(".rv-head .lby-back").click({ timeout: 5_000 }).catch(() => {});
	check("...and Back returns to its result", await page.waitForSelector(".ww-win", { timeout: 8_000 }).then(() => true).catch(() => false));
	await ctx.close();
}
