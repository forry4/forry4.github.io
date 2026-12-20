import { useEffect, useMemo, useRef, useState } from "react";
import { baseCss } from "../shared/theme.js";
import { buildPath, navigateTo, parsePath, subscribe } from "../shared/router.js";
import css from "./Bridge.css?inline";
import Signaling from "./Signaling.jsx";
import Squeezes from "./Squeezes.jsx";
import Solver from "./analysis.worker.js?worker&inline";
import { breaks, holding, round } from "./suits.js";
import { catalogue } from "./index.js";
import { chapters, examples } from "./lessons.js";

const percent = p => p === 1 ? "100%" : !p ? "0%" : p > .999 ? ">99.9%" : p < .001 ? "<0.1%" : (p * 100).toFixed(1) + "%";
const tricks = n => `${n} trick${n === 1 ? "" : "s"}`;
const fmt = n => n.toLocaleString("en-US");
const jump = id => document.getElementById(id)?.scrollIntoView({ block: "start" });
const PAGE = 8;

function Fan() {
	return <svg className="br-fan" viewBox="0 0 220 124" aria-hidden="true">
		<defs>
			<linearGradient id="br-paper" x2=".2" y2="1">
				<stop stopColor="#fff8e7" /><stop offset="1" stopColor="#dec899" />
			</linearGradient>
			<path id="br-spade" d="M0 -12C-3 -7 -11 -3 -11 3A6 6 0 0 0 -1 7Q-1 10 -4 12H4Q1 10 1 7A6 6 0 0 0 11 3C11 -3 3 -7 0 -12" />
		</defs>
		{[..."TJQKA"].map((r, i) => <g key={r} transform={`rotate(${i * 12 - 24} 110 158) translate(78 8)`}>
			<rect x="-2" y="1" width="67" height="97" rx="6" fill="#000" opacity=".32" />
			<rect width="65" height="96" rx="5" fill="url(#br-paper)" stroke="#9b8050" />
			<rect x="4" y="4" width="57" height="88" rx="3" fill="none" stroke="#bf9f61" strokeWidth=".7" />
			<g fill="#143a32">
				<text x="13" y="22" fontSize="19" textAnchor="middle" fontWeight="700">{r}</text>
				<use href="#br-spade" transform="translate(13 31) scale(.48)" />
				<use href="#br-spade" transform="translate(33 48) scale(1.25)" />
				<use href="#br-spade" transform="translate(52 65) scale(-.48)" />
				<text transform="translate(52 74) rotate(180)" fontSize="19" textAnchor="middle" fontWeight="700">{r}</text>
			</g>
		</g>)}
	</svg>;
}

function Lengths({ count, onPick }) {
	return <section className="br-counts" aria-label="Combined suit length">
		<div className="br-line">
			<h2>Cards in both hands</h2>
			<div className="br-breaks">
				{count < 13 ? <><span>{13 - count} missing</span>{breaks(count).map(({ split, chance }) =>
					<span key={split}><b>{split}</b> {percent(chance)}</span>)}</> : "Both defenders are void"}
			</div>
		</div>
		<div className="br-numbers">{Object.keys(chapters).map(n =>
			<button key={n} aria-pressed={count === +n} aria-label={`${n} ${n === "1" ? "card" : "cards"}`} onClick={() => onPick(+n)}>{n}</button>)}</div>
	</section>;
}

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

function Cards({ value }) {
	return <span className="br-cards">{value || "—"}</span>;
}

