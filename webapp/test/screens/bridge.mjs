import { PORT, browser, shell } from "./harness.mjs";

export async function bridgeGuide(log) {
	for (const width of [1280, 390]) {
		const ctx = await browser.newContext({ viewport: { width, height: 860 } });
		const page = await ctx.newPage();
		page.setDefaultTimeout(12_000);
		const errors = [];
		page.on("pageerror", e => errors.push(String(e)));
		const check = (label, ok) => {
			if (!ok) shell.push(`Bridge at ${width}: ${label}`);
			log(`  ${ok ? "OK" : "FAIL"}   Bridge at ${width}: ${label}`);
		};
		const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
		try {
			await page.goto(`http://localhost:${PORT}/`, { waitUntil: "networkidle" });
			await page.locator(".home-extra", { hasText: "Bridge" }).click();
			await page.locator(".br-result").waitFor();
			check("Extras opens the safety example", new URL(page.url()).pathname === "/bridge"
				&& (await page.locator(".br-result h2").innerText()).includes("3 tricks guaranteed") && await fits());
			await page.locator(".br-choices button", { hasText: "6" }).click();
			const table = await page.evaluate(() => {
				const at = q => { const b = document.querySelector(".br-table " + q)?.getBoundingClientRect(); return b && [b.x + b.width / 2, b.y + b.height / 2]; };
				return { N: at(".br-north"), S: at(".br-south"), W: at(".br-west"), E: at(".br-east"), trick: at(".br-trick"),
					played: document.querySelectorAll(".br-trick .br-card").length, gaps: document.querySelectorAll(".br-table .gone").length,
					narrow: [...document.querySelectorAll(".br-table .br-hand .br-card")].filter(c => c.offsetWidth < 24).length };
			});
			check("every hand sits on its own side with the trick in the middle",
				Math.abs(table.N[0] - table.S[0]) < 2 && Math.abs(table.N[0] - table.trick[0]) < 2 && table.W[0] < table.trick[0] && table.trick[0] < table.E[0]
				&& table.N[1] < table.trick[1] && table.trick[1] < table.S[1] && table.played === 3 && table.gaps === 2 && !table.narrow, JSON.stringify(table));
			await page.locator(".br-choices button", { hasText: "7" }).click();
			check("after two low cards the safety line plays toward the 9",
				(await page.locator(".br-follow").innerText()).includes("plays 9"));
			await page.locator(".br-goals button").nth(1).click();
			check("changing target restarts play with the finesse",
				(await page.locator(".br-lead").innerText()).includes("South") && !await page.locator(".br-log").count());
			await page.getByRole("link", { name: "Signaling", exact: true }).click();
			await page.locator(".br-discards").waitFor();
			check("Signaling opens on protecting the fourth diamond at no trump", new URL(page.url()).pathname === "/bridge/signaling"
				&& (await page.locator(".br-situations details[open]").innerText()).includes("♦AKQ8 at 3NT · Keep the 8") && await fits());
			const agreements = page.locator(".br-agreements");
			await agreements.locator("summary").click();
			check("guide distinguishes the two approaches to later discards",
				(await agreements.innerText()).includes("only to the first discard") && await fits());
			await agreements.locator("summary").click();
			const situation = title => page.locator(".br-situations details").filter({ has: page.locator("summary", { hasText: title }) });
			const honors = situation("Dummy has ♦AKQJT at 3NT and no other entry");
			await honors.locator("summary").click();
			check("visible winners can leave count as the useful discard signal",
				await honors.locator("p").isVisible() && await honors.locator("em").innerText() === "Count by agreement");
			check("a solid dummy alone cannot establish the meaning of a spot",
				await situation("Same ♦AKQJT").locator("em").innerText() === "Unclear");
			const topics = page.locator(".br-topics");
			await topics.getByRole("button", { name: "Suit contracts" }).click();
			check("a suit contract can make the fourth diamond expendable",
				(await page.locator(".br-situations details[open]").innerText()).includes("♦AKQ8 against 4♠ · Throw the 8"));
			const voidSuit = situation("Dummy is void in the suit discarded");
			await voidSuit.locator("summary").click();
			check("distinguishes a void in the discarded suit from a void in the led suit",
				(await voidSuit.innerText()).includes("force out a vital trump")
				&& await situation("Dummy is void in the suit led").locator("em").innerText() === "Usually attitude" && await fits());
			await topics.getByRole("button", { name: "No signal" }).click();
			check("forced discards and uncertain signals are distinct",
				await situation("Only one safe discard").locator("em").innerText() === "No signal"
				&& await situation("The ♦6 could be high or low").locator("em").innerText() === "Unclear" && await fits());
			for (const [spot, attitude, count, suit] of [["♦8", "encourage", "even", "hearts"], ["♦2", "discourage", "odd", "clubs"]]) {
				await page.getByRole("button", { name: spot, exact: true }).click();
				const readings = await page.locator(".br-discards dd strong").allTextContents();
				check(`standard signals with ${spot} depend on the situation`, readings.length === 4
					&& readings[0].includes(`You ${attitude} diamonds`) && readings[1].includes(`an ${count} count`)
					&& readings[2].includes(`ask for ${suit}`) && readings[3].includes("no message") && await fits());
			}
			await topics.getByRole("button", { name: "Following suit" }).click();
			check("a solid dummy leaves the meaning to agreement",
				await situation("Dummy wins from ♦AKQJT").locator("em").innerText() === "By agreement");
			await page.getByText("Declarer or dummy leads a side suit").click();
			check("following suit explains count", await page.getByText(/strand dummy’s winners/).isVisible());
			await topics.getByRole("button", { name: "Returns & ruffs" }).click();
			check("giving a ruff shows preference", await situation("You lead a card for partner to ruff").locator("em").innerText() === "Suit preference");
			await page.getByRole("button", { name: "Practice", exact: true }).click();
			await page.getByRole("button", { name: "Count", exact: true }).click();
			check("practice explains the discard exception", (await page.locator(".br-quiz [role=status]").innerText()).includes("Attitude."));
			const practice = page.locator(".br-quiz");
			const answers = ["Count", "No signal", "Attitude", "No signal", "Unclear", "Suit preference",
				"Attitude", "Count", "Unclear", "Attitude", "Count", "No signal", "Suit preference",
				"Suit preference", "Attitude", "Unclear", "No signal"];
			for (const answer of answers) {
				await practice.getByRole("button", { name: "Next question" }).click();
				await practice.getByRole("button", { name: answer, exact: true }).click();
				check(`practice ${await practice.locator(".br-count").innerText()} recognizes ${answer}`, (await practice.getByRole("status").innerText()).includes("Correct.") && await fits());
			}
			await practice.getByRole("button", { name: "Start again" }).click();
			check("practice restarts with feedback cleared", (await practice.locator(".br-count").innerText()).startsWith("1 of ")
				&& !(await practice.getByRole("status").innerText()));
			await page.getByRole("link", { name: "Squeezes", exact: true }).click();
			const squeeze = page.locator(".br-ending");
			await squeeze.waitFor();
			for (let deal = 0; deal < 3; deal++) {
				const seats = await squeeze.locator(".br-seat").evaluateAll(xs => xs.map(x => x.querySelectorAll(".br-card").length));
				check(`squeeze ending ${deal + 1} deals three cards to every hand`, seats.length === 4 && seats.every(n => n === 3));
				// You are always South: cash the squeeze card, then lead the suit the defender gave up.
				check(`squeeze ending ${deal + 1} seats you as South`,
					(await squeeze.locator(".br-mine .br-seat-name").allInnerTexts()).join() === "You · South");
				const mine = squeeze.locator(".br-mine .br-card"), status = squeeze.getByRole("status");
				const onTable = () => squeeze.locator(".br-trick .br-card").count();
				await mine.nth(1).click();
				check(`squeeze ending ${deal + 1} explains a wrong lead`, (await status.innerText()).includes("loses a trick") && await onTable() === 4);
				await squeeze.getByRole("button", { name: "Try again" }).click();
				await mine.nth(2).click();
				for (const discard of [1, 2]) {
					check(`squeeze ending ${deal + 1} shows discard ${discard} on the table`, await onTable() === 4 && await squeeze.locator(".gone").count() === 4);
					const lone = await mine.nth(1).locator("i").innerText();
					const gave = (await squeeze.locator("p").first().innerText()).match(/threw the (.)/)?.[1];
					await mine.nth(gave === lone ? 1 : 0).click();
					check(`squeeze ending ${deal + 1} works against discard ${discard}`,
						(await status.innerText()).includes("You take all three") && await fits(), await status.innerText());
					if (discard === 1) await squeeze.getByRole("button", { name: "Try the other discard" }).click();
				}
				await squeeze.getByRole("button", { name: "New deal" }).click();
			}
			await page.getByRole("button", { name: "Practice", exact: true }).click();
			await page.getByRole("button", { name: "Yes", exact: true }).click();
			const verdict = await page.locator(".br-quiz [role=status]").innerText();
			await page.getByRole("button", { name: "No", exact: true }).click();
			check("exactly one answer to a squeeze question is correct",
				verdict.includes("Correct.") !== (await page.locator(".br-quiz [role=status]").innerText()).includes("Correct.") && await fits());
			await page.goBack();
			await page.goBack();
			await page.locator(".br-result").waitFor();
			check("Back restores the trick target", (await page.locator(".br-goals [aria-pressed=true]").innerText()).startsWith("4"));
			await page.getByRole("button", { name: "All", exact: true }).click();
			await page.locator(".br-filters summary").click();
			await page.locator(".br-fields select").first().selectOption("4");
			for (const [card, seat] of Object.entries({ A: "N", K: "S", Q: "out", J: "N", T: "out", 9: "S" })) {
				await page.getByLabel(`Location of ${card}`).selectOption(seat);
			}
			await page.locator(".br-all button").filter({ hasText: "Lead" }).waitFor();
			check("the shorthand index finds one split-honor pattern and gives its safe count",
				await page.locator(".br-all button").count() === 1 &&
				(await page.locator(".br-all .br-safe").innerText()) === "3" && await fits());
			await page.getByRole("button", { name: "9 cards", exact: true }).click();
			await page.getByRole("button", { name: "Exact cards", exact: true }).click();
			await page.getByLabel("Location of Q").selectOption("out");
			await page.locator(".br-pager button").last().click();
			await page.locator(".br-all button").first().click();
			await page.locator(".br-result").waitFor();
			check("exact ranks filter and paginate without overflow",
				!(await page.locator(".br-follow .br-hand").allInnerTexts()).join("").includes("Q") && await fits());
			const inputs = page.locator(".br-lookup input");
			await inputs.first().fill("A10");
			await inputs.last().fill("A2");
			await page.locator(".br-lookup .btn").click();
			check("rejects duplicate cards", (await page.locator(".br [role=alert]").innerText()).includes("only appear once"));
			await inputs.last().fill("K2");
			await page.locator(".br-lookup .btn").click();
			await page.locator(".br-result").waitFor();
			check("recounts the suit and displays T", (await page.locator(".br-follow .br-hand").first().innerText()).replace(/\s/g, "") === "AT"
				&& (await page.locator(".br-numbers [aria-pressed=true]").innerText()) === "4");
			await page.getByRole("button", { name: "13 cards", exact: true }).click();
			await page.locator(".br-finish").waitFor();
			check("a full suit finishes without a defender", await fits() && !errors.length);
			await ctx.setOffline(true);
			await inputs.first().fill("KJ9753");
			await inputs.last().fill("");
			await page.locator(".br-lookup .btn").click();
			await page.getByRole("button", { name: "Stop search" }).click();
			check("offline users can stop a long search and retain the line and guarantee",
				await page.locator(".br-lead").isVisible() && await page.getByRole("button", { name: "Run full search" }).isVisible());
		} finally { await ctx.close(); }
	}
}
