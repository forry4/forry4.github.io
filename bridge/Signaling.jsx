import { useState } from "react";

const situations = {
	"No trump": [
		["♦AKQ8 at 3NT · Keep the 8", "Attitude elsewhere",
			"Declarer runs clubs. You know the other three hands each started with three diamonds. Partner can win a trick and lead a diamond to you. All four diamonds will cash, so the ♦8 could be the setting trick. If you can spare the ♥2 from ♥752, discourage hearts. Partner can consider diamonds without your giving up a winner."],
		["First discard on declarer’s winner", "Attitude",
			"At 3NT declarer runs clubs. Dummy has ♦764. You’re out of clubs and want a diamond switch. Pitch the ♦8 from ♦K82 if you can spare it. Showing out already tells partner you have no clubs left. The size of your diamond says how you feel about diamonds."],
		["First discard on partner’s winner", "Attitude",
			"Partner cashes a winning spade. You’re out of spades and freely throw the ♥2 from ♥752. You discourage hearts. Partner still has to decide whether to continue spades. The discard describes the suit you threw."],
		["Keep four cards against dummy’s four", "Protect a stopper",
			"Dummy has ♥AKQ5. You hold ♥J832 and the other five hearts split 3–2. If you throw even the 2, the first three rounds swallow your jack and dummy’s 5 wins. Keep all four, even if that leaves no room for a helpful signal."],
		["Keep a small card to reach partner", "Protect an entry",
			"Partner has established three spades but has no outside entry. You have the ♥A and one low spade left. Keep the spade while declarer cashes clubs. When you win the ace, lead that small spade to partner. Throwing a card that cannot win a trick can still cost three tricks."],
		["You led hearts and now throw one", "Usually discouraging",
			"You led a heart against 3NT. Dummy’s holding and the first trick convinced you that the suit won’t run. On declarer’s long clubs, freely pitching a small heart suggests partner should reconsider the automatic return. If you were squeezed for discards, partner should be slower to draw that conclusion."],
		["Dummy is void in the suit discarded", "Attitude",
			"At 3NT dummy has no hearts. On a club winner you can spare the ♥8 from ♥K82. If you want a heart switch, the 8 encourages. Dummy can’t ruff, and the void alone tells partner very little about declarer’s heart stopper."],
		["Dummy has ♦AKQJT at 3NT and no other entry", "Count by agreement",
			"Declarer runs clubs. A diamond switch would give dummy the lead. If you’ve agreed to show useful count on this discard, partner can judge whether declarer can reach dummy. With five diamonds each in dummy and partner’s hand, three remain between you and declarer. High from ♦82 suggests two, leaving declarer one. Low from ♦832 suggests odd, which could still be a singleton."],
		["Same ♦AKQJT, length already known", "Unclear",
			"Partner’s first discard is the ♦8 on a club. Neither defender needs diamond count. The 8 may simply be safe. Only if you both use spare diamonds for preference here would high suggest spades and low suggest hearts. Clubs are being cashed and a diamond would put dummy in."],
		["A queen discarded from a sequence", "Honor signal",
			"Suppose you can safely spare a heart from ♥QJT98. Under the common agreement to discard the top of touching honors, the ♥Q points to the jack and usually denies the king. This is stronger evidence than a high spot. Keep the queen if it could win a trick or you need the length."],
		["Second discard, different suit", "Attitude",
			"On two club winners you freely discard the ♦2 and then the ♥2. Here we give attitude the first time we discard from each fresh suit. Partner may infer spades by elimination, but you haven’t promised a spade honor. A pair that signals only on the first discard of the deal can’t rely on the ♥2."],
		["Same suit again, first spot unclear", "Attitude",
			"Was the ♦5 high or low? If both cards are freely chosen to show attitude, a later ♦2 makes a descending pair and encourages. A later ♦8 makes a rising pair and discourages. First check whether partner had to keep the other suits guarded."],
		["Attitude clear, partner needs the length", "Present count",
			"Your first discard, the ♥2, clearly discouraged. Now partner needs to know how long to hold up the ace. With ♥94 left, throw the 9 to start present count. It shows an even number immediately before the discard. If partner can rule out four or more, you have one heart left afterward."],
	],
	"Suit contracts": [
		["♦AKQ8 against 4♠ · Throw the 8", "Attitude",
			"Against 4♠ you’re out of trumps. Dummy has ♦764. Declarer has two diamonds and can ruff the third round. You can spare the 8 from ♦AKQ8 on a trump and hope partner switches in time to cash two diamonds. The 8 is your only spot. Partner can’t tell from its height alone that you hold the top honors."],
		["Dummy is void in the suit discarded", "Check the ruff",
			"Against 4♠ you discard a heart. Dummy has no hearts but still has a trump. If a heart lead could force out a vital trump, a high heart can encourage that force. If a heart would give declarer a useful ruff, a heart may simply be safe to throw. Don’t read the same high card as a request for diamonds unless you’ve agreed on that switch signal."],
		["Dummy is void in the suit led", "Usually attitude",
			"Against 4♠ partner leads a heart, dummy ruffs and you’re also out of hearts. You discard a diamond. Dummy’s heart void says nothing about whether a diamond switch is good. If diamonds are a live choice, a high diamond encourages diamonds."],
		["Throwing your last diamond to get a ruff", "Tactical discard",
			"Against 4♠ you have a small trump and a lone ♦2 left. You’re out of clubs when partner cashes the ♣A. Pitching the ♦2 makes you void. If partner has counted the suit and both opponents must follow, a diamond back gives you a ruff. Its low rank says nothing about whether you want that return."],
		["Can partner cash the next round?", "Present count",
			"Defending 4♠, you followed with the ♦3 earlier. Now you’re out of trumps. Partner knows your attitude and needs to place declarer’s last diamond before cashing a winner. If safe, throw the ♦8 from ♦82 or the ♦2 from ♦842. Show even or odd length just before the discard. Partner can then estimate whether declarer will ruff."],
		["Both opponents are out of hearts", "Possible preference",
			"Against 4♠ you’ve run out of trumps and declarer still has one. A heart return would let one opponent ruff while the other throws a loser. If heart length is known and you both use spare hearts for preference, discard a high heart for diamonds or a low one for clubs. Without that agreement a heart may just be safe to throw."],
		["Declarer draws trumps · ♠8 or ♣8?", "Check the suit",
			"Against 4♠, the ♠8 under declarer’s ace follows suit. This guide assigns it no automatic signal. If instead you have no spades and freely pitch the ♣8 from ♣K82, that first club discard encourages clubs. Check which suit partner actually played."],
		["Dummy has used its last trump", "Reassess attitude",
			"Dummy is void in hearts but can no longer ruff. If declarer still has hearts, partner may be able to cash them. A first free heart discard can now encourage that play. Keep counting declarer’s trumps as well as dummy’s."],
		["Discard instead of spending a trump", "Check the choice",
			"Against 4♠ you decline to ruff a winning heart because your trump will win later. With a free choice of club spots, a low club can still discourage clubs. If only one club can go safely, its rank says nothing reliable."],
	],
	"No signal": [
		["Only one safe discard at 3NT", "No signal",
			"Your last six cards are ♠Q83 ♥9 ♦K4. Dummy cashes its last club and will have ♠AKJ ♦AQ left. Sitting behind dummy, keep three spades to stop the jack and two diamonds to protect the king. The ♥9 is your only safe pitch. Its height gives partner no reason to switch to hearts."],
		["A card played just to make a void", "No rank signal",
			"Against 4♠ partner throws the last diamond to set up a ruff. You know it was the last one from the play. The new void matters. Whether the card happened to be the ♦2 or ♦8 tells you nothing extra."],
		["The defense has no decision left", "No signal",
			"Declarer is cashing the remaining winners and neither defender can regain the lead. Throwing a spare 9 serves no signaling purpose. Even with a choice, a defender may simply be finishing the hand."],
		["A high spot was the cheapest winner", "No signal",
			"You’re last to play with ♦82 and the ♦7 is winning for declarer. If you need this trick, play the 8. Its job is to win, so partner shouldn’t read it as an even count."],
		["Following with a singleton", "Forced play",
			"Partner leads the ♥A and your only heart is the 2. You have to follow. The ♥2 cannot express discouragement, even if you would love a second heart to ruff. Partner may only discover this when you show out."],
		["Only one card in the suit you discard", "Suit choice matters",
			"You could throw a heart or a club and choose your lone ♥9. You chose the suit, but couldn’t choose a high or low heart. Partner can consider why you picked hearts without assuming the 9 asks for a heart."],
		["The ♦6 could be high or low", "Unclear",
			"Partner may be signaling deliberately. The 6 could be high from ♦K62 or low from ♦986. Look for missing spots and a later diamond before deciding. Uncertainty about the message is different from knowing there was no choice."],
		["Giving count would only help declarer", "No signal",
			"Declarer leads a side suit. You can tell partner has no decision to make, but declarer may need to guess who holds the queen. You can play a small card without deliberately giving count. Partner shouldn’t assume that every low spot promises odd length."],
		["No useful count or clear switch", "No reliable read",
			"Dummy holds every top diamond, the length is known and partner pitches a diamond. There is no automatic request for another suit. Unless you both know which two suits are in play and use preference here, treat the card as expendable."],
	],
	"Following suit": [
		["Partner leads and keeps the trick", "Attitude",
			"Against 4♠ partner leads the ♥A, showing the king. Dummy has ♥764 and you have ♥Q82. Play the 8 if a continuation looks right. If a switch is urgent, you can discourage with the 2 even though you have the queen. Attitude is advice about the defense."],
		["The same ♥82 in two contracts", "Attitude",
			"Partner leads the ♥A from ♥AK63 and dummy has ♥754. Against 4♠, play the 8 if you want the king and a third heart to ruff. At 3NT, assuming the ace asks for attitude and you want a switch, play the 2. You have two hearts in both cases. The question is whether you want another heart."],
		["Partner’s honor asks for an unblock at NT", "Check the lead",
			"Some pairs designate a particular honor lead at no trump to ask for an honor to unblock, otherwise count. If your lead agreement calls for that, release the requested honor or give count. Don’t infer that request from the ace or king alone. Other examples here assume an ordinary lead."],
		["Dummy wins from ♦A64 at 3NT", "Attitude",
			"Partner leads a low diamond to dummy’s ace. Dummy has two small diamonds left. If you want a return, play the ♦8 from ♦K82. Partner still needs to know whether another diamond will help."],
		["Dummy’s jack wins partner’s low lead", "Count if useful",
			"At 3NT dummy plays the ♦J from ♦J64 and you can’t beat it. If partner knows you’d have covered with any higher honor, your lack of help is already apparent. A common agreement is to give count here. With ♦82, start with the 8. If you might deliberately duck an honor, that inference is less reliable."],
		["Dummy wins from ♦AKQJT at 3NT", "By agreement",
			"Partner leads a diamond. Dummy’s remaining diamonds are all winners. If you use count here and partner needs the length, start high from ♦82 or low from ♦852. Other pairs use suit preference immediately. At NT three other suits remain. For a high or low switch signal, both defenders must know which suit to rule out, for example dummy’s solid clubs."],
		["Partner leads the ace from ♥AK63 into ♥QJ74", "By agreement",
			"Against 4♠, our agreement is to encourage from ♥82 if you want the king and a ruff. With ♥9852, discourage. Both holdings are even, but only one can ruff the third round. At 3NT a ruff is impossible. If all the top honors are accounted for and length won’t help, use preference only if you’ve agreed which switches to compare."],
		["At 3NT dummy has ♥QJ4 instead", "Count if useful",
			"Partner leads the ace from ♥AK863. Dummy has only three hearts. After forcing out one of dummy’s honors, partner may be able to run the suit. If you use count here, play high from ♥92 or low from ♥952. Knowing whether you’ll have a third heart to return helps partner decide when to let dummy win."],
		["Declarer or dummy leads a side suit", "Count",
			"At 3NT declarer leads toward dummy’s ♣KQJT9 with no outside entry. You play second from ♣82. Start with the 8. Partner has ♣Axx. If partner can place you with two, declarer started with three clubs (13 − 5 − 3 − 2). Taking the third round can strand dummy’s winners. With three in your hand, declarer has two and partner can take the second round."],
		["Partner’s ace faces a singleton in dummy", "Usual preference",
			"Against 4♠ partner wins the ♥A and dummy’s only heart falls. When a switch is clearly right, our agreement is high for diamonds or low for clubs. Exclude hearts and trumps. If a second heart could help the defense, decide in advance how to ask for it. A middle spot can be ambiguous."],
		["Same singleton at no trump", "Attitude",
			"Partner’s ♥A asks for attitude and dummy has one heart. Dummy can’t ruff, so partner may still be able to run hearts. Show whether you welcome that continuation."],
		["Dummy is already void and ruffs", "By agreement",
			"Against 4♠ partner leads a heart and dummy ruffs. You follow with a heart. Partner has lost the lead. A later heart could force out dummy’s last trump. Some pairs keep attitude here, others use preference. Without an agreement, a high heart alone doesn’t tell you which defense partner wants."],
		["Third hand plays an honor to win", "Card play",
			"Partner leads low, dummy plays small and you have ♠QJ3. If you need to play an honor, play the jack, the cheaper of equals. That can help partner place the queen. The jack is doing a job on this trick, so don’t read it as a high spot asking for more spades."],
	],
	"Returns & ruffs": [
		["You lead a card for partner to ruff", "Suit preference",
			"Against 4♠ partner led a singleton heart. You won the ace and can return the ♥9 or ♥2 for a ruff. Send the 9 to ask for a diamond back, the 2 for a club. Exclude spades and hearts, then rank the remaining suits. This is a lead, even though the card carries a signal."],
		["You return partner’s suit at NT", "Present count",
			"At 3NT you win partner’s heart lead with the ace. If returning a spot is right, this guide uses present count. Return the 9 from an original ♥A92, the higher of two left. From ♥A932 return the 2, lowest of three left. A high return here can simply mean two remaining."],
		["Partner continues the suit you encouraged", "Present count",
			"Partner leads the ♥A from ♥AK63 against 4♠. From ♥Q852 you encourage with the 8. Partner continues the king. If length matters and the queen is safe, follow with the 2 from ♥Q52. That low spot starts an odd count of the three cards left after trick one. It doesn’t cancel your encouragement."],
		["You establish a long suit at NT", "Possible preference",
			"You must give declarer the last diamond stopper to set up two winners. You can choose which small diamond to lead. If clubs are clearly out of the picture and you’ve agreed to show an entry here, a high diamond suggests a spade entry and a low one suggests hearts. This helps partner reach your winners later."],
		["Declarer leads trumps", "No clear signal",
			"Against 4♠ declarer leads the ♠A and partner follows with the ♠8. Partner may need to keep a particular trump for a ruff. Don’t assume the 8 promises an even number of trumps or requests a switch."],
		["You ruff with your only trump", "No rank signal",
			"Once you decide to ruff, your only trump, the ♠9, says nothing about your preferred return. Look back at the card partner led for the ruff. If partner had a choice, that card may suggest a switch."],
		["Declining to ruff a loser", "Protect a trick",
			"Against 4♠ declarer leads a low heart toward dummy’s ♥Q. You’re out of hearts, your only trump is the ♠A and you know partner can win with the ♥K behind dummy. Let partner win. Your ace can take a separate trick later."],
	],
};