function Reference({ count, selected, choose, mode, setMode }) {
	const [filters, setFilters] = useState({});
	const [page, setPage] = useState(0);
	const all = mode !== "Key plays";
	const index = useMemo(() => catalogue(count, { ...filters, exact: mode === "Exact ranks" }), [count, filters, mode]);
	const rows = useMemo(() => all ? Array.from({ length: PAGE }, (_, i) => index.at(page * PAGE + i)).filter(Boolean)
		: examples[count], [all, count, index, page]);
	const summaries = useSolver(all ? rows : EMPTY, true);
	function filter(next) { setFilters(next); setPage(0); }
	return <section id="br-reference" className="br-ref">
		<h2>Quick reference</h2>
		<div className="br-tabs">{["Key plays", "All patterns", "Exact ranks"].map(tab =>
			<button key={tab} aria-pressed={tab === mode} onClick={() => { setMode(tab); setPage(0); }}>{tab}</button>)}</div>
		{all ? <div className="br-filters">
			<div className="br-line">
				<label>North – South
					<select value={filters.shape ?? ""} onChange={e => filter({ ...filters, shape: e.target.value })}>
						<option value="">All shapes</option>
						{Array.from({ length: count + 1 }, (_, s) => <option key={s} value={count - s}>{count - s}–{s}</option>)}
					</select>
				</label>
				<label>Honors
					<select value={filters.honors || ""} onChange={e => filter({ ...filters, honors: e.target.value })}>
						<option value="">Any placement</option>
						<option value="one">One hand</option><option value="both">Split</option><option value="none">No honors</option>
					</select>
				</label>
				<button className="br-link" onClick={() => filter({})}>Reset</button>
			</div>
			<div className="br-pins">{[..."AKQJT9"].map(rank => <label key={rank}>{rank}
				<select aria-label={`Location of ${rank}`} value={filters.pins?.[rank] || ""} onChange={e =>
					filter({ ...filters, pins: { ...filters.pins, [rank]: e.target.value } })}>
					<option value="">Any</option><option value="N">N</option><option value="S">S</option><option value="out">Out</option>
				</select>
			</label>)}</div>
			<p>{mode === "Exact ranks" ? "Every distinct pair of hands. " : "Each x is a small card, 8 or lower. "}
				N is dummy, S is declarer. Out puts a rank with the defenders.</p>
			<div className="br-line br-pager">
				<span>{index.total ? `${fmt(page * PAGE + 1)}–${fmt(page * PAGE + rows.length)} of ${fmt(index.total)}` : "No matching hands"}</span>
				<button disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
				<button disabled={(page + 1) * PAGE >= index.total} onClick={() => setPage(page + 1)}>Next</button>
			</div>
		</div> : <p className="br-chapter"><strong>{chapters[count][0]}.</strong> {chapters[count][1]}</p>}
		<div className={"br-list" + (all ? " br-all" : "")}>
			<div className="br-row br-head">
				<span>North</span><span>South</span>
				{all ? <><span>Safe</span><span>Avg.</span><span>Play</span></> : <><span>Need</span><span>First play</span></>}
			</div>
			{rows.map((row, i) => {
				const [n, s, goal, cue] = row;
				const result = summaries?.results?.[i];
				return <button key={i} className="br-row" aria-pressed={n === selected[0] && s === selected[1] && (all || goal === selected[2])}
					onClick={() => choose(row)}>
					<Cards value={n} /><Cards value={s} />
					{all ? <>
						<span>{result?.safe ?? "·"}</span><span>{result?.mean.toFixed(2) ?? "·"}{result?.limited && "*"}</span>
						<span>{result?.play || "…"}</span>
					</> : <><span>{goal}</span><span>{cue}</span></>}
				</button>;
			})}
		</div>
		{summaries?.error && <p role="alert">Could not calculate this page. Select a holding to retry.</p>}
		{summaries?.results?.some(r => r.limited) && <p className="br-small">* The average and lead are provisional. Select the row for a full search.</p>}
		<p className="br-small">{all ? "Safe is the most you can guarantee. Play aims for the best average. S2 → J means lead the 2 from South and play J if West follows with the lowest missing card." :
			"Select a play for the full line. Browse All patterns for every honor placement or Exact ranks for every spot card."}</p>
	</section>;
}
const EMPTY = [];

