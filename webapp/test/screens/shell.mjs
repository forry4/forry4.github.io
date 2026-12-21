import { readFileSync } from "node:fs";
import path from "node:path";
import { ACCENT_AA_EXEMPT } from "../../../shared/accents.js";
import { webappDir, PORT, API_PORT, sleep, SCREENS, LOBBY_PAGES, LOBBY_PAGES_UNLISTED, browser, failures, shell } from "./harness.mjs";

export async function routeMounts(log) {
	for (const { path: route, chunk, marker } of SCREENS) {
		const ctx = await browser.newContext();
		// A guest identity skips the auth screen without touching the DB.
		await ctx.addInitScript(() => localStorage.setItem("spender_user",
			JSON.stringify({ id: "screens-harness", name: "Harness", guest: true })));
		const page = await ctx.newPage();
		const errors = [];
		const assets = [];
		page.on("pageerror", (e) => errors.push(String(e)));
		page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text()}`); });
		page.on("request", (r) => {
			const u = r.url();
			if (u.includes("/assets/")) assets.push(u.split("/").pop());
		});

		await page.goto(`http://localhost:${PORT}${route}`, { waitUntil: "networkidle" });
		// The screen arrives after the backend ping resolves and the lazy chunk lands.
		let markerCount = 0;
		for (let i = 0; i < 20 && markerCount === 0; i++) {
			markerCount = await page.locator(marker).count().catch(() => 0);
			if (markerCount === 0) await sleep(400);
		}
		const rootLen = await page.evaluate(() => document.getElementById("root").innerHTML.length);
		const gotChunk = assets.some((a) => a.startsWith(`${chunk}-`));

		const problems = [];
		if (markerCount === 0) problems.push(`no element matching "${marker}" (screen never mounted)`);
		if (!gotChunk) problems.push(`lazy chunk ${chunk}-*.js was never fetched`);
		if (rootLen < 5000) problems.push(`#root only ${rootLen} chars (looks like the loader)`);
		if (errors.length) problems.push(`${errors.length} page error(s): ${errors[0].slice(0, 200)}`);

		if (problems.length) {
			failures.push(`${route}: ${problems.join("; ")}`);
			log(`  FAIL ${route}`);
			problems.forEach((p) => log(`         ${p}`));
		} else {
			log(`  OK   ${route.padEnd(10)} chunk=${chunk} #root=${rootLen}`);
		}
		await ctx.close();
	}
}

// ── Shell interactions ────────────────────────────────────────────────────
// Rendering a screen by URL proves the component mounts. These prove the SHELL
// still works: it owns the screen, the identity and the routing, and loading a deep
// link directly exercises none of them.
export async function shellNav(log) {
	const ctx = await browser.newContext();
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "screens-harness", name: "Harness", guest: true })));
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
	// A click that can't land is itself a finding, not a reason to abort: when the
	// shell breaks, several checks fail together and the whole picture is the
	// useful output. Swallow the timeout so the remaining checks still report.
	const click = async (sel, nth = 0) => {
		try { await page.locator(sel).nth(nth).click({ timeout: 15_000 }); return true; }
		catch { return false; }
	};
	const at = () => { try { return new URL(page.url()).pathname; } catch { return "?"; } };

	await page.goto(`http://localhost:${PORT}/`, { waitUntil: "networkidle" });
	check("home renders the game menu", await has(".home-game-card"));

	// Click through to a game. nav() must write the URL BEFORE switching screen,
	// because a sub-game reads parsePath() at mount.
	check("can click the Duel card", await click(".home-game-card", 3));
	check("clicking a game card mounts that game", await has(".duel"));
	check("...and the URL became its route", at() === "/duel", `got ${at()}`);

	// Back must return home. The router contract is that popstate is the ONLY
	// notifier and a no-op path write never double-pushes — a broken split shows
	// up here as Back doing nothing, or needing two presses.
	await page.goBack({ waitUntil: "networkidle" }).catch(() => {});
	check("Back returns to the home menu", await has(".home-game-card"));
	check("...and the URL went back to /", at() === "/", `got ${at()}`);

	// Spender's own lobby is the shell's most entangled screen: it shares the
	// shell's auth state and game-list fetching.
	check("can click the Spender card", await click(".home-game-card", 0));
	check("Spender lobby renders", await has(".browser"));

	check("no page errors during shell navigation", errors.length === 0,
		errors[0]?.slice(0, 160) || "");
	await ctx.close();
}

/* A guest's games come with them when they make an account — for real: two tables on the
 * live backend, a real registration, and the board opened again as the account. One game
 * keeps its seat token under the player's id and the other does not. */
export async function guestSignsUp(log) {
	const ctx = await browser.newContext();
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};
	const has = (sel, ms = 25_000) => page.waitForSelector(sel, { timeout: ms }).then(() => true, () => false);
	const rooms = {};
	for (const [game, root] of [["duel", ".duel"], ["pinch", ".pinch"]]) {
		await page.goto(`http://localhost:${PORT}/${game}`);
		await has(`${root} .lby-create-row`);
		await page.locator(".lby-cta").click({ timeout: 15_000 }).catch(() => {});
		await page.locator(".cm-create").click({ timeout: 15_000 }).catch(() => {});
		await page.waitForFunction((g) => new RegExp(`^/${g}/[A-Z0-9]+`).test(location.pathname), game, { timeout: 30_000 }).catch(() => {});
		rooms[game] = new URL(page.url()).pathname.split("/")[2];
		check(`a guest starts a ${game} game against the computer`, !!rooms[game] && await has(`${root}.fg-table, ${root} .fg-table`), page.url());
	}
	const guest = await page.evaluate(() => JSON.parse(localStorage.getItem("spender_user")));
	const name = `Up${Date.now().toString(36)}`.slice(0, 16);
	await page.goto(`http://localhost:${PORT}/duel`);
	await page.locator(".duel .lby-login").click({ timeout: 25_000 }).catch(() => {});
	await page.locator(".auth-tab").nth(1).click({ timeout: 25_000 }).catch(() => {});
	await page.locator("#auth-name").fill(name).catch(() => {});
	await page.locator("#auth-pass").fill("screens1").catch(() => {});
	await page.locator("#auth-pass").press("Enter").catch(() => {});
	check("the guest makes an account and is back in the lobby", await has(".duel .lby-ident-link"), page.url());
	const me = await page.evaluate(() => JSON.parse(localStorage.getItem("spender_user")));
	check("...as somebody new", !me.guest && !!me.session_token && me.id !== guest.id, JSON.stringify({ guest: me.guest, id: me.id }));
	for (const [game, root] of [["duel", ".duel"], ["pinch", ".pinch"]]) {
		await page.goto(`http://localhost:${PORT}/${game}`);
		const row = page.locator(".lby-col-active .lby-card", { hasText: name });
		check(`the ${game} game is in the account's Active list, under its new name`,
			await row.first().waitFor({ timeout: 25_000 }).then(() => true, () => false),
			await page.locator(".lby-col-active").innerText().catch(() => "no column"));
		await row.first().locator("button").last().click({ timeout: 10_000 }).catch(() => {});
		const there = await page.waitForFunction((rid) => location.pathname.endsWith(rid), rooms[game], { timeout: 25_000 }).then(() => true, () => false);
		check("...and opens on the board", there && await has(`${root}.fg-table, ${root} .fg-table`), page.url());
	}
	check("no page errors while changing hands", errors.length === 0, errors.join(" | ").slice(0, 300));
	await ctx.close();
}

/* EVERY game comes back from a dropped connection by itself: its socket is cut under it at
 * a real table, and the page must open one new socket, prove its seat with `reconnect`,
 * and be told the state again. Phones do this to a page every time it is put away. */
