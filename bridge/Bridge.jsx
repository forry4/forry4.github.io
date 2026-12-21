import { useEffect, useMemo, useRef, useState } from "react";
import { barCss, HeaderTabs, LobbyHeader } from "../shared/lobby.jsx";
import { baseCss } from "../shared/theme.js";
import { extrasCss, PageIntro } from "../shared/extras.jsx";
import { buildPath, navigateTo, parsePath, subscribe } from "../shared/router.js";
import css from "./Bridge.css?inline";
import { Tabs } from "./parts.jsx";
import Signaling from "./Signaling.jsx";
import Squeezes from "./Squeezes.jsx";
import Solver from "./analysis.worker.js?worker&inline";
import { breaks, holding, round } from "./suits.js";
import { catalogue } from "./index.js";
import { chapters, examples } from "./lessons.js";

const percent = p => p === 1 ? "100%" : !p ? "0%" : p > .999 ? ">99.9%" : p < .001 ? "<0.1%" : (p * 100).toFixed(1) + "%";
const tricks = n => `${n} trick${n === 1 ? "" : "s"}`;
const fmt = n => n.toLocaleString("en-US");
const PAGE = 8;
const EMPTY = [];

function useSolver(rows, summary) {
	const [data, setData] = useState(null);
	const [retry, setRetry] = useState(0);
	useEffect(() => {
		if (!rows.length) return;
		const worker = new Solver();
		const results = [];
		worker.onmessage = e => {
			results[e.data.index ?? 0] = e.data;
			const more = !summary && e.data.limited;
			setData({ rows, results: results.slice(), stop: more ? () => {
				worker.terminate();
				setData(prev => ({ ...prev, stop: null, resume: () => setRetry(r => r + 1) }));
			} : null });
			if (!more && results.length === rows.length) worker.terminate();
		};
		worker.onerror = () => setData({ rows, error: true });
		worker.postMessage({ rows, summary });
		return () => worker.terminate();
	}, [rows, summary, retry]);
	return data?.rows === rows ? data : null;
}

// The worker's "S2 → J" in words.
const spell = play => play.replace(/^([NS])(.) → (.)$/, (_, from, lead, reply) => `Lead ${lead} from ${from}, play ${reply}`)
	.replace(/^([NS])(.)$/, "Lead $2 from $1");

const Pair = ({ n, s }) => <span className="br-pair">{n || "—"}<i>/</i>{s || "—"}</span>;

