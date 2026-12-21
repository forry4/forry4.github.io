// Single-suit declarer play, with free entries to either hand before each round.
// One bit per rank. Zero means a show-out (or a discard by the other hand).
export const RANKS = "AKQJT98765432";
const FULL = (1 << 13) - 1;
const high = m => m ? 1 << (31 - Math.clz32(m)) : 0;
const low = m => m & -m;
const bit = r => 4096 >> RANKS.indexOf(r);
const counts = new Uint8Array(FULL + 1);
for (let m = 1; m <= FULL; m++) counts[m] = counts[m >> 1] + (m & 1);
const mask = hand => [...hand].reduce((m, r) => m | bit(r), 0);
const ranks = m => [...RANKS].filter(r => m & bit(r)).join("");

export function holding(dummy, hand) {
	const clean = s => s.toUpperCase().replace(/10/g, "T").replace(/[\s,.-]+|—/g, "");
	const pair = [clean(dummy), clean(hand)];
	const all = pair.join("");
	if (!all.length) throw new Error("Enter at least one card. Leave a void blank.");
	if (/[^AKQJT2-9X]/.test(all)) throw new Error("Use ranks A K Q J T 9 through 2, or x for a small card.");
	if (all.length > 13) throw new Error("A suit has at most 13 cards between both hands.");
	const duplicate = [...all].find((r, i) => r !== "X" && all.indexOf(r) !== i);
	if (duplicate) throw new Error(`The ${duplicate} can only appear once between both hands.`);
	const spare = [...RANKS].filter(r => !all.includes(r));
	return pair.map(s => ranks(mask(s.replace(/X/g, () => spare.pop()))));
}

function choose(n, k) {
	let c = 1;
	for (let i = 1; i <= k; i++) c = c * (n + 1 - i) / i;
	return c;
}

// The other 26 cards fill two 13-card hands. Each assignment of the missing
// ranks has C(26-missing,13-west) completions, counting the other suits.
const TOTAL = choose(26, 13);
export function breaks(length) {
	const n = 13 - length;
	return Array.from({ length: Math.floor(n / 2) + 1 }, (_, i) => ({
		split: `${n - i}–${i}`,
		chance: (2 * i === n ? 1 : 2) * choose(n, i) * choose(26 - n, 13 - i) / TOTAL,
	})).reverse();
}

// Adjacent ranks owned by the same side are interchangeable. For the defense
// only the number West holds in each run matters. Assign West the bottom k,
// East the top cards. This lets both play an end card without renumbering.
function runs(cards, live) {
	const groups = [];
	let last = 0;
	for (let c; (c = high(live)); live ^= c) {
		if (cards & c) {
			if (last & cards) groups[groups.length - 1] |= c;
			else groups.push(c);
		}
		last = c;
	}
	return groups;
}

function layouts(groups) {
	const west = [0], ways = [1];
	for (const g of groups) {
		const stride = west.length;
		let taken = 0;
		for (let k = 1; k <= counts[g]; k++) {
			taken |= low(g ^ taken);
			for (let i = 0; i < stride; i++) {
				west.push(west[i] | taken);
				ways.push(ways[i] * choose(counts[g], k));
			}
		}
	}
	// After a round, runs separated by a played card can merge. Re-index
	// by the counts in the NEW runs, regardless of which end was played.
	function index(w) {
		let id = 0;
		for (let i = groups.length - 1; i >= 0; i--) id = id * (counts[groups[i]] + 1) + counts[w & groups[i]];
		return id;
	}
	return { west, ways, index };
}

// A plan scores one guaranteed trick count PER layout. Keep all incomparable
// plans. Picking a separate best guess on each deal would peek at hidden cards.
function insert(front, plan) {
	const a = plan.scores;
	for (let i = front.length - 1; i >= 0; i--) {
		const b = front[i].scores;
		let better = false, worse = false;
		for (let j = 0; j < a.length && !(better && worse); j++) {
			if (a[j] > b[j]) better = true;
			if (a[j] < b[j]) worse = true;
		}
		if (!better) return;
		if (!worse) front.splice(i, 1);
	}
	front.push(plan);
}

// The defense can choose *any* legal reply for the actual layout, even a
// falsecard. Combine one continuation per observation by taking pointwise
// minima. An impossible observation scores 14 so it never lowers a minimum.
function upperBound(branches) {
	// Even if we knew the deal we could do no better than the best answer
	// to its worst reply. Cap partial products up front. Otherwise a weak
	// holding can spawn thousands of plans that all lose to the same reply.
	const cap = branches[0].choices[0].scores.slice().fill(14);
	for (const { choices } of branches) {
		for (let i = 0; i < cap.length; i++) {
			let best = 0;
			for (const b of choices) best = Math.max(best, b.scores[i]);
			cap[i] = Math.min(cap[i], best);
		}
	}
	return cap;
}

