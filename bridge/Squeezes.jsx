import { useState } from "react";

const SUITS = [
	{ name: "spades", glyph: "♠", color: "black" },
	{ name: "hearts", glyph: "♥", color: "red" },
	{ name: "diamonds", glyph: "♦", color: "red" },
	{ name: "clubs", glyph: "♣", color: "black" },
];
const mix = xs => {
	const a = [...xs];
	for (let i = a.length - 1; i > 0; i--) {
		const j = Math.floor(Math.random() * (i + 1));
		[a[i], a[j]] = [a[j], a[i]];
	}
	return a;
};
const draw = (suit, rank) => <span className={"br-card " + suit.color}>{suit.glyph}{rank}</span>;

function newEnding() {
	const [guarded, threatened, squeeze] = mix(SUITS).slice(0, 3);
	return { guarded, threatened, squeeze, target: Math.random() < .5 ? "East" : "West" };
}

function Hand({ seat, cards, target }) {
	return <div className={"br-sq-hand" + (seat === target ? " target" : "")}>
		<strong>{seat}{seat === target ? " · under pressure" : ""}</strong>
		<span>{cards}</span>
	</div>;
}

function EndPosition({ deal, outcome, showAll = false }) {
	const { guarded: a, threatened: b, squeeze: c, target } = deal;
	const other = target === "East" ? "West" : "East";
	return <div className="br-sq-table" aria-label="Squeeze ending, remaining relevant cards">
		<Hand seat="North" cards={<>{draw(a, "Q")} {draw(b, "2")} {draw(c, "2")}</>} target={target} />
		<div className="br-sq-middle">
			<Hand seat={other} cards={draw(c, "3")} target={target} />
			<Hand seat={target} cards={showAll || outcome ? <>{draw(a, "K")} {draw(b, "K")}</> : <>Two guarded suits</>} target={target} />
		</div>
		<Hand seat="South" cards={<>{draw(a, "A2")} {draw(b, "Q")} {draw(c, "A")}</>} target={target} />
	</div>;
}

const conditions = ["One defender guards two suits", "A threat in each suit, with one in the upper hand", "The squeeze card is a winner", "There is an entry to the threatened card"];

function lesson() {
	const example = { guarded: SUITS[0], threatened: SUITS[1], squeeze: SUITS[3], target: "East" };
	return <section className="br-sq-lesson">
		<h2>What makes a squeeze?</h2>
		<p>A squeeze forces one defender to give up a guard. When that player must protect two suits with too few cards, cashing a winner in a third suit makes them choose which threat to release.</p>
		<div className="br-sq-checks">{conditions.map((x, i) => <div key={x}><b>{i + 1}</b><span>{x}</span></div>)}</div>
		<p><strong>Count first.</strong> Leave the defenders with one loser to discard. This is called rectifying the count. If you play a squeeze card while you still have two unavoidable losers, the defender can throw a loser and keep both guards.</p>
		<p><strong>Keep an entry.</strong> If the defender drops the guard in North, South must still lead into North’s threat. In a simple squeeze, the threats are in different suits and at least one is in the hand that plays after the squeezed defender. More advanced squeezes break some of these rules, so this guide starts with the simple squeeze.</p>
		<h3>Worked ending</h3>
		<EndPosition deal={example} showAll />
		<p>South leads the ♣A. East has no club and must discard either the ♠K or ♥K. If East throws the spade, lead South’s ♠2 to North’s queen. If East throws the heart, cash South’s ♥Q. Either discard gives declarer an extra trick.</p>
	</section>;
}

function Identify() {
	const [answer, setAnswer] = useState(null);
	const [question, setQuestion] = useState(() => makeQuestion());
	function next() {
		setQuestion(makeQuestion());
		setAnswer(null);
	}
	return <section className="br-sq-practice">
		<h2>Can this squeeze work?</h2>
		<p>Check the count, the defender’s guards, the squeeze winner and the entry. The suit names change between questions.</p>
		<div className="br-sq-scenario">{question.text}</div>
		<div className="br-sq-actions">
			<button aria-pressed={answer === true} onClick={() => setAnswer(true)}>Yes, a squeeze</button>
			<button aria-pressed={answer === false} onClick={() => setAnswer(false)}>No</button>
		</div>
		{answer != null && <div className="br-sq-feedback" role="status">
			<strong>{answer === question.works ? "Correct." : question.works ? "There is a squeeze." : "No squeeze."}</strong> {question.why}
		</div>}
		<button className="br-link" onClick={next}>New position →</button>
	</section>;
}