function Browse({ count, setCount, selected, choose }) {
	const [mode, setMode] = useState("Common");
	const [filters, setFilters] = useState({});
	const [page, setPage] = useState(0);
	const all = mode !== "Common";
	const index = useMemo(() => catalogue(count, { ...filters, exact: mode === "Exact cards" }), [count, filters, mode]);
	const rows = useMemo(() => all ? Array.from({ length: PAGE }, (_, i) => index.at(page * PAGE + i)).filter(Boolean)
		: examples[count], [all, count, index, page]);
	const summaries = useSolver(all ? rows : EMPTY, true);
	const filter = next => { setFilters(next); setPage(0); };
	const active = [filters.shape, filters.honors, ...Object.values(filters.pins || {})].filter(Boolean).length;
	return <section className="br-browse">
		<h2>Browse by length</h2>
		<div className="br-numbers" role="group" aria-label="Cards in both hands">{Object.keys(chapters).map(n =>
			<button key={n} aria-pressed={count === +n} aria-label={`${n} ${n === "1" ? "card" : "cards"}`}
				onClick={() => { setCount(+n); setFilters({}); setPage(0); }}>{n}</button>)}</div>
		<p className="br-breaks">{count < 13 ? <><span>{13 - count} missing</span>{breaks(count).map(({ split, chance }) =>
			<span key={split}>{split} <b>{Math.round(chance * 100) || "<1"}%</b></span>)}</> : "Nothing is missing"}</p>
		<Tabs label="Holdings shown" options={["Common", "All", "Exact cards"]} value={mode} onChange={v => { setMode(v); setPage(0); }} />
		{!all ? <p className="br-note">{chapters[count][1]}</p> : <details className="br-fold br-filters">
			<summary><span>Filter</span>{active > 0 && <em>{active} on</em>}</summary>
			<div className="br-fields">
				<label>North–South length
					<select value={filters.shape ?? ""} onChange={e => filter({ ...filters, shape: e.target.value })}>
						<option value="">Any</option>
						{Array.from({ length: count + 1 }, (_, s) => <option key={s} value={count - s}>{count - s}–{s}</option>)}
					</select>
				</label>
				<label>Honors
					<select value={filters.honors || ""} onChange={e => filter({ ...filters, honors: e.target.value })}>
						<option value="">Any</option>
						<option value="one">In one hand</option><option value="both">Split</option><option value="none">None</option>
					</select>
				</label>
				{[..."AKQJT9"].map(rank => <label key={rank}>{rank}
					<select aria-label={`Location of ${rank}`} value={filters.pins?.[rank] || ""} onChange={e =>
						filter({ ...filters, pins: { ...filters.pins, [rank]: e.target.value } })}>
						<option value="">Any</option><option value="N">North</option><option value="S">South</option><option value="out">Missing</option>
					</select>
				</label>)}
			</div>
			{active > 0 && <button className="br-link" onClick={() => filter({})}>Clear filters</button>}
		</details>}
		<div className={"br-list" + (all ? " br-all" : "")}>
			{rows.map((row, i) => {
				const [n, s, goal, cue] = row;
				const result = summaries?.results?.[i];
				return <button key={i} aria-pressed={n === selected[0] && s === selected[1] && (all || goal === selected[2])} onClick={() => choose(row)}>
					<Pair n={n} s={s} />
					{all ? <span className="br-cue">{result ? <>{spell(result.play)} · avg {result.mean.toFixed(2)}{result.limited && "*"}</> : "…"}</span>
						: <span className="br-cue">{cue}</span>}
					<span className="br-need">{all ? <><b className="br-safe">{result?.safe ?? "·"}</b> sure</> : <>for <b>{goal}</b></>}</span>
				</button>;
			})}
		</div>
		{summaries?.error && <p role="alert">Could not calculate this page. Select a holding to retry.</p>}
		{all && <>
			<div className="br-pager">
				<button className="br-link" disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
				<span>{index.total ? `${fmt(page * PAGE + 1)}–${fmt(page * PAGE + rows.length)} of ${fmt(index.total)}` : "No matching hands"}</span>
				<button className="br-link" disabled={(page + 1) * PAGE >= index.total} onClick={() => setPage(page + 1)}>Next</button>
			</div>
			<p className="br-note">{mode === "All" && "Each x is an 8 or lower. "}The play shown is against a low card from the first defender.
				{summaries?.results?.some(r => r.limited) && " Figures marked * are provisional. Open the holding for the full answer."}</p>
		</>}
	</section>;
}

// North and South show their cards, with a gap where one is on the table. A
// defender shows a face-down hand until it is their turn, then what they may hold.
function Seat({ name, role, cards, onTable }) {
	return <div className={"br-seat br-" + name.toLowerCase()}>
		<span className="br-seat-name">{role === "you" ? `You · ${name}` : `${name} · ${role}`}</span>
		<span className="br-hand">{cards.length ? cards.map(r =>
			<span key={r} className={"br-card" + (r === onTable ? " gone" : "")}>{r}</span>) : <span className="br-void">Void</span>}</span>
	</div>;
}

function Defender({ name, options, pick, out }) {
	return <div className={"br-seat br-" + name.toLowerCase()}>
		<span className="br-seat-name">{options ? <b>{name} plays</b> : name}</span>
		{options ? <div className="br-choices" role="group" aria-label={`${name} plays`}>{options.map(card =>
			<button key={card} className="br-card" onClick={() => pick(card)}>{card || "Void"}</button>)}</div> :
			out ? <span className="br-void">Void</span> : <span className="br-backs" aria-hidden="true"><i /><i /><i /></span>}
	</div>;
}

