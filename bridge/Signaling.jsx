import { useState } from "react";

const situations = {
	"Discards": [
		["First discard on declarer’s winner", "Attitude",
			"At 3NT declarer runs clubs. Dummy has ♦764. You’re out of clubs and want a diamond switch. Pitch the ♦8 from ♦K82 if you can spare it. Showing out already tells partner you have no clubs left. The size of your diamond says how you feel about diamonds."],
		["Dummy has ♦AKQJT at 3NT and no other entry", "Count if useful",
			"Declarer runs clubs. A diamond switch would give dummy the lead. Partner needs to know whether declarer can reach dummy unaided. With five diamonds in dummy and five in partner’s hand, only three are missing. If you both use count here, the ♦8 from ♦82 suggests two, leaving declarer one. The ♦2 from ♦832 suggests odd. If partner can place you with three, declarer has none."],
		["Same ♦AKQJT, length already known", "Possible preference",
			"Clubs are running and neither defender needs diamond count. If you both use spare cards in a useless suit to suggest a switch, the ♦8 from ♦82 asks for spades and the ♦2 asks for hearts. Without that understanding, partner may simply be throwing a safe diamond. A first discard here is especially easy to misread."],
		["Dummy is void in the suit discarded", "Check the ruff",
			"Against 4♠ declarer draws trumps. You’re out of spades and discard a heart. Dummy has no hearts but still has a trump. If leading hearts could force out a vital trump, attitude can still matter. If a heart would only give dummy a useful ruff and length is settled, an agreed preference signal points high for diamonds or low for clubs."],
		["Dummy is void in the suit led", "Usually attitude",
			"Against 4♠ partner leads a heart, dummy ruffs and you’re also out of hearts. You discard a diamond. Dummy’s heart void says nothing about whether a diamond switch is good. If diamonds are a live choice, a high diamond encourages diamonds."],
		["First discard on partner’s winner", "Attitude",
			"Partner cashes the ♠A and you throw the ♥2 from ♥762. You discourage hearts. You can’t encourage more spades by following high because you have none. Partner must judge whether another spade is safe."],
		["Discard while declarer draws trumps", "Attitude",
			"Spades are trumps. Out of spades, you discard a low club from a fresh suit. You discourage clubs. Partner already knows you have no trumps left because you showed out."],
		["Second discard, different suit", "Attitude",
			"On two club winners you discard the ♦2 and then the ♥2. Each starts a message about a different suit. Partner may infer spades by elimination, but you haven’t promised a spade honor. You may simply be guarding spades."],
		["Same suit again, first spot unclear", "Attitude",
			"Was the ♦5 high or low? A subsequent ♦2 makes a descending pair and encourages. A subsequent ♦8 makes a rising pair and discourages. Finish an ambiguous message before starting another."],
		["Suit already played, length matters", "Present count",
			"You’ve already followed with the ♦3. Partner needs to know how many diamonds are still out. Discard the ♦8 from ♦82 to show even or the ♦2 from ♦842 to show odd. Count the cards just before this discard, including the one you throw."],
		["Attitude clear, partner needs the length", "Present count",
			"Your first discard, the ♥2, clearly discouraged. Now partner needs to know how long to hold up the ace. With ♥94 left throw the 9 to show an even number before this discard. If four was impossible, partner can place you with one heart left."],
		["You want a switch but can’t spare a winner", "Attitude",
			"At 3NT you hold four cashing spades. Don’t throw one away to attract a spade lead. If dummy has diamonds stopped and clubs are running, discourage hearts with a low heart. Partner can work out which suit is left. That’s an inference from attitude."],
		["Only one safe card to throw", "No signal",
			"Keeping ♠Qxx behind dummy’s ♠AKJ is worth more than an elegant signal. If your only safe pitch is the ♥9, play it. Before trusting a conspicuous card, partner should check which guards and winners you had to keep."],
	],
	"Following suit": [
		["Partner leads and keeps the trick", "Attitude",
			"Partner leads the ♥A against 4♠. Dummy has ♥764 and you have ♥Q82. If a continuation looks right, play the 8. You are answering partner’s question about another heart. You’d play the 2 to discourage."],
		["Dummy wins from ♦A64 at 3NT", "Attitude",
			"Partner leads a low diamond to dummy’s ace. The king and queen are still hidden. The ♦8 from ♦K82 encourages a return because partner still needs to know if another diamond will help."],
		["Dummy wins from ♦AKQJT at 3NT", "Count if useful",
			"Partner leads a diamond and dummy takes the ace. The four remaining diamonds in dummy are winners. Partner can already see how bad a diamond return would be. If length helps partner reconstruct the deal, follow high from ♦82 or low from ♦852 to start count. If length won’t help, don’t assume the spot carries a message."],
		["Declarer or dummy leads a side suit", "Count",
			"At 3NT declarer leads low toward dummy’s entryless ♣KQJT9. Partner has ♣Axx. Play the 8 from ♣82. If partner reads two, declarer started with three clubs and partner can take the third round to strand dummy’s winners. If you held three, declarer would have two and partner could take the second."],
		["Partner’s ace faces a singleton in dummy", "Suit preference",
			"Against 4♠ partner leads the ♥A and dummy has one heart. If both defenders can see that continuing serves no purpose, play high for diamonds or low for clubs. Remove hearts and trumps. If forcing dummy to ruff could help, keep attitude so partner knows whether to continue."],
		["Dummy is already void and ruffs", "Depends on the force",
			"Against 4♠ partner leads a heart, dummy ruffs and you follow with a heart. If another heart could remove dummy’s last trump and cut off an entry, a high heart can encourage that force. If another heart would help declarer and count is irrelevant, partners who read preference here use high for diamonds and low for clubs. A void alone doesn’t settle the meaning."],
		["Same singleton at no trump", "Attitude",
			"Dummy’s last heart disappears under partner’s ♥A at 3NT. Dummy can’t ruff, so partner may still be able to run hearts. Show whether you welcome that continuation."],
		["Declarer changes suits at no trump", "Count",
			"Partner leads spades and declarer wins the ace. Declarer now leads a diamond toward dummy’s long suit. Following with the ♦8 from ♦82 starts an even count in diamonds. Partner can use it to decide when to take the ♦A."],
		["You need to win, cover or unblock", "No signal",
			"Partner leads low, dummy plays small and you hold ♠K82. If you need to play the king to win or force the ace, do that first. Partner can’t read your king as a freely chosen high spot."],
	],
	"Ruffs & trumps": [
		["You lead a card for partner to ruff", "Suit preference",
			"Against 4♠ partner led a singleton heart. You won the ace and can return the ♥9 or ♥2 for a ruff. Send the 9 to ask for a diamond back, the 2 for a club. Exclude spades and hearts, then rank the remaining suits. This is a lead, even though the card carries a signal."],
		["You return partner’s suit at NT", "Present count",
			"At 3NT you win partner’s heart lead with the ace. Return the 9 from an original ♥A92, the higher of two left. From ♥A932 return the 2, lowest of three left. Partner can use that length to decide whether the hearts will run."],
		["Declarer leads trumps", "No clear signal",
			"Against 4♠ declarer leads the ♠A and partner follows with the ♠8. Partner may need to keep a particular trump for a ruff. Don’t assume the 8 promises an even number of trumps or requests a switch."],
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
			"Discards": "You can’t follow and throw a different suit without ruffing. Look at dummy’s holding in the suit you throw. Would partner consider leading it?",
			"Following suit": "Partner’s lead usually calls for attitude unless dummy or the play has already answered that question. On declarer’s or dummy’s lead, show count if useful.",
			"Ruffs & trumps": "Check who is giving the ruff and who is taking it. If you discard on a trump trick, look at dummy’s holding in the suit you discard.",
		}[group]}</p>
		<div key={group}>{situations[group].map(([title, signal, why], i) =>
			<details key={title} open={i === 0}>
				<summary><span>{title}</span><strong>{signal}</strong></summary>
				<p>{why}</p>
			</details>)}</div>
	</section>;
}

