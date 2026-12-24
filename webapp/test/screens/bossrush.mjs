import { PORT, until, browser, shell } from "./harness.mjs";

// BOX PUZZLES — three things only a browser run can hold together:
//  1. engine.js against the REFERENCE's answers (boxpuzzles/tests/fixtures/parity.json),
//     the same file engine.py is tested against in pytest — the two engines meet here;
//  2. a guest playing a box on a phone: the counter, a wrong corner button resetting
//     the box (the only reset there is), the box opening — and NO PROSE anywhere on
//     the page, which is the owner's call and the thing most likely to creep back;
//  3. a REGISTERED solve posted to the real backend, which replays the presses
//     through engine.py before it counts — so a drift between the two engines fails
//     here as a refused solve — and the blue "fewest moves" row that only its owner
//     sees (checked again from a second viewer, who must not see it).
export async function bossRushPlay(log) {
	const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
	await ctx.addInitScript(() => localStorage.setItem("spender_user",
		JSON.stringify({ id: "boss-rush-harness", name: "Wren", guest: true })));
	// The sounds are synthesised (bossrush/sound.js), so "a sound played" is "an
	// oscillator or a noise source was made": count the voices the page makes.
	await ctx.addInitScript(() => {
		window.__voices = 0;
		const AC = window.AudioContext || window.webkitAudioContext;
		if (!AC) return;
		for (const name of ["createOscillator", "createBufferSource"]) {
			const make = AC.prototype[name];
			AC.prototype[name] = function (...args) { window.__voices++; return make.apply(this, args); };
		}
	});
	const page = await ctx.newPage();
	const errors = [];
	page.on("pageerror", (error) => errors.push(error.message));
	const voices = () => page.evaluate(() => window.__voices);
	// The arena writes its MP readout from a drawn frame: on a slow frame it is not
	// there yet (a null read failed the render gate, 2026-11-27/28), so step the
	// page's clock until it is.
	const mpOf = async (cv) => {
		for (let k = 0; k < 40; k++) {
			const text = await cv.getAttribute("data-resource");
			if (text) return text.split(" / ").map(Number);
			await page.clock.runFor(50);
		}
		throw new Error("The arena never wrote its MP readout");
	};
	let order, firstId, runsOpened = 0;
	// Use the real routes, rooms and portal positions. Reduce HP so this test
	// exercises the clear flow without having to win three full-length fights.
	await page.route("**/bossrush/runs", async (route) => {
		const response = await route.fetch();
		const run = await response.json();
		order = run.stages.map((d) => d.name);
		firstId = run.stages[0]?.id;
		runsOpened++;
		for (const d of run.stages) d.scale = { hp: 0.003, dmg: 0, speed: 0 };
		await route.fulfill({ response, json: run });
	});
	// The board's first answer says this guest's best ranks 12th (bossrush/api.py `you`),
	// and it asks as this device: the guest id rides along without My best.
	let rankAsked = null;
	await page.route("**/bossrush/leaderboard?*", async (route) => {
		if (rankAsked !== null) return route.fallback();
		rankAsked = new URL(route.request().url()).searchParams;
		await route.fulfill({ json: { you: { rank: 12, elapsed_ms: 83456 }, entries: [] } });
	});
	try {
		await page.clock.install();
		await page.addInitScript(() => { window.__films = 0; window.addEventListener("bossrush:film", () => window.__films++); });
		await page.goto(`http://localhost:${PORT}/bossrush`);
		// A fresh device: nothing remembered, so the Ranger, the first set and a random order.
		const startRun = page.getByRole("button", { name: "Start run" });
		const summary = page.locator(".br-start-summary");
		await summary.waitFor();                          // the sets have loaded
		const rank = page.locator(".br-board-you");
		await rank.waitFor();
		if (await rank.innerText() !== "Your best: #12 · 1:23.456" || rankAsked.get("guest") !== "boss-rush-harness" || rankAsked.get("mine"))
			throw new Error(`The rank line reads "${await rank.innerText()}" for ${rankAsked}`);
		// How to play, from the header, on the shared rules panel.
		await page.getByRole("button", { name: "Rules" }).click();
		const rules = page.getByRole("dialog", { name: "How to play — Boss Rush" });
		await rules.waitFor();
		const sections = await rules.locator(".rl-sec h4").allInnerTexts();
		if (sections[0] !== "Goal of the Game" || sections[1] !== "Setup" || sections.length < 5)
			throw new Error(`How to play reads: ${sections.join(" / ")}`);
		await rules.getByRole("button", { name: "Got it" }).click();
		await rules.waitFor({ state: "detached" });
		if (await page.getByRole("button", { name: /^Ranger/ }).getAttribute("aria-pressed") !== "true" || await startRun.isDisabled())
			throw new Error("A fresh device should start ready, as the Ranger");
		if (await summary.innerText() !== "Ranger · Rift Trio · Random order") throw new Error(`The start line reads "${await summary.innerText()}"`);
		// The first boss belongs to the chosen set: a boss on another card picks that set,
		// and choosing a set again leaves no boss picked on the card left behind.
		const glass = page.getByRole("group", { name: "Crypt Trio: first boss" }).getByRole("button", { name: "The Glassweaver first" });
		await glass.click();
		if (await summary.innerText() !== "Ranger · Crypt Trio · The Glassweaver first") throw new Error(`The start line reads "${await summary.innerText()}"`);
		await page.getByRole("button", { name: /^Rift Trio/ }).click();
		if (await glass.getAttribute("aria-pressed") !== "false" || await summary.innerText() !== "Ranger · Rift Trio · Random order")
			throw new Error("Choosing another set left the Glassweaver picked");
		// A boss tile toggles: picked it comes first, clicked again the order is random.
		const pyre = page.getByRole("group", { name: "Rift Trio: first boss" }).getByRole("button", { name: "The Pyre first" });
		await pyre.click();
		await pyre.click();
		if (await pyre.getAttribute("aria-pressed") !== "false" || await summary.innerText() !== "Ranger · Rift Trio · Random order")
			throw new Error("Clicking the first boss again did not go back to a random order");
		await pyre.click();
		if (await summary.innerText() !== "Ranger · Rift Trio · The Pyre first") throw new Error(`The start line reads "${await summary.innerText()}"`);
		if (runsOpened) throw new Error("Picking a set or a first boss opened a run");
		// A pick sounds; with the sound off it does not, and the toggle turns it back on.
		const ranger = page.getByRole("button", { name: /^Ranger/ });
		let heard = await voices();
		await ranger.click();
		if (await voices() <= heard) throw new Error("Picking a hero made no sound");
		await page.getByRole("button", { name: "Turn sound off" }).click();
		heard = await voices();
		await ranger.click();
		if (await voices() !== heard) throw new Error("A pick sounded with the sound off");
		await page.getByRole("button", { name: "Turn sound on" }).click();
		const runVoices = await voices();
		// Between bosses the next rift opens without waiting on the server: the first
		// clear's connection drops (request() retries it) and the retry is HELD until
		// Boss 2 is on screen. The posted time at the end proves the queue still
		// reached the server in order (the last clear is refused before the others).
		let clearTries = 0, releaseClear, clearHeld = true;
		const clearGate = new Promise((resolve) => { releaseClear = resolve; });
		await page.route(/\/bossrush\/runs\/[^/]+\/clears\/1\?/, async (route) => {
			if (++clearTries === 1) return route.abort("connectionreset");
			await clearGate;
			await route.continue();
		});
		await startRun.click();
		// Written once the run has opened, not on the click.
		await page.locator(".br-stage").filter({ hasText: "Boss 1 / 3" }).waitFor();
		const remembered = await page.evaluate(() => localStorage.getItem("bossrush.lastPicks"));
		if (remembered !== JSON.stringify({ character: "ranger", set: "rift-trio", first: { "rift-trio": "ashen" } }))
			throw new Error(`The menu did not remember this run's picks: ${remembered}`);
		for (let i = 0; i < 3; i++) {
			await page.locator(".br-stage").filter({ hasText: `Boss ${i + 1} / 3` }).waitFor();
			if (i === 1) {
				if (!clearHeld) throw new Error("The first clear was answered before Boss 2 opened");
				clearHeld = false;
				releaseClear();
			}
			const canvas = page.getByRole("img", { name: `${order[i]} boss arena` });
			const box = await canvas.boundingBox();
			if (i === 0) {
				await page.clock.runFor(100);
				// A hidden tab pauses the run (its fight freezes, so its clock must too);
				// coming back finds the Paused panel, and Resume carries on.
				const setHidden = (hidden) => page.evaluate((value) => {
					Object.defineProperty(document, "hidden", { value, configurable: true });
					Object.defineProperty(document, "visibilityState", { value: value ? "hidden" : "visible", configurable: true });
					document.dispatchEvent(new Event("visibilitychange"));
				}, hidden);
				await setHidden(true);
				const hiddenPause = page.getByRole("dialog", { name: "Paused" });
				await hiddenPause.waitFor({ timeout: 2000 }).catch(() => { throw new Error("Hiding the tab did not pause the run"); });
				await setHidden(false);
				await hiddenPause.getByRole("button", { name: "Resume" }).click();
				await hiddenPause.waitFor({ state: "detached" });
				await page.keyboard.press("Escape");
				const pause = page.getByRole("dialog", { name: "Paused" });
				await pause.waitFor();
				const frozen = await canvas.evaluate((cv) => cv.toDataURL());
				await page.keyboard.down("d");
				await page.clock.runFor(1000);
				await page.keyboard.up("d");
				if (await canvas.evaluate((cv) => cv.toDataURL()) !== frozen) throw new Error("Pause let the arena move");
				await page.keyboard.press("Escape");
				await pause.waitFor({ state: "detached" });
				// Sidestep with no key held dashes toward the aim: right along the
				// doorway's row, then back left, so the walk below starts where it did.
				await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.5);
				await page.keyboard.press("Space");
				await page.clock.runFor(1050);                 // the one-second ability cooldown
				await page.mouse.move(box.x + box.width * 0.1, box.y + box.height * 0.5);
				await page.keyboard.press("Space");
				await page.clock.runFor(450);
				const [mp, max] = await mpOf(canvas);
				if (mp >= max) throw new Error("Space did not spend MP");
			}
			// Fight until the boss is down, as bossRushCoop does: aim where the canvas says it
			// is and stop walking once inside. A fixed walk-and-fire script used to carry the
			// hero THROUGH the Tidewarden (it stands nearer the door than the other two) and
			// fire away from it, which a run's random fight decided about one time in three
			// (reliability log, 2026-11-26).
			await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.5);
			await page.keyboard.down("d");
			await page.mouse.down();
			const fallen = () => page.getByText(i < 2 ? "Boss defeated. Approach the blue portal and press E." : "Boss Rush cleared").count();
			let walking = true, bossAt = "";
			for (let k = 0; k < 120 && !(await fallen()); k++) {
				bossAt = (await canvas.getAttribute("data-boss")) || "";
				const at = bossAt.split(" ").map(Number);
				if (at.length === 4 && at.every(Number.isFinite)) {
					await page.mouse.move(box.x + at[0], box.y + at[1]);
					if (walking && Math.abs(at[2]) < 4) { await page.keyboard.up("d"); walking = false; }
				}
				await page.clock.runFor(100);
			}
			if (walking) await page.keyboard.up("d");
			await page.mouse.up();
			if (!(await fallen())) throw new Error(`Boss ${i + 1} (${order[i]}) still standing after 12s of fire; last seen at screen x y, offset from hero: ${bossAt}`);
			if (i < 2) {
				// The exit opens where the boss fell: walk to it by what the canvas
				// reports (the hero-to-portal offset), one short step at a time.
				let gap = null;
				for (let step = 0; step < 40; step++) {
					// Not written yet on a frame or two after the fall: let a frame pass, then look again.
					const raw = await canvas.getAttribute("data-portal");
					if (!raw) { await page.clock.runFor(20); continue; }
					gap = raw.split(" ").map(Number);
					if (Math.hypot(gap[0], gap[1]) < 0.8) break;
					const key = Math.abs(gap[0]) > Math.abs(gap[1]) ? (gap[0] > 0 ? "d" : "a") : (gap[1] > 0 ? "s" : "w");
					await page.keyboard.down(key);
					await page.clock.runFor(60);
					await page.keyboard.up(key);
					await page.clock.runFor(20);
				}
				if (!gap || Math.hypot(gap[0], gap[1]) >= 0.8) throw new Error(`Could not reach the portal after boss ${i + 1}: ${gap}`);
				await page.keyboard.press("e");
				await page.clock.runFor(80);
			}
		}
		if (firstId !== "ashen") throw new Error(`Picking the first boss opened on ${firstId}`);
		await page.getByText("Time posted to the leaderboard.").waitFor();
		if (clearTries < 2) throw new Error(`The dropped first clear was not retried (${clearTries} tries)`);
		// Three fights' worth: shots and hits, two portals opening and entered, the
		// fanfare. Over twenty voices.
		const ranVoices = await voices() - runVoices;
		if (ranVoices < 20) throw new Error(`A whole run made only ${ranVoices} sound voices`);
		// A top-5 time films the run (it yields to the page as it goes, so the
		// page's clock has to run) and uploads it for the leaderboard.
		const filmed = page.getByText("your replay is on the leaderboard");
		// Packing and uploading take REAL time, which running the page's clock does not
		// wait for: a hundred steps of it once ran out before the upload answered.
		for (const until = Date.now() + 30000; Date.now() < until && !(await filmed.count());) {
			await page.clock.runFor(200);
			await new Promise((r) => setTimeout(r, 20));
		}
		if (!(await filmed.count())) throw new Error(`The film was not saved: ${await page.locator(".br-result").innerText()}`);
		// The replay rebuilds the whole run from its recorded controls, all three fights.
		await page.getByRole("button", { name: "Watch replay" }).click();
		const replay = page.getByRole("dialog", { name: "Replay" });
		await replay.waitFor();
		const readTime = () => replay.locator(".br-replay-time").innerText();
		const shown = await readTime();
		await page.clock.runFor(1500);
		const later = await readTime();
		const stageLabel = await replay.locator(".br-replay-stage").innerText();
		const bossMarks = await replay.locator(".br-mark-boss").count();
		const drift = await replay.getByText("may differ").count();
		if (shown === later || !/^Boss 1 \/ 3/.test(stageLabel) || bossMarks !== 3 || drift)
			throw new Error(`Replay: ${shown} -> ${later}, "${stageLabel}", ${bossMarks} boss marks, drift ${drift}`);
		await page.getByRole("button", { name: "Next boss" }).click();
		if (!/^Boss 2 \/ 3/.test(await replay.locator(".br-replay-stage").innerText())) throw new Error("Next boss did not jump");
		await replay.getByRole("button", { name: "Close" }).click();
		await replay.waitFor({ state: "detached" });
		const time = await page.locator(".br-final-time").innerText();
		// Play again opens a brand-new run with the same first-boss pick, on full MP
		// and a zeroed clock; then, mid-fight, a tap of R does nothing and a full
		// hold restarts it again.
		const fresh = async (want, how) => {
			// Wait for the NEW run, not a stage line: the run being replaced already
			// reads "Boss 1 / 3", so a check here could read its canvas and its clock
			// (a red "Hold R: 2 runs" in the render gate, 2026-11-27). The new run's
			// clock starts at 0:00; the old one's never reads that again.
			for (let k = 0; k < 100 && !(runsOpened === want && /^0:00\./.test(await page.getByLabel("Run time").innerText().catch(() => ""))); k++)
				await page.waitForTimeout(50);
			await page.locator(".br-stage").filter({ hasText: "Boss 1 / 3" }).waitFor();
			const cv = page.getByRole("img", { name: `${order[0]} boss arena` });
			await cv.waitFor();
			await page.clock.runFor(100);
			const [mp, max] = await mpOf(cv);
			const clockText = await page.getByLabel("Run time").innerText();
			if (runsOpened !== want || firstId !== "ashen" || mp !== max || await page.getByText("Boss Rush cleared").count() || !/^0:00\./.test(clockText))
				throw new Error(`${how}: ${runsOpened} runs, first ${firstId}, MP ${mp}/${max}, clock ${clockText}`);
		};
		await page.getByRole("button", { name: "Play again" }).click();
		await fresh(2, "Play again");
		await page.keyboard.down("r");
		await page.clock.runFor(300);
		await page.keyboard.up("r");
		await page.clock.runFor(800);
		if (runsOpened !== 2) throw new Error(`A tap of R restarted (${runsOpened} runs)`);
		await page.keyboard.down("r");
		await page.getByRole("status").filter({ hasText: "Restarting run" }).waitFor();
		await page.clock.runFor(800);
		await page.keyboard.up("r");
		await fresh(3, "Hold R");
		// End run stops the fight on the Run ended screen: Play again and the replay,
		// no Choose character, and the corner button leads to the main menu.
		if (await page.getByRole("button", { name: "End run" }).count()) throw new Error("End run is available outside Pause");
		await page.getByRole("button", { name: "Pause", exact: true }).click();
		await page.getByRole("dialog", { name: "Paused" }).getByRole("button", { name: "End run" }).click();
		await page.getByRole("heading", { name: "Run ended" }).waitFor();
		const endedButtons = await page.locator(".br-result button").allInnerTexts();
		if (endedButtons.join("|") !== "Play again|Watch replay" || await page.getByRole("button", { name: "Choose character" }).count())
			throw new Error(`Run ended offers: ${endedButtons.join(", ")}`);
		// A board opened before the replay has finished uploading gets its button when the
		// upload lands (owner, 2026-12-24: "no replay available for my recent run").
		if (await page.evaluate(() => window.__films) !== 1) throw new Error("Saving the film was not announced to the board");
		let early = true;
		await page.route("**/bossrush/leaderboard?*", async (route) => {
			if (!early) return route.fallback();
			const response = await route.fetch(), json = await response.json();
			for (const entry of json.entries) entry.film_id = null;
			await route.fulfill({ response, json });
		});
		await page.getByRole("button", { name: "Main menu" }).click();
		const row = page.locator(".br-board tbody tr").filter({ hasText: "Guest" }).filter({ hasText: time });
		await row.first().waitFor();
		if (await row.first().getByRole("button", { name: /^Watch / }).count()) throw new Error("The early board already had the replay");
		early = false;
		await page.evaluate(() => window.dispatchEvent(new Event("bossrush:film")));
		await row.first().getByRole("button", { name: /^Watch / }).waitFor({ timeout: 10_000 });
		// The damage the run took is beside its time: a number, not "—" (unrecorded).
		const taken = (await row.first().locator("td.br-taken").innerText()).trim();
		if (!/^\d+$/.test(taken)) throw new Error(`The board's damage taken for this run reads "${taken}"`);
		// Anyone can watch it from the board: the film is drawn back, not re-run.
		await row.first().getByRole("button", { name: /^Watch / }).click();
		const film = page.getByRole("dialog", { name: "Replay" });
		await film.waitFor();
		const filmTitle = await film.locator(".br-replay-head strong").innerText();
		const f0 = await film.locator(".br-replay-time").innerText();
		await page.clock.runFor(1500);
		const f1 = await film.locator(".br-replay-time").innerText();
		const filmMarks = await film.locator(".br-mark-boss").count();
		if (!filmTitle.includes("Guest") || !filmTitle.includes(time) || f0 === f1 || filmMarks !== 3)
			throw new Error(`Board replay: "${filmTitle}", ${f0} -> ${f1}, ${filmMarks} boss marks`);
		// Saving a run is Export video: no game-only replay file, and nothing to open one.
		if (await film.getByRole("button", { name: "Download replay" }).count()) throw new Error("The replay still offers a game-only file");
		await film.getByRole("button", { name: "Close" }).click();
		await film.waitFor({ state: "detached" });
		if (await page.getByRole("button", { name: "Open a replay file" }).count()) throw new Error("The menu still offers to open a replay file");
		// The board's columns fit inside its panel (owner's report, 2026-11-21: they ran past it).
		const fit = await page.locator(".br-board").evaluate((panel) => {
			const p = panel.getBoundingClientRect(), t = panel.querySelector("table").getBoundingClientRect();
			return { panel: Math.round(p.right), table: Math.round(t.right), cells: Math.round(Math.max(...[...panel.querySelectorAll("td, th")].map((c) => c.getBoundingClientRect().right))) };
		});
		if (fit.table > fit.panel || fit.cells > fit.panel) throw new Error(`The board runs past its panel: ${JSON.stringify(fit)}`);
		// A top five, everyone's or your own: My best finds this guest's run by its device id.
		const rows = page.locator(".br-board tbody tr");
		if (await rows.count() > 5) throw new Error(`The board shows ${await rows.count()} rows, not a top five`);
		await page.getByRole("button", { name: "My best" }).click();
		await page.locator(".br-board tbody tr").filter({ hasText: time }).first().waitFor();
		if (await page.getByRole("button", { name: "My best" }).getAttribute("aria-pressed") !== "true" || await rows.count() > 5)
			throw new Error(`My best: ${await rows.count()} rows`);
		await page.getByRole("button", { name: "Top 5" }).click();
		// The picked character lifts whole: its art stays inside its picture, so no head is cut off.
		const lift = await page.locator('.br-hero-tile[aria-pressed="true"] .br-glyph').evaluate((el) => {
			const cs = getComputedStyle(el);
			return { art: cs.objectPosition, up: new DOMMatrix(cs.transform).m42 };
		});
		if (lift.art !== "50% 0px" || !(lift.up < 0)) throw new Error(`The picked character: ${JSON.stringify(lift)}`);
		// A dropdown opened by mouse and closed again keeps no ring; reached by keyboard it has one.
		const menu = page.locator("#br-board-character");
		const ring = () => menu.evaluate((el) => ({ focused: document.activeElement === el, visible: el.matches(":focus-visible"), outline: getComputedStyle(el).outlineStyle }));
		await menu.click();
		await page.keyboard.press("Escape");
		const byMouse = await ring();
		await page.locator("#br-board-set").focus();
		await page.keyboard.press("Tab");
		const byKey = await ring();
		if (!byMouse.focused || byMouse.outline !== "none" || !byKey.focused || byKey.outline !== "solid")
			throw new Error(`The board's menu ring: mouse ${JSON.stringify(byMouse)}, keyboard ${JSON.stringify(byKey)}`);
		if (errors.length) throw new Error(errors.join(", "));
		log("  OK   Boss Rush clears three arenas by portal, posts its time, films it for the board, plays the film there inside a board that fits, finds it under My best, and replays the run; Play again and holding R restart it; a hidden tab pauses it; End run shows the run's end; How to play opens from the header; the board says where your best ranks");
	} catch (error) {
		shell.push("bossrush: three-boss run and leaderboard");
		log(`  FAIL Boss Rush  ${error.message}`);
	} finally {
		await ctx.close();
	}
}