function Follow({ plan, north, south }) {
	const [history, setHistory] = useState([]);
	const [first, setFirst] = useState(null);
	const last = history.at(-1)?.answer;
	const step = last ? round(last.next, last.unseen, last.voidSeat) : round(plan);
	const done = step.cash != null;
	const choice = step.choices?.find(c => c.card === first);
	const won = history.reduce((v, row) => v + row.answer.won, 0);
	const cardName = r => r || "Void";
	const grouped = new Map();
	for (const c of step.choices || []) {
		if (!grouped.has(c.play)) grouped.set(c.play, []);
		grouped.get(c.play).push(cardName(c.card));
	}
	const left = (seat, cards) => [...cards].filter(r => !history.some(({ step: p, choice: c }) => (p.from === seat ? p.lead : c.play) === r));
	// The cards on the table so far. "" is a discard.
	const trick = done ? {} : { [step.from]: step.lead, ...(choice && { [step.second]: first, [step.to]: choice.play }) };
	const seat = (name, role, cards) => <Seat name={name} role={role} cards={left(name, cards)} onTable={trick[name]} />;
	const defender = name => <Defender name={name} out={done || trick[name] === "" || last?.voidSeat === name[0].toLowerCase()}
		options={done ? null : !choice && step.second === name ? step.choices.map(c => c.card)
			: choice && step.fourth === name ? choice.answers.map(a => a.card) : null}
		pick={card => {
			if (!choice) return setFirst(card);
			setHistory([...history, { step, choice, answer: choice.answers.find(a => a.card === card) }]);
			setFirst(null);
		}} />;
	return <div className="br-follow">
		<div className="br-line">
			<h3>{done ? "Finished" : `Round ${history.length + 1}`}</h3>
			{(history.length > 0 || choice) && <>
				<button className="br-link" onClick={() => {
					if (choice) setFirst(null);
					else { setFirst(history.at(-1).choice.card); setHistory(history.slice(0, -1)); }
				}}>Undo</button>
				<button className="br-link" onClick={() => { setHistory([]); setFirst(null); }}>Start over</button>
			</>}
		</div>
		<div className="br-middle">
			{done ? <p className="br-finish">
				{!!step.cash && <>Both defenders are out. Cash the remaining {tricks(step.cash)}. </>}
				<strong>{tricks(won + step.cash)} in this line.</strong>
			</p> : <>
				<p className="br-lead">{step.cross ? `Cross to ${step.from} in another suit and lead` : last && !last.won ? "Once you’re back in, lead" : "Lead"} the <b>{step.lead}</b>{!step.cross && ` from ${step.from}`}.</p>
				{!choice && (grouped.size === 1 ?
					<p>{step.to} {step.choices[0].play ? <>plays the <b>{step.choices[0].play}</b></> : "discards"} whatever {step.second} plays.</p> :
					[...grouped].map(([play, cards]) => <p key={play}>If {step.second} {cards[0] === "Void" ? "shows out" :
						`plays ${cards.filter(c => c !== "Void").join(", ")}${cards.includes("Void") ? " or shows out" : ""}`}, {step.to} plays <b>{play}</b>.</p>))}
				{choice && <p>{step.second} {first ? `plays the ${first}` : "shows out"}. {step.to} {choice.play ? <>plays the <b>{choice.play}</b></> : "discards"}.</p>}
			</>}
		</div>
		{!(done && !step.cash) && <div className="br-compass br-table">
			{seat("North", "dummy", north)}
			{defender("West")}
			<div className="br-trick" role="group" aria-label="Cards played">{Object.entries(trick).map(([name, card]) =>
				<span key={name} role="img" aria-label={`${name} ${card ? "played " + card : "discarded"}`}
					className={"br-card br-from-" + name.toLowerCase() + (card ? name === step.from ? " lit" : "" : " gone")}>{card || "–"}</span>)}</div>
			{defender("East")}
			{seat("South", "you", south)}
		</div>}
		{history.length > 0 && <ol className="br-history">{history.map(({ step: prev, choice: c, answer }, i) => <li key={i} className="br-log">
			<span>{i + 1}</span>
			{[[prev.from, prev.lead], [prev.second, cardName(c.card)], [prev.to, c.play || "Discard"], [prev.fourth, cardName(answer.card)]].map(([who, card]) =>
				<span key={who}>{who} <b>{card}</b></span>)}
			<em>{answer.won ? "Won" : "Lost"}</em>
		</li>)}</ol>}
	</div>;
}

