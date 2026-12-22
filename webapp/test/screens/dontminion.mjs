import { PORT, sleep, settle, settleFits, until, browser, shell } from "./harness.mjs";

// ── Dontminion's expansion picker ─────────────────────────────────────────
// Three contracts that regress SILENTLY (a one-word edit to a useState, a CSS
// rule that stops the list scrolling) and that nothing else here would catch:
// Base Set alone is the default, the LIST scrolls rather than the modal, and
// Select all toggles both ways. The set count grows every expansion phase, so
// the picker is the part of that modal most likely to be touched.
export async function dmExpansionPicker(log) {
	const ctx = await browser.newContext();
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "picker-harness", name: "Picker", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};

	await page.goto(`http://localhost:${PORT}/dontminion`, { waitUntil: "networkidle" });
	await page.waitForSelector(".dm", { timeout: 25_000 }).catch(() => {});
	await page.getByRole("button", { name: /new game|create/i }).first()
		.click({ timeout: 15_000 }).catch(() => {});
	const opened = await page.waitForSelector(".dm-checks", { timeout: 15_000 })
		.then(() => true).catch(() => false);
	check("Dontminion's create modal opens", opened);

	if (opened) {
		const p = await page.evaluate(() => {
			const list = document.querySelector(".dm-checks");
			const panel = document.querySelector(".cm-panel");
			return {
				on: [...list.querySelectorAll(".dm-check-on")].map((b) => b.textContent.trim()),
				total: list.querySelectorAll(".dm-check").length,
				listScrolls: list.scrollHeight > list.clientHeight + 1,
				panelScrolls: panel.scrollHeight > panel.clientHeight + 1,
			};
		});
		check("...with Base Set the only expansion selected",
			p.on.length === 1 && /Base/.test(p.on[0]), JSON.stringify(p.on));
		// The list only NEEDS to scroll once it outgrows its cap; assert the
		// modal doesn't, which is the property the cap exists to preserve.
		check("...the expansion LIST scrolls, not the whole modal",
			!p.panelScrolls && (p.total < 4 || p.listScrolls),
			`list=${p.listScrolls} panel=${p.panelScrolls} of ${p.total}`);

		// The bot tier is the one create option that changes who you PLAY —
		// it must be pickable, and must default to the bot that plays a real
		// game (main.py coerces an unknown tier away silently, so a typo'd
		// id here would look fine and quietly seat the random bot).
		const bots = await page.evaluate(() => {
			const row = document.querySelector(".dm-cm-botstyle");
			if (!row) return null;
			return {
				label: row.querySelector(".cm-label")?.textContent.trim(),
				labels: [...row.querySelectorAll(".cm-seg-btn")].map((b) => b.textContent.trim()),
				sel: [...row.querySelectorAll(".cm-seg-btn.sel")].map((b) => b.textContent.trim()),
				// one line with the bot count, and its name must not wrap
				oneLine: row.getBoundingClientRect().top
					=== document.querySelector(".dm-cm-two > .dm-cm-col").getBoundingClientRect().top
					&& [...row.querySelectorAll(".cm-seg-btn")]
						.every((b) => b.getBoundingClientRect().height < 44),
			};
		});
		// Defaults to the STRONGEST tier (main.DEFAULT_DIFFICULTY = bmplus,
		// labelled "Money+"). Asserted on the label rather than the id
		// because the id never reaches the DOM; the full tier names ride
		// as button titles, since a longer label would be clipped by the
		// seg track's overflow:hidden — which is what the one-line check
		// below guards.
		check("...the bot style is pickable, defaulting to the strongest tier",
			!!bots && bots.labels.length >= 2 && bots.sel.length === 1
			&& /money\+/i.test(bots.sel[0]), JSON.stringify(bots));
		check("...sharing one line with the bot count, without wrapping",
			!!bots && bots.oneLine, JSON.stringify(bots));

		// The Require picker is built from /catalog, so an empty list means
		// the server field is missing or misnamed — exactly the drift the
		// wire-contract test can't see from the browser side.
		const req = await page.evaluate(() => {
			const list = document.querySelector(".dm-checks-req");
			if (!list) return null;
			return {
				labels: [...list.querySelectorAll(".dm-check")].map((b) => b.textContent.trim()),
				on: list.querySelectorAll(".dm-check-on").length,
				scrolls: list.scrollHeight > list.clientHeight + 1,
			};
		});
		check("...the Require picker offers all three bonuses, none preselected",
			!!req && req.labels.length === 3 && req.on === 0
			&& req.labels.some((l) => /\+2 Actions/.test(l))
			&& req.labels.some((l) => /\+1 Buy/.test(l))
			&& req.labels.some((l) => /\+2 Cards/.test(l)), JSON.stringify(req));
		// three fixed entries always fit — a scrollbar here means it wrongly
		// inherited the expansion list's cap
		check("...and the Require list needs no scrollbar", !!req && !req.scrolls,
			JSON.stringify(req));

		await page.click(".dm-checks-req .dm-check");
		const reqOn = await page.evaluate(() => ({
			on: document.querySelectorAll(".dm-checks-req .dm-check-on").length,
			hint: document.querySelector(".cm-hint")?.textContent || "",
		}));
		check("...checking one is reflected in the hint",
			reqOn.on === 1 && /always including a card that gives/.test(reqOn.hint),
			JSON.stringify(reqOn));
		await page.click(".dm-checks-req .dm-check");   // back to none for the create below

		await page.click(".dm-check-all");
		const all = await page.evaluate(() => ({
			on: document.querySelectorAll(".dm-checks .dm-check-on").length,
			total: document.querySelectorAll(".dm-checks .dm-check").length,
			disabled: document.querySelector(".cm-create").disabled,
		}));
		check("Select all turns every expansion on",
			all.total > 1 && all.on === all.total && !all.disabled, JSON.stringify(all));

		await page.click(".dm-check-all");
		const none = await page.evaluate(() => ({
			on: document.querySelectorAll(".dm-checks .dm-check-on").length,
			disabled: document.querySelector(".cm-create").disabled,
		}));
		// Empty is a REACHABLE state, so Create must refuse it — the server
		// rejects an empty expansion set and the error would be opaque.
		check("...and pressing it again clears them, disabling Create",
			none.on === 0 && none.disabled, JSON.stringify(none));
	}
	check("no page errors in the expansion picker", errors.length === 0,
		errors[0]?.slice(0, 160) || "");
	await ctx.close();
}