// BOSS RUSH CO-OP — two browser contexts, one fight (owner's ask, 2026-11-22). The host
// opens a room from the menu, the guest arrives by its invite link, both pick, and
// the two pages then run the SAME fight in lockstep, each sending only its own
// controls. Boss HP is cut on the wire (the run message) so three bosses fall in
// seconds. What it proves: both pages reach every boss, the two fights never
// disagree (a mismatch ends the run "out of step", which this fails on), the host's
// portal moves both on, both learn the same server time, the co-op board lists the
// pair, the guest's replay rebuilds the run exactly, and the guest can start and end
// runs for both.
export async function bossRushCoop(log) {
	let droppedInput = false, requestedInput = false;
	let delayHostInputs = true;
	const delayed = [];
	const open = async (id) => {
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
		await ctx.addInitScript((id) => localStorage.setItem("spender_user", JSON.stringify({ id, name: "Guest", guest: true })), id);
		const page = await ctx.newPage();
		page.errors = [];
		page.on("pageerror", (error) => page.errors.push(error.message));
		await page.routeWebSocket(/\/bossrush\/coop\//, (ws) => {
			const server = ws.connectToServer();
			server.onMessage((m) => {
				try {
					const msg = JSON.parse(m);
					if (msg.type === "run") { for (const d of msg.run.stages) d.scale = { hp: 0.003, dmg: 0, speed: 0 }; m = JSON.stringify(msg); }
					if (id === "coop-guest-harness" && (msg.type === "run" || msg.type === "stage")) {
						setTimeout(() => ws.send(m), 450);
						return;
					}
					if (id === "coop-guest-harness" && msg.type === "in" && !droppedInput) {
						droppedInput = true;
						return;
					}
					if (id === "coop-host-harness" && msg.type === "in" && delayHostInputs) {
						delayed.push(() => ws.send(m));
						return;
					}
					if (msg.type === "in") {
						setTimeout(() => ws.send(m), 120);
						return;
					}
				} catch { /* not JSON: pass it through */ }
				ws.send(m);
			});
			ws.onMessage((m) => {
				if (id === "coop-guest-harness" && typeof m === "string" && m.includes('"action":"need_input"')) requestedInput = true;
				server.send(m);
			});
		});
		return { ctx, page };
	};
	const a = await open("coop-host-harness"), b = await open("coop-guest-harness");
	const host = a.page, guest = b.page, both = [host, guest];
	try {
		await host.route(/\/bossrush\/runs\/[^/]+\/entries\/1$/, async (route) => {
			await new Promise((resolve) => setTimeout(resolve, 1000));
			await route.continue();
		});
		// request() retries a 503 three times on its own, so the clear has to fail on all
		// four tries before the party sees it (one hiccup is absorbed without a word).
		await host.route(/\/bossrush\/runs\/[^/]+\/clears\/1\?/, (route) =>
			route.fulfill({ status: 503, json: { detail: "Temporary clear failure" } }), { times: 4 });
		await host.goto(`http://localhost:${PORT}/bossrush`);
		await host.getByRole("button", { name: "Co-op", exact: true }).first().click();
		await host.getByRole("button", { name: "Open a co-op room" }).click();
		await host.waitForURL(/\/bossrush\/[A-Z]{6}$/);
		const invite = (await host.locator(".wr-panel").getByText(/\/join\/bossrush\?room=[A-Z]{6}/).first().innerText()).match(/\/join\/bossrush\?room=[A-Z]{6}/)?.[0];
		if (!invite || !host.url().endsWith(`/bossrush/${invite.slice(-6)}`)) throw new Error(`The invite link ${invite} is not the room's URL ${host.url()}`);
		await guest.goto(new URL(invite, host.url()).href);
		await guest.locator(".wr-panel").waitFor();
		await host.getByRole("button", { name: /^Ninja/ }).click();
		await guest.getByRole("button", { name: /^Paladin/ }).click();
		await host.locator(".br-coop-partner").filter({ hasText: "Paladin" }).waitFor();
		if (await guest.locator(".wr-start").count()) throw new Error("The guest was offered the first Start");
		await host.locator(".wr-start").click();
		const hostArena = host.locator("canvas[data-resource][data-boss]");
		await hostArena.waitFor();
		const mp = await hostArena.getAttribute("data-resource");
		const startGap = ((await hostArena.getAttribute("data-boss")) || "").split(" ").map(Number)[2];
		await host.keyboard.down("d");
		await host.keyboard.press("Space");
		await host.waitForFunction(({ mp, startGap }) => {
			const data = document.querySelector("canvas")?.dataset;
			const gap = Number(data?.boss?.split(" ")[2]);
			return data?.tick === "0" && !!data.resource && data.resource !== mp && gap < startGap;
		}, { mp, startGap }, { timeout: 5000 });
		await host.keyboard.up("d");
		delayHostInputs = false;
		for (const release of delayed.splice(0)) release();
		const outOfStep = () => Promise.all(both.map((p) => p.getByText("fell out of step").count())).then((n) => n.some(Boolean));
		for (let i = 0; i < 3; i++) {
			for (const p of both) await p.locator(".br-stage").filter({ hasText: `Boss ${i + 1} / 3` }).waitFor();
			const canvases = both.map((p) => p.locator("canvas"));
			const box = await canvases[0].boundingBox();
			for (const p of both) { await p.mouse.move(box.x + box.width * 0.85, box.y + box.height * 0.5); await p.keyboard.down("d"); await p.mouse.down(); }
			const fallen = () => host.getByText(i < 2 ? /Boss defeated/ : "Boss Rush cleared").count();
			for (let k = 0; k < 120 && !(await fallen()); k++) {
				// Aim at the boss (the page says where it is), and stop walking once inside.
				for (const [j, p] of both.entries()) {
					const at = ((await canvases[j].getAttribute("data-boss")) || "").split(" ").map(Number);
					if (at.length === 4 && at.every(Number.isFinite)) {
						await p.mouse.move(box.x + at[0], box.y + at[1]);
						if (Math.abs(at[2]) < 4) await p.keyboard.up("d");
					}
				}
				await host.waitForTimeout(100);
			}
			for (const p of both) { await p.mouse.up(); await p.keyboard.up("d"); }
			if (await outOfStep()) throw new Error(`The two fights fell out of step at boss ${i + 1}`);
			if (i === 2) break;
			await host.getByText(/Boss defeated/).waitFor();
			// The host walks to the exit and takes it: both pages move on.
			let gap = null;
			for (let s = 0; s < 80; s++) {
				gap = ((await canvases[0].getAttribute("data-portal")) || "9 9").split(" ").map(Number);
				if (Math.hypot(gap[0], gap[1]) < 0.8) break;
				const key = Math.abs(gap[0]) > Math.abs(gap[1]) ? (gap[0] > 0 ? "d" : "a") : (gap[1] > 0 ? "s" : "w");
				await host.keyboard.down(key); await host.waitForTimeout(60); await host.keyboard.up(key); await host.waitForTimeout(30);
			}
			if (Math.hypot(gap[0], gap[1]) >= 0.8) throw new Error(`The host could not reach the portal after boss ${i + 1}: ${gap}`);
			await host.keyboard.press("e");
			if (i === 0) {
				await guest.getByText("The host can retry saving this clear.").waitFor();
				await host.getByRole("button", { name: "Retry portal" }).click();
			}
		}
		for (const p of both) await p.getByText("Time posted to the co-op leaderboard.").waitFor();
		if (!droppedInput || !requestedInput) throw new Error("The missing co-op input batch was not requested again");
		const times = await Promise.all(both.map((p) => p.locator(".br-final-time").innerText()));
		if (times[0] !== times[1]) throw new Error(`The two pages posted different times: ${times}`);
		await host.getByText("Top 5 in co-op: your replay is on the leaderboard.").waitFor({ timeout: 30_000 });
		await guest.getByRole("button", { name: "Watch replay" }).click();
		const replay = guest.getByRole("dialog", { name: "Replay" });
		await replay.waitFor();
		if (await replay.getByText("may differ").count()) throw new Error("The guest's replay of the co-op run drifted from the fight");
		await replay.getByRole("button", { name: "Close" }).click();
		// The guest may start the next run for both, and end it for both.
		await guest.getByRole("button", { name: "Play again" }).click();
		for (const p of both) await p.locator(".br-stage").filter({ hasText: "Boss 1 / 3" }).waitFor();
		if (await guest.getByRole("button", { name: "End run" }).count()) throw new Error("End run is available outside the co-op menu");
		await guest.getByRole("button", { name: "Menu", exact: true }).click();
		await guest.getByRole("dialog", { name: "Menu" }).getByRole("button", { name: "End run" }).click();
		for (const p of both) await p.getByText("The run was ended.").waitFor();
		// Out of the room and onto the menu: the pair is on the co-op board, not the solo one.
		await host.getByRole("button", { name: "Back to room" }).click();
		await host.locator(".lby-back").click();
		await host.waitForURL(/\/bossrush$/);
		const row = host.locator(".br-board tbody tr").filter({ hasText: times[0] });
		await row.first().waitFor();
		const names = await row.first().locator(".br-name").innerText();
		if (!/ & /.test(names) || await row.first().locator(".br-glyph").count() !== 2) throw new Error(`The co-op board row reads "${names}"`);
		await host.locator(".br-board-mode").getByRole("button", { name: "Solo" }).click();
		// The board never shows a list under the other mode's layout (it says "Loading"
		// until the solo answer is in), so once it settles it is the solo board.
		await host.locator(".br-board").getByText(/Loading times/).waitFor({ state: "detached" });
		const solo = await host.locator(".br-board tbody tr").allInnerTexts();
		if (solo.some((r) => r.includes(times[0]))) throw new Error(`The co-op time ${times[0]} is on the solo board: ${solo.join(" | ")}`);
		const errors = [...host.errors, ...guest.errors];
		if (errors.length) throw new Error(errors.join(", "));
		log("  OK   Boss Rush co-op: a room by invite link, two pages in one lockstepped fight through three bosses, one time for both, a co-op board entry and film, an exact replay; the guest can restart and end runs for both");
	} catch (error) {
		shell.push("bossrush: co-op run");
		log(`  FAIL Boss Rush co-op  ${error.message}`);
	} finally {
		await a.ctx.close();
		await b.ctx.close();
	}
}

