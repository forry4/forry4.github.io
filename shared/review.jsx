import { useCallback, useEffect, useMemo, useState } from "react";
import { LobbyHeader } from "./lobby.jsx";

// REVIEWING A FINISHED GAME, the same way in every game: a "Review" button on each History
// row and a "Review game" button on the result screen both open the final board and log under
// one bar, "<Game> — Review". Back goes to where you came from (the lobby, or the result);
// from History a "Results" button shows the result screen, which a finished game otherwise
// opens on. Styles: `rv-*` in lobby.bar-css.css, which every game already loads.

/** Whether this room's finished board is being reviewed, and how it was opened.
 *  `over` is the room's own end, `roomId` the room on screen: leaving for another table ends
 *  the review by itself, so no game has to remember to reset it. */
export function useReview(over, roomId) {
	const [from, setFrom] = useState(null);   // {id, via: "history"|"result"} or null
	const here = String(roomId || "").toUpperCase();
	const on = !!(over && here && from?.id === here);
	const fromHistory = useCallback((id) => setFrom({ id: String(id).toUpperCase(), via: "history" }), []);
	const open = useCallback(() => setFrom({ id: here, via: "result" }), [here]);
	const results = useCallback(() => setFrom(null), []);
	const viaHistory = on && from.via === "history";
	return useMemo(() => ({ on, viaHistory, fromHistory, open, results }), [on, viaHistory, fromHistory, open, results]);
}

/** The bar of a board under review. `steps` is a <ReviewSteps>, in the games that have one. */
export function ReviewHeader({ title, review, onExit, steps = null, className = "" }) {
	return (
		<LobbyHeader className={`rv-head${steps ? " rv-stepped" : ""}${className ? ` ${className}` : ""}`}
			title={`${title} — Review`} compact onBack={review.viaHistory ? onExit : review.results}
			user={<>{steps}{review.viaHistory && <button type="button" className="lby-headbtn rv-results" onClick={review.results}>Results</button>}</>} />
	);
}

/** The buttons under every result. `children` is a game's own next step, if it has one. */
export function ResultActions({ review, onExit, offline = false, button = "btn", gold = "btn-gold", outline = "btn-outline", children }) {
	return (
		<div className="rv-actions">
			{children}
			<button type="button" className={`${button} ${outline} rv-open`} onClick={review.open}>Review game</button>
			<button type="button" className={`${button} ${children ? outline : gold} rv-exit`} onClick={onExit}>
				{offline ? "Back to Offline" : "Back to lobby"}</button>
		</div>
	);
}

/** Stepping through a finished game: buttons, or the left and right arrow keys (Home and End
 *  for the ends). `index` runs 0 (the deal) to `last` (the final board). */
export function ReviewSteps({ index, last, onGo, unit = "Turn", detail = null }) {
	useEffect(() => {
		const key = (e) => {
			if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return;
			if (e.target.closest?.("input,textarea,select,[contenteditable]") || document.querySelector('[aria-modal="true"]')) return;
			const to = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: last }[e.key];
			if (to === undefined) return;
			e.preventDefault();
			if (to >= 0 && to <= last && to !== index) onGo(to);
		};
		window.addEventListener("keydown", key);
		return () => window.removeEventListener("keydown", key);
	}, [index, last, onGo]);
	const name = unit.toLowerCase();
	return (
		<div className="rv-steps" role="group" aria-label={`${unit}s`}>
			{detail && <span className="rv-detail">{detail}</span>}
			<button type="button" className="btn btn-ghost btn-sm" aria-label={`Previous ${name}`} title="Left arrow key" disabled={index <= 0} onClick={() => onGo(index - 1)}>◀</button>
			<span className="rv-where" aria-live="polite">{index <= 0 ? "Start" : index >= last ? "Final" : `${unit} ${index} / ${last}`}</span>
			<button type="button" className="btn btn-ghost btn-sm" aria-label={`Next ${name}`} title="Right arrow key" disabled={index >= last} onClick={() => onGo(index + 1)}>▶</button>
			<button type="button" className="btn btn-ghost btn-sm" disabled={index >= last} onClick={() => onGo(last)}>Final</button>
		</div>
	);
}