function Analysis({ selected, goal, setGoal }) {
	const [n, s] = selected;
	const rows = useMemo(() => [[n, s]], [n, s]);
	const data = useSolver(rows, false);
	if (data?.error) return <p role="alert">Calculation failed. Try another holding or reload the page.</p>;
	if (!data) return <div className="br-computing" aria-busy="true" />;
	const { north, south, goals, safe, limited } = data.results[0];
	const line = goals[goal];
	const chance = line.chances[goal];
	const lesson = examples[n.length + s.length].find(row => row[0] === n && row[1] === s && row[2] === goal);
	// Every target up to `safe` is certain, so one button stands for them all.
	const from = Math.max(1, Math.min(safe, goal || safe));
	const extra = goals.slice(1).map((_, i) => i + 1).filter(t => t > Math.max(goal, line.floor) && line.chances[t] > 0);
	return <>
		<div className="br-goals" role="group" aria-label="Tricks you need">
			{goals.slice(from).map((g, i) => <button key={i} aria-pressed={goal === from + i} onClick={() => setGoal(from + i)}>
				<b>{from + i}{from + i < goals.length - 1 && "+"}</b><span>{percent(g.chances[from + i])}</span></button>)}
			<button aria-pressed={!goal} onClick={() => setGoal(0)}><b>{goals[0].mean.toFixed(2)}</b><span>{limited ? "average so far" : "best average"}</span></button>
		</div>
		<div className="br-result" aria-live="polite">
			<h2>{goal ? chance === 1 ? `${tricks(goal)} guaranteed` : chance || limited ? `${percent(chance)} for ${goal} or more` :
				`${tricks(goal)} out of reach` : limited ? "Playing for average tricks" : "Playing for the best average"}</h2>
			<p>{goal > 0 && chance === 0 && !limited ? "Best defense always stops this. The line below plays for the best average." :
				<>Averages {line.mean.toFixed(2)}{line.floor !== goal && <>, never fewer than {tricks(line.floor)}</>}.
					{extra.length > 0 && <> This line also makes {extra.map(t => `${t}${t < goals.length - 1 ? " or more" : ""} tricks ${percent(line.chances[t])} of the time`).join(", ")}.</>}</>}</p>
			{lesson && <p className="br-lesson">{lesson[4]}</p>}
			{limited && <p className="br-note" role="status">The guarantee is exact. The odds are the best found so far.{" "}
				{data.stop ? <button className="br-link" onClick={data.stop}>Stop search</button> :
					<button className="br-link" onClick={data.resume}>Run full search</button>}</p>}
		</div>
		<Follow key={goal + "/" + limited} plan={line.plan} north={north} south={south} />
	</>;
}