function Follow({ plan }) {
	const [history, setHistory] = useState([]);
	const [first, setFirst] = useState(null);
	const last = history.at(-1)?.answer;
	const step = last ? round(last.next, last.unseen, last.voidSeat) : round(plan);
	const choice = step.choices?.find(c => c.card === first);
	const won = history.reduce((v, row) => v + row.answer.won, 0);
	const cardName = r => r || "Void";
	const grouped = new Map();
	for (const c of step.choices || []) {
		if (!grouped.has(c.play)) grouped.set(c.play, []);
		grouped.get(c.play).push(cardName(c.card));
	}
	return <div className="br-follow">
		<div className="br-line">
			<h3>{step.cash != null ? "Finish" : `Round ${history.length + 1}`}</h3>
			{(history.length > 0 || choice) && <>
				<button className="br-link" onClick={() => {
					if (choice) setFirst(null);
					else { setFirst(history.at(-1).choice.card); setHistory(history.slice(0, -1)); }
				}}>Undo</button>
				<button className="br-link" onClick={() => { setHistory([]); setFirst(null); }}>Restart</button>
			</>}
		</div>
		{history.map(({ step: prev, choice: c, answer }, i) => <p key={i} className="br-log">
			{prev.from} {prev.lead} · {prev.second} {cardName(c.card)} · {prev.to} {c.play || "discards"} · {prev.fourth} {cardName(answer.card)}
			<b>{answer.won ? "Won" : "Lost"}</b>
		</p>)}
		{step.cash != null ? <p className="br-finish">
			{!!step.cash && <>Both defenders are out. Cash the remaining {tricks(step.cash)}. </>}
			<strong>{tricks(won + step.cash)} in this line.</strong>
		</p> : <>
			<p className="br-lead">Lead the <b>{step.lead}</b> from <b>{step.from}</b>.</p>
			{!choice && (grouped.size === 1 ?
				<p>{step.to} {step.choices[0].play ? `plays the ${step.choices[0].play}` : "discards"} whatever {step.second} plays.</p> :
				[...grouped].map(([play, cards]) => <p key={play}>If {step.second} {cards[0] === "Void" ? "shows out" :
					`plays ${cards.filter(c => c !== "Void").join(", ")}${cards.includes("Void") ? " or shows out" : ""}`}, {step.to} plays <b>{play}</b>.</p>))}
			{choice && <p>{step.second} {first ? `plays ${first}` : "shows out"}. {step.to} {choice.play ? <>plays the <b>{choice.play}</b></> : "discards"}.</p>}
			<div className="br-choices">
				<span>{choice ? step.fourth : step.second} plays</span>
				{choice ? choice.answers.map(a => <button key={a.card} onClick={() => {
					setHistory([...history, { step, choice, answer: a }]); setFirst(null);
				}}>{cardName(a.card)}</button>) : step.choices.map(c =>
					<button key={c.card} onClick={() => setFirst(c.card)}>{cardName(c.card)}</button>)}
			</div>
			{!history.length && !choice && <p className="br-small">Pick each defender’s card to see the next play. Void means that defender shows out.</p>}
		</>}
	</div>;
}

function Analysis({ selected, goal, setGoal }) {
	const [n, s] = selected;
	const rows = useMemo(() => [[n, s]], [n, s]);
	const data = useSolver(rows, false);
	if (data?.error) return <p role="alert">Calculation failed. Try another holding or reload the guide.</p>;
	if (!data) return <div className="br-computing" aria-busy="true" />;
	const { north, south, goals, safe, limited } = data.results[0];
	const line = goals[goal];
	const chance = line.chances[goal];
	const lesson = examples[n.length + s.length].find(row => row[0] === n && row[1] === s && row[2] === goal);
	return <>
		<div className="br-exact">
			<span>North <Cards value={north} /></span><span>South <Cards value={south} /></span>
		</div>
		<div className="br-goals">
			<button aria-pressed={!goal} onClick={() => setGoal(0)}>{limited ? "Average so far" : "Best average"}<b>{goals[0].mean.toFixed(2)}</b></button>
			<button aria-pressed={!!safe && goal === safe} disabled={!safe} onClick={() => setGoal(safe)}>Guaranteed<b>{safe}</b></button>
			<label>Tricks needed
				<select value={goal} onChange={e => setGoal(+e.target.value)}>
					<option value={0}>Average</option>
					{goals.slice(1).map((g, i) => <option key={i} value={i + 1}>{i + 1}+ · {percent(g.chances[i + 1])}</option>)}
				</select>
			</label>
		</div>
		{limited && <p className="br-small" role="status">The guarantee is exact. The odds describe the best lines found so far.{" "}
			{data.stop ? <>Still checking other lines. <button className="br-link" onClick={data.stop}>Stop search</button></> :
				<button className="br-link" onClick={data.resume}>Run full search</button>}</p>}
		<div className="br-result" aria-live="polite">
			<h3>{goal ? chance === 1 ? `${tricks(goal)} guaranteed` : chance || limited ? `${percent(chance)} for ${goal} or more` :
				`${tricks(goal)} out of reach` : limited ? "Playing for average tricks" : "Playing for the best average"}</h3>
			<p>{goal > 0 && chance === 0 && !limited ? "Best defense stops this target on every layout. The line below plays for the best average." :
				<>This line averages <strong>{line.mean.toFixed(2)}</strong> and guarantees <strong>{tricks(line.floor)}</strong>.</>}</p>
		</div>
		{lesson && <p className="br-lesson">{lesson[4]}</p>}
		<Follow key={goal + "/" + limited} plan={line.plan} />
		<details className="br-compare">
			<summary>Compare trick targets</summary>
			<p>Each row compares the current line with the best line {limited ? "found so far " : ""}for that target.</p>
			<div className="br-line"><span>At least</span><span>This line</span><span>{limited ? "Best so far" : "Best chance"}</span></div>
			{goals.slice(1).map((g, i) => <button className="br-line" key={i} aria-pressed={goal === i + 1} onClick={() => setGoal(i + 1)}>
				<span>{tricks(i + 1)}</span><span>{percent(line.chances[i + 1])}</span><span>{percent(g.chances[i + 1])}</span>
			</button>)}
		</details>
	</>;
}