function SpotComparison() {
	const [spot, setSpot] = useState(8);
	const high = spot === 8;
	return <section className="br-discards">
		<h2>Same card, different situations</h2>
		<p>Choose a low or high diamond. See what partner learns from that card in three separate deals.</p>
		<div className="br-spots">{[2, 8].map(rank =>
			<button key={rank} aria-pressed={rank === spot} onClick={() => setSpot(rank)}>♦{rank}</button>)}</div>
		<dl aria-live="polite">
			<dt>Attitude</dt>
			<dd>Declarer runs clubs at 3NT. Dummy has ♦764. You’re out of clubs and discard the ♦{spot} from a fresh suit. <strong>You {high ? "encourage" : "discourage"} diamonds.</strong></dd>
			<dt>Count</dt>
			<dd>Declarer leads diamonds at 3NT. You follow with the ♦{spot} from {high ? "♦82" : "♦852"}. <strong>You start an {high ? "even" : "odd"} count.</strong></dd>
			<dt>Suit preference</dt>
			<dd>Against 4♠ you lead the ♦{spot} for partner to ruff. Clubs and hearts are the two possible returns. <strong>You ask for {high ? "hearts, the higher suit" : "clubs, the lower suit"}.</strong></dd>
		</dl>
		<p className="br-small">High and low are relative. Compare the spot with the cards you can see. A 6 may be the lowest card available.</p>
	</section>;
}