function Entry({ selected, choose }) {
	const [n, s, goal] = selected;
	const [north, setNorth] = useState(n);
	const [south, setSouth] = useState(s);
	const [error, setError] = useState("");
	const dirty = north !== n || south !== s;
	function submit(a, b, target = 0) {
		try {
			holding(a, b);
			const normalize = v => v.toUpperCase().replace(/10/g, "T").replace(/[\s,.-]+|—/g, "").replace(/X/g, "x");
			const pair = [normalize(a), normalize(b)];
			choose([...pair, target], false);
			setNorth(pair[0]); setSouth(pair[1]); setError("");
		} catch (err) { setError(err.message); }
	}
	const field = (label, value, set) => <label>{label}
		<input value={value} onChange={e => set(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck="false" placeholder="Void" /></label>;
	return <form className="br-entry" onSubmit={e => { e.preventDefault(); submit(north, south, dirty ? 0 : goal); }}>
		{field("North, dummy", north, setNorth)}
		<button type="button" className="br-swap" aria-label="Swap hands" title="Swap hands" onClick={() => submit(south, north, dirty ? 0 : goal)}>⇄</button>
		{field("South, you", south, setSouth)}
		<button className="btn btn-gold">Solve</button>
		{error && <p role="alert">{error}</p>}
	</form>;
}

function Technique({ choose }) {
	const demo = (n, s, goal) => <button className="br-link" onClick={() => choose([n, s, goal])}>{n} opposite {s}</button>;
	return <section className="br-guide">
		<h2>How to think about it</h2>
		<div>
			<details className="br-fold"><summary><span>Count winners before you lead</span></summary>
				<p>Subtract your sure winners elsewhere from the tricks needed for the contract. In 3NT with six outside tricks, this suit needs to supply three. If a loser gives the defense enough tricks to set you, even a line guaranteed to produce three eventually may be too slow.</p>
				<p>The longer hand sets the ceiling. A 5–3 holding gives you five rounds, a 4–4 only four. Both hands follow on each round while they can.</p></details>
			<details className="br-fold"><summary><span>Lead through the danger</span></summary>
				<p>South leads through West toward North. North leads through East toward South. A finesse tries to win with a lower honor while keeping a higher one over a missing card.</p>
				<p>With {demo("AQ", "xx", 2)}, lead from South. If West plays low, try Q. Cover K with A. With Kx instead of AQ, you can duck under West’s A and save K. A bare K has no such protection.</p></details>
			<details className="br-fold"><summary><span>Finesse or drop?</span></summary>
				<p>Against a missing Q with A, K and a usable J, tend to finesse with eight cards and play for the drop with nine. With nine, a 2–2 split or a singleton Q totals about 53%. With eight, first cash a top card only if you can still take every needed finesse.</p>
				<p>Compare {demo("AKJTx", "xx", 5)} with {demo("AKJTx", "xxx", 5)}. One extra small card buys a test for a singleton Q without giving up the second lead toward JT.</p></details>
			<details className="br-fold"><summary><span>Use intermediates</span></summary>
				<p>Imagine the next player covers your honor. What wins on the next round? With {demo("AQxxx", "Jxx", 5)}, leading J into K consumes both J and A on one trick. Lead small toward Q to keep J alive.</p>
				<p>With {demo("AQT", "xxx", 2)}, the T creates a second chance. Try it first. If J wins on the right, cross back and try Q. You succeed if at least one of K and J is onside.</p></details>
			<details className="br-fold"><summary><span>Choose safety deliberately</span></summary>
				<p>With {demo("AJxx", "K9xx", 3)}, compare three tricks with four. For three, start with A. If both play small, lead toward the 9. When East follows low and West wins with an honor, only one defender can still have cards. The retained K and J control the exit from the suit.</p>
				<p>When you need all four, a deliberate loser cannot help. Try J immediately. At matchpoints an overtrick can matter, while at teams preserving a vulnerable game usually comes first.</p></details>
			<details className="br-fold"><summary><span>Establish length and keep entries</span></summary>
				<p>With {demo("AKQxx", "xxx", 4)}, the 3–2 break gives five winners. Against 4–1 you must lose a round to set up the last card. With no side entry to the long hand, consider ducking the first round while the short hand still has a card to lead back.</p>
				<p>Unblock short honors when you can. With Axx opposite K, cash K first. If you need to end in a particular hand, map out the return trip before touching the suit.</p></details>
			<details className="br-fold"><summary><span>Read the defenders</span></summary>
				<p>A show-out turns a guess into a count. With {demo("AQ9xx", "KTxx", 5)}, start with A. If East has all four, lead from North through East toward KT. If West has four, lead the other way and keep Q9 intact until the finesse is ready.</p>
				<p>The auction and earlier tricks can outweigh a small percentage edge. A defender known to have more cards in other suits has fewer spaces for the missing honor. Also ask which defender can hurt you if your finesse loses.</p></details>
			<details className="br-fold"><summary><span>What the numbers mean</span></summary>
				<p>Each result assumes a fresh suit, free outside entries to either hand before every round, no ruffs, and enough time to lose the lead. Only this suit’s tricks count. No auction or earlier play is assumed.</p>
				<p>The calculation weights each possible layout by the ways to fill two thirteen-card hands. Defenders know the layout and may falsecard. Declarer chooses a fixed strategy that can respond to the cards seen. A guarantee covers every split and legal defense. Several plays can tie.</p>
				<p>Further reading includes <a href="https://www.rpbridge.net/4a00.htm">Richard Pavlicek on card combinations</a>, <a href="https://csbnews.org/en/know-your-suit-combinations-by-brian-senior/">Brian Senior’s practice hands</a> and <a href="https://docs.rs/suit-combination/latest/suit_combination/">single-suit analysis methods</a>.</p></details>
		</div>
	</section>;
}

function Combinations({ selected, setSelected }) {
	const answer = useRef(null);
	const count = selected[0].length + selected[1].length;
	function choose([n, s, t = 0], scroll = true) {
		setSelected([n, s, t]);
		if (scroll) requestAnimationFrame(() => {
			const box = answer.current?.getBoundingClientRect();
			if (box && (box.top < 0 || box.top > innerHeight / 2)) answer.current.scrollIntoView({ block: "start" });
		});
	}
	const holdingKey = selected.slice(0, 2).join("/");
	return <div className="br-work">
		<section className="br-lookup" ref={answer}>
			<Entry key={holdingKey} selected={selected} choose={choose} />
			<Analysis selected={selected} goal={selected[2]} setGoal={t => setSelected([selected[0], selected[1], t])} />
		</section>
		<Browse count={count} setCount={n => setSelected(examples[n][0])} selected={selected} choose={choose} />
		<Technique choose={choose} />
	</div>;
}

const SECTIONS = [
	{ id: "COMBINATIONS", segment: null, label: "Suit combinations", intro: "Enter what you and dummy hold. See the best way to play it.", Page: Combinations },
	{ id: "SIGNALING", segment: "signaling", label: "Signaling", intro: "What partner’s card is telling you on defense.", Page: Signaling },
	{ id: "SQUEEZES", segment: "squeezes", label: "Squeezes", intro: "Win an extra trick by running a defender out of safe discards.", Page: Squeezes },
];

export default function Bridge({ onExit }) {
	const [room, setRoom] = useState(() => parsePath().room);
	// Held here so coming back from another section finds the same holding and target.
	const [selected, setSelected] = useState(examples[8][0]);
	useEffect(() => subscribe(route => { if (route.game === "bridge") setRoom(route.room); }), []);
	const section = SECTIONS.find(s => s.id === room) || SECTIONS[0];
	return <div className="br-page">
		<style>{baseCss + barCss + extrasCss + css}</style>
		<LobbyHeader page title="Bridge" onTitle={() => navigateTo("bridge")} onBack={onExit}>
			<HeaderTabs label="Bridge" value={section.id} onPick={id => navigateTo("bridge", SECTIONS.find(s => s.id === id).segment)}
				tabs={SECTIONS.map(({ id, segment, label }) => ({ id, label, href: buildPath("bridge", segment) }))} />
		</LobbyHeader>
		<main className="br">
			<PageIntro title={section.label} className={"br-title" + (section.segment ? " br-read" : "")}>{section.intro}</PageIntro>
			<section.Page key={section.id} {...(section.segment ? {} : { selected, setSelected })} />
		</main>
	</div>;
}
