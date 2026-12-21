import { useState } from "react";
import { ending, mix, questions, randomEnding, SUITS } from "./squeezes.js";
import { Views } from "./parts.jsx";

const same = (a, b) => a.suit === b.suit && a.rank === b.rank;

// The trick on the table. Each card lies on the side of the player it came from.
function Trick({ played }) {
	return <div className="br-trick" role="group" aria-label="Cards played">{played.map(({ seat, card }) =>
		<span key={seat} aria-label={`${seat} played ${card.suit.glyph}${card.rank}`} role="img"
			className={"br-card br-from-" + seat.toLowerCase() + (card.suit.red ? " red" : "")}>{card.rank}<i>{card.suit.glyph}</i></span>)}</div>;
}

function Seat({ deal, seat, gone }) {
	const mine = seat === deal.target;
	return <div className={"br-seat br-" + seat.toLowerCase() + (mine ? " br-mine" : "")}>
		<span className="br-seat-name">{mine ? `You · ${seat}` : seat}</span>
		<span className="br-hand">{deal.hands[seat].map(card =>
			<span key={card.suit.glyph + card.rank} className={"br-card" + (card.suit.red ? " red" : "") + (gone.some(g => same(g, card)) ? " gone" : "")}>
				{card.rank}<i>{card.suit.glyph}</i></span>)}</span>
	</div>;
}

function Ending() {
	const [deal, setDeal] = useState(() => ending());
	const [thrown, setThrown] = useState(null);
	const { upper, lone, squeeze, target } = deal;
	const suit = upper.name.slice(0, -1);
	const other = target === "East" ? "West" : "East";
	// Play goes South, West, North, East, so East chooses with three cards on the table
	// and West with only the lead.
	const cards = {
		South: { suit: squeeze, rank: "A" }, North: deal.hands.North[2], [other]: deal.hands[other][2],
		[target]: thrown === "upper" ? { suit: upper, rank: "Q" } : { suit: lone, rank: "K" },
	};
	const order = ["South", "West", "North", "East"];
	const played = order.slice(0, thrown ? 4 : order.indexOf(target)).map(seat => ({ seat, card: cards[seat] }));
	const gone = played.map(p => p.card);
	return <section className="br-panel br-ending">
		<h2>Try it as the defender</h2>
		<p>Three cards each, no trump. South leads the {squeeze.glyph}A and you are {target}. What do you throw?</p>
		<div className="br-compass">
			{["North", "West", "East", "South"].map(seat => <Seat key={seat} deal={deal} seat={seat} gone={gone} />)}
			<Trick played={played} />
		</div>
		<div className="br-options">
			<button aria-pressed={thrown === "upper"} onClick={() => setThrown("upper")}>Throw a {suit}</button>
			<button aria-pressed={thrown === "lone"} onClick={() => setThrown("lone")}>Throw the {lone.glyph}K</button>
		</div>
		<p className="br-answer" role="status">{thrown && <><strong>Declarer takes all three.</strong> {thrown === "upper"
			? `South leads the ${upper.glyph}2 to the ${upper.glyph}A. Your last ${suit} falls and North’s ${upper.glyph}J wins.`
			: `South’s ${lone.glyph}Q is now high. South cashes it, then crosses to the ${upper.glyph}A.`}</>}</p>
		<button className="br-link" onClick={() => { setDeal(randomEnding()); setThrown(null); }}>New deal</button>
	</section>;
}

function Lesson() {
	return <>
		<p className="br-lede">One defender is guarding two suits. You cash a winner in a third, and they run out of cards they can spare.</p>
		<Ending />
		<h2>What you need</h2>
		<ol className="br-steps">
			<li><b>One defender guards both suits.</b> If the guards are split, each defender keeps one.</li>
			<li><b>A threat in each suit.</b> At least one must be in the hand that plays after the defender you are squeezing.</li>
			<li><b>The right count.</b> You can win every remaining trick but one. If you have more losers than that, give them up early. This is called rectifying the count.</li>
			<li><b>An entry.</b> After the squeeze card, you can still reach the threat that comes good.</li>
		</ol>
		<p className="br-note">This is the simple squeeze. Others bend these rules. Read more in the <a href="https://cdn.acbl.org/assets/documents/teachers/Teacher-Manuals/Commonly-Used-Conventions-Lesson-8.pdf#page=39">ACBL lesson</a> or <a href="https://www.bridgewebs.com/lincolnhills/Simple%20Squeezes.pdf">these notes on squeeze conditions</a>.</p>
	</>;
}

const pick = last => {
	const kinds = [0, 1, 2, 3, 4].filter(k => k !== last);
	const kind = kinds[Math.floor(Math.random() * kinds.length)];
	return { kind, ...questions(mix(SUITS))[kind] };
};

function Quiz() {
	const [question, setQuestion] = useState(() => pick());
	const [answer, setAnswer] = useState(null);
	return <section className="br-panel br-quiz">
		<h2>Does the squeeze work?</h2>
		<p className="br-question">{question.text}</p>
		<div className="br-options">
			<button aria-pressed={answer === true} onClick={() => setAnswer(true)}>Yes</button>
			<button aria-pressed={answer === false} onClick={() => setAnswer(false)}>No</button>
		</div>
		<p className="br-answer" role="status">{answer != null && <><strong>{answer === question.works ? "Correct." : question.works ? "It does work." : "It doesn’t work."}</strong> {question.why}</>}</p>
		{answer != null && <button className="br-link" onClick={() => { setQuestion(pick(question.kind)); setAnswer(null); }}>Next question</button>}
	</section>;
}

export default function Squeezes() {
	return <Views guide={<Lesson />} practice={<Quiz />} />;
}