// ── Dontminion's card face ────────────────────────────────────────────────
// The first check here that actually PLAYS Dontminion — the route test above
// mounts the lobby and never renders a card. Two geometry contracts, both of
// which a one-line CSS edit can break silently:
//   1. all four text insets are EQUAL. They were 12px (the shared .card
//      frame's padding stacked on each row's own), and the title's right
//      inset was smaller still because FitText measured the PADDING box.
//   2. on the smallest face (56px, the in-play rows) the cost coin sits
//      BESIDE the type labels, not wrapped under them.
export async function dmCardFace(log) {
	const ctx = await browser.newContext();
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "cardface-harness", name: "Face", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};

	await page.goto(`${`http://localhost:${PORT}`}/dontminion`, { waitUntil: "networkidle" });
	await page.waitForSelector(".dm", { timeout: 25_000 }).catch(() => {});
	await page.getByRole("button", { name: /new game|create/i }).first()
		.click({ timeout: 15_000 }).catch(() => {});
	await page.waitForSelector(".cm-panel", { timeout: 15_000 }).catch(() => {});
	await page.locator(".cm-create").click({ timeout: 15_000 }).catch(() => {});
	const dealt = await page.waitForSelector(".dm-supply .dm-card", { timeout: 30_000 })
		.then(() => true).catch(() => false);
	check("a Dontminion game deals a board", dealt);

	if (dealt) {
		const g = await page.evaluate(() => {
			const c = document.querySelector(".dm-supply .dm-card");
			const cb = c.getBoundingClientRect();
			const span = c.querySelector(".dm-fitspan").getBoundingClientRect();
			const nameBox = c.querySelector(".dm-card-name");
			const ncs = getComputedStyle(nameBox);
			const types = c.querySelector(".dm-types").getBoundingClientRect();
			const cost = c.querySelector(".dm-cost").getBoundingClientRect();
			const r = (n) => +n.toFixed(1);
			return {
				titleLeft: r(span.left - cb.left),
				titleRight: r(cb.right - span.right),
				typesLeft: r(types.left - cb.left),
				costRight: r(cb.right - cost.right),
				costBottom: r(cb.bottom - cost.bottom),
				// the FitText bug: the name grew into its own right inset
				nameOverflow: r(span.width - (nameBox.clientWidth
					- parseFloat(ncs.paddingLeft) - parseFloat(ncs.paddingRight))),
			};
		});
		// The title is left-aligned and usually shorter than the card, so its
		// RIGHT gap is only meaningful as "at least the inset" — the bug made
		// it smaller than the left one.
		check("card insets are the same on every side",
			Math.abs(g.typesLeft - g.costRight) < 1 && Math.abs(g.typesLeft - g.costBottom) < 1
			&& Math.abs(g.typesLeft - g.titleLeft) < 1, JSON.stringify(g));
		// FitText only misbehaves on a name it has to SHRINK, and no supply name
		// shrinks at any sane width — asserting at desktop size PASSED with the
		// bug still in (verified, which is why this block exists).
		//
		// So narrow the viewport until the always-present Province pile is forced
		// to shrink. Narrow it TOO far and the required size drops under FitText's
		// own 8px floor, where the text overflows no matter how it was measured —
		// a real limit, but not this bug, and asserting there fails on correct
		// code. The rig therefore sweeps down and stops at the first width that
		// shrinks the name while staying ABOVE the floor. Geometry is
		// deterministic, so this picks the same width every run; if no width
		// qualifies the check FAILS rather than passing unexercised.
		let rig = null;
		for (const w of [320, 300, 280, 260, 250, 245, 240, 235]) {
			await page.setViewportSize({ width: w, height: 900 });
			// FitText refits from a ResizeObserver, so the reading right after a
			// resize can be the PREVIOUS width's. Poll until two consecutive
			// samples agree instead of trusting one fixed sleep — an
			// intermittently-failing shared gate is worse than no gate. The
			// shared `settleFits` is that same rule at a 60ms rather than a
			// 150ms step, which this sweep pays once per candidate width.
			await settleFits(page);
			const r = await page.evaluate(() => {
				const card = [...document.querySelectorAll(".dm-supply .dm-card")]
					.find((c) => c.querySelector(".dm-fitspan")?.textContent === "Province");
				if (!card) return null;
				const box = card.querySelector(".dm-card-name");
				const span = card.querySelector(".dm-fitspan");
				const cs = getComputedStyle(box);
				const content = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
				const cb = card.getBoundingClientRect(), sb = span.getBoundingClientRect();
				return {
					shrank: !!box.style.fontSize,
					fontPx: +parseFloat(cs.fontSize).toFixed(2),
					overflow: +(sb.width - content).toFixed(1),
					gapLeft: +(sb.left - cb.left).toFixed(1),
					gapRight: +(cb.right - sb.right).toFixed(1),
				};
			});
			if (r?.shrank && r.fontPx > 8.05) { rig = { w, ...r }; break; }
		}
		check("...and a title it must shrink still respects its right inset",
			!!rig && rig.overflow <= 0.5 && Math.abs(rig.gapLeft - rig.gapRight) < 1.5,
			JSON.stringify(rig));
		await page.setViewportSize({ width: 1280, height: 900 });
		await settleFits(page);

		// Longest type label on the SMALLEST face: clone a real card into the
		// 56px in-play context rather than trusting a computed estimate.
		const fit = await page.evaluate(() => {
			const host = document.querySelector(".dm-opp-inplay");
			const clone = document.querySelector(".dm-supply .dm-card").cloneNode(true);
			// The in-play rows animate cards in (dm-enter scales them up), and a
			// freshly appended clone is measured MID-ANIMATION: rects come back
			// ~6% small. A uniform scale doesn't change whether the foot wrapped,
			// so the verdict held — but the reported widths were fiction. Kill the
			// animation and assert we measured settled layout, so a future
			// geometry surprise fails loudly instead of printing numbers that
			// don't reconcile.
			clone.style.animation = "none";
			const t = clone.querySelectorAll(".dm-type");
			[...t].slice(1).forEach((x) => x.remove());
			t[0].textContent = "Duration";          // the widest label we ship
			host.appendChild(clone);
			const foot = clone.querySelector(".dm-card-foot");
			const costEl = clone.querySelector(".dm-cost");
			const fcs = getComputedStyle(foot);
			const avail = foot.clientWidth - parseFloat(fcs.paddingLeft) - parseFloat(fcs.paddingRight)
				- costEl.getBoundingClientRect().width - parseFloat(fcs.columnGap || "0");
			const label = t[0].getBoundingClientRect().width;
			const types = clone.querySelector(".dm-types").getBoundingClientRect();
			const cost = costEl.getBoundingClientRect();
			const out = {
				faceW: +clone.getBoundingClientRect().width.toFixed(1),
				cssW: +parseFloat(getComputedStyle(clone).width).toFixed(1),
				avail: +avail.toFixed(1), label: +label.toFixed(1),
				slack: +(avail - label).toFixed(1),
				wrapped: cost.top >= types.bottom - 0.5,
			};
			clone.remove();
			return out;
		});
		check("the cost coin shares a row with the types on the 56px face",
			!fit.wrapped && fit.slack > 0 && Math.abs(fit.faceW - fit.cssW) < 0.5,
			JSON.stringify(fit));

		// The count pill straddles the card's bottom edge, so tightening the
		// foot's inset walked the type label straight under it — 7px of overlap
		// on every supply pile, which is how this check earned its place.
		const pills = await page.evaluate(() => {
			const bad = [];
			for (const slot of document.querySelectorAll(".dm-pile-slot")) {
				// Fan slots (your hand, an opponent's hand) hold a ROW of cards under
				// one centred pill, so "the slot's card" is meaningless there — the
				// pill is not labelling the card it happens to sit over. Only
				// single-card slots have the pill-labels-this-card relationship.
				if (slot.matches(".dm-myhand, .dm-opp-hand")) continue;
				const card = slot.querySelector(".dm-card");
				const pill = slot.querySelector(".dm-pile-count");
				if (!card || !pill) continue;
				const pb = pill.getBoundingClientRect();
				for (const [what, el] of [["types", card.querySelector(".dm-types")],
					["cost", card.querySelector(".dm-cost")]]) {
					if (!el || !el.textContent.trim()) continue;
					const b = el.getBoundingClientRect();
					if (pb.top < b.bottom && pb.bottom > b.top && pb.left < b.right && pb.right > b.left) {
						bad.push({ card: card.querySelector(".dm-fitspan")?.textContent, what,
							by: +(b.bottom - pb.top).toFixed(1) });
					}
				}
			}
			return bad.slice(0, 5);
		});
		check("the pile count never covers a card's type or cost",
			pills.length === 0, JSON.stringify(pills));

		// ── the landscape row: EMPTY here, real on an Adventures board ────────
		// This board is Base Set only, so it has no Events and the row must
		// render NOTHING — not an empty flex container with its own padding and
		// border, which would push the whole Supply down on every game that
		// isn't using landscapes. Token badges are the same story.
		const dormant = await page.evaluate(() => ({
			rows: document.querySelectorAll(".dm-lscape-row").length,
			faces: document.querySelectorAll(".dm-lscape").length,
			tokens: document.querySelectorAll(".dm-tokens").length,
			supplyTop: document.querySelector(".dm-supply")
				?.firstElementChild?.className ?? null,
		}));
		check("a board with no landscapes renders no landscape row at all",
			dormant.rows === 0 && dormant.faces === 0 && dormant.tokens === 0
			&& /dm-basics/.test(dormant.supplyTop || ""),
			JSON.stringify(dormant));

		// ── Supply faces render fitted rules text (the `body` opt-in) ─────────
		// Rules text used to be gated off small faces; supply piles now pass
		// <DmCardFace body> and FitBodyText fills within a 10-16px band, cutting
		// a too-long rule with "…" (the full card is a press/right-click away).
		// The deal is RANDOM, so rather than demand a particular wordy card (a
		// ~2% deal has none — a flaky gate), assert the INVARIANTS: text renders,
		// the band holds, nothing overflows, short cards hit the ceiling, and a
		// face is truncated IFF its full rule can't fit at the floor. The
		// biconditional exercises the truncation logic on every deal without
		// depending on which cards were dealt.
		await page.setViewportSize({ width: 1000, height: 900 });   // squeezes kingdom piles to the 88px floor
		await settleFits(page);                                     // let FitBodyText's ResizeObserver refit
		const bodyTxt = await page.evaluate(() => {
			const rows = [...document.querySelectorAll(".dm-supply .dm-card")].map((c) => {
				const el = c.querySelector(".dm-card-body");
				const name = c.querySelector(".dm-fitspan")?.textContent;
				if (!el) return { name, hasBody: false };
				const px = +parseFloat(getComputedStyle(el).fontSize).toFixed(2);
				const shown = el.textContent;
				// full rule rides in the face's title as "Name (cost) — <text>"
				// ...minus the leading "+N Card / Action / Buy / $" lines, which the face
				// draws as an icon row: the body is asked to show the REST, and says
				// which text that is in data-full.
				const full = el.dataset.full ?? (c.getAttribute("title") || "").split(" — ").slice(1).join(" — ");
				// measure the FULL text at the floor, then restore the fitter's output
				const prevF = el.style.fontSize, prevT = el.textContent;
				el.style.fontSize = "10px"; el.textContent = full;
				const fullOverflows = el.scrollHeight > el.clientHeight + 0.5;
				el.textContent = prevT; el.style.fontSize = prevF;
				return { name, hasBody: true, px, shown, bonus: !!c.querySelector(".dm-bonuses"), truncated: /…$/.test(shown),
					fullOverflows, overflow: el.scrollHeight - el.clientHeight };
			});
			const b = rows.filter((r) => r.hasBody);
			const basic = /^(Copper|Silver|Gold|Estate|Duchy|Province|Curse)$/;
			return {
				// a card that is ALL bonuses (Village, Market) has an icon row and no text left
				total: rows.length, withText: b.filter((r) => (r.shown && r.shown.length) || r.bonus).length,
				outOfBand: b.filter((r) => r.px < 9.9 || r.px > 16.1).map((r) => [r.name, r.px]),
				overflowing: b.filter((r) => r.overflow > 1).map((r) => r.name),
				short: b.filter((r) => basic.test(r.name)),
				mismatch: b.filter((r) => r.truncated !== r.fullOverflows).map((r) => [r.name, r.truncated, r.fullOverflows]),
				floorOff: b.filter((r) => r.truncated && Math.abs(r.px - 10) > 0.6).map((r) => [r.name, r.px]),
				sample: b.slice(0, 3).map((r) => [r.name, r.px, r.truncated]),
			};
		});
		check("every supply pile renders fitted body text",
			bodyTxt.total > 0 && bodyTxt.withText === bodyTxt.total, JSON.stringify(bodyTxt.sample));
		// short cards must NOT balloon (ceiling) and nothing may overflow (floor)
		check("...within the 10-16px band, short cards capped, none overflowing",
			bodyTxt.outOfBand.length === 0 && bodyTxt.overflowing.length === 0
			&& bodyTxt.short.length > 0 && bodyTxt.short.every((r) => r.px >= 15.5),
			JSON.stringify({ band: bodyTxt.outOfBand, over: bodyTxt.overflowing,
				short: bodyTxt.short.map((r) => [r.name, r.px]) }));
		// truncation is exactly "the full rule can't fit at the floor", and every
		// cut face sits at the 10px floor
		check("...truncated with an ellipsis iff the full rule can't fit at the floor",
			bodyTxt.mismatch.length === 0 && bodyTxt.floorOff.length === 0,
			JSON.stringify({ mismatch: bodyTxt.mismatch, floorOff: bodyTxt.floorOff }));

		// A BODY BOX CAN LOSE HEIGHT WITHOUT LOSING WIDTH, and FitBodyText used to skip
		// the refit when it did — its ResizeObserver guard was width-only while its fit
		// criterion (scrollHeight <= clientHeight) is a HEIGHT test. The box is `flex:1`
		// between the name and the foot, so its height is the card minus the NAME, and
		// FitText sizes that name independently.
		//
		// NONE OF THE CHECKS ABOVE CAN SEE THAT, and neither can `settleFits`: a fitter
		// that wrongly declines to refit is indistinguishable from one that has
		// converged, so the font size is stable and the text overflows anyway. It
		// reached CI as an intermittently red gate (run #779, on a commit touching only
		// Orbit files) rather than as a bug report. So drive the one input a viewport
		// resize never varies on its own: change the NAMES' size, leave every width
		// alone, and assert the bodies actually re-fit.
		// Verified non-vacuous against the unfixed component: 17 boxes changed height,
		// 0 changed width, 0 re-fitted, 8 piles left overflowing (Cellar, Harbinger,
		// Bandit and Witch among them).
		const heightOnly = await page.evaluate(async () => {
			const settled = () => new Promise((r) =>
				requestAnimationFrame(() => requestAnimationFrame(r)));
			const read = () => [...document.querySelectorAll(".dm-supply .dm-card")]
				.map((c) => {
					const el = c.querySelector(".dm-card-body");
					return el && {
						px: +parseFloat(getComputedStyle(el).fontSize).toFixed(2),
						txt: el.textContent, h: el.clientHeight,
						w: +el.getBoundingClientRect().width.toFixed(2),
						over: +(el.scrollHeight - el.clientHeight).toFixed(1),
						name: c.querySelector(".dm-fitspan")?.textContent,
					};
				}).filter(Boolean);
			const before = read();
			const names = [...document.querySelectorAll(".dm-supply .dm-card .dm-card-name")];
			const restore = names.map((n) => n.style.fontSize);
			// FitText writes the size onto .dm-card-name, so this is the same input it
			// produces — just larger than any width would ask for, which makes the
			// squeeze on the body below it unambiguous.
			for (const n of names) {
				n.style.fontSize = (parseFloat(getComputedStyle(n).fontSize) * 2.2) + "px";
			}
			await settled(); await new Promise((r) => setTimeout(r, 400)); await settled();
			const after = read();
			const out = {
				cards: after.length,
				widthMoved: after.filter((a, i) => Math.abs(a.w - before[i].w) > 0.5).length,
				heightMoved: after.filter((a, i) => a.h !== before[i].h).length,
				refitted: after.filter((a, i) => a.px !== before[i].px || a.txt !== before[i].txt).length,
				overflowing: after.filter((a) => a.over > 1).map((a) => a.name),
			};
			names.forEach((n, i) => { n.style.fontSize = restore[i]; });
			await settled(); await new Promise((r) => setTimeout(r, 400));
			return out;
		});
		check("a body box that loses HEIGHT but keeps its width still re-fits",
			heightOnly.heightMoved > 0 && heightOnly.widthMoved === 0
			&& heightOnly.refitted > 0 && heightOnly.overflowing.length === 0,
			JSON.stringify(heightOnly));

		// A THIRD OF A PIXEL IS ENOUGH TO WRAP ONE MORE LINE. The refit skipped any change
		// under half a pixel, so a box that settled in small steps kept a size chosen for a
		// slightly wider one, and the last line spilled out (Pages, 2026-12-22, Gardens).
		// Narrow every box in steps that small; it must fit at each of them.
		const hairline = await page.evaluate(async () => {
			const els = [...document.querySelectorAll(".dm-supply .dm-card .dm-card-body")];
			const was = els.map((e) => e.getBoundingClientRect().width), spilled = new Set();
			const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
			for (let k = 1; k <= 60; k++) {
				els.forEach((e, i) => { e.style.boxSizing = "border-box"; e.style.width = `${was[i] - k * 0.3}px`; });
				await frames();
				for (const e of els) if (e.scrollHeight - e.clientHeight > 1) spilled.add(e.closest(".dm-card").querySelector(".dm-fitspan")?.textContent);
			}
			const narrowed = els.filter((e, i) => was[i] - e.getBoundingClientRect().width > 15).length;
			els.forEach((e) => { e.style.width = ""; e.style.boxSizing = ""; });
			await frames();
			return { boxes: els.length, narrowed, spilled: [...spilled] };
		});
		check("a body box that narrows by less than half a pixel still re-fits",
			hairline.boxes > 0 && hairline.narrowed === hairline.boxes && hairline.spilled.length === 0, JSON.stringify(hairline));

		await page.setViewportSize({ width: 1280, height: 900 });
		await settleFits(page);

		// The log reads CHRONOLOGICALLY — oldest at the top, newest at the
		// bottom — and follows the newest line. Both the brightened line and
		// the slide-in animation key off :last-child, so a flip back to
		// newest-first would highlight and animate the wrong end silently.
		const readLog = () => page.evaluate(() => {
			const box = document.querySelector(".dm-log");
			if (!box) return null;
			const lines = [...box.querySelectorAll(".dm-log-line")].map((l) => l.textContent.trim());
			return {
				lines,
				atBottom: box.scrollHeight - box.scrollTop - box.clientHeight < 80,
				// the turn-1 marker is the OLDEST turn event, so chronological
				// order puts it near the top, never at the very end
				firstTurnIdx: [...box.querySelectorAll(".dm-log-line")]
					.findIndex((l) => l.classList.contains("dm-log-turn")),
			};
		});
		const logBefore = await readLog();

		// Right-click / press-and-hold opens the card's detail modal without
		// firing the card's PRIMARY action. Tested on an affordable Copper in
		// the buy phase, because that is the case where a plain click really
		// does buy — the pile count is the witness that it didn't.
		await page.locator(".dm-turnbtns .btn", { hasText: /to buy phase/i })
			.click({ timeout: 10_000 }).catch(() => {});
		// The buy phase has arrived once the button that got us here is gone —
		// which is the state the checks below actually need, and it lands well
		// inside the 800ms this used to sleep unconditionally.
		await until(page, () => ![...document.querySelectorAll(".dm-turnbtns .btn")]
			.some((b) => /to buy phase/i.test(b.textContent)), 800);

		const copperCount = () => page.evaluate(() => {
			const el = [...document.querySelectorAll(".dm-supply .dm-pile-slot")]
				.find((x) => x.querySelector(".dm-fitspan")?.textContent === "Copper");
			return el?.querySelector(".dm-pile-count")?.textContent ?? null;
		});
		const infoOpen = () => page.locator(".dm-cardinfo").count().then((n) => n > 0);
		const closeInfo = async () => {
			if (await infoOpen()) {
				await page.locator(".dm-backdrop").first().click({ position: { x: 5, y: 5 } });
				await sleep(250);
			}
		};
		const copper = page.locator(".dm-supply .dm-card").filter({ hasText: "Copper" }).first();
		const c0 = await copperCount();
		await copper.click({ button: "right" });
		await sleep(350);
		const rc = { opened: await infoOpen(), title: await page.locator(".dm-cardinfo-detail h2")
			.textContent().catch(() => null) };
		await closeInfo();
		const c1 = await copperCount();
		check("right-click opens the card detail without buying",
			rc.opened && rc.title === "Copper" && c0 === c1 && c0 !== null,
			JSON.stringify({ ...rc, c0, c1 }));

		// Synthetic touch hold — Playwright has no press-and-hold, and the iOS
		// path is a timer rather than a `contextmenu`, so dispatch the real
		// pointer sequence with pointerType "touch".
		const bb = await copper.boundingBox();
		const hold = (ms) => page.evaluate(async ([x, y, dur]) => {
			const el = document.elementFromPoint(x, y).closest(".dm-card");
			const mk = (type) => new PointerEvent(type, { bubbles: true, cancelable: true,
				composed: true, pointerId: 1, pointerType: "touch", isPrimary: true,
				clientX: x, clientY: y });
			el.dispatchEvent(mk("pointerdown"));
			await new Promise((r) => setTimeout(r, dur));
			el.dispatchEvent(mk("pointerup"));
			el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true,
				clientX: x, clientY: y }));
		}, [bb.x + bb.width / 2, bb.y + bb.height / 2, ms]);

		await hold(650);
		await sleep(350);
		const heldOpen = await infoOpen();
		await closeInfo();
		const c2 = await copperCount();
		check("press-and-hold opens the card detail without buying",
			heldOpen && c1 === c2, JSON.stringify({ heldOpen, c1, c2 }));

		// ...and the gesture must not eat an ordinary tap.
		await hold(80);
		// A tap BUYS, so the witness is the pile count moving. Waiting for that
		// is both faster and stricter than sleeping 800ms and hoping.
		await until(page, (was) => {
			const el = [...document.querySelectorAll(".dm-supply .dm-pile-slot")]
				.find((x) => x.querySelector(".dm-fitspan")?.textContent === "Copper");
			return (el?.querySelector(".dm-pile-count")?.textContent ?? null) !== was;
		}, 800, c2);
		const c3 = await copperCount();
		const tapOpened = await infoOpen();
		await closeInfo();
		check("a short tap still buys, and opens nothing",
			c2 !== c3 && !tapOpened, JSON.stringify({ c2, c3, tapOpened }));

		// That buy ALWAYS logs (unlike the phase click, which logs nothing the
		// client renders — anchoring here instead of there is what makes this
		// deterministic rather than deal-dependent). Chronological order means
		// the log only ever grows at the END, so everything on screen before
		// the buy must still be there, in order, as a PREFIX of the new list.
		// Asserting a specific "newest line" can't work — the bot moves too.
		const logAfter = await readLog();
		const grewAtEnd = !!logBefore && !!logAfter
			&& logAfter.lines.length > logBefore.lines.length
			&& logBefore.lines.every((t, i) => logAfter.lines[i] === t);
		check("the log runs oldest-to-newest — new lines are APPENDED at the bottom",
			grewAtEnd, JSON.stringify({
				before: logBefore?.lines.slice(-3), after: logAfter?.lines.slice(-5),
			}));

		// ...and it FOLLOWS that newest line, including after a scroll the
		// READER did not cause. The list renders only the newest 200 lines, so
		// past 200 entries every turn evicts lines off the top and Chrome's
		// scroll ANCHORING pulls scrollTop back on its own to hold the visible
		// text still. Reading that as "they scrolled up to re-read" latched the
		// log in place for the rest of the game — and only on a PC, because iOS
		// Safari implements no scroll anchoring. Simulated directly (a scroll
		// with no preceding gesture) rather than by playing 200 turns, and the
		// log is forced to overflow so the check can't be vacuous on a short one.
		// force a scroller regardless of how much this deal has logged, and start
		// it pinned at the bottom so the move away from it is a REAL change the
		// browser reports (React sets no style prop on this element, so the
		// inline max-height survives every re-render)
		await page.evaluate(() => {
			const el = document.querySelector(".dm-log");
			el.style.maxHeight = "60px";
			el.scrollTop = el.scrollHeight;
		});
		await sleep(200);
		const logPre = await page.evaluate(() => {
			const el = document.querySelector(".dm-log");
			if (!el) return null;
			el.scrollTop = 0;   // ...as scroll anchoring does: no gesture, real event
			return { n: el.querySelectorAll(".dm-log-line").length,
				canScroll: el.scrollHeight > el.clientHeight + 4 };
		});
		await sleep(300);       // let that scroll event dispatch
		// ending the turn is the reliable log generator here — the buy phase is
		// already spent by the tap test above, and the bot's reply logs plenty
		await page.locator(".dm-turnbtns .btn", { hasText: /end turn/i })
			.click({ timeout: 10_000 }).catch(() => {});
		// The check below needs the log to have GROWN (follow.n > logPre.n) and
		// to have settled at the bottom, so wait for exactly that instead of
		// sleeping long enough for the bot's whole reply. The cap is the old
		// 2500ms, so a slow bot still gets the window it had.
		await until(page, (n) => document.querySelectorAll(".dm-log .dm-log-line").length > n,
			2500, logPre?.n ?? 0);
		// ...then let the follow-scroll land before the gap is measured.
		await settle(page, () => {
			const el = document.querySelector(".dm-log");
			return el ? [el.querySelectorAll(".dm-log-line").length, Math.round(el.scrollTop)] : null;
		});
		const follow = await page.evaluate(() => {
			const el = document.querySelector(".dm-log");
			const r = { gap: +(el.scrollHeight - el.scrollTop - el.clientHeight).toFixed(1),
				n: el.querySelectorAll(".dm-log-line").length };
			el.style.maxHeight = "";
			return r;
		});
		check("the log still follows the newest line after a scroll the reader did not cause",
			!!logPre && logPre.canScroll && follow.n > logPre.n && follow.gap < 48,
			JSON.stringify({ canScroll: logPre?.canScroll, lines: [logPre?.n, follow.n],
				gapFromBottom: follow.gap }));

		// Phone width stacks your piles / hand / buttons into one column, and the
		// count pills hang BELOW their slot — so "hand N" landed on top of the
		// buttons (measured 6px into them). Nothing in the column may overlap.
		await page.setViewportSize({ width: 390, height: 844 });
		await settleFits(page);
		const mob = await page.evaluate(() => {
			const pill = document.querySelector(".dm-myhand .dm-pile-count");
			const btns = document.querySelector(".dm-turnbtns");
			if (!pill || !btns) return { missing: true };
			const p = pill.getBoundingClientRect(), b = btns.getBoundingClientRect();
			// ...and lifting it must not push it onto a card's own text
			let onCard = null;
			for (const el of document.querySelectorAll(".dm-me .dm-types, .dm-me .dm-cost")) {
				if (!el.textContent.trim()) continue;
				const r = el.getBoundingClientRect();
				if (p.top < r.bottom && p.bottom > r.top && p.left < r.right && p.right > r.left) {
					onCard = el.className; break;
				}
			}
			return { overlapWithButtons: +(p.bottom - b.top).toFixed(1), onCard };
		});
		check("on a phone the hand count clears the buttons and the cards",
			!mob.missing && mob.overlapWithButtons < 0 && !mob.onCard, JSON.stringify(mob));
		await page.setViewportSize({ width: 1280, height: 900 });
		await settleFits(page);
	}
	check("no page errors while rendering the board", errors.length === 0,
		errors[0]?.slice(0, 160) || "");
	await ctx.close();
}

