/* WHAT EACH PAGE IS CALLED: in its browser tab, in a pasted link's preview, and on the
 * menu's extras. A game's name is the catalogue's; everything else is named here.
 * Plain JS with no DOM, because webapp/sharePages.js reads it at build time.
 */
import { GAME_CATALOG } from "./catalog.js";

export const SITE_NAME = "Forrest Games";
export const SITE_ORIGIN = "https://forry4.github.io";

export const PAGE_NAMES = {
	puzzles: "Spender Puzzles",
	boxpuzzles: "Box Puzzles",
	books: "Books",
	bridge: "Bridge",
	bggfilter: "BGG Filter",
	steamfilter: "Steam Filter",
	astral: "Astral Ascent",
	lolstats: "LoL Stats",
	animefilter: "Anime Filter",
	notes: "Notes",
	offline: "Offline",
	profile: "Profile",
	login: "Log in",
};

const GAME_BY_SCREEN = Object.fromEntries(GAME_CATALOG.map((g) => [g.screen, g]));

export const pageName = (mode) => GAME_BY_SCREEN[mode]?.name || PAGE_NAMES[mode] || null;
export const pageTitle = (mode) => {
	const name = pageName(mode);
	return name ? `${name} · ${SITE_NAME}` : SITE_NAME;
};