export async function socketDrops(log) {
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};
	const drop = async ({ id, path: lobby }) => {
		const ctx = await browser.newContext();
		await ctx.addInitScript(() => {
			window.__socks = [];
			const Real = window.WebSocket;
			window.WebSocket = class extends Real {
				constructor(url) {
					super(url);
					const rec = { ws: this, sent: [], heard: 0 };
					window.__socks.push(rec);
					this.addEventListener("message", () => { rec.heard++; });
					this.rec = rec;
				}
				send(data) { this.rec.sent.push(data); super.send(data); }
			};
		});
		const page = await ctx.newPage();
		const errors = [];
		page.on("pageerror", (e) => errors.push(String(e)));
		const when = (fn, arg, ms = 30_000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
		await page.goto(`http://localhost:${PORT}${lobby}`);
		await page.locator(".lby-cta").click({ timeout: 25_000 }).catch(() => {});
		await page.locator(".cm-create").click({ timeout: 15_000 }).catch(() => {});
		const seated = await when((base) => location.pathname.startsWith(`${base}/`) && window.__socks.at(-1)?.heard > 0, lobby);
		const before = await page.evaluate(() => { const n = window.__socks.length; window.__socks.at(-1)?.ws.close(); return n; });
		const back = seated && await when((n) => window.__socks.length > n && window.__socks.at(-1).heard > 0, before);
		const after = await page.evaluate((n) => ({ opened: window.__socks.length - n,
			hello: JSON.parse(window.__socks.at(-1)?.sent[0] || "{}").action, live: window.__socks.at(-1)?.ws.readyState }), before);
		check(`${id} reconnects to its table`, back && after.opened === 1 && after.hello === "reconnect" && after.live === 1 && !errors.length,
			JSON.stringify({ seated, before, ...after, errors, url: page.url() }).slice(0, 300));
		await ctx.close();
	};
	for (let i = 0; i < LOBBY_PAGES.length; i += 3) await Promise.all(LOBBY_PAGES.slice(i, i + 3).map(drop));
}

