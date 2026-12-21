import test from "node:test";
import assert from "node:assert/strict";
import { analyze, breaks, holding, RANKS, round } from "../../../bridge/suits.js";
import { catalogue } from "../../../bridge/index.js";
import { chapters, examples } from "../../../bridge/lessons.js";
import { ending, lead, questions, SUITS } from "../../../bridge/squeezes.js";
import { parsePath } from "../../../shared/router.js";

test("Bridge route, rank notation and placeholders", () => {
	assert.equal(parsePath("/bridge").game, "bridge");
	assert.deepEqual(holding("10a x, x", "q 2x"), ["AT43", "Q52"]);
	assert.deepEqual(holding("—", "aT"), ["", "AT"]);
	assert.throws(() => holding("aA", "K"), /only appear once/);
	assert.throws(() => holding("T", "10"), /only appear once/);
	assert.throws(() => holding("A1", "x"), /ranks/);
	assert.throws(() => holding("xxxxxxxxxx", "xxxx"), /13/);
	assert.throws(() => holding("", ""), /at least/);
});

test("every rank can belong to North, South or the defense, except a completely empty suit", () => {
	let total = 0, combinations = 1;
	for (let i = 1; i <= 13; i++) {
		combinations = combinations * (14 - i) / i;
		const index = catalogue(i, { exact: true });
		assert.equal(index.total, combinations * 2 ** i);
		total += index.total;
		for (const k of [0, Math.floor(index.total / 2), index.total - 1]) {
			const pair = index.at(k);
			assert.equal(pair.join("").length, i);
			assert.deepEqual(holding(...pair), pair);
		}
		assert.equal(index.at(index.total), null);
		assert.ok(Math.abs(breaks(i).reduce((sum, b) => sum + b.chance, 0) - 1) < 1e-12);
	}
	assert.equal(total, 3 ** 13 - 1);
	assert.equal(breaks(11)[0].chance, .52);
});

test("the shorthand index has no repeats or gaps at any length, including voids", () => {
	const seen = new Set();
	for (let i = 1; i <= 13; i++) {
		const index = catalogue(i);
		for (let k = 0; k < index.total; k++) {
			const pair = index.at(k);
			assert.equal(pair.join("").length, i);
			const key = pair.join("/");
			assert.ok(!seen.has(key));
			seen.add(key);
			holding(...pair);
		}
	}
	// Six named ranks with three possible owners, and 36 pairs of
	// nonnegative small-card lengths with sum <= 7, less the empty suit.
	assert.equal(seen.size, 3 ** 6 * 36 - 1);
	const pins = { A: "N", K: "S", Q: "out", J: "N", T: "out", 9: "S" };
	const index = catalogue(8, { shape: "4", pins, honors: "both" });
	assert.equal(index.total, 1);
	assert.deepEqual(index.at(0), ["AJxx", "K9xx"]);
	assert.equal(catalogue(8, { pins, honors: "one" }).total, 0);
	assert.equal(catalogue(8, { shape: "4", pins, exact: true }).total, 210);
});

test("all worked examples fit their chapter and target", () => {
	for (let i = 1; i <= 13; i++) {
		assert.ok(chapters[i].length && examples[i].length);
		for (const [n, s, goal, cue, why] of examples[i]) {
			assert.equal(n.length + s.length, i);
			assert.ok(cue && why && goal > 0 && goal <= Math.max(n.length, s.length));
			const { goals, safe } = analyze(n, s);
			for (let t = 1; t < goals.length; t++) {
				assert.equal(goals[t].chances[t] === 1, safe >= t);
				assert.ok(goals[t].chances[t] >= goals[0].chances[t]);
				assert.ok(goals[t].mean <= goals[0].mean);
			}
		}
	}
});

test("short holdings, unblocking and the percentage drop", () => {
	assert.equal(analyze("A", "K").safe, 1);
	assert.equal(analyze("AK", "").safe, 2);
	assert.equal(analyze("K", "x").goals[1].chances[1], 0);
	assert.equal(analyze("Kx", "xx").goals[1].chances[1], .5);
	assert.equal(analyze("AQ", "xx").goals[2].chances[2], .5);
	assert.equal(analyze("AQT", "xxx").goals[2].chances[2], .76);
	assert.equal(analyze("AQxxxx", "xxxxx").goals[6].chances[6], .52);
	assert.equal(round(analyze("Axx", "K").goals[0].plan).lead, "K");
	assert.equal(analyze("AKQJT98", "765432").safe, 7);
	assert.equal(analyze("AKQxx", "xxx").goals[5].chances[5], breaks(8)[0].chance);
	assert.equal(analyze("AKJxx", "xxxx").goals[5].chances[5], breaks(9)[0].chance + breaks(9)[1].chance / 4);
});

