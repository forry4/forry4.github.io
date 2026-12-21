import { useState } from "react";
import { ending, lead, mix, questions, randomEnding, same, SUITS } from "./squeezes.js";
import { Views } from "./parts.jsx";

// The trick on the table. Each card lies on the side of the player it came from.
function Trick({ played }) {
	return <div className="br-trick" role="group" aria-label="Cards played">{played.map(({ seat, card }) =>
		<span key={seat} aria-label={`${seat} played ${card.suit.glyph}${card.rank}`} role="img"
			className={"br-card br-from-" + seat.toLowerCase() + (card.suit.red ? " red" : "")}>{card.rank}<i>{card.suit.glyph}</i></span>)}</div>;
}

const text = card => card.suit.glyph + card.rank;

// Your cards are buttons while it is your turn to lead.
function Seat({ deal, seat, gone, onLead }) {
	const mine = seat === "South";
	return <div className={"br-seat br-" + seat.toLowerCase() + (mine ? " br-mine" : "")}>
		<span className="br-seat-name">{mine ? "You · South" : seat === "North" ? "North · dummy" : seat}</span>
		<span className="br-hand">{deal.hands[seat].map(card => {
			const played = gone.some(g => same(g, card));
			const face = { className: "br-card" + (card.suit.red ? " red" : "") + (played ? " gone" : ""), children: <>{card.rank}<i>{card.suit.glyph}</i></> };
			return onLead && !played ? <button key={text(card)} aria-label={`Lead ${text(card)}`} onClick={() => onLead(card)} {...face} /> : <span key={text(card)} {...face} />;
		})}</span>
	</div>;
}

const either = deal => Math.random() < .5 ? deal.upper : deal.lone;

function Ending() {
	const [deal, setDeal] = useState(() => ending());
	const [thrown, setThrown] = useState(null);
	const [card, setCard] = useState(null);
	const { hands, upper, lone, squeeze, target } = deal;
	const first = thrown ? lead(deal, null, hands.South[2]).squeeze(thrown) : [];
	const result = card && lead(deal, thrown, card);
	const trick = result ? result.trick : first;
	const gone = [...first, ...(result ? result.trick : [])].map(p => p.card);
	const discard = first.find(p => p.seat === target)?.card;
	function play(next) {
		if (next.suit === squeeze) setThrown(either(deal));
		else setCard(next);
	}
	function restart(next, gave = null) { setDeal(next); setThrown(gave); setCard(null); }
	return <section className="br-panel br-ending">
		<h2>Try it as declarer</h2>
		<p>{thrown ? <>{target} threw the {text(discard)}.{!result && " What do you lead now?"}</>
			: "Three cards left, no trump. You need every trick. What do you lead?"}</p>
		<div className="br-compass">
			{["North", "West", "East", "South"].map(seat => <Seat key={seat} deal={deal} seat={seat} gone={gone} onLead={seat === "South" && !result && play} />)}
			<Trick played={trick} />
		</div>
		<p className="br-answer" role="status">{result ? <><strong className={result.right ? "" : "br-wrong"}>{result.right ? "You take all three." : "That loses a trick."}</strong> {result.why}</>
			: thrown && <><strong>The squeeze worked.</strong> {target} had to give up a guard.</>}</p>
		<div className="br-line br-again">
			{result && (result.right ? <button className="br-link" onClick={() => restart(deal, thrown === upper ? lone : upper)}>Try the other discard</button>
				: <button className="br-link" onClick={() => setCard(null)}>Try again</button>)}
			<button className="br-link" onClick={() => restart(randomEnding())}>New deal</button>
		</div>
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
		<p className="br-answer" role="status">{answer != null && <><strong className={answer === question.works ? "" : "br-wrong"}>{answer === question.works ? "Correct." : question.works ? "It does work." : "It doesn’t work."}</strong> {question.why}</>}</p>
		{answer != null && <button className="br-link" onClick={() => { setQuestion(pick(question.kind)); setAnswer(null); }}>Next question</button>}
	</section>;
}

export default function Squeezes() {
	return <Views guide={<Lesson />} practice={<Quiz />} />;
}