// ── A fresh visitor, and the sign-in screen ───────────────────────────────
// Every context above SEEDS an identity, so nothing else here is ever a visitor
// the site has not seen. That visitor is a GUEST from the first paint
// (shared/identity.js) and is never stopped at sign-in: this block starts with
// NO stored user and walks what only they can — becoming a guest, staying the
// same guest across a reload, opening /login from the menu and from a lobby,
// staying a guest under the site-given name, signing in and landing back where they pressed Log in,
// and signing out into a new guest.
export async function authScreen(log) {
	const ctx = await browser.newContext();           // deliberately unseeded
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

	const identity = () => page.evaluate(() => JSON.parse(localStorage.getItem("spender_user") || "null"));
	const pathname = () => new URL(page.url()).pathname;
	const shownName = () => page.locator(".home .browser-username").textContent({ timeout: 5000 }).catch(() => "");

	await page.goto(`http://localhost:${PORT}/`, { waitUntil: "networkidle" });
	check("a fresh visitor lands on the home menu, not on sign-in",
		await has(".home-game-card") && await page.locator(".auth-screen").count() === 0);
	const born = await identity();
	check("...as a guest, stored on the device", !!born && born.guest === true && !!born.id
		&& /^Guest\d{4}$/.test(born.name) && !born.session_token, JSON.stringify(born));
	check("...named beside a Log in button, with no Logout",
		(await shownName()) === born?.name && await page.locator(".home-login").count() === 1
		&& await page.getByRole("button", { name: /^Logout$/ }).count() === 0);
	await page.reload({ waitUntil: "networkidle" });
	await has(".home-game-card");
	check("a reload is the same guest", JSON.stringify(await identity()) === JSON.stringify(born),
		JSON.stringify(await identity()));

	// Log in opens the sign-in screen as a page of its own, and Back leaves it.
	await page.locator(".home-login").click({ timeout: 10_000 }).catch(() => {});
	check("Log in opens the sign-in screen at /login", await has(".auth-screen") && pathname() === "/login", pathname());
	check("...with all three tabs", await page.locator(".auth-tab").count() === 3);
	await page.goBack();
	check("the browser's Back returns to the menu", await has(".home-game-card") && pathname() === "/", pathname());
	await page.locator(".home-login").click({ timeout: 10_000 }).catch(() => {});
	await page.locator(".auth-back").click({ timeout: 10_000 }).catch(() => {});
	check("...and so does the screen's own Back, leaving the guest as it was",
		await has(".home-game-card") && pathname() === "/"
		&& JSON.stringify(await identity()) === JSON.stringify(born), pathname());

	// The Guest tab says who the guest is and goes back. There is NO name to pick:
	// a guest is always the name the site gave them.
	await page.locator(".home-login").click({ timeout: 10_000 }).catch(() => {});
	await page.locator(".auth-tab").nth(2).click().catch(() => {});
	check("the Guest tab names the guest and offers no name field",
		(await page.locator(".auth-guest-as").textContent({ timeout: 10_000 }).catch(() => "")).includes(born?.name)
		&& await page.locator(".auth-panel input").count() === 0);
	await page.locator("button", { hasText: "Continue as Guest" }).click({ timeout: 15_000 }).catch(() => {});
	check("Continue as Guest returns to the menu as the same guest",
		await has(".home-game-card") && pathname() === "/"
		&& JSON.stringify(await identity()) === JSON.stringify(born), pathname());

	// Signing in FROM A LOBBY returns to that lobby as the account. The login is
	// stubbed (the form and the shell are under test, not the password check).
	const account = { id: "screens-auth-account", name: "Signed", is_admin: false };
	await page.route("**/auth/login", (r) => r.fulfill({ status: 200, contentType: "application/json",
		body: JSON.stringify({ ok: true, user: account, session_token: "screens-auth-token" }) }));
	await page.route("**/auth/session*", (r) => r.fulfill({ status: 200, contentType: "application/json",
		body: JSON.stringify({ ok: true, user: account }) }));
	await page.locator('.home-game-card[data-game="duel"]').click({ timeout: 10_000 }).catch(() => {});
	check("a guest's lobby bar offers Log in", await has(".duel .lby-login"));
	await page.locator(".duel .lby-login").click({ timeout: 10_000 }).catch(() => {});
	await has(".auth-screen");
	await page.locator("#auth-name").fill("Signed").catch(() => {});
	await page.locator("#auth-pass").fill("secret").catch(() => {});
	await page.locator("#auth-pass").press("Enter").catch(() => {});
	check("signing in returns to the lobby Log in was pressed in",
		await has(".duel .lby-ident-link") && pathname() === "/duel", pathname());
	const signed = await identity();
	check("...as the account, which replaces the guest on the device",
		signed?.id === account.id && signed?.session_token === "screens-auth-token" && !signed?.guest
		&& await page.locator(".duel .lby-login").count() === 0, JSON.stringify(signed));
	await page.goto(`http://localhost:${PORT}/login`, { waitUntil: "networkidle" });
	check("/login has nothing to offer an account, and goes to the menu",
		await has(".home-game-card") && pathname() === "/" && await page.locator(".auth-screen").count() === 0, pathname());

	// Logout stays on the menu and leaves a NEW guest: never the account's id,
	// and not the guest from before either (that one's seats are not resumed).
	await page.getByRole("button", { name: /^Logout$/ }).click({ timeout: 10_000 }).catch(() => {});
	check("Logout stays on the menu, with Log in back", await has(".home-login") && pathname() === "/", pathname());
	const after = await identity();
	check("...as a new guest", after?.guest === true && !after?.session_token
		&& after?.id !== account.id && after?.id !== born?.id, JSON.stringify(after));
	await page.unroute("**/auth/login");
	await page.unroute("**/auth/session*");
	// THE TAB STRIP HOLDS STILL ACROSS THE THREE TABS, AT EVERY TIER — and note what
	// this replaced. It used to assert the panel was ONE HEIGHT, which was the right
	// check while the card was vertically centred: a shorter tab moved the strip up,
	// under the cursor that had just clicked it. The card is top-anchored now, so the
	// strip cannot move whatever the panel does, and holding the height instead cost
	// an 84px void above and below Guest's fact list. THE HAZARD IS THE SAME ONE; only
	// the mechanism that guards it changed, so this asserts the thing that actually
	// matters rather than a proxy for it. 1920 is here because the >=1500 tier scales
	// the type, and is where an edited helper line would first show up.
	for (const vp of [{ width: 1280, height: 800 }, { width: 1920, height: 1080 }]) {
		await page.goto(`http://localhost:${PORT}/login`, { waitUntil: "networkidle" });
		await page.setViewportSize(vp);
		await page.waitForSelector(".auth-card", { timeout: 20_000 }).catch(() => {});
		const marks = [];
		for (let i = 0; i < 3; i++) {
			await page.locator(".auth-tab").nth(i).click().catch(() => {});
			await page.waitForTimeout(220);
			marks.push(await page.evaluate(() => {
				const t = document.querySelector(".auth-tabs").getBoundingClientRect();
				const c = document.querySelector(".auth-card").getBoundingClientRect();
				const f = document.querySelector(".auth-field");
				return { tabs: Math.round(t.top), card: Math.round(c.top),
					field: f ? Math.round(f.getBoundingClientRect().top) : null };
			}).catch(() => null));
		}
		const same = (k) => new Set(marks.map((m) => m && m[k])).size === 1;
		// Only Sign In and Register have fields (the Guest tab has none to hold).
		check(`the tab strip and the first field hold still across the tabs at ${vp.width}x${vp.height}`,
			same("tabs") && same("card") && marks[0]?.field != null && marks[0]?.field === marks[1]?.field,
			JSON.stringify(marks));
	}

	// EVERY PIECE OF TEXT ON THE SIGN-IN SCREEN CLEARS AA, not just the ones someone
	// thought to check. Three separate review rounds each found a different single
	// element under 4.5:1 -- a helper line, a section label, a button label -- and each
	// time it was a token reused one step too far down the hierarchy. This walks the
	// rendered text instead: for each text node it composites the real background by
	// walking ancestors to the first opaque fill, so it measures what is actually behind
	// the glyphs rather than `--bg`. That matters here because the top of the page is
	// LIT -- the warm lamp raises the local ground and takes the contrast down with it,
	// which is exactly how "GUEST" measured 4.02 while its token measured 5.9.
	const thin = await page.evaluate(() => {
		const cv = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
		const rgb = (v) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = "#000"; cv.fillStyle = v;
			cv.fillRect(0, 0, 1, 1); return [...cv.getImageData(0, 0, 1, 1).data]; };
		const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; };
			return .2126 * f(r) + .7152 * f(g) + .0722 * f(b); };
		const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
		// First ancestor with a non-transparent background, flattened over the page ground.
		const groundOf = (el) => {
			const base = rgb(getComputedStyle(document.body).backgroundColor);
			let out = [base[0], base[1], base[2]];
			const stack = [];
			for (let n = el; n && n !== document.documentElement; n = n.parentElement) stack.unshift(n);
			for (const n of stack) {
				const c = rgb(getComputedStyle(n).backgroundColor);
				const a = c[3] / 255;
				if (a > 0) out = out.map((v, i) => Math.round(c[i] * a + v * (1 - a)));
			}
			return out;
		};
		const bad = [];
		for (const el of document.querySelectorAll(".auth-screen *")) {
			const txt = [...el.childNodes].filter((n) => n.nodeType === 3)
				.map((n) => n.textContent.trim()).join(" ").trim();
			if (!txt) continue;
			const cs = getComputedStyle(el);
			if (cs.visibility === "hidden" || cs.display === "none" || +cs.opacity === 0) continue;
			// The wordmark's glyphs are painted by a gradient through `background-clip:text`,
			// so its `color` is transparent and compositing it against the ground measures
			// 1.09:1 on type that is obviously fine. Skip ONLY that case, narrowly: a
			// transparent colour with no text-clipped background is a genuine bug and must
			// still be caught.
			const clipped = (cs.webkitBackgroundClip || cs.backgroundClip) === "text";
			if (clipped && rgb(cs.color)[3] === 0) continue;
			const px = parseFloat(cs.fontSize), bold = +cs.fontWeight >= 700;
			// WCAG "large text": >=24px, or >=18.66px bold.
			const floor = (px >= 24 || (bold && px >= 18.66)) ? 3 : 4.5;
			const r = ratio(rgb(cs.color), groundOf(el));
			if (r < floor) bad.push(`"${txt.slice(0, 28)}" ${r.toFixed(2)}:1 @${px}px (needs ${floor})`);
		}
		return bad;
	});
	check("every piece of text on the sign-in screen clears its AA floor",
		thin.length === 0, thin.join(" | ").slice(0, 400));

	// THE BUSY BUTTON DRAWS A SPINNER AND DOES NOT MOVE ITS LABEL. Both halves
	// were broken at once and by the same line: the pending state rendered
	// `<span className="spinner" />`, a class no stylesheet has defined since
	// the site's three hand-rolled spinners were folded into `.lby-spinner`.
	// It therefore painted a 0x0 box — no feedback at all on the one control
	// the whole sign-in screen hangs on — while still taking a flex slot in a
	// `.btn` with `gap: 8px`, which slid the centred label 4px right for the
	// length of the request and back again when it resolved. Measured: 4.00px
	// on iPhone-sized viewports, held for as long as the login took. Neither
	// half shows up in a screenshot of the resting screen, so both are
	// asserted here: the spinner has a real box and a running animation, and
	// the label's own text range does not move between the two states.
	await page.goto(`http://localhost:${PORT}/login`, { waitUntil: "networkidle" });
	await page.waitForSelector(".auth-screen", { timeout: 20_000 }).catch(() => {});
	// Hold the request open so the pending state can be measured at leisure.
	await page.route("**/auth/login", async (route) => { await sleep(1500); await route.continue(); });
	await page.locator(".auth-tab").first().click().catch(() => {});
	await page.locator("#auth-name").fill("screensgate").catch(() => {});
	await page.locator("#auth-pass").fill("screensgate").catch(() => {});
	const labelX = () => page.evaluate(() => {
		const button = document.querySelector(".auth-panel .btn");
		const text = [...button.childNodes].find((node) => node.nodeType === 3);
		const range = document.createRange();
		range.selectNodeContents(text);
		const spin = button.querySelector(".btn-spin");
		return {
			x: Math.round(range.getBoundingClientRect().x * 100) / 100,
			spinner: spin && { w: Math.round(spin.getBoundingClientRect().width),
				animating: spin.getAnimations().length > 0 },
		};
	}).catch(() => null);
	const resting = await labelX();
	await page.locator(".auth-panel .btn").click().catch(() => {});
	await page.waitForTimeout(320);
	const busy = await labelX();
	check("the busy sign-in button shows a real spinner without moving its label",
		!!resting && !!busy && !resting.spinner && !!busy.spinner
		&& busy.spinner.w >= 8 && busy.spinner.animating && busy.x === resting.x,
		JSON.stringify({ resting, busy }));
	await page.unroute("**/auth/login");

	check("no page errors during auth", errors.length === 0, errors[0]?.slice(0, 160) || "");
	await ctx.close();
}