function Explorer({ selected, choose, setGoal }) {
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
	return <section id="br-lookup" className="br-lookup">
		<div className="br-line"><h2>Find a play</h2>
			<button className="br-link" onClick={() => submit(south, north, dirty ? 0 : goal)}>⇄ Swap hands</button></div>
		<form onSubmit={e => { e.preventDefault(); submit(north, south); }}>
			<label>North · Dummy<input value={north} onChange={e => setNorth(e.target.value)} autoComplete="off" spellCheck="false" placeholder="Void" /></label>
			<label>South · Declarer<input value={south} onChange={e => setSouth(e.target.value)} autoComplete="off" spellCheck="false" placeholder="Void" /></label>
			<button className="btn btn-gold">Analyze</button>
		</form>
		{error && <p role="alert">{error}</p>}
		{dirty && <p className="br-small">Analyze to update the line below.</p>}
		<Analysis selected={selected} goal={goal} setGoal={setGoal} />
		<button className="br-link br-mobile" onClick={() => jump("br-reference")}>Back to quick reference</button>
	</section>;
}

function Technique({ choose }) {
	const demo = (n, s, goal) => <button className="br-link" onClick={() => choose([n, s, goal])}>{n} opposite {s}</button>;
	return <section id="br-guide" className="br-guide">
		<h2>Declarer’s guide</h2>
		<div className="br-topics">
			<article><h3>Count winners before you lead</h3>
				<p>Subtract your sure winners elsewhere from the tricks needed for the contract. In 3NT with six outside tricks, this suit needs to supply three. If a loser gives the defense enough tricks to set you, even a line guaranteed to produce three eventually may be too slow.</p>
				<p>The longer hand sets the ceiling. A 5–3 holding gives you five rounds, a 4–4 only four. Both hands follow on each round while they can.</p></article>
			<article><h3>Lead through the danger</h3>
				<p>South leads through West toward North. North leads through East toward South. A finesse tries to win with a lower honor while keeping a higher one over a missing card.</p>
				<p>With {demo("AQ", "xx", 2)}, lead from South. If West plays low, try Q. Cover K with A. With Kx instead of AQ, you can duck under West’s A and save K. A bare K has no such protection.</p></article>
			<article><h3>Finesse or drop?</h3>
				<p>Against a missing Q with A, K and a usable J, tend to finesse with eight cards and play for the drop with nine. With nine, a 2–2 split or a singleton Q totals about 53%. With eight, first cash a top card only if you can still take every needed finesse.</p>
				<p>Compare {demo("AKJTx", "xx", 5)} with {demo("AKJTx", "xxx", 5)}. One extra small card buys a test for a singleton Q without giving up the second lead toward JT.</p></article>
			<article><h3>Use intermediates</h3>
				<p>Imagine the next player covers your honor. What wins on the next round? With {demo("AQxxx", "Jxx", 5)}, leading J into K consumes both J and A on one trick. Lead small toward Q to keep J alive.</p>
				<p>With {demo("AQT", "xxx", 2)}, the T creates a second chance. Try it first. If J wins on the right, cross back and try Q. You succeed if at least one of K and J is onside.</p></article>
			<article><h3>Choose safety deliberately</h3>
				<p>With {demo("AJxx", "K9xx", 3)}, compare three tricks with four. For three, start with A. If both play small, lead toward the 9. When East follows low and West wins with an honor, only one defender can still have cards. The retained K and J control the exit from the suit.</p>
				<p>When you need all four, a deliberate loser cannot help. Try J immediately. At matchpoints an overtrick can matter, while at teams preserving a vulnerable game usually comes first.</p></article>
			<article><h3>Establish length and keep entries</h3>
				<p>With {demo("AKQxx", "xxx", 4)}, the 3–2 break gives five winners. Against 4–1 you must lose a round to set up the last card. With no side entry to the long hand, consider ducking the first round while the short hand still has a card to lead back.</p>
				<p>Unblock short honors when you can. With Axx opposite K, cash K first. If you need to end in a particular hand, map out the return trip before touching the suit.</p></article>
			<article><h3>Read the defenders</h3>
				<p>A show-out turns a guess into a count. With {demo("AQ9xx", "KTxx", 5)}, start with A. If East has all four, lead from North through East toward KT. If West has four, lead the other way and keep Q9 intact until the finesse is ready.</p>
				<p>The auction and earlier tricks can outweigh a small percentage edge. A defender known to have more cards in other suits has fewer spaces for the missing honor. Also ask which defender can hurt you if your finesse loses.</p></article>
			<article><h3>What the numbers mean</h3>
				<p>Each result assumes a fresh suit, free outside entries to either hand before every round, no ruffs, and enough time to lose the lead. Only this suit’s tricks count. No auction or earlier play is assumed.</p>
				<p>The calculation weights each possible layout by the ways to fill two thirteen-card hands. Defenders know the layout and may falsecard. Declarer chooses a fixed strategy that can respond to the cards seen. A guarantee covers every split and legal defense. Several plays can tie.</p>
				<p>Further reading includes <a href="https://www.rpbridge.net/4a00.htm">Richard Pavlicek on card combinations</a>, <a href="https://csbnews.org/en/know-your-suit-combinations-by-brian-senior/">Brian Senior’s practice hands</a> and <a href="https://docs.rs/suit-combination/latest/suit_combination/">single-suit analysis methods</a>.</p></article>
		</div>
		<button className="br-link" onClick={() => jump("br-top")}>↑ Back to suit lengths</button>
	</section>;
}

