import { RANKS } from "./suits.js";

// Browse either exact ranks or the usual bridge shorthand with 8 and below
// represented by x. Count subtrees so even the last page of a long list is
// cheap. Seats are distinct, including when the lengths are equal.
export function catalogue(length, { exact = false, shape = "", honors = "", pins = {} } = {}) {
	const deck = exact ? RANKS : RANKS.slice(0, 6);
	const shapes = Array.from({ length: length + 1 }, (_, i) => length - i)
		.filter(n => shape === "" || n === Number(shape))
		.sort((a, b) => Math.abs(2 * a - length - 2) - Math.abs(2 * b - length - 2));
	const counts = new Map();
	function count(i, n, s, held) {
		if (n < 0 || s < 0 || n + s > 13 - i) return 0;
		if (i >= 5 && ((honors === "both" && held !== 3) || (honors === "one" && held !== 1 && held !== 2)
			|| (honors === "none" && held))) return 0;
		if (i === deck.length) return 1;
		const key = (((i * 14 + n) * 14 + s) * 4 + held);
		if (!counts.has(key)) {
			const pin = pins[deck[i]];
			counts.set(key,
				(!pin || pin === "N" ? count(i + 1, n - 1, s, i < 5 ? held | 1 : held) : 0) +
				(!pin || pin === "S" ? count(i + 1, n, s - 1, i < 5 ? held | 2 : held) : 0) +
				(!pin || pin === "out" ? count(i + 1, n, s, held) : 0));
		}
		return counts.get(key);
	}
	const total = shapes.reduce((sum, n) => sum + count(0, n, length - n, 0), 0);
	function at(index) {
		if (!Number.isInteger(index) || index < 0 || index >= total) return null;
		let n = shapes.find(size => {
			const block = count(0, size, length - size, 0);
			if (index < block) return true;
			index -= block;
			return false;
		});
		let s = length - n, north = "", south = "", held = 0;
		for (let i = 0; i < deck.length; i++) {
			const r = deck[i];
			if (!pins[r] || pins[r] === "N") {
				const next = i < 5 ? held | 1 : held;
				const block = count(i + 1, n - 1, s, next);
				if (index < block) { north += r; n--; held = next; continue; }
				index -= block;
			}
			if (!pins[r] || pins[r] === "S") {
				const next = i < 5 ? held | 2 : held;
				const block = count(i + 1, n, s - 1, next);
				if (index < block) { south += r; s--; held = next; continue; }
				index -= block;
			}
		}
		return [north + "x".repeat(n), south + "x".repeat(s)];
	}
	return { total, at };
}