// ── Home screen: the two things about it that are MEASURED, not eyeballed ──
//
// `routeMounts`/`shellNav` prove the menu renders and its cards click through.
// Neither can see the two properties the landing page was actually shipping
// broken, because both are quantities rather than presence:
//
//  1. THE CONTENT COLUMN'S WIDTH. `.home` had `margin:0 auto` + `max-width` and
//     is a flex ITEM, and auto inline margins on a flex item cancel the default
//     `stretch` — so the box sized to fit-content (~516px) and the max-width
//     never applied at ANY viewport. The whole site rendered as a narrow ribbon
//     down the middle of a desktop for as long as that rule existed, and every
//     DOM-level check passed the entire time. A width is the only thing that
//     catches it, so this asserts the column really does use the screen.
//  2. THE ACCENT PALETTE. Each game's colour is its card title's ink, so it has
//     to clear AA on the card (the titles are ~1.2rem — under the large-text
//     exemption), and all game accents have to be tellable APART or the colour is not
//     doing the identifying job it exists for. Two of them were the same gold.
//     Both are properties of a hex literal in shell/HomeScreen.jsx, i.e. exactly
//     the kind of thing a new game copies from its neighbour and gets wrong; the
//     failure is a title that is merely hard to read, which nothing else fails on.
//
// Colour maths runs in the PAGE, off getComputedStyle, so it measures what the
// browser actually painted — including any later stylesheet that overrides an
// accent — rather than re-reading the source constants and agreeing with itself.
export async function homeScreen(log) {
	const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "screens-home", name: "Harness", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};

	await page.goto(`http://localhost:${PORT}/`, { waitUntil: "networkidle" });
	await page.waitForSelector(".home-game-card", { timeout: 25_000 }).catch(() => {});

	const m = await page.evaluate(() => {
		const cv = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
		const rgb = (s) => {
			cv.clearRect(0, 0, 1, 1); cv.fillStyle = "#000"; cv.fillStyle = s;
			cv.fillRect(0, 0, 1, 1);
			return [...cv.getImageData(0, 0, 1, 1).data].slice(0, 3);
		};
		const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
		const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
		const contrast = (a, b) => {
			const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
			return (x + 0.05) / (y + 0.05);
		};
		// Hue only needs to be good enough to catch "these two are the same
		// colour", so plain HSL hue beats pulling in a colour library.
		const hue = ([r, g, b]) => {
			const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
			if (!d) return null;                       // grey: no hue to compare
			let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
			return ((h * 60) % 360 + 360) % 360;
		};
		const cards = [...document.querySelectorAll(".home-game-card")];
		const names = cards.map((c) => {
			const t = c.querySelector(".home-game-name");
			// The card paints a gradient, so `backgroundColor` is transparent and
			// the ink actually sits on the page ground under it. Measure against
			// --surface, the lighter of the two stops, which is the harder case.
			const surface = rgb(getComputedStyle(document.documentElement).getPropertyValue("--surface") ||
				getComputedStyle(document.body).backgroundColor);
			const ink = rgb(getComputedStyle(t).color);
			return { text: t.textContent, id: c.dataset.game, ink, hue: hue(ink),
				contrast: +contrast(ink, surface).toFixed(2) };
		});
		const home = document.querySelector(".home").getBoundingClientRect();
		const grid = document.querySelector(".home-games").getBoundingClientRect();
		const extras = document.querySelector(".home-extras").getBoundingClientRect();
		const pillY = cards.slice(0, 3).map((c) =>
			Math.round(c.querySelector(".home-game-players").getBoundingClientRect().bottom));
		return {
			names, homeW: Math.round(home.width), innerW: window.innerWidth,
			docW: document.documentElement.scrollWidth,
			gridL: Math.round(grid.left), gridR: Math.round(grid.right),
			extrasL: Math.round(extras.left), extrasR: Math.round(extras.right),
			pillY, cards: cards.length,
		};
	});
	// Notes is every account's now; a guest sees the tile (the page asks them to
	// sign in), and the owner-only Site health tile is not on a guest's menu at all.
	const extraLabels = await page.locator(".home-extra-label").allTextContents();
	check("guests see the Notes tile and not Site health",
		extraLabels.includes("Notes") && !extraLabels.includes("Site health"), JSON.stringify(extraLabels));
	const wipIds = new Set(["ragtag", "blackcastle"]);
	check("WIP game cards stay hidden from guests",
		m.names.every((game) => !wipIds.has(game.id)), JSON.stringify(m.names.map((game) => game.id)));
	check("released Pinch and SecretNames cards are visible to guests",
		["secretnames", "pinch"].every((id) => m.names.some((game) => game.id === id)),
		JSON.stringify(m.names.map((game) => game.id)));

	check("the home column uses the screen, not fit-content", m.homeW >= m.innerW * 0.7,
		`.home is ${m.homeW}px inside a ${m.innerW}px viewport — if this collapsed to `
		+ `~516px, something reintroduced an auto inline margin on the flex item`);
	check("the home page does not scroll sideways", m.docW <= m.innerW, `${m.docW} > ${m.innerW}`);
	// Two blocks, one pair of edges: the catalogue and the side features had
	// private max-widths that agreed at neither end.
	check("the catalogue and the side features share both edges",
		m.gridL === m.extrasL && m.gridR === m.extrasR,
		`games ${m.gridL}..${m.gridR} vs extras ${m.extrasL}..${m.extrasR}`);
	// The pill is a sibling of the card head precisely so this holds.
	check("every player-count pill in a row sits on one baseline",
		new Set(m.pillY).size === 1, JSON.stringify(m.pillY));

	// THE EMBLEM PLATE MUST CARRY ITS ACCENT'S HUE. It is derived by mixing the
	// accent into the card ground, and mixing in sRGB let the ground's warm hue win
	// — hardest for the cool accents, where Where Wolf's plate came out
	// chromatically NEUTRAL and read as disabled beside six tinted siblings, and
	// Dontminion's cyan rendered green. A plate that has lost its hue is exactly as
	// broken as a title that has, and neither shows up in any DOM check.
	const plates = await page.evaluate(() => {
		const cv = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
		const rgb = (s) => {
			cv.clearRect(0, 0, 1, 1); cv.fillStyle = "#000"; cv.fillStyle = s;
			cv.fillRect(0, 0, 1, 1);
			return [...cv.getImageData(0, 0, 1, 1).data].slice(0, 3);
		};
		const hue = ([r, g, b]) => {
			const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
			if (!d) return null;
			let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
			return ((h * 60) % 360 + 360) % 360;
		};
		return [...document.querySelectorAll(".home-game-card")].map((c) => {
			const ink = rgb(getComputedStyle(c.querySelector(".home-game-name")).color);
			const fill = rgb(getComputedStyle(c.querySelector(".home-game-emblem")).backgroundColor);
			const [mx, mn] = [Math.max(...fill), Math.min(...fill)];
			return { text: c.querySelector(".home-game-name").textContent,
				accentHue: hue(ink), plateHue: hue(fill), plateChroma: +((mx - mn) / 255).toFixed(3) };
		});
	});
	const flat = plates.filter((p) => p.plateChroma < 0.045);
	check("every emblem plate is visibly tinted", flat.length === 0,
		flat.map((f) => `${f.text} chroma ${f.plateChroma}`).join(", "));
	const drift = plates.filter((p) => p.accentHue != null && p.plateHue != null
		&& Math.min(Math.abs(p.accentHue - p.plateHue), 360 - Math.abs(p.accentHue - p.plateHue)) > 22);
	check("...and holds its accent's hue", drift.length === 0,
		drift.map((d) => `${d.text} ${Math.round(d.accentHue)}->${Math.round(d.plateHue)}`).join(", "));

	// EVERY CARD IS THE SAME SIZE, AT EVERY TIER. There used to be a "banner": a card
	// alone on its row spanned the row, which made the final game a different shape
	// from the other six and cost three separate bugs on its own (the pill's alignment,
	// a chevron that leaked into the one-column tier, and a plate 15px below its
	// siblings'). The user's call, and the right one: identical cards, and a last
	// row that is simply not full. This is the check that keeps it that way.
	for (const w of [390, 834, 1180, 1600, 1920]) {
		await page.setViewportSize({ width: w, height: 1000 });
		await page.waitForTimeout(250);
		const cards = await page.evaluate(() => {
			const cs = [...document.querySelectorAll(".home-game-card")];
			const r = (e) => e.getBoundingClientRect();
			const at = (c, sel) => { const e = c.querySelector(sel); return e
				? [Math.round(r(e).left - r(c).left), Math.round(r(e).top - r(c).top)] : null; };
			return {
				w: cs.map((c) => Math.round(r(c).width)),
				h: cs.map((c) => Math.round(r(c).height)),
				plate: cs.map((c) => String(at(c, ".home-game-emblem"))),
				title: cs.map((c) => String(at(c, ".home-game-name"))),
				pill: cs.map((c) => String(at(c, ".home-game-players"))),
				chevron: cs.map((c) => +getComputedStyle(c.querySelector(".home-game-go")).opacity),
			};
		});
		const one = (k) => new Set(cards[k]).size === 1;
		check(`all game cards are identical at ${w}px`,
			["w", "h", "plate", "title", "pill", "chevron"].every(one),
			JSON.stringify(cards));
	}
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.waitForTimeout(200);

	// THE TITLES CLEAR AA, WITH A SELF-POLICING EXEMPTION LIST. A game's accent is its
	// own `--lby-accent` and is not adjusted to suit this check (see
	// shared/accents.js), so one title ships under the 4.5:1 floor by explicit
	// choice. An exemption that only ever whitelists is a hole, so this fails three
	// ways: an unlisted title under 4.5, a LISTED title that has since fallen under
	// 3.0 (the floor the spine and plate are held to), and a listed title that now
	// clears 4.5 — a STALE row, which must be deleted rather than left claiming an
	// exemption it no longer needs. Same shape as core/tests/test_no_conditional_skips.py.
	const exempt = ACCENT_AA_EXEMPT;   // shared/accents.js — one list, not two
	const dim = m.names.filter((n) => !exempt[n.id] && n.contrast < 4.5);
	check(`all ${m.names.length} game titles clear AA on the card`, dim.length === 0,
		dim.map((d) => `${d.text} ${d.contrast}:1`).join(", "));
	const exBad = m.names.filter((n) => exempt[n.id] && n.contrast < 3);
	check("...and the exempted title still clears the 3:1 floor", exBad.length === 0,
		exBad.map((d) => `${d.text} ${d.contrast}:1`).join(", "));
	const exStale = m.names.filter((n) => exempt[n.id] && n.contrast >= 4.5);
	check("...and no exemption is stale", exStale.length === 0,
		exStale.map((d) => `${d.text} now clears AA at ${d.contrast}:1 — drop its row`).join(", "));
	const exUnseen = Object.keys(exempt).filter((k) => !m.names.some((n) => n.id === k));
	check("...and every exemption names a real card", exUnseen.length === 0, exUnseen.join(", "));

	// THE CARD'S COLOUR IS THE GAME'S COLOUR — the check this whole section exists
	// for, and the one that was missing when it mattered. Each game sets a
	// `--lby-accent` driving its own lobby, and the home card is supposed to be the
	// same value; the two lived in different files agreeing only by habit, and the
	// moment a palette rule pushed on the catalogue they drifted — Castles of CRIMSON
	// shipped pink and Dontminion's gold shipped cyan, past every check here,
	// because nothing compared the two ends. This enters each game and compares its
	// RENDERED `--lby-accent` against the colour its home card actually paints, so it
	// holds for the two games that define theirs in CSS and cannot import the shared
	// module. Comparison is on painted sRGB, not on the token text, so a hex, a
	// resolved `var()` and an `rgb()` all compare equal.
	// The roster is LOBBY_PAGES (top of file), shared with the phone-column and
	// shared-chrome blocks. Spender is reached by clicking its home card here
	// rather than by URL, so this walk swaps in the shell's own marker.
	const ACCENT_PAGES = LOBBY_PAGES.map((g) => g.card != null
		? { ...g, path: "/", marker: ".browser" } : g);
	// Every game in the catalogue must be listed, or a new one joins unmeasured —
	// the roster is derived, not hand-kept.
	check("every game in the catalogue is colour-checked",
		LOBBY_PAGES_UNLISTED.length === 0, LOBBY_PAGES_UNLISTED.join(", "));
	const cardInk = Object.fromEntries(m.names.map((n) => [n.id, n.ink.join(",")]));
	const mismatched = [];
	// The guest view intentionally omits admin-only cards. Compare only the
	// cards that are actually painted here; the route checks below still mount
	// every game's lobby, including the two WIP routes.
	for (const g of ACCENT_PAGES.filter((entry) => cardInk[entry.id])) {
		const c = await browser.newContext();
		await c.addInitScript(() => localStorage.setItem("spender_user",
			JSON.stringify({ id: "accent-fidelity", name: "Harness", guest: true })));
		const pg = await c.newPage();
		await pg.goto(`http://localhost:${PORT}${g.path || "/"}`, { waitUntil: "load" });
		if (g.card != null) await pg.locator(".home-game-card").nth(g.card)
			.click({ timeout: 15_000 }).catch(() => {});
		const there = await pg.waitForSelector(g.marker, { timeout: 25_000 })
			.then(() => true).catch(() => false);
		const got = there ? await pg.evaluate((sel) => {
			const cv = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
			const raw = getComputedStyle(document.querySelector(sel))
				.getPropertyValue("--lby-accent").trim();
			cv.fillStyle = "#000"; cv.fillStyle = raw; cv.fillRect(0, 0, 1, 1);
			return { raw, rgb: [...cv.getImageData(0, 0, 1, 1).data].slice(0, 3).join(",") };
		}, g.marker) : null;
		await c.close();
		if (!there) { mismatched.push(`${g.id}: ${g.marker} never rendered`); continue; }
		if (!got.raw) { mismatched.push(`${g.id}: sets no --lby-accent`); continue; }
		if (got.rgb !== cardInk[g.id])
			mismatched.push(`${g.id}: card ${cardInk[g.id]} vs game ${got.rgb} (${got.raw})`);
	}
	check("every home card is its game's own colour", mismatched.length === 0,
		mismatched.join(" | "));

	// THE WIDTHS A LADDER BREAKS AT ARE THE ONES ON ITS BOUNDARIES, and a fixed set
	// of device viewports never visits them: this walks 559/560, 999/1000 and
	// 1499/1500 (each tier's last and first pixel) plus the extremes, and asserts
	// three things at every one — the page does not scroll sideways, no card escapes
	// the content column, and the six grid cards are all the SAME width. That last
	// one is what catches a `calc()` basis that stops dividing evenly, which is the
	// shape every bug in this grid has had.
	const boundaries = [280, 320, 559, 560, 640, 834, 999, 1000, 1100, 1280, 1499, 1500, 1920, 2560];
	const bad = [];
	for (const w of boundaries) {
		await page.setViewportSize({ width: w, height: 900 });
		await page.waitForTimeout(200);
		const m = await page.evaluate(() => {
			const cards = [...document.querySelectorAll(".home-game-card")];
			const box = document.querySelector(".home").getBoundingClientRect();
			// ALL GAME CARDS, not just the first row. The final card used to be a full-width banner
			// and had to be excluded here; every card is the same size now, so
			// including it is the stronger check and this line is the assertion.
			const widths = [...new Set(cards.map((c) => Math.round(c.getBoundingClientRect().width)))];
			const outside = cards.filter((c) => {
				const r = c.getBoundingClientRect();
				return r.left < box.left - 1 || r.right > box.right + 1;
			}).length;
			return { over: document.documentElement.scrollWidth > window.innerWidth, widths, outside };
		});
		if (m.over || m.outside || m.widths.length !== 1) bad.push(`${w}px ${JSON.stringify(m)}`);
	}
	check(`the home grid survives all ${boundaries.length} breakpoint boundaries`, bad.length === 0,
		bad.slice(0, 3).join(" | "));

	// ── SHELL WORDMARKS ─────────────────────────────────────────────────────
	// The sign-in screen carries the hero lockup. The menu intentionally differs: it puts a
	// compact wordmark in its identity rail, leaving the catalogue as the page's
	// title. Test both contracts rather than letting an old "all three match" rule
	// undo the menu composition.
	const lockup = async (page) => page.evaluate(() => {
		const el = document.querySelector(".auth-logo");
		const cs = getComputedStyle(el), r = el.getBoundingClientRect();
		const rule = document.querySelector(".home-rule");
		return { top: Math.round(r.top + window.scrollY),
			px: cs.fontSize, track: cs.letterSpacing,
			ruleW: rule ? Math.round(rule.getBoundingClientRect().width) : null,
			gap: rule ? Math.round(rule.getBoundingClientRect().top - r.bottom) : null };
	});
	// Two viewports are deliberate: a responsive contract tested at only one branch is
	// no contract at all.
	for (const vp of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }]) {
	await page.setViewportSize(vp);
	await page.waitForTimeout(250);
	const menu = await page.evaluate(() => {
		const header = document.querySelector(".home-header");
		const logo = document.querySelector(".home-corner-logo");
		const user = document.querySelector(".browser-user");
		const rule = document.querySelector(".home-rule");
		if (!header || !logo || !user) return null;
		const h = header.getBoundingClientRect(), l = logo.getBoundingClientRect(), u = user.getBoundingClientRect();
		return { left: Math.round(l.left - h.left), top: Math.round(l.top - h.top),
			bottom: Math.round(h.bottom - l.bottom), beforeUser: l.right < u.left, rule: !!rule,
			fontSize: parseFloat(getComputedStyle(logo).fontSize) };
	});
	check(`the menu keeps a compact wordmark in its identity rail at ${vp.width}x${vp.height}`,
		menu && Math.abs(menu.left) <= 1 && menu.top >= -1 && menu.bottom >= -1
			&& menu.beforeUser && !menu.rule && menu.fontSize < 28,
		JSON.stringify(menu));
	// This used to compare the auth screen's hero lockup against the LOADING
	// screen's (reached by stalling /games past the shell's 250ms fast path), so the
	// wordmark could not shift while the backend woke. There is no loading screen
	// since the boot stopped waiting for the server (2026-11-12): the auth screen is
	// the one hero lockup left, and the stall would now only wait out its timeout
	// and measure the auth screen twice — passing over nothing.
	{
		const c = await browser.newContext({ viewport: vp });
		const pg = await c.newPage();
		await pg.goto(`http://localhost:${PORT}/login`, { waitUntil: "load" });
		await pg.waitForSelector(".auth-logo", { timeout: 25_000 }).catch(() => {});
		await pg.waitForTimeout(400);
		const mark = await lockup(pg).catch(() => null);
		await c.close();
		check(`the sign-in screen carries the hero wordmark lockup at ${vp.width}x${vp.height}`,
			mark && parseFloat(mark.px) >= 28 && mark.ruleW > 0, JSON.stringify(mark));
	}
	}
	// Admins retain the remaining WIP cards so they can exercise unreleased
	// games from the same catalogue. Seed a separate context so the shell hydrates
	// the administrator identity on its first render, just like a fresh login.
	const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
	await adminCtx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "screens-home-admin", name: "Admin", guest: true, is_admin: true })));
	const adminPage = await adminCtx.newPage();
	await adminPage.goto(`http://localhost:${PORT}/`, { waitUntil: "networkidle" });
	await adminPage.waitForSelector(".home-game-card", { timeout: 25_000 }).catch(() => {});
	const adminWip = await adminPage.evaluate(() => ["ragtag", "blackcastle"]
		.every((id) => !!document.querySelector(`.home-game-card[data-game="${id}"]`)));
	await adminCtx.close();
	check("admins can see the WIP game cards", adminWip);

	check("no page errors on the home menu", errors.length === 0, errors[0]?.slice(0, 160) || "");
	await ctx.close();
}