test("changing targets, entries and spot cards changes the recommended play", () => {
	const { goals, safe } = analyze("AJxx", "K9xx");
	assert.equal(safe, 3);
	assert.equal(goals[0].floor, 2);
	assert.equal(round(goals[3].plan).lead, "A");
	assert.equal(round(goals[4].plan).from, "South");
	assert.equal(round(analyze("AKJTx", "xx").goals[5].plan).from, "South");
	assert.equal(round(analyze("AKJTx", "xxx").goals[5].plan).lead, "A");
	assert.equal(round(analyze("AKQTx", "x").goals[5].plan).from, "South");
	assert.equal(round(analyze("AKQT9", "x").goals[5].plan).lead, "A");
	const long = analyze("KJTxxxx", "x").goals;
	const againstSmall = t => round(long[t].plan).choices.find(c => c.card === "7").play;
	assert.equal(againstSmall(5), "K");
	assert.equal(againstSmall(6), "T");
});

test("a provisional percentage search still proves the exact safety play", () => {
	for (const pair of [["AJxx", "K9xx"], ["A9xxx", "KTxx"], ["AQ9xx", "KTxx"], ["Kxxx", "QTx"]]) {
		const quick = analyze(...pair, 0);
		const exact = analyze(...pair);
		assert.ok(quick.limited);
		assert.equal(quick.safe, exact.safe);
		assert.equal(quick.goals[quick.safe].floor, exact.safe);
		assert.ok(quick.goals[0].mean <= exact.goals[0].mean);
	}
});

// Independent replay of the public walkthrough. Keep four real hands, try
// every opposing card (even falsecards), enforce follow-suit and score using
// actual ranks. Neither the search's run compression nor its scores are used.
function worst(step, hands) {
	if (step.cash != null) {
		assert.equal(step.cash, Math.max(hands.North.length, hands.South.length));
		assert.ok(!step.cash || !hands.East && !hands.West);
		return step.cash;
	}
	const { from, lead, second, to, fourth } = step;
	assert.ok(hands[from].includes(lead));
	let value = 14;
	for (const first of hands[second] || [""]) {
		const c = step.choices.find(o => o.card === first);
		assert.ok(c);
		assert.ok(c.play ? hands[to].includes(c.play) : !hands[to]);
		for (const last of hands[fourth] || [""]) {
			const a = c.answers.find(o => o.card === last);
			assert.ok(a);
			const rank = r => r ? RANKS.indexOf(r) : 13;
			const won = +(Math.min(rank(lead), rank(c.play)) < Math.min(rank(first), rank(last)));
			assert.equal(a.won, won);
			const next = { [from]: hands[from].replace(lead, ""), [to]: hands[to].replace(c.play, ""),
				[second]: hands[second].replace(first, ""), [fourth]: hands[fourth].replace(last, "") };
			value = Math.min(value, won + worst(round(a.next, a.unseen, a.voidSeat), next));
		}
	}
	return value;
}

test("the displayed lines deliver the advertised percentages against every defense", () => {
	for (const [n, s] of [["AJxx", "K9xx"], ["A9xxx", "KTxx"], ["AQ9xx", "KTxx"], ["AKJTx", "xxx"],
		["KJTxxxx", "x"], ["AQ97", "J853"], ["Kxxx", "QTx"], ["K97532", ""], ["QJ", "AKT98765432"]]) {
		const { goals, north, south } = analyze(n, s);
		const missing = [...RANKS].filter(r => !(north + south).includes(r));
		const checked = new Set();
		for (const line of goals) {
			if (checked.has(line.plan)) continue;
			checked.add(line.plan);
			let mean = 0, floor = 13;
			const probs = goals.map(() => 0);
			for (let k = 0; k < 2 ** missing.length; k++) {
				const hands = { North: north, South: south, East: "", West: "" };
				let p = 1;
				missing.forEach((r, i) => {
					const seat = (k >> i) & 1 ? "West" : "East";
					p *= (13 - hands[seat].length) / (26 - i);
					hands[seat] += r;
				});
				const v = worst(round(line.plan), hands);
				mean += p * v;
				floor = Math.min(floor, v);
				for (let t = 1; t <= v; t++) probs[t] += p;
			}
			assert.equal(floor, line.floor);
			assert.ok(Math.abs(mean - line.mean) < 1e-9, `${n}/${s} expected ${line.mean}, got ${mean}`);
			for (let t = 1; t < goals.length; t++) assert.ok(Math.abs(probs[t] - line.chances[t]) < 1e-9);
		}
	}
});

const ORDER = ["North", "East", "South", "West"];
const all = f => { const out = []; const go = (rest, done) => rest.length ? rest.forEach((x, i) => go(rest.filter((_, j) => j !== i), [...done, x])) : out.push(done); go(f, []); return out; };
// Tricks for North-South with every card visible, no trump.
function best(hands, leader, only) {
	if (!hands.North.length) return 0;
	const play = (i, trick, left) => {
		if (i === 4) {
			const winner = trick.filter(t => t.card.suit === trick[0].card.suit)
				.reduce((a, b) => RANKS.indexOf(b.card.rank) < RANKS.indexOf(a.card.rank) ? b : a).seat;
			return (winner === "North" || winner === "South" ? 1 : 0) + best(left, winner);
		}
		const seat = ORDER[(ORDER.indexOf(leader) + i) % 4];
		const follow = trick.length ? left[seat].filter(c => c.suit === trick[0].card.suit) : left[seat].filter(c => !only || only(c));
		const scores = (follow.length ? follow : left[seat]).map(card =>
			play(i + 1, [...trick, { seat, card }], { ...left, [seat]: left[seat].filter(c => c !== card) }));
		return seat === "North" || seat === "South" ? Math.max(...scores) : Math.min(...scores);
	};
	return play(0, [], hands);
}