const discardTopics = {
	"No trump": "Protect the length that stops declarer’s suit and keep the winners you hope to run. A low card in a weak suit can steer partner away from a bad return.",
	"Suit contracts": "Count the trumps left in each hand. A discard can create a ruff, keep a trump winner intact or ask partner to cash a side suit before a loser disappears.",
	"No signal": "Ask what else partner could safely have played. Separate a forced rank, a purely tactical play and a signal you can’t yet read.",
};

function SituationList({ group }) {
	return <div key={group}>{situations[group].map(([title, signal, why], i) =>
		<details key={title} open={i === 0}>
			<summary><span>{title}</span><strong>{signal}</strong></summary>
			<p>{why}</p>
		</details>)}</div>;
}

function DiscardGuide() {
	const [group, setGroup] = useState("No trump");
	return <section className="br-situations">
		<h2>Reading discards</h2>
		<div className="br-tabs">{Object.keys(discardTopics).map(name =>
			<button key={name} aria-pressed={group === name} onClick={() => setGroup(name)}>{name}</button>)}</div>
		<p className="br-chapter">{discardTopics[group]}</p>
		<SituationList group={group} />
	</section>;
}

function SpotComparison() {
	const [spot, setSpot] = useState(8);
	const high = spot === 8;
	return <section className="br-discards">
		<h2>Same discard, different deals</h2>
		<p>Choose a diamond. In each deal you’re out of the suit led and throw that diamond.</p>
		<div className="br-spots">{[2, 8].map(rank =>
			<button key={rank} aria-pressed={rank === spot} onClick={() => setSpot(rank)}>♦{rank}</button>)}</div>
		<dl aria-live="polite">
			<dt>3NT · Attitude</dt>
			<dd>Declarer runs clubs. Dummy has ♦764. You can spare the ♦{spot} from {high ? "♦K82" : "♦852"} on your first discard. <strong>You {high ? "encourage" : "discourage"} diamonds.</strong></dd>
			<dt>3NT · Present count</dt>
			<dd>You’ve followed to one round of diamonds. Partner needs the remaining length to time the ♦A. On a club you throw the ♦{spot} from {high ? "♦84" : "♦852"}. <strong>You start an {high ? "even" : "odd"} count.</strong></dd>
			<dt>4♠ · Suit preference by agreement</dt>
			<dd>On a trump you pitch the ♦{spot} from ♦82. Both opponents are out of diamonds and the count is known. You’ve agreed to use spare diamonds here to suggest a switch. <strong>You ask for {high ? "hearts, the higher suit" : "clubs, the lower suit"}.</strong></dd>
			<dt>4♠ · No signal</dt>
			<dd>Partner cashes a club. The ♦{spot} is your only safe discard because you need every heart and trump. <strong>The rank carries no message.</strong></dd>
		</dl>
		<p className="br-small">High and low are relative. Look at dummy, your own hand and the spots already played. The 6 can be high from K62 or low from 986.</p>
	</section>;
}