export async function profilePage(log) {
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};
	const user = { id: "screens-profile", name: "Proff", session_token: "profile-token" };
	const now = Math.floor(Date.now() / 1000);
	const p = (id, name, outcome, extra = {}) => ({ id, name, outcome, score: null, bot: false, detail: null, you: id === user.id, ...extra });
	const history = [
		{ game: "spender", id: "S1", finished_at: now - 60, outcome: "loss", score: 12, vs_bot: true, ai_tier: "N", mode: null, detail: null,
			players: [p(user.id, "Proff", "loss", { score: 12 }), p("ai", "AI (N)", "win", { bot: true, score: 18 })] },
		{ game: "dontminion", id: "D1", finished_at: now - 3600, outcome: "win", score: 30, vs_bot: true, ai_tier: "bmplus", mode: null, detail: null,
			players: [p(user.id, "Proff", "win", { score: 30 }), p("bot1", "Bot 1", "loss", { bot: true, score: 22 })] },
		{ game: "orbit", id: "O1", finished_at: now - 7200, outcome: "draw", score: null, vs_bot: false, ai_tier: null, mode: null, detail: null,
			players: [p(user.id, "Proff", "draw"), p("h2", "Marguerite", "draw")] },
		{ game: "secretnames", id: "N1", finished_at: now - 9000, outcome: "win", score: 15, vs_bot: false, ai_tier: null, mode: null, detail: null,
			players: [p(user.id, "Proff", "win", { score: 15 }), p("h2", "Marguerite", "win", { score: 15 })] },
		{ game: "orbit", id: "O2", finished_at: now - 90000, outcome: "win", score: null, vs_bot: true, ai_tier: "expert", mode: null, detail: null,
			players: [p(user.id, "Proff", "win"), p("bot", "Bot", "loss", { bot: true })] },
	];
	const json = (data, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(data) });
	const onApi = (test) => (u) => u.port === String(API_PORT) && test(u.pathname);
	const open = async (viewport, { status = 200 } = {}) => {
		const ctx = await browser.newContext({ viewport });
		await ctx.addInitScript((u) => localStorage.setItem("spender_user", JSON.stringify(u)), user);
		const page = await ctx.newPage();
		const errors = [];
		page.on("pageerror", (e) => errors.push(String(e)));
		await page.route(onApi((x) => x === "/auth/session"),
			(r) => r.fulfill(json({ ok: true, user: { id: user.id, name: user.name, is_admin: false } })));
		await page.route(onApi((x) => x === "/profile"), (r) => r.fulfill(status === 200
			? json({ ok: true, user: { id: user.id, name: user.name }, history, truncated: false })
			: json({ detail: "Sign in to see your profile." }, status)));
		await page.goto(`http://localhost:${PORT}/`, { waitUntil: "networkidle" });
		return { ctx, page, errors };
	};

	{
		const { ctx, page, errors } = await open({ width: 1280, height: 860 });
		const link = await page.waitForSelector(".home-ident-link", { timeout: 25_000 }).catch(() => null);
		check("a registered name on the menu is a link", !!link);
		await link?.click();
		await page.waitForSelector(".pf-game", { timeout: 25_000 }).catch(() => {});
		check("the name opens /profile", new URL(page.url()).pathname === "/profile", page.url());
		const tiles = await page.$$eval(".pf-tile-v", (els) => els.map((e) => e.textContent.trim()));
		check("the summary counts every row", tiles[0] === String(history.length), JSON.stringify(tiles));
		const gamesShown = await page.$$eval(".pf-game-name", (els) => els.map((e) => e.textContent.trim()));
		check("one record per game, most played first", gamesShown.length === 4 && gamesShown[0] === "Orbit", JSON.stringify(gamesShown));
		const text = await page.locator(".pf-app").innerText();
		check("a Spender variant code is named by its tier", /vs Expert AI/.test(text) && !/AI \(N\)/.test(text));
		check("a Dontminion bot is named, not title-cased", text.includes("Money+ AI") && !text.includes("Bmplus"));
		check("a co-op game reads 'with', and a draw is a Draw", text.includes("with Marguerite") && text.includes("Draw"));
		await page.selectOption(".pf-filter select >> nth=0", "orbit");
		const rows = await page.locator(".pf-row").count();
		check("the game filter narrows the history", rows === 2, `rows ${rows}`);
		await page.click(".lby-back");
		await page.waitForSelector(".home-game-card", { timeout: 10_000 }).catch(() => {});
		check("Back returns to the menu", new URL(page.url()).pathname === "/", page.url());
		await page.click('.home-game-card[data-game="orbit"]');
		const lobbyLink = await page.waitForSelector(".lby-ident-link", { timeout: 25_000 }).catch(() => null);
		check("a registered name in a lobby's top bar is a link", !!lobbyLink);
		await lobbyLink?.click();
		await page.waitForSelector(".pf-game", { timeout: 25_000 }).catch(() => {});
		check("the lobby name opens /profile", new URL(page.url()).pathname === "/profile", page.url());
		await page.click(".lby-back");
		await page.waitForSelector(".lby-hero-name", { timeout: 10_000 }).catch(() => {});
		check("Back returns to the lobby it came from", new URL(page.url()).pathname === "/orbit", page.url());
		check("no page errors on the profile", errors.length === 0, errors[0]?.slice(0, 180) || "");
		await ctx.close();
	}
	{
		const { ctx, page } = await open({ width: 390, height: 844 });
		await page.goto(`http://localhost:${PORT}/profile`, { waitUntil: "networkidle" });
		await page.waitForSelector(".pf-filter select", { timeout: 25_000 }).catch(() => {});
		const sizes = await page.$$eval(".pf-filter select", (els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize)));
		check("phone: all three filters rendered, each >= 16px (the iOS zoom floor)",
			sizes.length === 3 && sizes.every((s) => s >= 16), JSON.stringify(sizes));
		const spill = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
		check("phone: the profile does not scroll sideways", spill <= 0, `${spill}px`);
		await ctx.close();
	}
	{
		const { ctx, page } = await open({ width: 1280, height: 860 }, { status: 401 });
		await page.goto(`http://localhost:${PORT}/profile`, { waitUntil: "networkidle" });
		// A 401 from /profile is handed to the shell (SESSION_EXPIRED), the same path
		// the lobbies' history fetch takes: the dead login gives way to a guest and
		// the sign-in screen says why, and signing in returns to /profile.
		const said = await page.locator(".auth-notice").innerText({ timeout: 25_000 }).catch(() => "");
		check("an expired session hands off to sign-in and says why", /session expired/i.test(said), said);
		const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("spender_user") || "null"));
		check("the dead login is cleared, leaving a guest",
			stored?.guest === true && !stored?.session_token && stored?.id !== user.id, JSON.stringify(stored).slice(0, 120));
		await ctx.close();
	}
	{
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
		await ctx.addInitScript(() => localStorage.setItem("spender_user",
			JSON.stringify({ id: "screens-profile-guest", name: "Visitor", guest: true })));
		const page = await ctx.newPage();
		await page.goto(`http://localhost:${PORT}/`, { waitUntil: "networkidle" });
		await page.waitForSelector(".home-game-card", { timeout: 25_000 }).catch(() => {});
		const guestLinks = await page.locator(".home-ident-link").count();
		const named = await page.locator(".browser-username").count();
		check("a guest's name is not a link (guests have no profile)", named === 1 && guestLinks === 0,
			`names ${named}, links ${guestLinks}`);
		await page.goto(`http://localhost:${PORT}/profile`, { waitUntil: "networkidle" });
		await page.locator(".pf-link", { hasText: "Log in" }).click({ timeout: 25_000 }).catch(() => {});
		check("a guest who opens /profile is offered Log in, which opens sign-in",
			await page.waitForSelector(".auth-screen", { timeout: 10_000 }).then(() => true, () => false)
			&& new URL(page.url()).pathname === "/login", page.url());
		await ctx.close();
	}
}

