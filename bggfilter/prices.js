// Prices for the BGG Filter page, off webapp/public/data/bgg-prices.json (written weekly by
// bggfilter/tools/prices.py from BoardGamePrices.com). A row is `[cents, item, country?]`:
// the cheapest in-stock English edition's total delivered to the US, the BoardGamePrices
// item id of that edition, and the store's country when it is not the US. Kept apart from
// the JSX so `npm run test:unit` can run it.

// The price dial's stops, in dollars; index 0 is "any price" (nothing is excluded there).
export const PRICE_STOPS = [0, 20, 30, 40, 50, 60, 75, 100, 150];

// Adds to each game `pr` (cents, the sort key — null when unpriced), `pri` (item id) and
// `prc` (the store's country, or ""). A file that never loaded leaves every price null.
export function attachPrices(games, rows) {
	for (const g of games) {
		const r = rows && rows[g.id];
		const ok = Array.isArray(r) && typeof r[0] === "number" && r[0] > 0;
		g.pr = ok ? r[0] : null;
		g.pri = ok ? r[1] : null;
		g.prc = ok && typeof r[2] === "string" ? r[2] : "";
	}
	return games;
}

// The dial at index `stop`: true when the game passes. On "any price" every game does,
// priced or not; past it, only a game with a price at or under the stop.
export function underPrice(g, stop) {
	const max = PRICE_STOPS[stop] || 0;
	return !max || (g.pr != null && g.pr <= max * 100);
}

export const money = (cents) => `$${(cents / 100).toFixed(2)}`;

// The page that lists every seller of that edition — not a single store's redirect.
export const itemUrl = (item) => `https://boardgameprices.com/item/show/${item}`;

// Store countries that occur, as a reader would say them.
const COUNTRY = { GB: "UK", CA: "Canada", DE: "Germany", BE: "Belgium", FR: "France", NL: "the Netherlands",
	CH: "Switzerland", IT: "Italy", ES: "Spain", RO: "Romania", PL: "Poland", SE: "Sweden", DK: "Denmark",
	IE: "Ireland", AT: "Austria", CZ: "Czechia", GR: "Greece", NO: "Norway", FI: "Finland", PT: "Portugal" };
export const countryName = (c) => COUNTRY[c] || c;
