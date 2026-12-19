import { useState } from "react";

const situations = {
	"Discards": [
		["First discard on declarer’s winner", "Attitude",
			"At 3NT declarer runs clubs. You’re out of clubs and want a diamond switch. Pitch the ♦8 from ♦K82 if you can spare it. Showing out already tells partner you have no clubs left. The size of your diamond says how you feel about diamonds."],
		["First discard on partner’s winner", "Attitude",
			"Partner cashes the ♠A and you throw the ♥2 from ♥762. You discourage hearts. You can’t encourage more spades by following high because you have none. Partner must judge whether another spade is safe."],
		["Discard while declarer draws trumps", "Attitude",
			"Spades are trumps. Out of spades, you discard a low club from a fresh suit. You discourage clubs. A trump echo would require you to play actual trumps."],
		["Second discard, different suit", "Attitude",
			"On two club winners you discard the ♦2 and then the ♥2. Each starts a message about a different suit. Partner may infer spades by elimination, but you haven’t promised a spade honor. You may simply be guarding spades."],
		["Same suit again, first spot unclear", "Attitude",
			"Was the ♦5 high or low? A subsequent ♦2 makes a descending pair and encourages. A subsequent ♦8 makes a rising pair and discourages. Finish an ambiguous message before starting another."],
		["Suit already played, length matters", "Present count",
			"You’ve already followed with the ♦3. Partner needs to know how many diamonds are still out. Discard the ♦8 from ♦82 to show even or the ♦2 from ♦842 to show odd. Count the cards just before this discard, including the one you throw."],
		["Attitude clear, partner needs the length", "Present count",
			"Your first discard, the ♥2, clearly discouraged. If partner needs to know how long to hold up the ace, agree that your next heart starts present count. With ♥94 left throw the 9. Partner can now place you with one heart left if the deal rules out four before the discard."],
		["You want a switch but can’t spare a winner", "Attitude",
			"At 3NT you hold four cashing spades. Don’t throw one away to attract a spade lead. If dummy has diamonds stopped and clubs are running, discourage hearts with a low heart. Partner can work out which suit is left. That’s an inference from attitude."],
		["Dead suit, two possible switches", "Suit preference",
			"At 3NT clubs are running. Both defenders know diamonds are useless and the count is settled. If you’ve agreed to use spare diamonds for preference here, throw a high diamond for spades or a low one for hearts. Without that agreement partner may just see a safe discard."],
		["Only one safe card to throw", "No signal",
			"Keeping ♠Qxx behind dummy’s ♠AKJ is worth more than an elegant signal. If your only safe pitch is the ♥9, play it. Before trusting a conspicuous card, partner should check which guards and winners you had to keep."],
	],
	"Following suit": [
		["Partner leads and keeps the trick", "Attitude",
			"Partner leads the ♥A against 4♠. Dummy has ♥764 and you have ♥Q82. If a continuation looks right, play the 8. You are answering partner’s question about another heart. You’d play the 2 to discourage."],
		["Partner leads and dummy wins", "Attitude",
			"Partner leads a low diamond to dummy’s ace at 3NT. If you can freely play the 8 from ♦K82, it asks for diamonds again. The player who led matters even when someone else wins."],
		["Declarer or dummy leads a side suit", "Count",
			"At 3NT declarer leads low toward dummy’s entryless ♣KQJT9. Partner has ♣Axx. Play the 8 from ♣82. If partner reads two, declarer started with three clubs and partner can take the third round to strand dummy’s winners. If you held three, declarer would have two and partner could take the second."],
		["Partner’s ace faces a singleton in dummy", "Suit preference",
			"Against 4♠ partner leads the ♥A and dummy has one heart. If both defenders can see that continuing serves no purpose, agree to play high for diamonds or low for clubs. Remove hearts and trumps. If forcing dummy to ruff could help, keep attitude so partner knows whether to continue."],
		["Same singleton at no trump", "Attitude",
			"Dummy’s last heart disappears under partner’s ♥A at 3NT. Dummy can’t ruff, so partner may still be able to run hearts. Show whether you welcome that continuation."],
		["Partner requests an unblock at NT", "Unblock or count",
			"If you play the king as a power lead at no trump, release the requested honor under it. Without an honor to unblock, give count. Discuss which lead carries this request before treating a low card as discouraging."],
		["Declarer’s first suit at NT with Smith", "Attitude",
			"By agreement only, a high then low card in the first suit declarer plays encourages the original opening lead. Reverse Smith flips that order. Agree that an urgent hold-up decision in an entryless dummy suit takes priority and calls for count instead."],
		["You need to win, cover or unblock", "No signal",
			"Partner leads low, dummy plays small and you hold ♠K82. If you need to play the king to win or force the ace, do that first. Partner can’t read your king as a freely chosen high spot."],
	],
	"Ruffs & trumps": [
		["You lead a card for partner to ruff", "Suit preference",
			"Against 4♠ partner led a singleton heart. You won the ace and can return the ♥9 or ♥2 for a ruff. Send the 9 to ask for a diamond back, the 2 for a club. Exclude spades and hearts, then rank the remaining suits. This is a lead, even though the card carries a signal."],
		["You return partner’s suit at NT", "Present count",
			"At 3NT you win partner’s heart lead with the ace. Return the 9 from an original ♥A92, the higher of two left. From ♥A932 return the 2, lowest of three left. This agreement helps partner count the suit when a ruff is impossible."],
		["Declarer leads trumps", "By agreement",
			"With a trump echo, high then low often shows three trumps and interest in a ruff. Other pairs use trump spots for suit preference when two side suits stand out. Choose one method together. Three possible side suits can make a high trump ambiguous."],
		["You ruff with your only trump", "No signal",
			"A forced ruff with the ♠9 says nothing about your preferred return. Look back at the card partner fed you for the ruff. That’s where the request for a switch may be."],
		["You discard instead of ruffing", "Attitude",
			"Against 4♠ declarer plays a winning heart and you keep your trump winner. If you can choose your first discard freely, a low diamond discourages diamonds. The decision to save a trump and the meaning of the discard are separate."],
	],
};

