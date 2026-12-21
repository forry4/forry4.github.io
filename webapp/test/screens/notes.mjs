import path from "node:path";
import { PORT, API_PORT, resultsDir, sleep, browser, shell } from "./harness.mjs";

// ── Notes (owner-only notebook) ───────────────────────────────────────────
// /notes is private to SITE_OWNER on every route, and this harness's backend has
// no owner — so the API is STUBBED in the page (the historyRecovery pattern) and
// the identity is a seeded admin. What this proves is the FRONTEND half end to
// end: the admin-only home tile, the lazy page + lazy editor chunks, a pasted
// screenshot going through compress -> upload -> an image node that persists by
// id, autosave, and the phone drill-down. The server half is notes/tests/.
// It also holds the 16px floor for every place you can type in Notes, which
// formControlZoom cannot reach (it has no owner identity).
export async function notesEditor(log) {
	const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
	const user = { id: "screens-notes-owner", name: "Owner", is_admin: true, session_token: "notes-owner" };
	await ctx.addInitScript((u) => localStorage.setItem("spender_user", JSON.stringify(u)), user);
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};
	const assets = [];
	page.on("request", (r) => { if (r.url().includes("/assets/")) assets.push(r.url().split("/").pop()); });

	// ── the stub backend: just enough of notes/api.py to round-trip ──
	const db = { folders: [], notes: new Map(), images: new Map(), saves: [] };
	let seq = 0;
	const newId = () => `stub${String(++seq).padStart(12, "0")}`;
	const meta = (n) => ({ id: n.id, folder_id: n.folder_id, title: n.title, pinned: n.pinned,
		created_at: n.created_at, updated_at: n.updated_at, deleted_at: n.deleted_at });
	const json = (data, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(data) });
	const onApi = (test) => (u) => u.port === String(API_PORT) && test(u.pathname);
	await page.route(onApi((p) => p === "/auth/session"),
		(r) => r.fulfill(json({ ok: true, user: { id: user.id, name: user.name, is_admin: true } })));
	await page.route(onApi((p) => p.startsWith("/notes/")), async (r) => {
		const { pathname } = new URL(r.request().url());
		const method = r.request().method();
		const body = r.request().postData() ? JSON.parse(r.request().postData()) : null;
		const now = Math.floor(Date.now() / 1000);
		if (pathname === "/notes/tree") return r.fulfill(json({ ok: true, folders: db.folders, notes: [...db.notes.values()].map(meta) }));
		if (pathname === "/notes/search") {
			const q = new URL(r.request().url()).searchParams.get("q").toLowerCase();
			const hits = [...db.notes.values()].filter((n) => (n.title + JSON.stringify(n.doc || {})).toLowerCase().includes(q))
				.map((n) => ({ ...meta(n), title_match: n.title.toLowerCase().includes(q), count: 1,
					snippets: [{ text: `…${q}…`, start: 1, length: q.length }] }));
			return r.fulfill(json({ ok: true, results: hits }));
		}
		if (pathname === "/notes/folder" && method === "POST") {
			const f = { id: newId(), parent_id: body.parent_id ?? null, name: body.name || "New folder" };
			db.folders.push(f);
			return r.fulfill(json({ ok: true, folder: f }));
		}
		if (pathname.startsWith("/notes/folder/") && method === "DELETE") {   // api.py delete_folder
			const gone = new Set([pathname.split("/")[3]]);
			for (let grew = true; grew;) {
				grew = false;
				for (const f of db.folders) if (gone.has(f.parent_id) && !gone.has(f.id)) { gone.add(f.id); grew = true; }
			}
			let trashed = 0;
			for (const n of db.notes.values()) if (gone.has(n.folder_id) && n.deleted_at == null) { n.deleted_at = now; trashed++; }
			db.folders = db.folders.filter((f) => !gone.has(f.id));
			return r.fulfill(json({ ok: true, trashed }));
		}
		if (pathname.startsWith("/notes/folder/") && method === "POST") {
			const f = db.folders.find((x) => x.id === pathname.split("/")[3]);
			Object.assign(f, body);
			return r.fulfill(json({ ok: true, folder: f }));
		}
		if (pathname === "/notes/note" && method === "POST") {
			const n = { id: newId(), folder_id: body.folder_id ?? null, title: body.title || "", doc: null, rev: 0,
				pinned: false, created_at: now, updated_at: now, deleted_at: null };
			db.notes.set(n.id, n);
			return r.fulfill(json({ ok: true, note: n }));
		}
		const nm = pathname.match(/^\/notes\/note\/([a-z0-9]+)$/);
		if (nm && method === "GET") return r.fulfill(json({ ok: true, note: db.notes.get(nm[1]) }));
		if (nm && method === "PUT") {
			if (db.putDelay) await sleep(db.putDelay);
			const n = db.notes.get(nm[1]);
			if (n.deleted_at != null) return r.fulfill(json({ detail: "no such note" }, 404));
			if (body.base_rev !== n.rev) return r.fulfill(json({ ok: false, conflict: true, note: n }, 409));
			Object.assign(n, { title: body.title, doc: body.doc, rev: n.rev + 1, updated_at: now });
			db.saves.push(body);
			return r.fulfill(json({ ok: true, note: n }));
		}
		const mm = pathname.match(/^\/notes\/note\/([a-z0-9]+)\/meta$/);
		if (mm && method === "POST") {   // notes/api.py update_note_meta: no rev bump
			const n = db.notes.get(mm[1]);
			if ("folder_id" in body) n.folder_id = body.folder_id;
			if ("pinned" in body) n.pinned = !!body.pinned;
			if ("trashed" in body) n.deleted_at = body.trashed ? now : null;
			return r.fulfill(json({ ok: true, note: n }));
		}
		if (pathname === "/notes/image" && method === "POST") {
			const id = newId();
			db.images.set(id, body);
			return r.fulfill(json({ ok: true, image: { id, width: body.width, height: body.height } }));
		}
		const im = pathname.match(/^\/notes\/image\/([a-z0-9]+)$/);
		if (im && db.images.has(im[1])) {
			const img = db.images.get(im[1]);
			return r.fulfill({ status: 200, contentType: img.mime, body: Buffer.from(img.data, "base64") });
		}
		return r.fulfill(json({ detail: `stub has no ${method} ${pathname}` }, 404));
	});

	const has = (sel, ms = 20_000) => page.waitForSelector(sel, { timeout: ms }).then(() => true, () => false);

	// The owner's Site health panel (core/monitor.py), stubbed: two unread alerts.
	const healthAlerts = [
		{ id: 2, created_at: 1758600000, kind: "lobby-flood", severity: "warn", message: "1.2.3.4 tried to create more than 40 tables in an hour.", folded: 3, acked: false },
		{ id: 1, created_at: 1758590000, kind: "storage", severity: "critical", message: "Database is 4,700 MB of the 5,120 MB budget (92%).", folded: 0, acked: false },
	];
	let acked = false;
	await page.route(onApi((p) => p.startsWith("/admin/")), (r) => {
		const { pathname } = new URL(r.request().url());
		const unacked = acked ? 0 : healthAlerts.length;
		if (pathname === "/admin/alerts") return r.fulfill(json({ ok: true, unacked, channels: [] }));
		if (pathname === "/admin/alerts/ack") { acked = true; return r.fulfill(json({ ok: true })); }
		if (pathname === "/admin/health") return r.fulfill(json({ ok: true, channels: [], unacked,
			alerts: healthAlerts.map((a) => ({ ...a, acked })),
			snapshot: { db_backend: "turso", db_bytes: 4.7e9, storage_budget_bytes: 5120 * 1024 * 1024,
				storage_fraction: 0.875, users: 12, open_lobbies: 3, notes_users: 2, notes_bytes: 1.2e6,
				rooms_in_memory: 4, rss_mb: 210, memory_warn_mb: 420 },
			accounts: [{ name: "Owner", last_login: Math.floor(Date.now() / 1000) - 7200,
				last_seen: Math.floor(Date.now() / 1000) - 60, games: 7, by_game: { orbit: 5, pinch: 2 } },
				{ name: "Newcomer", last_login: null, last_seen: null, games: 0, by_game: {} }] }));
		return r.fulfill(json({ detail: "stub" }, 404));
	});

	// Entry is the Extras tile, not a deep link: the tile's wiring (the HomeScreen
	// prop + the shell's nav) is exactly what a URL visit would skip.
	await page.goto(`http://localhost:${PORT}/`, { waitUntil: "networkidle" });
	await has(".home-extra");
	const healthTile = page.locator(".home-extra", { hasText: "Site health" });
	check("the owner sees Site health with the unread count",
		await healthTile.count() === 1 && await has(".home-extra-badge", 5000)
		&& (await page.locator(".home-extra-badge").textContent()) === "2");
	await healthTile.click().catch(() => {});
	check("Site health opens and lists every alert", await has(".rl-panel .sh-alert", 5000)
		&& await page.locator(".sh-alert").count() === healthAlerts.length
		&& await page.locator(".sh-alert.sh-new").count() === healthAlerts.length);
	check("with no push channel set, the panel says so", await page.locator(".rl-panel .rl-tip").count() === 1);
	const accts = await page.$$eval(".sh-acct summary", (els) => els.map((e) => e.textContent));
	check("Site health lists every account by name", accts.length === 2
		&& accts[0].startsWith("Owner") && accts[0].includes("7 games") && accts[1].startsWith("Newcomer"),
		JSON.stringify(accts));
	await page.locator(".sh-acct summary").first().click().catch(() => {});
	const detail = await page.locator(".sh-acct details[open] .sh-acct-more").innerText({ timeout: 3000 }).catch(() => "");
	check("an account opens to its sign-in times and games per game",
		/Last sign-in/.test(detail) && /Orbit 5/.test(detail) && /Pinch 2/.test(detail), JSON.stringify(detail));
	await page.locator(".sh-acts .btn", { hasText: "Mark all read" }).click().catch(() => {});
	check("Mark all read clears the badge and the new markers",
		await page.waitForFunction(() => !document.querySelector(".home-extra-badge")
			&& !document.querySelector(".sh-alert.sh-new"), null, { timeout: 5000 }).then(() => true, () => false));
	await page.keyboard.press("Escape");
	check("Escape closes the panel", await page.waitForSelector(".rl-panel", { state: "detached", timeout: 3000 })
		.then(() => true, () => false));

	const tile = page.locator(".home-extra", { hasText: "Notes" });
	check("an admin sees the Notes tile in Extras", await tile.count() === 1);
	await tile.click().catch(() => {});
	check("the tile opens /notes", await has(".nt-side-acts") && new URL(page.url()).pathname === "/notes", page.url());

	// a folder, renamed inline
	await page.locator(".nt-side-acts .btn", { hasText: "Folder" }).click().catch(() => {});
	const renameOk = await has(".nt-rename", 5000);
	const renameFont = renameOk
		? await page.locator(".nt-rename").evaluate((el) => parseFloat(getComputedStyle(el).fontSize)) : 0;
	if (renameOk) {
		await page.locator(".nt-rename").fill("Blue Prince");
		await page.locator(".nt-rename").press("Enter");
	}
	check("a new folder is renamed inline", await has(".nt-folder-row .nt-row-title:text('Blue Prince')", 5000));

	// a note in it
	await page.locator(".nt-side-acts .btn", { hasText: "Note" }).click().catch(() => {});
	const editorUp = await has(".nt-prose");
	check("a new note opens the editor (its own lazy chunk)", editorUp && assets.some((a) => a.startsWith("NoteEditor-")),
		`editor=${editorUp} chunks=${assets.filter((a) => /^Note/.test(a)).join(",")}`);
	if (editorUp) {
		await page.locator(".nt-title").fill("Parlor");
		await page.locator(".nt-title").press("Enter");
		await page.keyboard.type("Three boxes, one true statement.");
		// Tab must indent INSIDE the note — left to the browser it moves focus out.
		await page.keyboard.press("Tab");
		const tab = await page.evaluate(() => ({
			indent: document.querySelector(".nt-prose > p")?.getAttribute("data-indent"),
			inNote: document.querySelector(".nt-prose").contains(document.activeElement),
		}));
		check("Tab indents the paragraph and keeps focus in the note", tab.indent === "1" && tab.inNote, JSON.stringify(tab));
		await page.keyboard.press("Shift+Tab");
		await page.getByRole("button", { name: "Align center", exact: true }).click();
		const aligned = await page.evaluate(() => getComputedStyle(document.querySelector(".nt-prose > p")).textAlign);
		check("Align center centres the paragraph", aligned === "center", aligned);
		await page.getByRole("button", { name: "Align left", exact: true }).click();
		await page.evaluate(async () => {
			const c = document.createElement("canvas"); c.width = 2400; c.height = 1350;   // over the 1920px cap
			const g = c.getContext("2d"); g.fillStyle = "#246"; g.fillRect(0, 0, 2400, 1350);
			const blob = await new Promise((res) => c.toBlob(res, "image/png"));
			const dt = new DataTransfer(); dt.items.add(new File([blob], "shot.png", { type: "image/png" }));
			document.querySelector(".nt-prose").dispatchEvent(
				new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
		});
	}
	const saved = editorUp && await page.waitForFunction(() => document.querySelector(".nt-status")?.textContent === "Saved"
		&& !document.querySelector(".nt-img-busy") && document.querySelector(".nt-img img"), null, { timeout: 20_000 })
		.then(() => true, () => false);
	const up = [...db.images.values()][0];
	check("a pasted screenshot is downscaled to the 1920px cap and uploaded",
		saved && up && up.width === 1920 && up.height === 1080,
		JSON.stringify(up ? { mime: up.mime, w: up.width, h: up.height } : null));
	check("a pasted picture arrives small", saved
		&& ((await page.locator(".nt-img").first().getAttribute("class").catch(() => "")) || "").includes("nt-img-small"));
	// "Saved" can still be the status of the save BEFORE the picture had an id —
	// the one that carries it is a fresh autosave, still inside its debounce when
	// the status was read (long frames open that gap). Wait for the stub server to
	// have RECEIVED a save naming the image, bounded, then judge that save.
	const imgId = [...db.images.keys()][0];
	const savedBy = Date.now() + 10_000;
	while (imgId && Date.now() < savedBy
		&& !JSON.stringify(db.saves[db.saves.length - 1]?.doc || {}).includes(`"imageId":"${imgId}"`)) await sleep(50);
	const last = db.saves[db.saves.length - 1];
	const docText = JSON.stringify(last?.doc || {});
	check("autosave persists the title, the text and the image BY ID (no bytes in the doc)",
		last?.title === "Parlor" && docText.includes("Three boxes")
		&& docText.includes(`"imageId":"${imgId}"`) && !docText.includes("data:image"),
		docText.slice(0, 200));

	// right-click: the note's own menu (not the browser's), and Escape closes it
	await page.locator(".nt-prose p").first().click({ button: "right" }).catch(() => {});
	const menuUp = await has(".nt-cmenu", 3000);
	const menuLabels = menuUp ? await page.locator(".nt-cmenu-label").allTextContents() : [];
	await page.keyboard.press("Escape");
	check("right-click in a note opens its menu, and Escape closes it",
		menuUp && ["Paste", "Insert", "Find in note…"].every((l) => menuLabels.includes(l))
		&& await page.locator(".nt-cmenu").count() === 0, JSON.stringify(menuLabels));

	// search: the sidebar finds the note, and a hit opens it with the find bar on
	await page.locator(".nt-search-in").fill("boxes");
	const hit = await has(".nt-hit", 8000);
	if (hit) await page.locator(".nt-hit").first().click();
	const findUp = hit && await page.waitForFunction(() => document.querySelector(".nt-find-count")?.textContent === "1 of 1",
		null, { timeout: 8000 }).then(() => true, () => false);
	check("sidebar search finds a note, and its hit opens the note with the match highlighted", findUp,
		`hit=${hit} count=${await page.locator(".nt-find-count").textContent().catch(() => "none")}`);
	const findFont = await page.evaluate(() => [".nt-search-in", ".nt-find-in"]
		.map((s) => [s, document.querySelector(s) ? parseFloat(getComputedStyle(document.querySelector(s)).fontSize) : 0]));
	await page.locator(".nt-find-in").press("Escape").catch(() => {});

	// 16px floor on every typing surface — the roster first, because a control
	// that never rendered measures 0 and would otherwise read as a pass.
	if (editorUp) {
		await page.locator(".nt-img-frame").first().click().catch(() => {});
		await has(".nt-img-cap", 5000);
	}
	const fonts = await page.evaluate(() => [".nt-title", ".nt-prose", ".nt-img-cap"]
		.map((s) => [s, document.querySelector(s) ? parseFloat(getComputedStyle(document.querySelector(s)).fontSize) : 0]));
	fonts.push([".nt-rename", renameFont], ...findFont);
	check("all six Notes typing surfaces were measured", fonts.every(([, px]) => px > 0), JSON.stringify(fonts));
	check("every Notes typing surface is >= 16px (the iOS zoom floor)", fonts.every(([, px]) => px >= 16),
		JSON.stringify(fonts));

	// Leaving a note must never drop what was typed. Four ways it did, each measured
	// against the stub's own copy of the note:
	//  A. switching notes while a save was on the wire: the words typed during its
	//     round trip waited for a timer that an unmounted editor never ran;
	//  B. trashing the open note: its last save landed after the trash, was refused
	//     as "no such note", and the page said the note was deleted "elsewhere";
	//  D. deleting the folder of the open note: the same, and the editor stayed open;
	//  C. a note in the Trash: its toolbar and shortcuts still changed the text on
	//     screen, which a trashed note never saves.
	if (editorUp) {
		// a timeout here names its step, so an intermittent failure says WHERE
		const stepFailed = (name) => async (e) => {
			const side = await page.locator(".nt-side").innerText({ timeout: 1000 }).catch(() => "?");
			await page.screenshot({ path: path.join(resultsDir, "notesEditor-step.png") }).catch(() => {});
			throw new Error(`${name}: ${String(e?.message || e).split("\n")[0]} | sidebar: ${side.replace(/\s+/g, " ").slice(0, 300)}`);
		};
		const noteByTitle = (t) => [...db.notes.values()].find((n) => n.title === t);
		const textOf = (n) => (n?.doc ? JSON.stringify(n.doc) : "");
		const recent = (t) => page.locator(".nt-sec", { hasText: "Recent" }).locator(".nt-note-row", { hasText: t }).first();
		const saved = () => page.waitForFunction(() => document.querySelector(".nt-status")?.textContent === "Saved",
			null, { timeout: 8000 }).then(() => true, () => false);
		const toastsFor = async (ms) => {
			const seen = [];
			for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
				const t = await page.locator(".nt-toast").textContent({ timeout: 100 }).catch(() => null);
				if (t && !seen.includes(t)) seen.push(t);
			}
			return seen;
		};
		// Back to the tree: the search above left the sidebar showing results, and
		// the Recent rows these steps click only exist without a query. Clearing it by
		// a best-effort click was the flake here — under the full suite's load it could
		// miss, and every click below then waited for a list that never rendered.
		await page.locator(".nt-search-in").fill("").catch(stepFailed("'.nt-search-in' fill"));
		await page.locator(".nt-sec", { hasText: "Recent" }).waitFor({ timeout: 10_000 });
		await page.locator(".nt-side-acts .btn", { hasText: "Note" }).click().catch(stepFailed("'.nt-side-acts .btn', { hasText: 'Note' } click"));
		// NOT "an editor is up": the click returns before the note exists, and the OLD
		// note's editor is still up — the title typed next renamed Parlor (1 run in ~4).
		await page.waitForFunction(() => document.activeElement === document.querySelector(".nt-title")
			&& document.querySelector(".nt-title").value === "", null, { timeout: 10_000 });
		await page.locator(".nt-title").fill("Alpha").catch(stepFailed("'.nt-title' fill"));
		await page.locator(".nt-title").press("Enter").catch(stepFailed("'.nt-title' press"));
		await page.keyboard.type("one");
		const setup = await saved();
		db.putDelay = 2500;
		await page.keyboard.type(" two");
		const inFlight = await page.waitForFunction(() => document.querySelector(".nt-status")?.textContent === "Saving…",
			null, { timeout: 5000 }).then(() => true, () => false);
		await page.keyboard.type(" three");
		await recent("Parlor").locator(".nt-row-main").click().catch(stepFailed("Recent row Parlor"));
		db.putDelay = 0;
		await page.waitForFunction(() => document.querySelector(".nt-title")?.value === "Parlor", null, { timeout: 5000 }).catch(() => {});
		await sleep(3500);
		check("switching notes mid-save keeps the words typed during it",
			setup && inFlight && textOf(noteByTitle("Alpha")).includes("one two three"),
			`setup=${setup} inFlight=${inFlight} saved=${textOf(noteByTitle("Alpha")).match(/one[^"]*/)?.[0]}`);

		await recent("Alpha").locator(".nt-row-main").click().catch(stepFailed("Recent row Alpha"));
		await page.waitForFunction(() => document.querySelector(".nt-title")?.value === "Alpha", null, { timeout: 5000 }).catch(() => {});
		await page.locator(".nt-prose").click().catch(stepFailed("'.nt-prose' click"));
		await page.keyboard.press("Control+End");
		await page.keyboard.type(" four");
		await recent("Alpha").click({ button: "right" }).catch(stepFailed("Recent row Alpha"));
		await page.locator(".nt-cmenu-it", { hasText: "Move to Trash" }).click().catch(stepFailed("'.nt-cmenu-it', { hasText: 'Move to Trash' } click"));
		const trashToasts = await toastsFor(2500);
		const alpha = noteByTitle("Alpha");
		check("trashing the open note saves its last edit first, and says it moved to the Trash",
			alpha?.deleted_at != null && textOf(alpha).includes("one two three four")
			&& trashToasts.length === 1 && trashToasts[0].includes("moved to the Trash"),
			`trashed=${alpha?.deleted_at != null} saved=${textOf(alpha).match(/one[^"]*/)?.[0]} toasts=${JSON.stringify(trashToasts)}`);

		await page.locator(".nt-trash-link").click().catch(stepFailed("'.nt-trash-link' click"));
		await page.locator(".nt-trash-open", { hasText: "Alpha" }).click().catch(stepFailed("'.nt-trash-open', { hasText: 'Alpha' } click"));
		await page.waitForFunction(() => document.querySelector(".nt-status")?.textContent === "In the Trash", null, { timeout: 5000 }).catch(() => {});
		const before = await page.locator(".nt-prose").innerHTML();
		await page.locator(".nt-prose p").first().click().catch(stepFailed("'.nt-prose p' click"));
		await page.keyboard.press("Control+a");
		await page.keyboard.press("Control+b");
		const tools = await page.locator(".nt-toolbar .nt-tb").evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label")));
		check("a note in the Trash cannot be changed: find only, and shortcuts do nothing",
			before === await page.locator(".nt-prose").innerHTML() && tools.join() === "Find in note",
			`tools=${tools.join()}`);
		await page.locator(".nt-banner .btn", { hasText: "Restore" }).click().catch(stepFailed("'.nt-banner .btn', { hasText: 'Restore' } click"));
		await page.waitForFunction(() => !document.querySelector(".nt-banner"), null, { timeout: 5000 }).catch(() => {});

		const confirm = (d) => d.accept();
		page.on("dialog", confirm);
		await page.locator(".nt-side-acts .btn", { hasText: "Folder" }).click().catch(stepFailed("'.nt-side-acts .btn', { hasText: 'Folder' } click"));
		await has(".nt-rename");
		await page.locator(".nt-rename").fill("Scratch").catch(stepFailed("'.nt-rename' fill"));
		await page.locator(".nt-rename").press("Enter").catch(stepFailed("'.nt-rename' press"));
		await page.locator(".nt-side-acts .btn", { hasText: "Note" }).click().catch(stepFailed("'.nt-side-acts .btn', { hasText: 'Note' } click"));
		await page.waitForFunction(() => document.activeElement === document.querySelector(".nt-title")
			&& document.querySelector(".nt-title").value === "", null, { timeout: 10_000 });
		const deltaId = [...db.notes.keys()].pop();
		await page.locator(".nt-title").fill("Delta").catch(stepFailed("'.nt-title' fill"));
		await page.locator(".nt-title").press("Enter").catch(stepFailed("'.nt-title' press"));
		await page.keyboard.type("five");
		await page.locator(".nt-folder-row", { hasText: "Scratch" }).click({ button: "right" }).catch(stepFailed("'.nt-folder-row', { hasText: 'Scratch' } click"));
		await page.locator(".nt-cmenu-it", { hasText: "Delete folder" }).click().catch(stepFailed("'.nt-cmenu-it', { hasText: 'Delete folder' } click"));
		const folderToasts = await toastsFor(2500);
		page.off("dialog", confirm);
		const delta = db.notes.get(deltaId);
		check("deleting the open note's folder saves it into the Trash and closes it",
			delta?.title === "Delta" && textOf(delta).includes("five") && delta.deleted_at != null
			&& await page.locator(".nt-prose").count() === 0 && !folderToasts.some((t) => t.includes("elsewhere")),
			JSON.stringify({ title: delta?.title, text: textOf(delta).match(/five[^"]*/)?.[0], trashed: delta?.deleted_at != null, toasts: folderToasts }));

		await recent("Parlor").locator(".nt-row-main").click().catch(stepFailed("Recent row Parlor (reopen)"));   // the phone checks below edit this one
		await page.waitForFunction(() => document.querySelector(".nt-title")?.value === "Parlor", null, { timeout: 5000 }).catch(() => {});
	}
	// phone: one pane at a time, Saved still visible, no sideways page
	await page.setViewportSize({ width: 390, height: 844 });
	await sleep(300);
	const phone = await page.evaluate(() => ({
		// the Image button is the ONLY way to add a picture on a phone; at the far
		// end of the sideways-scrolling toolbar it was off-screen and unfindable
		imageBtn: (() => { const r = document.querySelector(".nt-tb-add")?.getBoundingClientRect();
			return !!r && r.width > 0 && r.left >= 0 && r.right <= window.innerWidth; })(),
		side: getComputedStyle(document.querySelector(".nt-side")).display,
		over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
		status: !!document.querySelector(".nt-app .lby-header .nt-status"),
	}));
	check("phone: an open note hides the list, keeps Saved in the header, no sideways scroll",
		phone.side === "none" && phone.over <= 0 && phone.status, JSON.stringify(phone));
	check("phone: the Image button is fully on screen", phone.imageBtn, JSON.stringify(phone));

	// phone: the formatting bar is DOCKED to the visible bottom edge, not sticky at the
	// top. On iOS the keyboard pans the whole page, which carried the sticky bar off
	// the top — starting a list meant scrolling back to the top of the note. Docked,
	// it stays put however far the note scrolls, with the lists in reach.
	const dockAt = () => page.evaluate(() => {
		const bar = document.querySelector(".nt-dock .nt-toolbar")?.getBoundingClientRect();
		const vis = (label) => { const r = document.querySelector(`.nt-dock [aria-label="${label}"]`)?.getBoundingClientRect();
			return !!r && r.width > 0 && r.left >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight; };
		return { docked: !!bar, atTop: document.querySelectorAll(".nt-bars .nt-toolbar").length,
			gap: bar ? Math.round((window.innerHeight - bar.bottom) * 10) / 10 : null,
			lists: ["Bulleted list", "Numbered list", "Checklist"].every(vis), image: vis("Add image") };
	});
	const dock0 = await dockAt();
	await page.evaluate(() => { const m = document.querySelector(".nt-main"); m.scrollTop = m.scrollHeight; });
	await sleep(100);
	const dock1 = await dockAt();
	check("phone: the formatting bar is docked at the bottom, lists in reach, and stays there when the note scrolls",
		dock0.docked && dock0.atTop === 0 && Math.abs(dock0.gap) <= 1 && dock0.lists && dock0.image
		&& JSON.stringify(dock0) === JSON.stringify(dock1), JSON.stringify({ dock0, dock1 }));

	// phone: a touch anywhere on a list row must put the caret in that row's TEXT.
	// A checklist item is <li><label contenteditable=false>☐</label><div>text</div></li>,
	// and with the label as a flex column the whole left gutter (under the box, and
	// the gap beside it) hit-tested to the LABEL — a DOM point ProseMirror cannot
	// hold, so it rewrote the selection and the native handles jumped mid-drag.
	// Only the checkbox itself may land outside the text (tapping it toggles it).
	if (editorUp) {
		// the END of the note, whatever it ends with (an image) and however it was opened
		await page.evaluate(() => document.querySelector(".nt-prose").editor.commands.focus("end"));
		// Long enough to scroll, so the lists below are typed at the BOTTOM of the
		// screen — where the docked bar is, and where the caret check means something.
		await page.evaluate(() => document.querySelector(".nt-prose").editor.commands.insertContent(
			Array.from({ length: 30 }, (_, i) => ({ type: "paragraph", content: [{ type: "text", text: `Filler ${i + 1}` }] }))));
		await page.keyboard.press("Enter");
		await page.keyboard.type("- Bullet one");
		await page.keyboard.press("Enter");
		await page.keyboard.type("Bullet two runs long enough to wrap onto a second line on a phone");
		await page.keyboard.press("Enter");
		await page.keyboard.press("Enter");
		await page.keyboard.type("[ ] Task one");
		await page.keyboard.press("Enter");
		await page.keyboard.type("Task two runs long enough to wrap onto a second line on a phone");
		await page.keyboard.press("Enter");
		await page.keyboard.type("Task three");
		await sleep(200);
		// Typing at the end of the note must never leave the caret UNDER the dock:
		// the browser's and ProseMirror's caret reveal both ignore it (useDock lifts it).
		const clear = await page.evaluate(() => {
			const sel = window.getSelection();
			const r = sel.rangeCount ? sel.getRangeAt(0).getClientRects()[0] || sel.getRangeAt(0).startContainer.parentElement?.getBoundingClientRect() : null;
			const dock = document.querySelector(".nt-dock")?.getBoundingClientRect().top;
			return { caret: r ? Math.round(r.bottom) : null, dock: dock == null ? null : Math.round(dock) };
		});
		check("phone: typing at the end of a note keeps the caret above the docked bar",
			// ...and it is measured where it counts: typed at the bottom, just above the bar
			clear.caret != null && clear.dock != null && clear.caret <= clear.dock && clear.caret > clear.dock - 120,
			JSON.stringify(clear));
	}
	const lists = await page.evaluate(() => {
		const items = [...document.querySelectorAll(".nt-prose li")];
		const tasks = items.filter((li) => li.querySelector(":scope > label"));
		let samples = 0, onBox = 0;
		const off = [];
		for (const li of items) {
			const r = li.getBoundingClientRect();
			const ul = li.parentElement.getBoundingClientRect();
			for (let y = r.top + 1; y < r.bottom - 1; y += 3) for (let x = ul.left + 1; x < r.right - 1; x += 3) {
				const el = document.elementFromPoint(x, y);
				if (!el || el.closest("li") !== li) continue;
				if (el.closest("label")) { onBox++; continue; }
				samples++;
				const rg = document.caretRangeFromPoint(x, y);
				const c = rg?.startContainer;
				const at = c && (c.nodeType === 3 ? c.parentElement : c);
				// A bullet's MARKER sits outside its <li>, in the list's padding. Chromium
				// 149 hit-tests it as the <li> and puts the caret at the item's start
				// (li, 0), which ProseMirror maps to the start of that line — the right
				// place; 141 and WebKit do not hit the marker at all. Only that exact
				// case is accepted, and never inside a checklist item (whose gutter is
				// inside its box, and is what this check exists for).
				const onMarker = c === li && rg.startOffset === 0 && x < r.left;
				if (!onMarker && (!at || !at.closest("p") || at.closest("label"))) off.push(`${Math.round(x - ul.left)},${Math.round(y - r.top)}:${at?.nodeName}`);
			}
		}
		const align = tasks.map((li) => {
			const box = li.querySelector("input").getBoundingClientRect();
			const text = document.createRange(); text.selectNodeContents(li.querySelector("p"));
			const line = text.getClientRects()[0];
			return { gap: Math.round(line.left - box.right), dy: Math.round((box.top + box.bottom) / 2 - (line.top + line.bottom) / 2) };
		});
		return { items: items.length, tasks: tasks.length, samples, onBox, off: off.slice(0, 6), nOff: off.length, align };
	});
	// Ticking a checklist box must not focus the note: on a phone, focus raises the
	// keyboard, so every tick while READING a list threw it over the list. The tick
	// still has to land in the document (and so in the next save).
	if (editorUp) {
		await page.evaluate(() => document.activeElement?.blur());
		await page.locator(".nt-prose li:has(> label) input").first().click();
		const tick = await page.evaluate(() => ({
			focused: document.querySelector(".nt-prose").contains(document.activeElement),
			checked: document.querySelector(".nt-prose li:has(> label)")?.dataset.checked,
		}));
		const tickSaved = await page.waitForFunction(() => document.querySelector(".nt-status")?.textContent === "Saved",
			null, { timeout: 8000 }).then(() => true, () => false)
			&& JSON.stringify(db.saves[db.saves.length - 1]?.doc || {}).includes('"checked":true');
		check("phone: ticking a checklist box checks and saves it without focusing the note (no keyboard)",
			!tick.focused && tick.checked === "true" && tickSaved, JSON.stringify({ ...tick, tickSaved }));
		await page.locator(".nt-prose li:has(> label) input").first().click();   // back to unchecked
	}
	check("phone: every list row was sampled (2 bullets, 3 checklist items)",
		lists.items === 5 && lists.tasks === 3 && lists.samples > 500 && lists.onBox > 0, JSON.stringify(lists));
	check("phone: a touch anywhere on a list row but the checkbox lands the caret in its text",
		lists.nOff === 0, JSON.stringify(lists));
	check("phone: each checkbox sits left of its text, centred on the first line",
		lists.align.length === 3 && lists.align.every((a) => a.gap >= 6 && Math.abs(a.dy) <= 3), JSON.stringify(lists.align));

	// A docked button must work where the caret IS, deep in the note, without taking
	// focus (on a phone that drops the keyboard). Toggled on and back off, so the
	// document the nested-list cases below start from is unchanged.
	if (editorUp) {
		await page.evaluate(() => document.querySelector(".nt-prose").editor.commands.focus("end"));
		await page.keyboard.press("Enter");
		await page.keyboard.press("Enter");   // out of the checklist, onto a new line
		const bullet = page.locator('.nt-dock [aria-label="Bulleted list"]');
		await bullet.click().catch(() => {});   // a miss fails the check below
		const tapped = await page.evaluate(() => {
			const ed = document.querySelector(".nt-prose").editor;
			return { list: ed.isActive("bulletList"), focused: document.querySelector(".nt-prose").contains(document.activeElement) };
		});
		await bullet.click().catch(() => {});
		await page.keyboard.press("Backspace");
		check("phone: the docked Bulleted list button starts a list at the caret and keeps the note focused",
			tapped.list && tapped.focused, JSON.stringify(tapped));
	}

	// Editing a nested list must leave ONE line rhythm inside a list. Each case is
	// the real keystroke on a real document; the gap is measured between every two
	// consecutive lines of text that share a top-level list. Two ways it broke:
	// a nested list hugged its parent's line (only item-to-item had a gap), and
	// Backspace / Shift-Tab / deleting a paragraph left two lists TOUCHING, spaced
	// as separate blocks — a hole mid-list (and a numbered list restarting at 1).
	if (editorUp) {
		const P = (t) => ({ type: "paragraph", content: [{ type: "text", text: t }] });
		const LI = (t, kids) => ({ type: "listItem", content: [P(t), ...(kids ? [kids] : [])] });
		const TI = (t, kids) => ({ type: "taskItem", attrs: { checked: false }, content: [P(t), ...(kids ? [kids] : [])] });
		const UL = (...c) => ({ type: "bulletList", content: c });
		const OL = (...c) => ({ type: "orderedList", content: c });
		const TL = (...c) => ({ type: "taskList", content: c });
		const nested = (L, I) => [L(I("A"), I("B", L(I("B1"), I("B2"))), I("C"))];
		const cases = [
			["nested bullets", nested(UL, LI), null, []],
			["nested checklist", nested(TL, TI), null, []],
			["bullets nested in a checklist", [TL(TI("A"), TI("B", UL(LI("B1"), LI("B2"))), TI("C"))], null, []],
			["Backspace twice lifts a nested item out", nested(UL, LI), "B1", ["Backspace", "Backspace"]],
			["Shift-Tab on a numbered sub-item", nested(OL, LI), "B1", ["Shift+Tab"]],
			["Delete at an item's end pulls its sub-item up", nested(UL, LI), "B$", ["Delete"]],
			["deleting the empty line between two lists", [UL(LI("A"), LI("B")), { type: "paragraph" }, UL(LI("C"), LI("D"))], "B$", ["ArrowDown", "Backspace"]],
		];
		const bad = [];
		let measured = 0;
		for (const [name, content, at, keys] of cases) {
			await page.evaluate(({ content, at }) => {
				const ed = document.querySelector(".nt-prose").editor;
				ed.commands.setContent({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Top" }] }, ...content] });
				if (!at) return;
				const end = at.endsWith("$"), t = end ? at.slice(0, -1) : at;
				let pos = null;
				ed.state.doc.descendants((n, p) => { if (pos == null && n.isText && n.text === t) pos = end ? p + t.length : p; return pos == null; });
				ed.commands.focus(); ed.commands.setTextSelection(pos);
			}, { content, at });
			for (const k of keys) { await page.keyboard.press(k); await sleep(30); }
			await sleep(50);
			const r = await page.evaluate(() => {
				const prose = document.querySelector(".nt-prose");
				const top = (el) => { while (el.parentElement !== prose) el = el.parentElement; return el; };
				const gaps = [];
				let prev = null;
				for (const p of prose.querySelectorAll("p")) {
					const rg = document.createRange(); rg.selectNodeContents(p);
					const rs = [...rg.getClientRects()];
					if (!rs.length) continue;
					const root = top(p);
					if (prev && prev.root === root && root.matches("ul,ol")) gaps.push(Math.round(rs[0].top - prev.bottom));
					prev = { root, bottom: rs[rs.length - 1].bottom };
				}
				const kids = [...prose.children].map((el) => el.tagName + (el.dataset.type || ""));
				const touching = kids.some((k, i) => i && k === kids[i - 1] && k !== "P");
				return { gaps, touching, kids: kids.join(" ") };
			});
			measured += r.gaps.length;
			if (r.touching || new Set(r.gaps).size !== 1) bad.push(`${name}: gaps=${r.gaps} ${r.kids}`);
		}
		check("nested-list edits: every case measured lines inside a list", measured >= 25, `measured=${measured}`);
		check("nested-list edits keep one gap between list lines, and leave no two lists touching",
			bad.length === 0, bad.join(" | "));
	}
	await page.locator(".nt-mobile-back").click().catch(() => {});
	check("phone: All notes returns to the list", await has(".nt-side-acts", 5000)
		&& await page.evaluate(() => getComputedStyle(document.querySelector(".nt-main")).display === "none"));

	check("no page errors in Notes", errors.length === 0, errors[0]?.slice(0, 180) || "");
	await ctx.close();
}