// An Adventures-only board deals at least one Event on 99.65% of seeds
// (measured over 20k), so this asserts the BICONDITIONAL rather than
// demanding one: a face implies a well-formed row, and no face implies no
// row. Never deal-dependent, and it exercises the real render path on all
// but ~1 run in 300 — the same shape as the body-text truncation check.
export async function dmAdventures(log) {
	const ctx = await browser.newContext();
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "adv-harness", name: "Adv", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};

	await page.goto(`http://localhost:${PORT}/dontminion`, { waitUntil: "networkidle" });
	await page.waitForSelector(".dm", { timeout: 25_000 }).catch(() => {});
	await page.getByRole("button", { name: /new game|create/i }).first()
		.click({ timeout: 15_000 }).catch(() => {});
	await page.waitForSelector(".dm-checks", { timeout: 15_000 }).catch(() => {});
	// Adventures ON, Base Set OFF — an Adventures-only pool, so the Event
	// deal is over the set that actually has Events.
	for (const label of ["Adventures", "Base Set"]) {
		await page.locator(".dm-checks .dm-check", { hasText: label }).first()
			.click({ timeout: 10_000 }).catch(() => {});
	}
	const picked = await page.evaluate(() =>
		[...document.querySelectorAll(".dm-checks .dm-check-on")].map((b) => b.textContent.trim()));
	check("the Adventures expansion is selectable",
		picked.length === 1 && /Adventures/.test(picked[0]), JSON.stringify(picked));
	await page.locator(".cm-create").click({ timeout: 15_000 }).catch(() => {});
	const dealt = await page.waitForSelector(".dm-supply .dm-card", { timeout: 30_000 })
		.then(() => true).catch(() => false);
	check("an Adventures game deals a board", dealt);

	if (dealt) {
		const ls = await page.evaluate(() => {
			const row = document.querySelector(".dm-lscape-row");
			const faces = [...document.querySelectorAll(".dm-lscape")];
			const supply = document.querySelector(".dm-supply");
			return {
				rows: document.querySelectorAll(".dm-lscape-row").length,
				firstChildIsRow: !!row && supply.firstElementChild === row,
				insideBoard: !!row
					&& row.getBoundingClientRect().width <= supply.getBoundingClientRect().width + 1,
				faces: faces.map((f) => ({
					name: f.querySelector(".dm-ls-name")?.textContent || "",
					cost: f.querySelector(".dm-ls-cost")?.textContent || "",
					kind: f.querySelector(".dm-ls-kind")?.textContent || "",
					text: (f.querySelector(".dm-ls-text")?.textContent || "").length,
					overflows: f.scrollHeight > f.clientHeight + 1,
				})),
			};
		});
		const wellFormed = ls.faces.length > 0
			&& ls.rows === 1 && ls.firstChildIsRow && ls.insideBoard
			&& ls.faces.every((f) => f.name && /^\$\d+$/.test(f.cost) && f.kind
				&& f.text > 0 && !f.overflows);
		check("an Event renders in the landscape row, above the Supply and inside it",
			ls.faces.length === 0 ? ls.rows === 0 : wellFormed, JSON.stringify(ls));
	}
	check("no page errors on an Adventures board", errors.length === 0,
		errors[0]?.slice(0, 160) || "");
	await ctx.close();
}