function minimum(a, b) {
	const scores = a.slice();
	for (let i = 0; i < scores.length; i++) scores[i] = Math.min(a[i], b[i]);
	return scores;
}

function defend(branches) {
	let front = [{ scores: upperBound(branches), replies: [] }];
	for (const { choices, group } of branches) {
		const out = [];
		for (const a of front) for (const b of choices) {
			const scores = minimum(a.scores, b.scores);
			insert(out, { scores, replies: [...a.replies, { group, plan: b }] });
		}
		front = out;
	}
	return front;
}

// At the opening lead only the best line for each goal matters. Every
// additional defensive reply can only lower a partial plan's scores. Stop
// exploring as soon as even its upper bound loses on every goal.
function opening(state, length, max, budget) {
	const weights = state.west.map((w, i) => state.ways[i] * choose(13 + length, 13 - counts[w]));
	const best = Array(max + 1).fill(null);
	const values = new Float64Array(max + 1);
	return (move, branches) => {
		const replies = [];
		function competitive(scores, complete = false) {
			values.fill(0);
			let floor = max;
			for (let i = 0; i < scores.length; i++) {
				const v = scores[i];
				floor = Math.min(floor, v);
				values[0] += weights[i] * v;
				for (let t = 1; t <= v; t++) values[t] += weights[i];
			}
			let plan;
			for (let t = 0; t <= max; t++) {
				const old = best[t];
				if (old && (values[t] - old.values[t] || values[0] - old.values[0] || floor - old.floor) <= 0) continue;
				if (!complete) return true;
				plan ??= { ...move, scores, floor, values: values.slice(), replies: replies.slice() };
				best[t] = plan;
			}
			return false;
		}
		// Test whether a candidate vector can be met against every reply.
		// If a particular second-hand card refutes it, every feasible line
		// must relax at least one requirement. Branch only on those losses.
		function covers(plan, scores) {
			for (let i = 0; i < scores.length; i++) if (plan.scores[i] < scores[i]) return false;
			return true;
		}
		function record() {
			// A met requirement is a lower bound. Score the actual line,
			// including any additional tricks it gets on other layouts.
			let scores = cap;
			for (const reply of replies) for (const answer of reply.plan.replies) {
				scores = minimum(scores, answer.plan.scores);
			}
			competitive(scores, true);
		}
		const cap = upperBound(branches);
		const seen = new Set();
		let limited = false;
		function visit(scores, pending) {
			if (!competitive(scores)) return;
			const key = String.fromCharCode(...scores);
			if (seen.has(key)) return;
			if (seen.size >= budget) { limited = true; return; }
			// Caching a previously explored bound only saves work. Limit
			// its memory footprint even on an extended search.
			if (seen.size < 50000) seen.add(key);
			let split = null, tightest = -1;
			const unsolved = [];
			for (const i of pending) {
				const { choices, group } = branches[i];
				const relax = [];
				let answer;
				for (const choice of choices) {
					if (!covers(choice, scores)) {
						insert(relax, { scores: minimum(scores, choice.scores) });
						continue;
					}
					const answers = [];
					for (const response of choice.last) {
						const plan = response.choices.find(p => covers(p, scores));
						if (!plan) {
							for (const p of response.choices) insert(relax, { scores: minimum(scores, p.scores) });
							break;
						}
						answers.push({ group: response.group, plan });
					}
					if (answers.length === choice.last.length) {
						answer = { play: choice.play, replies: answers };
						break;
					}
				}
				if (answer) {
					replies[i] = { group, plan: answer };
					continue;
				}
				unsolved.push(i);
				let minLoss = Infinity;
				const options = [];
				for (const option of relax) {
					if (!competitive(option.scores)) continue;
					let loss = 0;
					for (let j = 0; j < scores.length; j++) loss += weights[j] * (scores[j] - option.scores[j]);
					minLoss = Math.min(minLoss, loss);
					options.push({ scores: option.scores, loss });
				}
				if (!options.length) return;
				if (minLoss / options.length > tightest) {
					tightest = minLoss / options.length;
					split = options;
				}
			}
			if (!split) record();
			else for (const option of split.sort((a, b) => a.loss - b.loss)) visit(option.scores, unsolved);
		}
		visit(cap, branches.map((_, i) => i));
		if (limited) {
			// A handful of highly interleaved spot-card holdings have an
			// enormous number of incomparable percentage lines. Never limit
			// safety. For each lead try a uniform floor across ALL layouts.
			state.limited = true;
			for (let t = Math.min(...cap); t >= 0; t--) {
				const target = cap.slice().fill(t);
				const possible = branches.every(({ choices, group }, i) => {
					for (const { play, last } of choices) {
						const answers = last.map(b => ({ group: b.group, plan: b.choices.find(p => covers(p, target)) }));
						if (answers.every(a => a.plan)) {
							replies[i] = { group, plan: { play, replies: answers } };
							return true;
						}
					}
					return false;
				});
				if (possible) { record(); break; }
			}
		}
		state.goals = best;
	};
}