function makeQuestion() {
	const [one, two, squeeze] = mix(SUITS).slice(0, 3);
	const idle = SUITS.find(s => ![one, two, squeeze].includes(s));
	const kind = Math.floor(Math.random() * 5);
	const questions = [
		{ works: true, text: `West has ${one.glyph}K and ${two.glyph}K, and is void in ${squeeze.name}. North holds ${one.glyph}Q. South holds ${two.glyph}Q, ${one.glyph}A2 and the winning ${squeeze.glyph}A. One loser remains. Can South squeeze West?`, why: "Yes. On the squeeze ace, West must discard one of the two guards. South can lead the 2 toward North’s queen or cash South’s queen in the other suit." },
		{ works: true, text: `East guards ${one.name} and ${two.name}. They each have a queen threat in opposite declarer hands. East is void in the squeeze suit, and South has a winning card there. One loser remains and South can reach the upper threat after the play. Can East be squeezed?`, why: "Yes. East has to release a guard on the squeeze winner. Declarer can reach the threat that is unguarded." },
		{ works: false, text: `East holds the only guards in ${one.name} and ${two.name}. Declarer has a threat in each and an entry to both. South cashes a winning ${squeeze.glyph}A. Two losers remain after it. Can East be squeezed for a trick?`, why: "No. With two losers to lose, East can discard one of those losers and keep both guards." },
		{ works: false, text: `West guards ${one.name} and ${two.name}. Declarer has two threats and one loser. The ${squeeze.glyph}A is a winner, but declarer has no entry left to reach the threat in the upper hand after cashing it. Is the squeeze complete?`, why: "No. A squeeze card is not enough if declarer can’t reach the threat that the defender releases." },
		{ works: false, text: `East guards ${one.name} and ${two.name}. Declarer has one threat in each suit, one loser and an entry. East also has a safe discard in the fourth suit, ${idle.name}. Can declarer force East to abandon a guard now?`, why: "No. The defender has an idle discard. Remove it before asking East to choose between the two guards." },
	];
	return questions[kind];
}

function Execute() {
	const [deal, setDeal] = useState(newEnding);
	const [discard, setDiscard] = useState(null);
	function next() { setDeal(newEnding()); setDiscard(null); }
	const { guarded, threatened, target } = deal;
	return <section className="br-sq-practice">
		<h2>Play the squeeze</h2>
		<p>These are no-trump end positions. Each new position assigns three suits and the defender under pressure at random. The cards shown are the relevant cards left. All others have already been played.</p>
		<EndPosition deal={deal} outcome={discard} />
		<div className="br-sq-scenario">South leads the {deal.squeeze.glyph}A. {target} has no card in that suit. Which guard do they release?</div>
		<div className="br-sq-actions">
			<button aria-pressed={discard === "guarded"} onClick={() => setDiscard("guarded")}>Release {target}’s {guarded.name} king</button>
			<button aria-pressed={discard === "threatened"} onClick={() => setDiscard("threatened")}>Release {target}’s {threatened.name} king</button>
		</div>
		{discard && <div className="br-sq-feedback" role="status">
			<strong>The squeeze works either way.</strong> {discard === "guarded"
				? `The ${target} discards the ${guarded.glyph}K. Lead South’s ${guarded.glyph}2 toward North’s queen. With the king gone, North’s queen wins.`
				: `The ${target} discards the ${threatened.glyph}K. South’s ${threatened.glyph}Q is now high. Cash it after the squeeze.`}
		</div>}
		<button className="br-link" onClick={next}>Deal another ending →</button>
	</section>;
}

export default function Squeezes() {
	return <div className="br-squeeze">
		{lesson()}
		<div className="br-sq-practice-grid"><Identify /><Execute /></div>
		<p className="br-small">Practice positions are semi-random: suit labels and the pressured defender vary while the card relationships stay valid. They teach the simple squeeze. Real deals can require extra entries, a different count, or more than one squeeze.</p>
		<p className="br-small">Further reading · <a href="https://cdn.acbl.org/assets/documents/teachers/Teacher-Manuals/Commonly-Used-Conventions-Lesson-8.pdf#page=39">ACBL lesson with a simple squeeze deal</a> · <a href="https://www.bridgewebs.com/lincolnhills/Simple%20Squeezes.pdf">Simple squeeze conditions and rectifying the count</a></p>
	</div>;
}