// ── a REAL Empires board (ph. 8): landmarks and Debt prices ───────────────
// Two render paths arrive with this set and neither existed before it:
//   * a LANDMARK in the landscape row — a landscape that is never bought, so
//     it prints NO price at all and shows its VP store instead. The
//     Adventures block above asserts every face carries a `$N`, which is
//     exactly the assumption a landmark breaks;
//   * a DEBT price on a Supply face — an orange hexagon, and for the four
//     {ND} Actions it REPLACES the coin cost rather than sitting beside it
//     (Engineer is {4D}, not "$0 + 4D"), so a board full of them must not
//     render a row of misleading zeroes.
// Both are asserted as well-formedness biconditionals rather than demanding
// a particular deal, the same shape the rest of this file uses.
export async function dmEmpires(log) {
	const ctx = await browser.newContext();
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "emp-harness", name: "Emp", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};

	await page.goto(`http://localhost:${PORT}/dontminion`, { waitUntil: "networkidle" });
	await page.waitForSelector(".dm", { timeout: 25_000 }).catch(() => {});
	await page.getByRole("button", { name: /new game|create/i }).first()
		.click({ timeout: 15_000 }).catch(() => {});
	await page.waitForSelector(".dm-checks", { timeout: 15_000 }).catch(() => {});
	for (const label of ["Empires", "Base Set"]) {
		await page.locator(".dm-checks .dm-check", { hasText: label }).first()
			.click({ timeout: 10_000 }).catch(() => {});
	}
	const picked = await page.evaluate(() =>
		[...document.querySelectorAll(".dm-checks .dm-check-on")].map((b) => b.textContent.trim()));
	check("the Empires expansion is selectable",
		picked.length === 1 && /Empires/.test(picked[0]), JSON.stringify(picked));
	await page.locator(".cm-create").click({ timeout: 15_000 }).catch(() => {});
	const dealt = await page.waitForSelector(".dm-supply .dm-card", { timeout: 30_000 })
		.then(() => true).catch(() => false);
	check("an Empires game deals a board", dealt);

	if (dealt) {
		const board = await page.evaluate(() => {
			const faces = [...document.querySelectorAll(".dm-lscape")].map((f) => ({
				name: f.querySelector(".dm-ls-name")?.textContent || "",
				kind: f.querySelector(".dm-ls-kind")?.textContent || "",
				cost: f.querySelector(".dm-ls-cost")?.textContent || "",
				vp: f.querySelector(".dm-ls-vp")?.textContent || "",
				text: (f.querySelector(".dm-ls-text")?.textContent || "").length,
				overflows: f.scrollHeight > f.clientHeight + 1,
			}));
			const debts = [...document.querySelectorAll(".dm-supply .dm-card")]
				.filter((c) => c.querySelector(".dm-cost-d"))
				.map((c) => ({
					badge: c.querySelector(".dm-cost-d text")?.textContent || "",
					solo: !!c.querySelector(".dm-cost-d-solo"),
					coin: c.querySelector(".dm-cost")?.textContent || "",
				}));
			return { rows: document.querySelectorAll(".dm-lscape-row").length, faces, debts };
		});
		// every face is well formed, and a landmark prints NO price
		const facesOk = board.faces.every((f) =>
			f.name && f.kind && f.text > 0 && !f.overflows
			&& (f.kind === "landmark"
				? f.cost === ""
				: /^\$\d+( \+ \d+D)?$|^\d+D$/.test(f.cost)));
		check("a landmark renders with a VP store and no price at all",
			board.faces.length === 0
				? board.rows === 0
				: board.rows === 1 && facesOk,
			JSON.stringify(board.faces));
		// a Debt badge is a positive number, and a {ND} card shows NO coin
		check("a Debt-costed pile shows a Debt badge instead of a misleading $0",
			board.debts.every((d) => /^[1-9]\d*$/.test(d.badge)
				&& (d.solo ? d.coin === "" : d.coin !== "")),
			JSON.stringify(board.debts));
	}
	check("no page errors on an Empires board", errors.length === 0,
		errors[0]?.slice(0, 160) || "");
	await ctx.close();
}