const questions = [
	["At 3NT declarer leads a club. Dummy has ♦764. Partner, out of clubs, makes a first free discard of the ♦8 from an untouched suit.", "Attitude",
		"Partner encourages diamonds if the 8 is high. Declarer led, but partner didn’t follow suit."],
	["At 3NT dummy leads the ♦K from a long suit with no outside entry. Partner follows with the ♦8, then the ♦2. You hold the ace.", "Count",
		"High then low suggests an even starting length. Use dummy’s length and your own to work out when declarer will run out."],
	["At 3NT declarer runs clubs. Partner must keep all four hearts to stop dummy’s ♥AKQ5 and guard the ♠K. The ♦8 is the only safe pitch. What does its rank say?", "No signal",
		"Partner had no spare alternative. A switch to diamonds needs a reason of its own."],
	["Against 4♠ partner shows out on the second trump and freely throws the ♦8 from ♦AK82. Dummy has ♦764 and declarer still has two diamonds. Which signal is this?", "Attitude",
		"Partner could have played the 2. The 8 asks you to switch to diamonds before declarer can throw a loser. Partner has no trump left to take a ruff."],
	["Against 4♠ you cash the ♣A. Partner pitches the last diamond, the ♦2, to prepare a ruff. You’ve counted the suit. What does the low rank itself mean?", "No signal",
		"The void is useful information. There was no second diamond to choose from, so the 2 gives you no reason to avoid the ruff."],
	["At 3NT partner’s first discard is the ♦6. You can’t tell whether the 6 is high or low, or whether partner had any other safe pitch. What can you conclude?", "Unclear",
		"The 6 could encourage from ♦K62, discourage from ♦986 or be forced. Keep all three possibilities open until the play narrows them down."],
	["Against 4♠ you led your singleton diamond. Partner takes the ace and chooses the ♦8 over the ♦2 for you to ruff.", "Suit preference",
		"Exclude diamonds and spades. Hearts rank above clubs, so partner wants a heart back."],
	["You lead a low diamond at 3NT. Dummy takes the ace from ♦A64 and partner freely follows with the ♦2.", "Attitude",
		"You led the suit. Partner discourages diamonds even though dummy won."],
	["You lead a diamond at 3NT. Dummy wins with the ace from ♦AKQJT. You need declarer’s length. You’ve agreed to show length when attitude is obvious. Partner plays the ♦8 from ♦82.", "Count",
		"Dummy has every top diamond. Under this agreement, the higher of two cards starts an even count. Another pair might use preference here."],
	["Against 4♠ you lead a heart. Dummy ruffs and partner follows with the ♥9. You haven’t discussed signals when dummy is void. Another heart might force out dummy’s last trump. What does the 9 mean?", "Unclear",
		"Partner might want you to force dummy again or might prefer diamonds over clubs. You can’t settle that from the 9 alone."],
	["At 3NT declarer runs clubs. Partner discards the ♦2 and then the ♥2. Both are free discards from previously untouched suits. Using this guide’s agreement, what does the second card show?", "Attitude",
		"Each low card discourages its own suit. Spades may be the best switch by elimination, but partner hasn’t promised strength there."],
	["Partner’s ♦3 on your opening lead clearly discouraged. Now you need the remaining length and partner discards the ♦8 from ♦82. Using this guide’s agreement, what does the 8 show?", "Count",
		"Partner starts present count with the higher of two remaining cards. Count both before the discard."],
	["At 3NT declarer can cash every remaining trick. Partner has several safe discards and simply throws a spare ♥9. Which signal should you act on?", "No signal",
		"Neither defender can regain the lead or affect the outcome. A choice of cards doesn’t oblige partner to send a message."],
	["At 3NT clubs are running. Dummy has ♦AKQJT and everyone knows the count. You both use spare cards in a dead suit to suggest a switch. Partner throws the higher of two diamonds.", "Suit preference",
		"Neither attitude nor count would tell you anything new. Of hearts and spades, the high diamond asks for spades."],
	["Against 4♠ you win the ♥A. Dummy had one heart, another heart helps declarer and only the minors are viable switches. You’ve agreed to suggest a switch here. Partner freely plays the ♥2.", "Suit preference",
		"With hearts and trumps excluded, the low spot asks for the lower minor, clubs."],
	["Against 4♠ you lead the ♥A from ♥AK63. Dummy has ♥QJ74. You’ve agreed to encourage a third-round ruff here. Partner plays the ♥8 from ♥82. Why play high?", "Attitude",
		"Partner wants the king and a third heart to ruff. With four small hearts partner would discourage, even though four is also even."],
	["At 3NT you cash the ♥A from ♥AK63 and dummy has ♥QJ74. There’s no special lead agreement, length won’t help and all three other suits are plausible switches. Can you place a specific entry from partner’s ♥8?", "Unclear",
		"Dummy’s honors rule out a useful honor signal. There is no shared pair of switches here, so a high card alone can’t pick one of three suits."],
	["You lead a low spade at 3NT. Dummy plays low from ♠854 and partner plays the jack from ♠QJ3 to force declarer’s ace. Is the jack an attitude, count or preference signal?", "No signal",
		"Partner played the lower of touching honors to force the ace. You may infer something about the queen, but the jack wasn’t a free spot card."],
];