// BOSS RUSH CO-OP: A DROPPED CONNECTION IS NOT THE END OF THE FIGHT (2026-11-28).
// The guest's socket is cut mid-boss: the host is told the fight is waiting, the guest
// rejoins and plays on. Then the guest RELOADS on boss 2 (a fresh page has to rebuild
// boss 1 from the server's kept inputs), and switches tabs (the host is told why it
// waits). Both still post one time, and the guest's replay matches the fight exactly.
export async function bossRushCoopRejoin(log) {
	const sockets = {}, seen = {};
	let holdGuest = false;                  // refuse the guest's reconnects (its network is "down")
	const open = async (id) => {
		const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
		await ctx.addInitScript((id) => {
			localStorage.setItem("spender_user", JSON.stringify({ id, name: "Guest", guest: true }));
			// While `document.hidden` is faked, do what a browser does to a hidden tab: no
			// animation frames, and timers at most once a second.
			const frame = window.requestAnimationFrame.bind(window), every = window.setInterval.bind(window), held = [];
			window.requestAnimationFrame = (fn) => frame((t) => { if (document.hidden) held.push(fn); else fn(t); });
			window.setInterval = (fn, ms, ...args) => {
				let last = 0;
				return every(() => {
					const now = performance.now();
					if (document.hidden && now - last < 990) return;
					last = now;
					fn(...args);
				}, ms);
			};
			document.addEventListener("visibilitychange", () => { if (!document.hidden) held.splice(0).forEach((fn) => window.requestAnimationFrame(fn)); });
		}, id);
		const page = await ctx.newPage();
		page.errors = [];
		page.on("pageerror", (error) => page.errors.push(error.message));
		await page.routeWebSocket(/\/bossrush\/coop\//, (ws) => {
			if (holdGuest && id === "rejoin-guest-harness") { ws.close(); return; }
			const server = ws.connectToServer();
			sockets[id] = { ws, server };
			server.onMessage((m) => {
				try {
					const msg = JSON.parse(m);
					if (msg.type !== "in" && msg.type !== "pong") (seen[id] ||= []).push(msg.type);
					const tune = (run) => { for (const d of run.stages) d.scale = { hp: 0.02, dmg: 0, speed: 0 }; };
					if (msg.type === "run" || msg.type === "resume") { tune(msg.run); m = JSON.stringify(msg); }
				} catch { /* not JSON: pass it through */ }
				ws.send(m);
			});
			ws.onMessage((m) => server.send(m));
		});
		return { ctx, page };
	};
	const a = await open("rejoin-host-harness"), b = await open("rejoin-guest-harness");
	const host = a.page, guest = b.page, both = [host, guest];
	const tickOf = (p) => p.locator("canvas").getAttribute("data-tick").then(Number);
	const outOfStep = () => Promise.all(both.map((p) => p.getByText("fell out of step").count())).then((n) => n.some(Boolean));
	// Both close on the boss and fire at it for `ms` (or until it falls).
	const fight = async (ms, stop = () => false) => {
		const box = await host.locator("canvas").boundingBox();
		for (const p of both) { await p.mouse.move(box.x + box.width * 0.85, box.y + box.height * 0.5); await p.keyboard.down("d"); await p.mouse.down(); }
		for (const until = Date.now() + ms; Date.now() < until && !(await stop());) {
			for (const p of both) {
				const at = ((await p.locator("canvas").getAttribute("data-boss")) || "").split(" ").map(Number);
				if (at.length === 4 && at.every(Number.isFinite)) {
					await p.mouse.move(box.x + at[0], box.y + at[1]);
					if (Math.abs(at[2]) < 4) await p.keyboard.up("d");
				}
			}
			await host.waitForTimeout(100);
		}
		for (const p of both) { await p.mouse.up(); await p.keyboard.up("d"); }
	};
	const takePortal = async () => {
		await host.getByText(/Boss defeated/).waitFor();
		let gap = null;
		for (let s = 0; s < 80; s++) {
			gap = ((await host.locator("canvas").getAttribute("data-portal")) || "9 9").split(" ").map(Number);
			if (Math.hypot(gap[0], gap[1]) < 0.8) break;
			const key = Math.abs(gap[0]) > Math.abs(gap[1]) ? (gap[0] > 0 ? "d" : "a") : (gap[1] > 0 ? "s" : "w");
			await host.keyboard.down(key); await host.waitForTimeout(60); await host.keyboard.up(key); await host.waitForTimeout(30);
		}
		if (Math.hypot(gap[0], gap[1]) >= 0.8) throw new Error(`The host could not reach the portal: ${gap}`);
		await host.keyboard.press("e");
	};
	const onBoss = async (n) => { for (const p of both) await p.locator(".br-stage").filter({ hasText: `Boss ${n} / 3` }).waitFor(); };
	const moving = async (p, what) => {        // its fight keeps confirming ticks
		const t0 = await tickOf(p);
		await p.waitForFunction((t0) => Number(document.querySelector("canvas")?.dataset.tick) > t0 + 30, t0, { timeout: 10_000 })
			.catch(() => { throw new Error(`${what}: the fight did not move on from tick ${t0}`); });
	};
	const pace = async (ms) => { const t0 = await tickOf(host); await host.waitForTimeout(ms); return ((await tickOf(host)) - t0) / ms * 1000; };
	try {
		await host.goto(`http://localhost:${PORT}/bossrush`);
		await host.getByRole("button", { name: "Co-op", exact: true }).first().click();
		await host.getByRole("button", { name: "Open a co-op room" }).click();
		await host.waitForURL(/\/bossrush\/[A-Z]{6}$/);
		await guest.goto(host.url());
		await guest.locator(".wr-panel").waitFor();
		await host.getByRole("button", { name: /^Ninja/ }).click();
		await guest.getByRole("button", { name: /^Paladin/ }).click();
		await host.locator(".br-coop-partner").filter({ hasText: "Paladin" }).waitFor();
		await host.locator(".wr-start").click();
		await onBoss(1);
		await fight(1500);
		// 1. The guest's connection drops mid-boss.
		const cut = sockets["rejoin-guest-harness"];
		holdGuest = true;
		cut.server.close();
		cut.ws.close();
		await host.getByText(/Waiting for .* to come back/).waitFor({ timeout: 10_000 })
			.catch(() => { throw new Error(`The host was not told the fight is waiting for the guest: ${JSON.stringify(seen)}`); });
		if (!(await guest.getByText(/Reconnecting… the fight is waiting for you/).count())) throw new Error("The guest was not told it is reconnecting");
		holdGuest = false;                      // the network comes back
		if (await guest.getByText(/could not wait|Run ended/).count()) throw new Error("The guest's fight ended instead of rejoining");
		await moving(guest, "after the guest rejoined");
		await moving(host, "the host, after the guest rejoined");
		for (const p of both) {
			const line = await p.locator(".br-run-portal").innerText();
			if (/Waiting|Reconnecting/.test(line)) throw new Error(`The fight is moving again but the page still says "${line}"`);
		}
		await fight(30_000, () => host.getByText(/Boss defeated/).count());
		await takePortal();
		await onBoss(2);
		// 2. The guest reloads mid-boss: a fresh page rebuilds boss 1 and rejoins boss 2.
		await fight(1200);
		await guest.reload();
		await guest.locator(".br-stage").filter({ hasText: "Boss 2 / 3" }).waitFor({ timeout: 20_000 })
			.catch(() => { throw new Error("After a reload the guest did not rejoin the fight on boss 2"); });
		await moving(guest, "after the guest reloaded");
		// 3. The guest switches away: the host is told, and the fight keeps its speed.
		const visible = await pace(2000);
		await guest.evaluate(() => {
			Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
			document.dispatchEvent(new Event("visibilitychange"));
		});
		await host.getByText(/switched away/).waitFor({ timeout: 10_000 })
			.catch(() => { throw new Error("The host was not told the guest switched away"); });
		await moving(host, "while the guest's tab was hidden");
		const hidden = await pace(3000);        // 16 ticks a second against 60 when only the timer drove it
		if (hidden < visible * 0.6) throw new Error(`With the guest's tab hidden the fight ran at ${hidden.toFixed(1)} ticks/s, against ${visible.toFixed(1)}`);
		await guest.evaluate(() => {
			Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
			document.dispatchEvent(new Event("visibilitychange"));
		});
		await host.getByText(/switched away/).waitFor({ state: "detached", timeout: 10_000 });
		await fight(30_000, () => host.getByText(/Boss defeated/).count());
		await takePortal();
		await onBoss(3);
		await fight(30_000, () => host.getByText("Boss Rush cleared").count());
		if (await outOfStep()) throw new Error("The fights fell out of step after a rejoin");
		for (const p of both) await p.getByText("Time posted to the co-op leaderboard.").waitFor({ timeout: 20_000 });
		const times = await Promise.all(both.map((p) => p.locator(".br-final-time").innerText()));
		if (times[0] !== times[1]) throw new Error(`The two pages posted different times: ${times}`);
		await guest.getByRole("button", { name: "Watch replay" }).click();
		const replay = guest.getByRole("dialog", { name: "Replay" });
		await replay.waitFor();
		if (await replay.getByText("may differ").count()) throw new Error("The rejoined guest's replay drifted from the fight");
		if (await replay.locator(".br-mark-boss").count() !== 3) throw new Error("The rejoined guest's replay is missing a boss");
		const errors = [...host.errors, ...guest.errors];
		if (errors.length) throw new Error(errors.join(", "));
		log("  OK   Boss Rush co-op: a dropped connection waits and rejoins, a reload rebuilds the run, a hidden tab is announced; one time and an exact replay after all three");
	} catch (error) {
		shell.push("bossrush: co-op rejoin");
		log(`  FAIL Boss Rush co-op rejoin  ${error.message}`);
	} finally {
		await a.ctx.close();
		await b.ctx.close();
	}
}