// ── a REAL Renaissance board (ph. 9): PROJECTS and the Villagers mat ──────
// Two more render paths this set adds, neither reachable before it:
//   * a PROJECT in the landscape row. It prints a price like an Event but
//     is bought ONCE and then permanent, marked by a per-player CUBE — so
//     the row must render cube dots for owners and none for a fresh board.
//     The Empires block above asserts a landmark prints no price; a project
//     does print one, which is the other side of that biconditional.
//   * the VILLAGERS counter in the resource bar, whose SPEND control is
//     driven by the server's `spendable` (Villagers are Action-phase only)
//     rather than by any client-side rule.
// Written as well-formedness assertions rather than demanding a particular
// deal, the same shape as the rest of this file.
export async function dmRenaissance(log) {
	const ctx = await browser.newContext();
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "ren-harness", name: "Ren", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};

	await page.goto(`http://localhost:${PORT}/dontminion`, { waitUntil: "networkidle" });
	await page.waitForSelector(".dm", { timeout: 25_000 }).catch(() => {});
	await page.getByRole("button", { name: /new game|create/i }).first()
		.click({ timeout: 15_000 }).catch(() => {});
	await page.waitForSelector(".dm-checks", { timeout: 15_000 }).catch(() => {});
	for (const label of ["Renaissance", "Base Set"]) {
		await page.locator(".dm-checks .dm-check", { hasText: label }).first()
			.click({ timeout: 10_000 }).catch(() => {});
	}
	const picked = await page.evaluate(() =>
		[...document.querySelectorAll(".dm-checks .dm-check-on")].map((b) => b.textContent.trim()));
	// the ph.-3 lesson: the picker used to map a literal list, so a shipped
	// set could be correct on the backend and unpickable in the UI
	check("the Renaissance expansion is selectable",
		picked.length === 1 && /Renaissance/.test(picked[0]), JSON.stringify(picked));
	await page.locator(".cm-create").click({ timeout: 15_000 }).catch(() => {});
	const dealt = await page.waitForSelector(".dm-supply .dm-card", { timeout: 30_000 })
		.then(() => true).catch(() => false);
	check("a Renaissance game deals a board", dealt);

	if (dealt) {
		const board = await page.evaluate(() => {
			const faces = [...document.querySelectorAll(".dm-lscape")].map((f) => ({
				name: f.querySelector(".dm-ls-name")?.textContent || "",
				kind: f.querySelector(".dm-ls-kind")?.textContent || "",
				cost: f.querySelector(".dm-ls-cost")?.textContent || "",
				cubes: f.querySelectorAll(".dm-cube").length,
				text: (f.querySelector(".dm-ls-text")?.textContent || "").length,
				overflows: f.scrollHeight > f.clientHeight + 1,
			}));
			return { rows: document.querySelectorAll(".dm-lscape-row").length, faces };
		});
		// a PROJECT renders like a purchasable landscape and, on a fresh
		// board, carries NO cube — nobody has bought one yet
		const projects = board.faces.filter((f) => f.kind === "project");
		check("a Project renders with a price, its text and no cube yet",
			board.faces.length === 0
				? board.rows === 0
				: board.rows === 1 && projects.every((f) =>
					f.name && f.text > 0 && !f.overflows
					&& /^\$\d+$/.test(f.cost) && f.cubes === 0),
			JSON.stringify(board.faces));
	}
	check("no page errors on a Renaissance board", errors.length === 0,
		errors[0]?.slice(0, 160) || "");
	await ctx.close();
}

