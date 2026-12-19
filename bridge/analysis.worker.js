import { analyze, round } from "./suits.js";

// A list asks for short summaries. Only the selected holding needs the
// complete continuation tree. The inline worker travels in the offline pack.
self.onmessage = ({ data: { rows, summary } }) => {
	rows.forEach(([n, s], index) => {
		const result = analyze(n, s, summary ? 512 : 1536);
		if (!summary) {
			self.postMessage(result);
			if (result.limited) self.postMessage(analyze(n, s));
			return;
		}
		const line = result.goals[0];
		const { from, lead, choices } = round(line.plan);
		const low = choices?.filter(c => c.card).at(-1);
		const play = from ? from[0] + lead + (low?.play ? " → " + low.play : "") : "Run";
		self.postMessage({ index, safe: result.safe, mean: line.mean, play, limited: result.limited });
	});
};