const questions = [
	["At 3NT declarer leads a club. Dummy has ♦764. Partner, out of clubs, makes a first free discard of the ♦8 from an untouched suit.", "Attitude",
		"Partner encourages diamonds if the 8 is high. Declarer led, but partner didn’t follow suit."],
	["At 3NT dummy leads the ♦K from a long suit with no outside entry. Partner follows with the ♦8, then the ♦2. You hold the ace.", "Count",
		"High then low suggests an even starting length. Use dummy’s length and your own to work out when declarer will run out."],
	["Against 4♠ you led your singleton diamond. Partner takes the ace and returns a clearly high ♦8 for you to ruff.", "Suit preference",
		"Exclude diamonds and spades. Hearts rank above clubs, so partner wants a heart back."],
	["You lead a low diamond at 3NT. Dummy takes the ace from ♦A64 and partner freely follows with the ♦2.", "Attitude",
		"You led the suit. Partner discourages diamonds even though dummy won."],
	["You lead a diamond at 3NT. Dummy shows ♦AKQJT and wins the ace. You need declarer’s diamond length to work out the rest of the hand. Partner follows with the ♦8 from ♦82.", "Count",
		"Dummy has every top diamond. Attitude is obvious, so the higher of two cards starts an even count."],
	["Against 4♠ you lead a heart. Dummy ruffs and partner follows with the ♥9. You both know another heart could force out dummy’s last trump. Partner wants you to do that.", "Attitude",
		"The high heart encourages a second heart. Dummy’s void makes the force possible."],
	["At 3NT declarer runs clubs. Partner discards the ♦2 and then the ♥2. Both are free discards from previously untouched suits.", "Attitude",
		"Each low card discourages its own suit. Spades may be the best switch by elimination, but partner hasn’t promised strength there."],
	["Partner earlier followed with the ♦3. Now you need the remaining length and partner discards the ♦8 from ♦82.", "Count",
		"Partner starts present count with the higher of two remaining cards. Count both before the discard."],
	["Playing standard signals, partner throws the ♥9. You can place every remaining card and it was the only safe discard.", "No signal",
		"Partner had to protect the other suits. A forced 9 gives you no reason to lead hearts."],
	["At 3NT clubs are running. Dummy has ♦AKQJT and everyone knows the count. You both use spare cards in a dead suit to suggest a switch. Partner throws the higher of two diamonds.", "Suit preference",
		"Neither attitude nor count would tell you anything new. Of hearts and spades, the high diamond asks for spades."],
	["Against 4♠ you lead the ♥A. Dummy has a singleton heart and both defenders can see a second heart would help declarer. Partner freely plays the ♥2.", "Suit preference",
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
		<p className="br-agreement"><strong>Check dummy first.</strong> A first free discard usually shows attitude toward the suit discarded. If both defenders already know whether to lead it, give count when length matters. If neither message helps, use suit preference only when you both recognize the same two choices and agree on the signal. A safe discard may carry no message.</p>
		<div className="br-work br-defense"><SituationGuide /><SpotComparison /></div>
		<Practice />
		<p className="br-small">Further reading · <a href="https://www.advinbridge.com/this-week-in-bridge/473">Robert Todd on discards</a> · <a href="https://www.bridgewebs.com/borderlinebridge/15%20Carding.pdf#page=2">Standard carding priorities</a> · <a href="https://paloaltobridge.org/wp-content/uploads/2019/03/defensivecardingHO.pdf#page=2">When dummy is void</a></p>
	</>;
}