// ── a REAL Menagerie board (ph. 10): WAYS and the Exile mat ───────────────
// The set is only creatable if `main.KNOWN_EXPANSIONS` carries it — which is
// exactly what Renaissance shipped without, and what nothing in the Python
// suite could see (the engine's own KINGDOM had the set, so every engine
// test passed while the create request silently fell back to base+intrigue).
// This block is the browser half of that guard.
//
// The new render path is a WAY: a landscape that is CONSULTED, never bought,
// so it must print NO price. A Way's `cost` field is inert (`way` is not in
// BUYABLE_LANDSCAPE_KINDS), so rendering its $0 would read as "free to buy"
// for something there is no move for — the same biconditional the Empires
// block asserts for landmarks and the Renaissance block for projects.
export async function dmMenagerie(log) {
	const ctx = await browser.newContext();
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "men-harness", name: "Men", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};

	await page.goto(`http://localhost:${PORT}/dontminion`, { waitUntil: "networkidle" });
	await page.waitForSelector(".dm", { timeout: 25_000 }).catch(() => {});
	await page.getByRole("button", { name: /new game|create/i }).first()
		.click({ timeout: 15_000 }).catch(() => {});
	await page.waitForSelector(".dm-checks", { timeout: 15_000 }).catch(() => {});
	for (const label of ["Menagerie", "Base Set"]) {
		await page.locator(".dm-checks .dm-check", { hasText: label }).first()
			.click({ timeout: 10_000 }).catch(() => {});
	}
	const picked = await page.evaluate(() =>
		[...document.querySelectorAll(".dm-checks .dm-check-on")].map((b) => b.textContent.trim()));
	check("the Menagerie expansion is selectable",
		picked.length === 1 && /Menagerie/.test(picked[0]), JSON.stringify(picked));
	await page.locator(".cm-create").click({ timeout: 15_000 }).catch(() => {});
	const dealt = await page.waitForSelector(".dm-supply .dm-card", { timeout: 30_000 })
		.then(() => true).catch(() => false);
	check("a Menagerie game deals a board", dealt);

	if (dealt) {
		const board = await page.evaluate(() => {
			const faces = [...document.querySelectorAll(".dm-lscape")].map((f) => ({
				kind: f.querySelector(".dm-ls-kind")?.textContent || "",
				name: f.querySelector(".dm-ls-name")?.textContent || "",
				cost: f.querySelector(".dm-ls-cost")?.textContent || "",
				title: f.getAttribute("title") || "",
				text: (f.querySelector(".dm-ls-text")?.textContent || "").length,
				overflows: f.scrollHeight > f.clientHeight + 1,
			}));
			return { rows: document.querySelectorAll(".dm-lscape-row").length, faces };
		});
		const ways = board.faces.filter((f) => f.kind === "way");
		// A Way prints its name and rules text but NO price — in the face AND
		// in the tooltip, which the CSS `display:none` could never cover.
		check("a Way renders with its text and no price at all",
			ways.every((f) => f.name && f.text > 0 && !f.overflows
				&& f.cost === "" && !/\$/.test(f.title.split("\n")[0])),
			JSON.stringify(ways));
		// ...and the row itself is well-formed whatever the deal produced
		check("the Menagerie landscape row is well-formed",
			board.faces.length === 0 ? board.rows === 0 : board.rows === 1,
			JSON.stringify(board.faces.map((f) => f.kind)));
		// The Exile mat is a public per-seat zone that SCORES, so it renders
		// for every seat — but only once something is on it, exactly like the
		// Tavern mat. A fresh board must show none rather than an empty chip.
		const chips = await page.evaluate(() =>
			[...document.querySelectorAll(".dm-mat-chip")].map((c) => c.getAttribute("title") || ""));
		check("a fresh board shows no empty Exile chip",
			!chips.some((t) => /Exile/i.test(t)), JSON.stringify(chips));
	}
	check("no page errors on a Menagerie board", errors.length === 0,
		errors[0]?.slice(0, 160) || "");
	await ctx.close();
}

