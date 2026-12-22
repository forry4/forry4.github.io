import { useState } from "react";
import extrasCss from "./extras.css?inline";

// The shared half of an Extras page below its top bar. See extras.css.
export { extrasCss };

// How every page opens: one plain line, and a heading only where the top bar's title is not
// already saying it (a section of a page with tabs).
export function PageIntro({ title, className = "", children }) {
	return (
		<div className={`xt-intro ${className}`}>
			{title && <h1>{title}</h1>}
			<p>{children}</p>
		</div>
	);
}

// "2026-12-04" -> "Updated Dec 4"; the year only when it is not this one.
export function updatedOn(day) {
	const [y, m, d] = String(day || "").split("-").map(Number);
	if (!y || !m || !d) return "";
	const opts = { month: "short", day: "numeric", ...(y === new Date().getFullYear() ? {} : { year: "numeric" }) };
	return `Updated ${new Date(y, m - 1, d).toLocaleDateString("en-US", opts)}`;
}

// ── The three filter pages (Steam, BGG, Anime) ─────────────────────────────
// One layout, in extras.css: a sidebar of filters beside the results on a wide screen;
// below that the filters fold behind the button here, and this row stays on screen.
// `prefix` is the page's own class prefix. Children are the count.
export function FilterFind({ prefix, value, onChange, open, onToggle, children }) {
	return (
		<div className="xt-find">
			<label className={`${prefix}-search`}>
				<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
					strokeWidth="2.2" aria-hidden="true">
					<circle cx="11" cy="11" r="7" /><path d="M20 20l-3.6-3.6" />
				</svg>
				<input type="search" placeholder="Title" aria-label="Filter by title"
					value={value} onChange={(e) => onChange(e.target.value)} />
			</label>
			<button type="button" className="xt-chip xt-fold" aria-expanded={open} aria-pressed={open} onClick={onToggle}>Filters</button>
			<p className="xt-count" aria-live="polite">{children}</p>
		</div>
	);
}

// On a phone each table row is a short card, and a tap opens the rest of its columns.
// `row(id)` goes on the <tr>; <RowMore> is the same switch for a keyboard or screen reader.
export function useOpenRows() {
	const [open, setOpen] = useState(() => new Set());
	const flip = (id) => setOpen((prev) => {
		const next = new Set(prev);
		if (!next.delete(id)) next.add(id);
		return next;
	});
	const row = (id, className = "") => ({
		className: `${className}${open.has(id) ? " xt-open" : ""}`.trim() || undefined,
		onClick: (e) => { if (!e.target.closest("a,button")) flip(id); },
	});
	return { open, flip, row };
}
export function RowMore({ rows, id, name }) {
	const on = rows.open.has(id);
	return <button type="button" className="xt-rowmore" aria-expanded={on} aria-label={`Details for ${name}`}
		onClick={() => rows.flip(id)}>{on ? "▴" : "▾"}</button>;
}
