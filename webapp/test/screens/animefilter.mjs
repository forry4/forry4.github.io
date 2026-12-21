import { readFileSync } from "node:fs";
import path from "node:path";
import { webappDir, PORT, API_PORT, browser, shell } from "./harness.mjs";

export async function animeSaved(log) {
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(`animeSaved: ${name}`); log(`  FAIL ${name}  ${detail}`); }
	};
	const shows = JSON.parse(readFileSync(path.join(webappDir, "public", "data", "anime-filter.json"), "utf8")).shows;
	const guestPick = shows[shows.length - 1];   // last in the payload: never on the first page
	const open = async (seed) => {
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
		await ctx.addInitScript(seed.init, seed.arg);
		const page = await ctx.newPage();
		const errors = [];
		page.on("pageerror", (e) => errors.push(String(e)));
		const posts = [];
		page.on("response", (r) => {
			if (r.url().endsWith("/animefilter/saved") && r.request().method() === "POST") posts.push(r.status());
		});
		await page.goto(`http://localhost:${PORT}/animefilter`, { waitUntil: "networkidle" });
		await page.waitForSelector(".anf tbody .anf-save", { timeout: 25_000 }).catch(() => {});
		return { ctx, page, errors, posts };
	};
	const viewBtn = (page, label) => page.locator('.anf-controls [aria-label="Show"] button', { hasText: label });
	const savedCount = (page) => viewBtn(page, "Saved").locator(".anf-num").textContent({ timeout: 3_000 }).catch(() => "");
	const listed = (page) => page.locator(".anf tbody tr:not(.anf-part) .anf-title > a").allTextContents();
	const firstRow = (page) => page.locator(".anf tbody tr:not(.anf-part)").first();

	// 1 — a guest: the star is kept in this browser and survives a reload
	{
		const { ctx, page, errors } = await open({ arg: null, init: () => localStorage.setItem("spender_user",
			JSON.stringify({ id: "screens-anime", name: "Saver", guest: true })) });
		const name = await firstRow(page).locator(".anf-title > a").textContent();
		await firstRow(page).locator(".anf-save").click();
		check("a guest's star fills and the Saved count reads 1",
			await firstRow(page).locator('.anf-save[aria-pressed="true"]').count() === 1 && await savedCount(page) === "1",
			await savedCount(page));
		await page.reload({ waitUntil: "networkidle" });
		await page.waitForSelector(".anf tbody .anf-save", { timeout: 25_000 }).catch(() => {});
		await viewBtn(page, "Saved").click();
		check("...and after a reload Saved lists exactly that show", JSON.stringify(await listed(page)) === JSON.stringify([name]),
			JSON.stringify(await listed(page)));
		check("no page errors (guest)", errors.length === 0, errors.join(" | "));
		await ctx.close();
	}

	// 2 — a registered reader, with a guest list already on the device
	const uname = `an${Date.now().toString(36)}`.slice(0, 16);
	const reg = await fetch(`http://localhost:${API_PORT}/auth/register`, { method: "POST",
		headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: uname, password: "anime" }) })
		.then((r) => r.json()).catch((e) => ({ ok: false, message: String(e) }));
	check("a fresh account registers", reg.ok && !!reg.session_token, JSON.stringify(reg));
	if (!reg.ok) return;
	const user = { ...reg.user, session_token: reg.session_token };
	const onServer = () => fetch(`http://localhost:${API_PORT}/animefilter/saved`,
		{ headers: { Authorization: `Bearer ${reg.session_token}` } }).then((r) => r.json()).then((j) => j.saved.map((x) => x[0]));
	let starred;
	{
		const { ctx, page, errors, posts } = await open({ arg: [user, guestPick.id], init: ([u, id]) => {
			localStorage.setItem("spender_user", JSON.stringify(u));
			localStorage.setItem("anime_filter_saved_v1.guest", JSON.stringify({ saved: { [id]: 1 }, pending: {} }));
		} });
		for (let t = 0; t < 50 && !posts.includes(200); t++) await page.waitForTimeout(100);
		check("the device's guest list joins the account on first sign-in",
			JSON.stringify(await onServer()) === JSON.stringify([guestPick.id]), JSON.stringify(await onServer()));
		starred = await firstRow(page).locator(".anf-title > a").textContent();
		const before = posts.length;
		await firstRow(page).locator(".anf-save").click();
		for (let t = 0; t < 50 && posts.length === before; t++) await page.waitForTimeout(100);
		check("a member's star is posted to the server", posts.length > before && posts.slice(before).every((s) => s === 200)
			&& (await onServer()).length === 2, JSON.stringify(posts));
		check("no page errors (member, first browser)", errors.length === 0, errors.join(" | "));
		await ctx.close();
	}
	{
		const { ctx, page, errors, posts } = await open({ arg: user, init: (u) => localStorage.setItem("spender_user", JSON.stringify(u)) });
		for (let t = 0; t < 50 && await savedCount(page) !== "2"; t++) await page.waitForTimeout(100);
		await viewBtn(page, "Saved").click();
		const rows = (await listed(page)).sort();
		check("a second browser shows both saved shows, whatever the dials say",
			JSON.stringify(rows) === JSON.stringify([starred, guestPick.n].sort()), JSON.stringify(rows));
		const before = posts.length;
		await page.locator(".anf tbody tr:not(.anf-part)").filter({ has: page.locator(".anf-title > a", { hasText: starred }) })
			.locator(".anf-save").click();
		for (let t = 0; t < 50 && posts.length === before; t++) await page.waitForTimeout(100);
		const left = await onServer();
		check("unsaving reaches the server", JSON.stringify(left) === JSON.stringify([guestPick.id]), JSON.stringify(left));
		check("no page errors (member, second browser)", errors.length === 0, errors.join(" | "));
		await ctx.close();
	}
}
