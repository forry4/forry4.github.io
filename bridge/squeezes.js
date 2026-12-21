// The endings and questions behind the squeeze page. Kept free of React so
// the unit tests can play every ending out against best defense.
export const SUITS = [
	{ name: "spades", glyph: "♠" },
	{ name: "hearts", glyph: "♥", red: true },
	{ name: "diamonds", glyph: "♦", red: true },
	{ name: "clubs", glyph: "♣" },
];

export function mix(xs) {
	const a = [...xs];
	for (let i = a.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[a[i], a[j]] = [a[j], a[i]];
	}
	return a;
}

// Three cards each, South to lead. North's AJ is the two-card threat, South's Q
// the one-card threat, and South's A in `squeeze` the squeeze card. North has
// an idle card to throw, so it works against either defender.
export function ending([upper, lone, squeeze, idle] = [SUITS[0], SUITS[1], SUITS[3], SUITS[2]], target = "East") {
	const cards = (...list) => list.flatMap(([suit, ranks]) => [...ranks].map(rank => ({ suit, rank })));
	return {
		upper, lone, squeeze, idle, target,
		hands: {
			North: cards([upper, "AJ"], [idle, "2"]),
			South: cards([upper, "2"], [lone, "Q"], [squeeze, "A"]),
			[target]: cards([upper, "KQ"], [lone, "K"]),
			[target === "East" ? "West" : "East"]: cards([idle, "543"]),
		},
	};
}

export const same = (a, b) => a.suit === b.suit && a.rank === b.rank;

// What happens when South leads `card`. `thrown` is the suit the squeezed defender
// gave up on the squeeze card, or null while that card is still in South's hand.
// Exactly one lead is right each time.
export function lead({ hands, upper, lone, squeeze, idle, target }, thrown, card) {
	const other = target === "East" ? "West" : "East";
	const suit = upper.name.slice(0, -1);
	const spare = hands[other][thrown ? 1 : 2];
	const trick = (north, defender) => [
		{ seat: "South", card }, { seat: "North", card: north }, { seat: target, card: defender }, { seat: other, card: spare }];
	const [ace, jack, small] = hands.North;
	const [king, queen, guard] = hands[target];
	if (card.suit === lone) {
		if (thrown === lone) return { right: true, trick: trick(jack, queen),
			why: `Your ${lone.glyph}Q was high. North’s ${upper.glyph}A takes the last trick.` };
		return { right: false, trick: trick(thrown ? jack : small, guard),
			why: `${target}’s ${lone.glyph}K beats your ${lone.glyph}Q.${thrown ? ` ${target} threw a ${suit}, so that is the suit to play.` : ""}` };
	}
	if (card.suit === upper) {
		if (thrown === upper) return { right: true, trick: trick(ace, king),
			why: `The ${upper.glyph}A drops ${target}’s last ${suit}, so North’s ${upper.glyph}J takes the last trick.` };
		return { right: false, trick: trick(ace, queen),
			why: thrown ? `North wins, but ${target} still has the ${upper.glyph}K over the ${upper.glyph}J, and you can’t get back to your ${lone.glyph}Q.`
				: `North’s ${upper.glyph}A wins, but ${target} still guards both suits and you can’t get back to your hand.` };
	}
	return { right: true, trick: null, squeeze: gave => trick(small, gave === upper ? queen : guard) };
}

export const randomEnding = () => ending(mix(SUITS), Math.random() < .5 ? "East" : "West");

export function questions([one, two, squeeze, idle]) {
	return [
		{ works: true,
			text: `Three cards are left. North has ${one.glyph}AJ ${idle.glyph}2. You are South, on lead with ${one.glyph}2 ${two.glyph}Q ${squeeze.glyph}A. West has ${one.glyph}KQ ${two.glyph}K. Can you take all three tricks?`,
			why: `Cash the ${squeeze.glyph}A. If West throws a ${one.name.slice(0, -1)}, North’s ${one.glyph}A drops the other honor and the ${one.glyph}J is good. If West throws the ${two.glyph}K, your ${two.glyph}Q is good.` },
		{ works: true,
			text: `East alone guards ${one.name} and ${two.name}, and has no other cards. You are South. North has a ${one.name.slice(0, -1)} threat with an entry to it. You have a ${two.name.slice(0, -1)} threat and a winning ${squeeze.glyph}A. You can win every remaining trick but one. Can the ${squeeze.glyph}A squeeze East?`,
			why: "East has to let go of one guard. Your threat sits over East and North’s has an entry, so you can cash whichever one is set free." },
		{ works: false,
			text: `East alone guards ${one.name} and ${two.name}. You are South with a threat in each and entries to both, but you still have two losers when you cash the winning ${squeeze.glyph}A. Will East have to give up a guard on it?`,
			why: "With two losers left, East still holds a card that isn’t needed as a guard and can throw it. Lose a trick early, before cashing the squeeze card." },
		{ works: false,
			text: `West alone guards ${one.name} and ${two.name}. You are South with one loser. After the ${squeeze.glyph}A, you have no way to reach North, where the ${one.name.slice(0, -1)} threat is. Can you count on an extra trick?`,
			why: `West can safely throw the ${one.name.slice(0, -1)} guard, because you can’t get to North to cash the winner.` },
		{ works: false,
			text: `East guards ${one.name} and ${two.name}. You are South with a threat in each, one entry and a winning ${squeeze.glyph}A. East also holds a worthless ${idle.name.slice(0, -1)}. Does the ${squeeze.glyph}A squeeze East now?`,
			why: `East throws the ${idle.name.slice(0, -1)} and keeps both guards. Take that spare card away first.` },
	];
}