function SituationGuide() {
	const [group, setGroup] = useState("Discards");
	return <section className="br-situations">
		<h2>Which signal applies?</h2>
		<div className="br-tabs">{Object.keys(situations).map(name =>
			<button key={name} aria-pressed={group === name} onClick={() => setGroup(name)}>{name}</button>)}</div>
		<p className="br-chapter">{{
			"Discards": "You can’t follow suit and throw a card from another suit without ruffing. Start with attitude in each untouched suit, whoever led.",
			"Following suit": "If you can spare a spot, ask who led. Partner usually wants attitude. When declarer or dummy leads, give count if it helps partner.",
			"Ruffs & trumps": "Check who is giving the ruff and who is taking it. A side-suit discard on a trump trick follows your discard agreement.",
		}[group]}</p>
		<div key={group}>{situations[group].map(([title, signal, why], i) =>
			<details key={title} open={i === 0}>
				<summary><span>{title}</span><strong>{signal}</strong></summary>
				<p>{why}</p>
			</details>)}</div>
	</section>;
}

function DiscardComparison() {
	const [spot, setSpot] = useState(8);
	const high = spot >= 8;
	const preference = high ? "spades" : "hearts";
	return <section className="br-discards">
		<h2>Same discard, different agreements</h2>
		<p>At 3NT declarer runs clubs. You’re out of clubs and diamonds haven’t been played. Choose a diamond as your first discard of the deal.</p>
		<div className="br-spots">{[2, 3, 8, 9].map(rank =>
			<button key={rank} aria-pressed={rank === spot} onClick={() => setSpot(rank)}>♦{rank}</button>)}</div>
		<dl aria-live="polite">
			<dt>Standard</dt><dd>{high ? "Encourage" : "Discourage"} diamonds.</dd>
			<dt>Upside-down</dt><dd>{high ? "Discourage" : "Encourage"} diamonds.</dd>
			<dt>Lavinthal</dt><dd>Discourage diamonds. Prefer {preference}.</dd>
			<dt>Odd–even</dt><dd>{spot % 2 ? "Odd encourages diamonds." : `Even discourages diamonds. Prefer ${preference}.`}</dd>
		</dl>
		<p><strong>Why {preference}?</strong> Set aside clubs and diamonds. Of the two remaining suits, {high ? "spades rank higher, so a high spot points there" : "hearts rank lower, so a low spot points there"} when the card shows preference.</p>
		<p>Here 2 and 3 are low, 8 and 9 high. At the table compare spots with the cards you can see. A 6 may be the lowest card available.</p>
		<p className="br-small">Agree whether special discards apply only to the first discard of the deal. Many pairs return to attitude afterward. Upside-down count starts low for even and high for odd. Suit preference usually keeps its normal direction.</p>
	</section>;
}