// ── Dontminion: the detail modal is not card-only ─────────────────────────
// A Dominion table is not only cards, and everything else on it used to be
// unreadable: an Event's text is CLIPPED by its own face, a Landmark is never
// bought so nothing ever opens it, and an Artifact nobody has taken yet
// appears NOWHERE on the board at all. This block drives the three paths that
// fixed that:
//   1. the info gesture (right-click) on a LANDSCAPE — not a card face;
//   2. the same gesture on a resource COUNTER, which carries spend buttons,
//      so the gesture has to win without swallowing the button;
//   3. the Kingdom browser's landscape + Artifact sections.
//
// Both the landscape deal and the Artifact roster are RANDOM (p11 deals 0-2
// landscapes; Artifacts exist only if a Border Guard / Flag Bearer /
// Treasurer / Swashbuckler was dealt), so the rig re-deals until it has a
// board that exercises both rather than asserting whatever turned up — a
// pass on an empty board would be a green tick over nothing. Renaissance
// alone deals a landscape ~99.9% of the time and a bearer ~89%, so 8 attempts
// miss with probability ~1e-8; missing FAILS, it does not skip.
export async function dmInfoModal(log) {
	const ctx = await browser.newContext();
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "dminfo-harness", name: "Info", guest: true })));
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (e) => errors.push(String(e)));
	const check = (name, cond, detail = "") => {
		if (cond) log(`  OK   ${name}`);
		else { shell.push(name); log(`  FAIL ${name}  ${detail}`); }
	};
	// cards.ARTIFACTS' `by` column, the other way round: which Artifacts a
	// game must keep available, given the kingdom it dealt.
	const ARTIFACT_BY = {
		"Flag Bearer": ["Flag"], "Border Guard": ["Horn", "Lantern"],
		Treasurer: ["Key"], Swashbuckler: ["Treasure Chest"],
	};
	const readBoard = () => page.evaluate(() => ({
		kingdom: [...document.querySelectorAll(".dm-supply .dm-kingdom .dm-card .dm-fitspan")]
			.map((s) => s.textContent.trim()),
		landscapes: [...document.querySelectorAll(".dm-lscape-row .dm-ls-name")]
			.map((s) => s.textContent.trim()),
	}));

	let board = null;
	for (let attempt = 0; attempt < 8 && !board; attempt++) {
		await page.goto(`http://localhost:${PORT}/dontminion`, { waitUntil: "networkidle" });
		await page.waitForSelector(".dm", { timeout: 25_000 }).catch(() => {});
		await page.getByRole("button", { name: /new game|create/i }).first()
			.click({ timeout: 15_000 }).catch(() => {});
		await page.waitForSelector(".dm-checks", { timeout: 15_000 }).catch(() => {});
		// Renaissance ONLY: the densest landscape pool we ship, and the only
		// set with Artifacts — mixing Base back in halves both odds.
		for (const label of ["Renaissance", "Base Set"]) {
			await page.locator(".dm-checks .dm-check", { hasText: label }).first()
				.click({ timeout: 10_000 }).catch(() => {});
		}
		await page.locator(".cm-create").click({ timeout: 15_000 }).catch(() => {});
		const dealt = await page.waitForSelector(".dm-supply .dm-card", { timeout: 30_000 })
			.then(() => true).catch(() => false);
		if (!dealt) continue;
		const b = await readBoard();
		const wanted = b.kingdom.filter((n) => ARTIFACT_BY[n]);
		if (b.landscapes.length && wanted.length) board = { ...b, wanted };
	}
	check("a Renaissance deal with both a landscape and an Artifact was reached",
		!!board, "8 deals produced none — see the block comment");
	if (!board) { await ctx.close(); return; }

	const expectArtifacts = [...new Set(board.wanted.flatMap((n) => ARTIFACT_BY[n]))].sort();

	// 1 — right-click a landscape. The plain click is BUY (or the info modal
	//     when it isn't buyable); the hold/right-click must read it either way.
	await page.locator(".dm-lscape-row .dm-lscape").first().click({ button: "right", timeout: 10_000 });
	const ls = await page.evaluate(() => {
		const m = document.querySelector(".dm-cardinfo");
		return m && {
			title: m.querySelector("h2")?.textContent.trim() || "",
			meta: m.querySelector(".dm-cardinfo-meta")?.textContent.trim() || "",
			text: m.querySelector(".dm-cardinfo-text")?.textContent.trim() || "",
			face: !!m.querySelector(".dm-cardinfo-lscape .dm-lscape"),
		};
	});
	check("right-clicking an Event/Project opens its detail modal",
		!!ls && ls.title === board.landscapes[0] && ls.face, JSON.stringify(ls));
	// The KIND blurb ("a Project is bought once, with a Buy…") is the half no
	// card prints, so it has to lead the text, above the card's own words.
	check("...leading with what that kind of landscape IS",
		!!ls && /\b(Event|Project|Landmark|Way|Trait|Prophecy)\b/.test(ls.text)
			&& ls.text.length > 120 && !!ls.meta, JSON.stringify(ls?.text?.slice(0, 120)));
	await page.locator(".dm-cardinfo .btn").click({ timeout: 10_000 });

	// 2 — a resource counter. It OWNS its click (the spend buttons live inside
	//     it), so this is the case the gesture has to win without eating them.
	await page.waitForSelector(".dm-resbar .dm-chip-info", { timeout: 25_000 });
	await page.locator(".dm-resbar .dm-chip-info").first().click({ button: "right", timeout: 10_000 });
	const counter = await page.evaluate(() => {
		const m = document.querySelector(".dm-cardinfo");
		return m && {
			title: m.querySelector("h2")?.textContent.trim() || "",
			text: m.querySelector(".dm-cardinfo-text")?.textContent.trim() || "",
			emblem: !!m.querySelector(".dm-cardinfo-emblem"),
		};
	});
	check("right-clicking a resource counter explains it too",
		!!counter && counter.title.length > 0 && counter.text.length > 60 && counter.emblem,
		JSON.stringify(counter));
	await page.locator(".dm-cardinfo .btn").click({ timeout: 10_000 });

	// 3 — the Kingdom browser. Landscapes are dealt WITH the kingdom, and an
	//     untaken Artifact has no other home on the whole screen.
	await page.locator(".dm-kingdom-btn").click({ timeout: 10_000 });
	await page.waitForSelector(".dm-kingdom-modal", { timeout: 10_000 });
	const kg = await page.evaluate(() => {
		const m = document.querySelector(".dm-kingdom-modal");
		return {
			heads: [...m.querySelectorAll("h3")].map((h) => h.textContent.trim()),
			landscapes: [...m.querySelectorAll(".dm-kgrid-wide .dm-lscape:not(.dm-ls-artifact) .dm-ls-name")]
				.map((s) => s.textContent.trim()).sort(),
			artifacts: [...m.querySelectorAll(".dm-ls-artifact .dm-ls-name")]
				.map((s) => s.textContent.replace("🏳", "").trim()).sort(),
			notes: m.querySelectorAll(".dm-kg-note").length,
		};
	});
	check("the Kingdom lists the Events/Projects it was dealt",
		JSON.stringify(kg.landscapes) === JSON.stringify([...board.landscapes].sort())
			&& kg.heads.some((h) => /Events|Projects|Landmarks|Ways/.test(h)) && kg.notes > 0,
		JSON.stringify(kg));
	// The exact roster, derived from the DEALT kingdom rather than hardcoded:
	// this is the check that would have caught the old board, where Lantern
	// and Horn existed in the rules and nowhere in the UI.
	check("...and every Artifact this game keeps, held or not",
		JSON.stringify(kg.artifacts) === JSON.stringify(expectArtifacts)
			&& kg.heads.includes("Artifacts"),
		`${JSON.stringify(kg.artifacts)} vs ${JSON.stringify(expectArtifacts)} from ${JSON.stringify(board.wanted)}`);
	await page.locator(".dm-ls-artifact").first().click({ timeout: 10_000 });
	const art = await page.evaluate(() => {
		const m = document.querySelector(".dm-cardinfo");
		return m && {
			title: m.querySelector("h2")?.textContent.trim() || "",
			meta: m.querySelector(".dm-cardinfo-meta")?.textContent.trim() || "",
			text: m.querySelector(".dm-cardinfo-text")?.textContent.trim() || "",
		};
	});
	check("an Artifact row opens its rules and says who holds it",
		!!art && expectArtifacts.includes(art.title)
			&& /not taken yet|has it|held by/.test(art.meta) && art.text.length > 80,
		JSON.stringify(art));

	check("no page errors reading the board's non-card things", errors.length === 0,
		errors[0]?.slice(0, 160) || "");
	await ctx.close();
}