function Practice() {
	const [index, setIndex] = useState(0);
	const [choice, setChoice] = useState(null);
	const [question, answer, why] = questions[index];
	return <section id="br-practice">
		<h2>Read partner’s card · {index + 1} of {questions.length}</h2>
		<p className="br-small">Choose <b>No signal</b> when the play accounts for the card. Choose <b>Unclear</b> when you lack the information to read it. Count includes present count.</p>
		<p aria-live="polite">{question}</p>
		<div className="br-answers">{["Attitude", "Count", "Suit preference", "No signal", "Unclear"].map(option =>
			<button key={option} aria-pressed={choice === option} onClick={() => setChoice(option)}>{option}</button>)}</div>
		<div role="status">{choice && <p><strong>{choice === answer ? "Correct" : answer}.</strong> {why}</p>}</div>
		{choice && <button className="br-link" onClick={() => {
			setChoice(null);
			setIndex((index + 1) % questions.length);
		}}>{index === questions.length - 1 ? "Start again" : "Next situation →"}</button>}
	</section>;
}

function Agreements() {
	return <details className="br-agreements">
		<summary>Partnership agreements and sources</summary>
		<p><strong>What “standard” covers.</strong> It sets the direction of the spots. Partners still decide which signal takes priority. The <a href="https://web2.acbl.org/documentlibrary/play/conventional-wisdom/CW_Combined.pdf#page=13">ACBL convention card</a> separates those choices. We use <a href="https://larryco.com/bridge-articles/defensive-signals-signaling?p=true">Larry Cohen’s basic signals</a> for ordinary leads and for giving partner a ruff.</p>
		<p><strong>First and later discards.</strong> We use <a href="https://www.advinbridge.com/this-week-in-bridge/473">Robert Todd’s approach</a>. The first free spot from each untouched suit shows attitude. Later cards can clarify it or show remaining length. <a href="https://web2.acbl.org/documentlibrary/Bulletin/March_2025.pdf#page=51">Cohen’s introductory lesson</a> assigns a signal only to the first discard of the deal. Agree which approach you play.</p>
		<p><strong>Counting and protecting tricks.</strong> We use <a href="https://www.kwbridge.com/signals.htm">Karen Walker’s present count</a> when length matters after a suit has been played. Count the cards held immediately before the signal. <a href="https://www.rpbridge.net/4j00.htm">Richard Pavlicek</a> explains the cost of throwing a winner. The <a href="https://web.mit.edu/mitdlbc/www/lectures/discards.pdf#page=6">MIT discard lesson</a> covers honor sequences.</p>
		<p><strong>When dummy changes the question.</strong> We use <a href="https://www.advinbridge.com/this-week-in-bridge/478">Todd’s third-round ruff example</a> and the <a href="https://web2.acbl.org/documentLibrary/learn/CG_Lessons/Defensive_Signals-Suit_Preference_2023-10-05.pdf#page=1">ACBL’s preference signal</a> when a singleton makes a switch clear. With a void or solid suit, compare <a href="https://s3-eu-west-1.amazonaws.com/ebumagazine/2016-02.pdf#page=40">Neil Rosen’s approach</a> with the <a href="https://paloaltobridge.org/wp-content/uploads/2019/03/defensivecardingHO.pdf#page=2">Palo Alto lesson on forcing dummy</a>. The examples state any special agreement needed.</p>
	</details>;
}