const questions = [
	["At 3NT declarer leads a club. Partner, out of clubs, makes a first free discard of the ♦8 from an untouched suit.", "Attitude",
		"Partner encourages diamonds if the 8 is high. Declarer led, but partner didn’t follow suit."],
	["At 3NT dummy leads the ♦K from a long suit with no outside entry. Partner follows with the ♦8, then the ♦2. You hold the ace.", "Count",
		"High then low suggests an even starting length. Use dummy’s length and your own to work out when declarer will run out."],
	["Against 4♠ you led your singleton diamond. Partner takes the ace and returns a clearly high ♦8 for you to ruff.", "Suit preference",
		"Exclude diamonds and spades. Hearts rank above clubs, so partner wants a heart back."],
	["You lead a low diamond at 3NT. Dummy takes the ace and partner freely follows with the ♦2.", "Attitude",
		"You led the suit. Partner discourages diamonds even though dummy won."],
	["You’re playing Lavinthal at 3NT. On the third club, partner’s first discard is the ♦2.", "Suit preference",
		"Throwing a diamond steers you away from diamonds. The low spot asks for hearts, lower than spades."],
	["Partner earlier followed with the ♦3. Now you need the remaining length and partner discards the ♦8 from ♦82.", "Count",
		"Partner starts present count with the higher of two remaining cards. Count both before the discard."],
	["Playing standard signals, partner throws the ♥9. You can place every remaining card and it was the only safe discard.", "No signal",
		"Partner had to protect the other suits. A forced 9 gives you no reason to lead hearts."],
	["At 3NT clubs are running. Diamonds are dead and everyone knows the count. You’ve agreed to use spare cards in a dead suit to suggest a switch. Partner throws a high diamond.", "Suit preference",
		"Neither attitude nor count would tell you anything new. Of hearts and spades, the high diamond asks for spades."],
	["Against 4♠ you lead the ♥A. Dummy has a singleton heart and both defenders can see a second heart would help declarer. You’ve agreed to show switches here. Partner plays the ♥2.", "Suit preference",
		"With hearts and trumps excluded, the low spot asks for the lower minor, clubs."],
];

function Practice() {
	const [index, setIndex] = useState(0);
	const [choice, setChoice] = useState(null);
	const [question, answer, why] = questions[index];
	return <section id="br-practice">
		<h2>Read partner’s card · {index + 1} of {questions.length}</h2>
		<p aria-live="polite">{question}</p>
		<div className="br-answers">{["Attitude", "Count", "Suit preference", "No signal"].map(option =>
			<button key={option} aria-pressed={choice === option} onClick={() => setChoice(option)}>{option}</button>)}</div>
		<div role="status">{choice && <p><strong>{choice === answer ? "Correct" : answer}.</strong> {why}</p>}</div>
		{choice && <button className="br-link" onClick={() => {
			setChoice(null);
			setIndex((index + 1) % questions.length);
		}}>{index === questions.length - 1 ? "Start again" : "Next situation →"}</button>}
	</section>;
}

export default function Signaling() {
	return <>
		<div className="br-counts br-signals">
			<div><h2>Attitude</h2><strong>Do you want this suit?</strong><p>High encourages. Low discourages.</p></div>
			<div><h2>Count</h2><strong>How many do you hold?</strong><p>High–low shows even. Low–high shows odd.</p></div>
			<div><h2>Suit preference</h2><strong>Which other suit do you want?</strong><p>High asks for the higher, low the lower. ♣ ♦ ♥ ♠</p></div>
		</div>
		<p className="br-agreement"><strong>Our agreement</strong> · Use standard attitude and count unless a situation specifies otherwise. Once attitude is clear, give remaining count if useful. Show preference when both players can identify the same two switches and have agreed to do so. Protect your tricks first.</p>
		<div className="br-work br-defense"><SituationGuide /><DiscardComparison /></div>
		<Practice />
		<p className="br-small">Further reading · <a href="https://www.advinbridge.com/this-week-in-bridge/473">Robert Todd on discards</a> · <a href="https://kwbridge.com/signals.htm">Karen Walker on carding agreements</a> · <a href="https://larryco.com/bridge-articles/defensive-carding">Larry Cohen on defensive carding</a></p>
	</>;
}