// ── a crash inside ONE lazy screen (shared/CrashScreen.jsx + crashReport.js) ──
// BGG Filter's chunk is rewritten on the wire so its default export throws on
// render — the real lazy-load path, the real ScreenBoundary, no test hook in the
// product beyond the flag that lets a LOCAL ("dev") build send its report. Asserts
// the three things the boundary is for: the player gets the site's own crash
// screen instead of a stack trace, "Back to menu" works without a reload (the
// shell survived — the root boundary would have taken it down), and the backend
// accepted the report. Then Reload, with the chunk left alone, recovers the page.
export async function crashScreen(log) {
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(`crash screen: ${name}`); log(`  FAIL ${name}  ${detail}`); }
	};
	const ctx = await browser.newContext();
	await ctx.addInitScript(() => {
		localStorage.setItem("spender_user", JSON.stringify({ id: "crash-harness", name: "Crash", guest: true }));
		window.__FG_CRASH_REPORTS__ = true;
	});
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	// The route stays installed for the whole block and is switched off by a flag:
	// unrouting re-enables the HTTP cache, and Reload would then be served the
	// rewritten copy it cached.
	let injected = 0, crashing = true;
	const rewrite = async (route) => {
		if (!crashing) return route.continue();
		const res = await route.fetch();
		const body = await res.text();
		const re = /export\s*\{\s*([\w$]+)\s+as\s+default\s*\}/;
		if (re.test(body)) injected++;
		await route.fulfill({ response: res, body: body.replace(re,
			'const __screensCrash=()=>{throw new TypeError("screens: injected crash in BggFilter")};export{__screensCrash as default}') });
	};
	await page.route("**/assets/BggFilter-*.js", rewrite);
	const reports = [];
	page.on("request", (req) => {
		if (req.method() === "POST" && req.url().endsWith("/ops/client-error")) reports.push(req);
	});

	await page.goto(`http://localhost:${PORT}/bggfilter`, { waitUntil: "networkidle" });
	await page.waitForSelector(".crash", { timeout: 25_000 }).catch(() => {});
	check("the chunk was rewritten to throw (the harness reached the lazy screen)", injected >= 1, String(injected));
	const screen = await page.evaluate(() => {
		const c = document.querySelector(".crash");
		const d = c?.querySelector(".crash-detail");
		// checkVisibility, not a box: a closed <details> keeps its content laid out
		// under content-visibility:hidden, so it still measures a height.
		const vis = (el) => !!el && el.checkVisibility();
		return {
			count: document.querySelectorAll(".crash").length,
			title: c?.querySelector(".crash-title")?.textContent || "",
			titleFont: c ? getComputedStyle(c.querySelector(".crash-title")).fontFamily : "",
			buttons: [...(c?.querySelectorAll(".crash-acts button") || [])].map((b) => b.textContent.trim()),
			detailClosed: !!d && !d.open, preVisible: vis(d?.querySelector("pre")),
			detailText: d?.querySelector("pre")?.textContent || "",
			role: c?.getAttribute("role"), wide: document.documentElement.scrollWidth - innerWidth,
		};
	});
	check("the crash screen renders in the site's type, with Reload and Back to menu",
		screen.count === 1 && screen.title === "Something went wrong" && /Cinzel/.test(screen.titleFont)
		&& JSON.stringify(screen.buttons) === JSON.stringify(["Reload", "Back to menu"]) && screen.role === "alert",
		JSON.stringify(screen));
	check("the technical detail is folded behind a disclosure, and names the error",
		screen.detailClosed && !screen.preVisible && /injected crash in BggFilter/.test(screen.detailText),
		JSON.stringify({ closed: screen.detailClosed, pre: screen.preVisible, text: screen.detailText.slice(0, 120) }));
	check("the crash screen does not scroll sideways", screen.wide <= 0, String(screen.wide));

	// The report: one POST, the backend's 200, and what it carried.
	const deadline = Date.now() + 10_000;
	while (!reports.length && Date.now() < deadline) await sleep(100);
	const res = reports[0] ? await reports[0].response().catch(() => null) : null;
	const body = reports[0] ? JSON.parse(reports[0].postData() || "{}") : {};
	const answer = res ? await res.json().catch(() => null) : null;
	check("the report reached the backend and raised an alert",
		res?.status() === 200 && answer?.ok === true && answer?.queued === true,
		JSON.stringify({ status: res?.status(), answer }));
	// The build id is whatever the bundle under test was stamped with: "dev" locally,
	// the commit in CI (vite.config.js, GITHUB_SHA). Read it from that build's own
	// version.json rather than assuming either.
	let builtId = null;
	try { builtId = JSON.parse(readFileSync(path.join(webappDir, "dist", "version.json"), "utf8")).build; } catch { /* */ }
	check("it carried the build, the route, the source and the message",
		typeof builtId === "string" && builtId.length > 0 && body.build === builtId && body.route === "/bggfilter" && body.source === "boundary"
		&& /^TypeError: screens: injected crash in BggFilter/.test(body.message || "") && typeof body.stack === "string",
		JSON.stringify({ builtId, ...body }).slice(0, 300));
	await sleep(400);
	check("one throw is one report", reports.length === 1, String(reports.length));

	// Back to menu: the SHELL is still mounted, so it navigates without a reload.
	await page.evaluate(() => { window.__crashMarker = 1; });
	await page.locator(".crash-home").click({ timeout: 5_000 }).catch(() => {});
	await page.waitForSelector(".home", { timeout: 10_000 }).catch(() => {});
	const home = await page.evaluate(() => ({
		path: location.pathname, home: !!document.querySelector(".home"),
		crash: document.querySelectorAll(".crash").length, marker: window.__crashMarker,
	}));
	check("Back to menu returns to the menu without reloading the page",
		home.path === "/" && home.home && home.crash === 0 && home.marker === 1, JSON.stringify(home));

	// Reload recovers once the bug is gone (here: the chunk is served as built).
	await page.goto(`http://localhost:${PORT}/bggfilter`, { waitUntil: "networkidle" });
	await page.waitForSelector(".crash", { timeout: 25_000 }).catch(() => {});
	crashing = false;
	await page.locator(".crash-reload").click({ timeout: 5_000 }).catch(() => {});
	const recovered = await page.waitForSelector(".bgf", { timeout: 25_000 }).then(() => true).catch(() => false);
	check("Reload brings the screen back", recovered && await page.locator(".crash").count() === 0);
	check("no page errors", errors.length === 0, errors.join(" | ").slice(0, 200));
	await ctx.close();
}