test("the hand that wins a trick leads next, unless the line needs an entry to the other", () => {
	const next = (plan, second, fourth) => {
		const a = round(plan).choices.find(c => c.card === second).answers.find(x => x.card === fourth);
		return round(a.next, a.unseen, a.voidSeat);
	};
	// North's A wins and East shows out. North leads low to the K instead of South leading it.
	const safety = next(analyze("AJxx", "K9xx").goals[3].plan, "", "6");
	assert.deepEqual([safety.from, safety.cross], ["North", false]);
	// A finesse against West does need the lead in South.
	const finesse = next(analyze("AKJTx", "xxx").goals[5].plan, "6", "7");
	assert.deepEqual([finesse.from, finesse.cross], ["South", true]);
	let stayed = 0, crossed = 0;
	for (const [n, s] of Object.values(examples).flat()) for (const { plan } of analyze(n, s, 1536).goals) {
		const seen = new Set(), queue = [round(plan)];
		assert.ok(!queue[0].cross);
		while (queue.length) {
			const step = queue.pop();
			for (const c of step.choices || []) for (const a of c.answers) {
				const after = round(a.next, a.unseen, a.voidSeat);
				if (after.cash == null) {
					const winner = !a.won ? null : RANKS.indexOf(step.lead) < RANKS.indexOf(c.play || "2") || !c.play ? step.from : step.to;
					assert.equal(after.cross, !!winner && winner !== after.from, `${n}/${s}`);
					after.cross ? crossed++ : stayed++;
				}
				if (!seen.has(a.next)) { seen.add(a.next); queue.push(after); }
			}
		}
	}
	assert.ok(crossed && stayed > crossed * 5, `${stayed} stayed, ${crossed} crossed`);
});

test("every squeeze ending is a legal deal that needs, and wins with, the squeeze card", () => {
	for (const suits of all(SUITS)) for (const target of ["East", "West"]) {
		const { hands, squeeze } = ending(suits, target);
		assert.deepEqual(Object.values(hands).map(h => h.length), [3, 3, 3, 3]);
		assert.equal(new Set(Object.values(hands).flat().map(c => c.suit.name + c.rank)).size, 12);
		assert.equal(best(hands, "South", c => c.suit === squeeze), 3);
		assert.ok(best(hands, "South", c => c.suit !== squeeze) < 3);
		// Split the guards between the defenders and the extra trick is gone.
		const other = target === "East" ? "West" : "East";
		const split = { ...hands, [target]: [...hands[target].slice(0, 2), hands[other][0]], [other]: [hands[target][2], ...hands[other].slice(1)] };
		assert.equal(best(split, "South"), 2);
	}
});

test("the declarer exercise calls each lead right exactly when it takes every trick", () => {
	for (const suits of all(SUITS)) for (const target of ["East", "West"]) {
		const deal = ending(suits, target);
		const check = (hands, thrown) => {
			for (const card of hands.South) {
				const { right, trick, squeeze } = lead(deal, thrown, card);
				assert.equal(best(hands, "South", c => c === card) === hands.South.length, right);
				for (const cards of trick ? [trick] : [squeeze(deal.upper), squeeze(deal.lone)]) {
					assert.deepEqual(cards.map(p => p.seat).sort(), [...ORDER].sort());
					for (const { seat, card: played } of cards) {
						assert.ok(hands[seat].includes(played), "played from hand");
						assert.ok(played.suit === card.suit || !hands[seat].some(c => c.suit === card.suit), "follows suit");
					}
				}
			}
		};
		check(deal.hands, null);
		for (const thrown of [deal.upper, deal.lone]) {
			const gone = lead(deal, null, deal.hands.South[2]).squeeze(thrown).map(p => p.card);
			check(Object.fromEntries(Object.entries(deal.hands).map(([seat, h]) => [seat, h.filter(c => !gone.includes(c))])), thrown);
		}
	}
});

test("squeeze questions name each suit's own cards and give both kinds of answer", () => {
	const list = questions(SUITS);
	assert.ok(list.some(q => q.works) && list.some(q => !q.works));
	for (const q of list) assert.ok(q.text.includes("You are South") && q.text.endsWith("?") && !/undefined/.test(q.text + q.why));
	// The first question is the ending above with West to discard.
	const { hands } = ending([SUITS[0], SUITS[1], SUITS[2], SUITS[3]], "West");
	for (const seat of ["North", "South", "West"]) {
		const cards = [...new Set(hands[seat].map(c => c.suit))].map(s => s.glyph + hands[seat].filter(c => c.suit === s).map(c => c.rank).join("")).join(" ");
		assert.ok(list[0].text.includes(`${seat === "South" ? "You are South, on lead with" : seat + " has"} ${cards}`), cards);
	}
});