function search(north, south, budget) {
	const memo = new Map();
	function solve(n, s, missing, voidSeat = "") {
		const key = ((n * 8192 + s) * 8192 + missing) * 3 + (voidSeat === "w" ? 1 : voidSeat === "e" ? 2 : 0);
		if (memo.has(key)) return memo.get(key);
		const live = n | s | missing;
		const groups = runs(missing, live);
		// After a show-out there is only one possible layout, even on
		// subsequent rounds. Do not enumerate all the now impossible splits.
		const worlds = voidSeat ? { west: [voidSeat === "w" ? 0 : missing], index: () => 0 } : layouts(groups);
		const state = { ...worlds, plans: [], from: { North: [], South: [] } };
		memo.set(key, state);
		if (!n && !s || !missing) {
			const cash = Math.max(counts[n], counts[s]);
			state.plans.push({ scores: new Uint8Array(state.west.length).fill(cash), cash });
			return state;
		}

		// The same pairs of defensive plays are possible for every lead.
		const pairs = [];
		for (const w of [...groups, 0]) for (const e of [...groups, 0]) {
			const wc = low(w), ec = high(e);
			const legal = [];
			for (let i = 0; i < state.west.length; i++) {
				const hand = state.west[i];
				if ((w ? hand & wc : !hand) && (e ? (missing ^ hand) & ec : hand === missing)) legal.push(i);
			}
			if (legal.length) pairs.push({ w, e, legal, rest: missing ^ wc ^ ec, top: Math.max(wc, ec) });
		}
		const impossible = new Uint8Array(state.west.length).fill(14);
		const root = n === north && s === south && opening(state, counts[n | s], Math.max(counts[n], counts[s]), budget);
		const leads = [];
		for (const from of ["North", "South"]) {
			const [first, third] = from === "North" ? [n, s] : [s, n];
			for (const run of runs(first, live)) {
				const lead = high(run) === high(live) ? high(run) : low(run);
				leads.push({ from, lead, first, third });
			}
		}
		// Try a top card and the lowest lead from EACH side before the
		// intermediate leads. A strong incumbent prunes the search for
		// scattered spots (e.g. J975 opposite K3) by orders of magnitude.
		leads.sort((a, b) => Number(b.lead === high(live)) - Number(a.lead === high(live))
			|| Number(b.lead === low(b.first)) - Number(a.lead === low(a.first))
			|| counts[a.first] - counts[b.first] || a.lead - b.lead);
		for (const { from, lead, first, third } of leads) {
			const northLeads = from === "North";
			const second = northLeads ? "e" : "w", fourth = northLeads ? "w" : "e";
			const defense = [];
			for (const g of [...groups, 0]) {
				const answers = pairs.filter(p => p[second] === g);
				if (!answers.length) continue;
				const plays = third ? runs(third, live).map(low) : [0];
				const bestSoFar = Math.max(lead, high(g));
				plays.sort((a, b) => (lead < bestSoFar ? Number(b > bestSoFar) - Number(a > bestSoFar) : 0) || a - b);
				const options = [];
				for (const play of plays) {
					const last = [];
					for (const p of answers) {
						const a = first ^ lead, b = third ^ play;
						const out = !p.w ? "w" : !p.e ? "e" : "";
						const child = solve(northLeads ? a : b, northLeads ? b : a, p.rest, out);
						const won = Number(Math.max(lead, play) > p.top);
						const winner = !won ? "" : (lead > play) === northLeads ? "North" : "South";
						const at = p.legal.map(i => [i, child.index(state.west[i])]);
						const choices = child.plans.map(next => {
							const scores = impossible.slice();
							for (const [i, j] of at) scores[i] = won + next.scores[j];
							return { scores, next, won, winner, child, at };
						});
						last.push({ choices, group: p[fourth] });
					}
					if (root) options.push({ scores: upperBound(last), play, last });
					else for (const line of defend(last)) insert(options, { ...line, play });
				}
				defense.push({ choices: options, group: g });
			}
			const move = { from, lead, missing };
			if (root) root(move, defense);
			else for (const line of defend(defense)) {
				const plan = { ...line, ...move };
				insert(state.plans, plan);
				insert(state.from[from], plan);
			}
		}
		return state;
	}
	return solve(north, south, FULL ^ north ^ south);
}