export async function updateNudgeLayout(log) {
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(`update nudge: ${name}`); log(`  FAIL ${name}  ${detail}`); }
	};
	const src = readFileSync(path.join(webappDir, "..", "shared", "update-nudge.js"), "utf8")
		+ ";window.__showNudge = showBanner;";
	for (const width of [320, 390, 1280]) {
		const page = await browser.newPage({ viewport: { width, height: 800 } });
		await page.setContent("<!doctype html><meta name=viewport content='width=device-width'><body style='margin:0'></body>");
		await page.addScriptTag({ type: "module", content: src });
		await page.evaluate(() => window.__showNudge());
		const g = await page.evaluate(() => {
			const bar = document.getElementById("fg-update-nudge");
			const b = bar.getBoundingClientRect(), m = bar.querySelector("span").getBoundingClientRect();
			const line = parseFloat(getComputedStyle(bar).lineHeight) || 18;
			return { left: b.left, right: innerWidth - b.right, width: b.width, usable: innerWidth - 24,
				lines: Math.round(m.height / line), buttons: bar.querySelectorAll("button").length };
		});
		check(`at ${width}px the banner wraps only when it fills the width, and is centred`,
			g.buttons === 2 && g.left >= 11.5 && g.right >= 11.5 && Math.abs(g.left - g.right) <= 1
			&& (g.lines === 1 || g.width >= g.usable - 1), JSON.stringify(g));
		await page.close();
	}
}

