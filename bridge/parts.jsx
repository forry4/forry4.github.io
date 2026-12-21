import { useState } from "react";

export function Tabs({ label, options, value, onChange }) {
	return <div className="br-tabs" role="group" aria-label={label}>{options.map(o =>
		<button key={o} aria-pressed={o === value} onClick={() => onChange(o)}>{o}</button>)}</div>;
}

// The reading pages have the same two halves.
export function Views({ guide, practice }) {
	const [view, setView] = useState("Guide");
	return <div className="br-read">
		<Tabs label="View" options={["Guide", "Practice"]} value={view} onChange={setView} />
		{view === "Guide" ? guide : practice}
	</div>;
}
