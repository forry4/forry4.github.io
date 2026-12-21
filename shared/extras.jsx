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