// THE FIRST SCREEN DOES NOT WAIT FOR THE SERVER. The shell used to ping the
// backend before it routed, so a cold Render instance meant ~25s of "Waking the
// server…" in front of a menu that needs no server. It lands from local state now
// (the boot effect in shell/Shell.jsx, shared/backend.js), and this drives the whole
// arrangement against a real backend with the API origin switched off and back on:
// Home paints with no server, a lobby paints its own frame with no site-wide
// banner over it, and when the server answers the lobby fills in without a
// refresh. Plus the stale-session rule: Home first, then a
// definite ok:false sends the player to sign-in and says why.
export async function bootWithoutServer(log) {
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(`boot without server: ${name}`); log(`  FAIL ${name}  ${detail}`); }
	};
	const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "boot-harness", name: "Booter", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const api = `http://localhost:${API_PORT}/**`;
	let blocked = true, probes = 0;
	await page.route(api, (r) => {
		if (new URL(r.request().url()).pathname === "/health") probes++;
		return blocked ? r.abort() : r.fallback();
	});
	const t0 = Date.now();
	await page.goto(`http://localhost:${PORT}/`, { waitUntil: "commit" });
	const home = await page.waitForSelector(".home-game-card", { timeout: 10_000 }).then(() => true, () => false);
	const homeMs = Date.now() - t0;
	check("with the API unreachable, a stored identity lands on Home", home, `after ${homeMs}ms`);
	check("...in well under the old cold-start wait", home && homeMs < 5000, `${homeMs}ms`);
	await sleep(2000);   // long enough for the probe's backoff to retry
	check("the /health probe keeps retrying while the server is away", probes >= 2, `${probes} probes`);

	// Into a lobby while the server is still away. Orbit's cache is empty in a
	// fresh context, so what paints is the lobby's own frame.
	await page.locator('.home-game-card[data-game="orbit"]').click();
	const lobby = await page.waitForSelector(".orbit .lby-cols", { timeout: 15_000 }).then(() => true, () => false);
	check("a lobby opens while the server is away", lobby);
	await sleep(2000);
	check("...with no site-wide waking banner over it (the lobby's own state says it)",
		await page.locator("#fg-waking").count() === 0);

	// The server answers. A stubbed open table proves the list was fetched AGAIN
	// (the one made during the outage was refused), not merely painted from cache.
	await page.route(`http://localhost:${API_PORT}/orbit/games`, (r) => r.fulfill({
		status: 200, contentType: "application/json",
		body: JSON.stringify({ ok: true, games: [{ id: "WAKE01", host_id: "someone", player_ids: ["someone"],
			max_players: 2, host_name: "Early Bird", created_at: Math.floor(Date.now() / 1000) - 30 }] }),
	}));
	blocked = false;
	const filled = await page.waitForSelector('.orbit .lby-col-open .lby-card:has-text("WAKE01")',
		{ timeout: 30_000 }).then(() => true, () => false);
	check("...and the lobby fills in without a refresh", filled);

	check("no page errors while the server was away", errors.length === 0, errors[0]?.slice(0, 200) || "");
	await ctx.close();

	// A stored login whose session is dead: Home first (no wait), then sign-in,
	// saying why, with the login cleared. A transport error must NOT do this.
	const sctx = await browser.newContext();
	await sctx.addInitScript(() => {
		if (!sessionStorage.getItem("seeded")) {
			sessionStorage.setItem("seeded", "1");
			localStorage.setItem("spender_user", JSON.stringify({ id: "boot-stale", name: "Stale", session_token: "dead" }));
		}
	});
	const sp = await sctx.newPage();
	let session = "transport";
	await sp.route(`http://localhost:${API_PORT}/auth/session`, (r) => session === "transport"
		? r.abort() : r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: false }) }));
	await sp.goto(`http://localhost:${PORT}/`, { waitUntil: "commit" });
	await sp.waitForSelector(".home-game-card", { timeout: 10_000 }).catch(() => {});
	await sleep(1500);
	check("a session check that cannot reach the server keeps the player signed in",
		await sp.locator(".home-game-card").count() > 0
		&& await sp.evaluate(() => !!localStorage.getItem("spender_user")));
	session = "dead";
	await sp.reload({ waitUntil: "commit" });
	const toAuth = await sp.waitForSelector(".auth-card", { timeout: 15_000 }).then(() => true, () => false);
	check("a definitely dead session lands on sign-in and clears the login, leaving a guest",
		toAuth && await sp.evaluate(() => {
			const u = JSON.parse(localStorage.getItem("spender_user") || "null");
			return u?.guest === true && !u.session_token && u.id !== "boot-stale";
		}));
	check("...and says why", /signed out/i.test(await sp.locator(".auth-notice").textContent().catch(() => "")),
		await sp.locator(".auth-notice").textContent().catch(() => "(no notice)"));
	await sctx.close();
}