// The search assumes an outside entry to either hand before each round, so of two
// equal leads it may keep the one from the hand that did not win the last trick.
// Walk the chosen line again with what each layout still has to deliver, leading
// from the winning hand whenever that delivers it too. `cross` marks the leads
// that really do need an entry. The result carries no search state, so it is
// also small enough to post from the worker.
function settle(plan, needs, winner = "", memo = new Map()) {
	if (plan.cash != null) return { cash: plan.cash };
	if (!memo.has(plan)) memo.set(plan, new Map());
	const known = memo.get(plan), key = winner + String.fromCharCode(...needs);
	if (known.has(key)) return known.get(key);
	const out = { from: plan.from, lead: plan.lead, missing: plan.missing, cross: !!winner && winner !== plan.from };
	known.set(key, out);
	out.replies = plan.replies.map(({ group, plan: second }) => ({ group, plan: {
		play: second.play,
		replies: second.replies.map(({ group: last, plan: { next, won, winner: by, child, at } }) => {
			const rest = new Uint8Array(child.west.length);
			for (const [i, j] of at) rest[j] = Math.max(0, needs[i] - won);
			const delivers = p => rest.every((need, j) => p.scores[j] >= need);
			const stay = by && next.from !== by && child.from[by].find(delivers);
			return { group: last, plan: { won, next: settle(stay || next, rest, by, memo) } };
		}),
	} }));
	return out;
}

// Goal zero maximizes the mean. For a positive target, maximize the chance
// of making at least that many, breaking ties on the mean.
export function analyze(dummy, hand, budget = Infinity) {
	const [north, south] = holding(dummy, hand);
	const state = search(mask(north), mask(south), budget);
	const max = Math.max(north.length, south.length);
	// All 13 cards with declarer. There is nothing to search.
	const all = { plan: state.plans[0], floor: max, mean: max, chances: Array(max + 1).fill(1) };
	const lines = new Map();
	const line = plan => {
		if (!lines.has(plan)) lines.set(plan, settle(plan, plan.scores));
		return lines.get(plan);
	};
	const goals = state.goals ? state.goals.map(plan => ({
		plan: line(plan), mean: plan.values[0] / TOTAL, floor: plan.floor, chances: plan.values.map(w => w / TOTAL),
	})) : Array(max + 1).fill(all);
	return { north, south, goals, safe: Math.max(...goals.map(l => l.floor)), limited: !!state.limited };
}

// Turn a plan into table instructions. Restore the actual ranks a reader
// picked in earlier rounds, even when they played the middle of a run and
// the search removed an end. Show-outs remain binding for the whole suit.
export function round(plan, unseen = ranks(plan.missing), voidSeat = "") {
	if (plan.cash != null) return { cash: plan.cash };
	const { from } = plan, north = from === "North";
	const second = north ? "East" : "West", fourth = north ? "West" : "East";
	const canonical = ranks(plan.missing);
	function options(branches, seat, played) {
		const cards = [];
		for (const { group, plan: response } of branches) {
			if (!group) {
				if (!voidSeat || voidSeat === seat) cards.push({ card: "", response });
			} else if (voidSeat !== seat) {
				for (const r of ranks(group)) {
					const card = unseen[canonical.indexOf(r)];
					if (card !== played) cards.push({ card, response });
				}
			}
		}
		return cards;
	}
	const choices = options(plan.replies, second).map(({ card, response }) => ({
		card, play: ranks(response.play),
		answers: options(response.replies, fourth, card).map(({ card: last, response: result }) => ({
			card: last, won: result.won, next: result.next,
			unseen: unseen.replace(card, "").replace(last, ""),
			voidSeat: voidSeat || (!card ? second : !last ? fourth : ""),
		})),
	})).filter(choice => choice.answers.length);
	return { from, cross: !!plan.cross, lead: ranks(plan.lead), to: north ? "South" : "North", second, fourth, choices };
}