export default function Bridge({ onExit }) {
	const [section, setSection] = useState(() => parsePath().room || "COMBINATIONS");
	useEffect(() => subscribe(route => {
		if (route.game === "bridge") setSection(route.room || "COMBINATIONS");
	}), []);
	const [selected, setSelected] = useState(examples[8][0]);
	const [mode, setMode] = useState("Key plays");
	const count = selected[0].length + selected[1].length;
	const main = useRef(null);
	function choose([n, s, t = 0], scroll = true) {
		const lengthChanged = count !== n.length + s.length;
		setSelected([n, s, t]);
		if (scroll || (lengthChanged && window.matchMedia("(max-width:850px)").matches)) requestAnimationFrame(() => {
			const box = main.current?.querySelector("#br-lookup")?.getBoundingClientRect();
			if (box && (box.top < 0 || box.top > innerHeight / 2)) jump("br-lookup");
		});
	}
	return <main className="br" id="br-top" ref={main}>
		<style>{baseCss + css}</style>
		<div className="br-wrap">
			<header className="br-line">
				<button className="btn btn-ghost btn-sm" onClick={onExit}>← Back</button>
				<span>Bridge</span>
				<nav aria-label="Bridge sections">
					{[["Suit combinations", null], ["Signaling", "signaling"], ["Squeezes", "squeezes"]].map(([label, segment]) =>
						<a key={label} href={buildPath("bridge", segment)} aria-current={(section === (segment ? segment.toUpperCase() : "COMBINATIONS")) ? "page" : undefined}
							onClick={e => {
								if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
								e.preventDefault();
								navigateTo("bridge", segment);
							}}>{label}</a>)}
				</nav>
				{section === "SIGNALING" ? <button className="br-link" onClick={() => jump("br-practice")}>Practice ↓</button> :
					section === "SQUEEZES" ? <button className="br-link" onClick={() => jump("br-sq-practice")}>Practice ↓</button> :
					<button className="br-link" onClick={() => jump("br-guide")}>Declarer’s guide ↓</button>}
			</header>
			<div className="br-hero">
				{section === "SIGNALING" ? <div><h1>Defensive signaling</h1>
					<p>Before reading a spot card, ask what else partner could safely have played.</p></div> :
					section === "SQUEEZES" ? <div><h1>Squeezes</h1>
						<p>Make one defender protect two suits with too few cards.</p></div> :
					<div><h1>Suit combinations</h1>
						<p>Count your cards and dummy’s together. Choose a holding or enter your own.</p></div>}
				<Fan />
			</div>
			{section === "SIGNALING" ? <Signaling /> : section === "SQUEEZES" ? <Squeezes /> : <>
				<Lengths count={count} onPick={n => setSelected(examples[n][0])} />
				<div className="br-mobile br-shortcuts">
					<button onClick={() => jump("br-reference")}>Quick reference ↓</button>
					<button onClick={() => jump("br-lookup")}>Enter a hand ↓</button>
				</div>
				<div className="br-work">
					<Reference key={count} count={count} selected={selected} mode={mode} setMode={setMode} choose={choose} />
					<Explorer key={selected.slice(0, 2).join("/")} selected={selected} choose={choose}
						setGoal={t => setSelected([selected[0], selected[1], t])} />
				</div>
				<p className="br-assumptions">The figures assume unlimited entries, no ruffs and best defense. <button className="br-link" onClick={() => jump("br-guide")}>How to use the odds ↓</button></p>
				<Technique choose={choose} />
			</>}
		</div>
	</main>;
}