export default function Signaling() {
	return <>
		<div className="br-counts br-signals">
			<div><h2>No signal</h2><strong>Was there a choice?</strong><p>A forced rank gives no high or low message.</p></div>
			<div><h2>Attitude</h2><strong>Do you want this suit?</strong><p>High encourages. Low discourages.</p></div>
			<div><h2>Count</h2><strong>How many do you hold?</strong><p>High–low shows even. Low–high shows odd.</p></div>
			<div><h2>Suit preference</h2><strong>Which other suit do you want?</strong><p>High asks for the higher, low the lower. ♣ ♦ ♥ ♠</p></div>
		</div>
		<p className="br-agreement"><strong>At no trump, protect winners and stoppers. In a suit contract, check who can ruff.</strong> In both, this guide uses attitude on the first free discard in each fresh suit. Later cards can clarify attitude or show present count. Read suit preference only when you both recognize the same two switches and agree to signal them.</p>
		<Agreements />
		<div className="br-work br-defense"><DiscardGuide /><SpotComparison /></div>
		<div className="br-work">
			<section className="br-situations">
				<h2>Following suit</h2>
				<p className="br-chapter">On partner’s lead, show attitude if there’s a question about continuing. On declarer’s or dummy’s side-suit lead, give count if useful. First check whether you need to win, cover or unblock.</p>
				<SituationList group="Following suit" />
			</section>
			<section className="br-situations">
				<h2>Returns &amp; ruffs</h2>
				<p className="br-chapter">Check who gives the ruff and who takes it. A request for a specific return can come from the card led for the ruff.</p>
				<SituationList group="Returns & ruffs" />
			</section>
		</div>
		<Practice />
	</>;
}
