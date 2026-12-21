/* The offline hub (/offline): play vs AI, read, and keep things on this device, with no
 * connection at all. The one screen built to need no server — it never even checks the
 * stored session.
 *
 * It STARTS a saved game and hands the record back (`onPlay`); the shell mounts that
 * game's own screen with it. The drivers are imported eagerly, and so is the paper
 * scorecard: a lazy chunk is only cached once it has been fetched, so on the one page
 * meant for a table with no signal it would be missing exactly when it is wanted.
 */
import { useState, useEffect, useRef } from "react";
import { LobbyHeader, LobbyUser, CmRow, CmSeg, timeAgo } from "../shared/lobby.jsx";
import { isMember } from "../shared/identity.js";
import { SPENDER_AI_PERSONAS, SPENDER_AI_TIERS } from "../shared/botTiers.js";
import { downloadPack, packReady, refreshOfflinePacks } from "../shared/offlinePacks.js";
import { createOfflineGame, deleteOfflineGame, listOfflineGames } from "../games/spender/offline.js";
import { createOfflineCocGame, COC_BOARD_NAMES } from "../games/castles_of_crimson/offline.js";
import { createOfflineDuelGame } from "../games/spender_duel/offline.js";
import { createOfflineDissonanceGame } from "../games/dissonance/offline.js";
import DissonanceScorecard from "../games/dissonance/scorecard.jsx";

const WS_BASE = import.meta.env.VITE_WS_URL || "ws://localhost:8000/ws";
const HTTP_BASE = WS_BASE.replace(/^ws/, "http").replace(/\/ws$/, "");

const aiPersona = (v) => SPENDER_AI_PERSONAS[v] || `AI ${v}`;
const aiTierLabel = (v) => (SPENDER_AI_TIERS[v] || "").replace(/^./, (c) => c.toUpperCase());

// ─── The offline hub's Read section ────────────────────────────────────────
// Whether each screen has something to show with no connection. The keys are the
// ones those screens write (Books.jsx / Notes.jsx / Profile.jsx), read here rather
// than imported so the menu does not pull their lazy chunks in.
const lsHas = (key) => { try { return localStorage.getItem(key) != null; } catch { return false; } };
function offlineReadRows(authUser, readingPack) {
	const member = isMember(authUser);
	const online = typeof navigator === "undefined" || navigator.onLine !== false;
	const saved = (has, none) => (has ? "a copy is on this device" : online ? none : "no copy on this device yet");
	const packed = (id, label, verb) => ({
		id, label, verb, enabled: readingPack || online,
		state: readingPack ? "on this device" : online ? "online — use Downloads to keep it" : "not downloaded",
	});
	return [
		packed("puzzles", "Spender Puzzles", "Play"),
		packed("bridge", "Bridge", "Read"),
		packed("bggfilter", "BGG Filter", "Browse"),
		packed("steamfilter", "Steam Filter", "Browse"),
		packed("astral", "Astral Ascent Guide", "Browse"),
		packed("lolstats", "LoL Stats", "Browse"),
		packed("animefilter", "Anime Filter", "Browse"),
		{ id: "books", label: "Books", verb: "Read", enabled: online || lsHas("books.offline.v1"),
			state: saved(lsHas("books.offline.v1"), "open it once online to keep a copy") },
		member
			? { id: "notes", label: "Notes", verb: "Read", enabled: online || lsHas(`notes.tree.${authUser.id}`),
				state: saved(lsHas(`notes.tree.${authUser.id}`), "open it once online to keep a copy") }
			: { id: "notes", label: "Notes", verb: "Read", enabled: false, state: "sign in (online) to use Notes" },
		member
			? { id: "profile", label: "Your profile", verb: "View", enabled: online || lsHas(`profile.history.${authUser.id}`),
				state: saved(lsHas(`profile.history.${authUser.id}`), "open it once online to keep a copy") }
			: { id: "profile", label: "Your profile", verb: "View", enabled: false, state: "profiles are for registered players" },
	];
}

// ─── What the offline hub can download ─────────────────────────────────────
// Everything else on the page is cached opportunistically by sw.js, but these are
// only ever fetched lazily — a cold install has no engine and no screen for them.
// Each pack is downloaded, recorded and kept across deploys by shared/offlinePacks.js:
//   urls   — static files (paths under BASE_URL), fetched with cache:"reload"
//   chunks — the screen's own code, loaded through the service worker so it is kept
//   warm   — backend data the screen reads from browser storage (the SW cannot keep it)
// PER PACK: nobody pays for engines they don't play (CoC's model bins are ~4x the
// other games combined). Each carries the fonts too (tiny, and any single download
// must make its screens FULLY offline). Sizes are the real gzip'd transfer, rounded up.
const OFFLINE_FONT_URLS = ["fonts/cinzel.latin.woff2", "fonts/crimsonpro.latin.woff2", "fonts/crimsonpro-italic.latin.woff2"];
const OFFLINE_PACKS = {
	spender: {
		label: "Spender", size: "~1 MB",
		urls: ["wasm/spender-worker.js", "wasm/spender_core.js", "wasm/spender_core_bg.wasm", ...OFFLINE_FONT_URLS],
		chunks: [() => import("../games/spender/Spender.jsx")],
	},
	coc: {
		label: "Castles of Crimson", size: "~5 MB",
		urls: ["wasm/coc-worker.js", "wasm/coc_core.js", "wasm/coc_core_bg.wasm",
			"wasm/coc_pv_model.bin", "wasm/coc_pv_model_hard.bin", ...OFFLINE_FONT_URLS],
		chunks: [() => import("../games/castles_of_crimson/CastlesOfCrimson.jsx")],
		warm: () => fetch(`${HTTP_BASE}/coc/boards`).then((r) => r.json())
			.then((data) => { try { localStorage.setItem("coc_boards_v1", JSON.stringify(data)); } catch {} }),
	},
	dissonance: {
		label: "Dissonance", size: "~350 KB",
		// The SMALLEST of the four, and the only one whose wasm is both the
		// AI and the referee: `classic.rs` runs the room offline, so there is
		// no engine to download beside the search.
		urls: ["wasm/dissonance-worker.js", "wasm/dissonance.js", "wasm/dissonance_bg.wasm", ...OFFLINE_FONT_URLS],
		chunks: [() => import("../games/dissonance/Dissonance.jsx")],
		warm: () => fetch(`${HTTP_BASE}/dissonance/catalog`).then((r) => r.json())
			.then((d) => { try { localStorage.setItem("dis_catalog", JSON.stringify(d)); } catch {} }),
	},
	duel: {
		label: "Spender Duel", size: "~1 MB",
		urls: ["wasm/duel-worker.js", "wasm/duel_core.js", "wasm/duel_core_bg.wasm", ...OFFLINE_FONT_URLS],
		chunks: [() => import("../games/spender_duel/SpenderDuel.jsx")],
		// Same key + shape SpenderDuel.jsx's own catalog cache uses (the full /catalog body).
		warm: () => fetch(`${HTTP_BASE}/duel/catalog`).then((r) => r.json())
			.then((d) => { try { if (d.ok) localStorage.setItem("duel_catalog", JSON.stringify(d)); } catch {} }),
	},
	// THE READING PACK — the hub's Read section. Puzzles and the BGG data are static
	// files; Books, Notes and your profile are backend data, so each screen keeps its
	// own copy whenever it is used online, and `warm` takes one now so a fresh
	// download is complete without visiting each screen first.
	reading: {
		label: "Puzzles, Bridge, BGG & Steam Filters, Astral Ascent Guide, LoL Stats, Anime Filter, Books, Notes & profile", size: "~3.2 MB",
		urls: ["data/puzzles.json", "data/bgg-filter.json", "data/bgg-prices.json", "data/steam-filter.json", "data/steam-prices.json", "data/astral-guide.json",
			"data/lol-worlds.json", "data/lol-champs-index.json", "data/anime-filter.json", ...OFFLINE_FONT_URLS],
		chunks: [
			() => import("../games/spender/Spender.jsx"),   // Puzzles
			() => import("../books/Books.jsx"), () => import("../notes/Notes.jsx"),
			() => import("../bridge/Bridge.jsx"),
			() => import("../shared/Profile.jsx"), () => import("../bggfilter/BggFilter.jsx"),
			() => import("../steamfilter/SteamFilter.jsx"), () => import("../astralguide/AstralGuide.jsx"),
			() => import("../lolstats/LolStats.jsx"), () => import("../animefilter/AnimeFilter.jsx"),
		],
		warm: async ({ authUser }) => {
			const [books, notes, profile] = await Promise.all([
				import("../books/Books.jsx"), import("../notes/Notes.jsx"), import("../shared/Profile.jsx")]);
			// The refreshed data files live in the data store, and fetchData writes the
			// store's copy over the bundled one the service worker just precached (see
			// shared/dataUrl.js) — so this pack holds the fresh data, not the build's.
			// LoL Stats' year files are named by its index, so a new year joins the pack
			// without a code change.
			const { fetchData } = await import("../shared/dataUrl.js");
			const storeFiles = ["bgg-filter.json", "bgg-prices.json", "steam-filter.json", "steam-prices.json",
				"lol-worlds.json", "anime-filter.json"].map((f) => fetchData(f));
			const lolYears = fetchData("lol-champs-index.json")
				.then((ix) => Promise.all(ix.years.map((y) => fetchData(`lol-champs-${y.year}.json`))));
			await Promise.allSettled([books.saveOfflineCopy?.(authUser), notes.saveOfflineCopy?.(authUser),
				profile.saveOfflineCopy?.(authUser), lolYears, ...storeFiles]);
		},
	},
};

/* The hub's downloads. A hook, called by the SHELL, because both halves outlive the hub:
 * a download keeps counting while a game is open, and the refresh below runs on any page.
 * `state[pack]` is null | {done, total} | "ok" | "err" — "ok" from the start for a pack
 * already downloaded for THIS build. */
export function useOfflineDownloads({ authUser, siteUp }) {
	const [state, setState] = useState(() => Object.fromEntries(
		Object.keys(OFFLINE_PACKS).filter(packReady).map((k) => [k, "ok"])));
	// KEEP THE DOWNLOADS ACROSS DEPLOYS. Every deploy's service worker deletes the last
	// build's cache, downloads included; once per page load, a few seconds after the site
	// is up online, re-fetch whatever this device downloaded under an older build.
	const refreshedRef = useRef(false);
	useEffect(() => {
		if (refreshedRef.current || !siteUp) return undefined;
		const t = setTimeout(() => {
			refreshedRef.current = true;
			refreshOfflinePacks(OFFLINE_PACKS, { authUser }).catch(() => {});
		}, 4000);
		return () => clearTimeout(t);
	}, [siteUp, authUser]);
	const start = (key) => {
		const spec = OFFLINE_PACKS[key];
		if (!spec) return;
		const set = (v) => setState((st) => ({ ...st, [key]: v }));
		set({ done: 0, total: (spec.urls || []).length || 1 });
		downloadPack({ ...spec, key }, { onProgress: set, ctx: { authUser } })
			.then(() => set("ok"), () => set("err"));
	};
	return { state, start };
}

/* What New Game is set to. Only the client-WASM tiers exist offline. */
export const FRESH_OFFLINE_SETUP = {
	game: "spender",
	variant: "N", winPoints: 15,
	cocTier: "expert", cocMyBoard: "1", cocOppBoard: "1",
	duelTier: "expert",
};

const CREATE = {
	spender: (s) => createOfflineGame({ aiVariant: s.variant, winPoints: s.winPoints }),
	coc: (s) => createOfflineCocGame({ myBoard: s.cocMyBoard, oppBoard: s.cocOppBoard, tier: s.cocTier }),
	duel: (s) => createOfflineDuelGame({ tier: s.duelTier }),
	dissonance: (s, myId) => createOfflineDissonanceGame({ tier: "hard", myId }),
};

export default function OfflineHub({ css, myId, authUser, downloads, setup, onSetup, onPlay, onRead, onExit }) {
	const { game } = setup;
	const pick = (key) => (value) => onSetup((s) => ({ ...s, [key]: value }));
	const [games, setGames] = useState(null);     // the saved games; null = loading
	const [cardOpen, setCardOpen] = useState(false);
	const [toast, setToast] = useState("");
	useEffect(() => {
		if (!toast) return undefined;
		const t = setTimeout(() => setToast(""), 2500);
		return () => clearTimeout(t);
	}, [toast]);

	const list = () => listOfflineGames().then(setGames);
	useEffect(() => { list(); }, []);
	const start = async () => {
		try { onPlay(await CREATE[game](setup, myId)); }
		catch (e) { setToast(String(e?.message || "Couldn't start an offline game")); }
	};
	const remove = async (id) => { await deleteOfflineGame(id); list(); };

	return (
		<>
			<style>{css}</style>
			<div className="app" style={{ "--lby-accent": "#7fb069" }}>
				<LobbyHeader
					onBack={onExit}
					title="Offline"
					user={<LobbyUser user={authUser} profile={false} />}
				/>
				<div className="offline-hub">
					<div className="offline-panel">
						<h3 className="offline-h">Play vs AI</h3>
						<CmRow label="Game">
							{/* WRAP: four games no longer fit one phone row, and the base
							    control clips rather than scrolls -- see cm-seg-wrap. */}
							<CmSeg wrap value={game} onChange={pick("game")} options={[
								{ value: "spender", label: "Spender" },
								{ value: "coc", label: "Castles of Crimson" },
								{ value: "duel", label: "Spender Duel" },
								{ value: "dissonance", label: "Dissonance" },
							]} />
						</CmRow>
						{game === "duel" && (
							<CmRow label="Difficulty">
								<CmSeg value={setup.duelTier} onChange={pick("duelTier")} options={[
									{ value: "hard", label: "Hard" }, { value: "expert", label: "Expert" },
								]} />
								<span className="cm-hint">The client-WASM tiers — the same nets that play online.</span>
							</CmRow>
						)}
						{game === "spender" && (<>
							<CmRow label="Opponent">
								<div className="cm-pills">
									{["S", "N"].map(v => (
										<button key={v} type="button" className={`cm-pill${setup.variant === v ? " sel" : ""}`}
											onClick={() => pick("variant")(v)}>
											<span className="cm-pill-name">{aiPersona(v)}</span>
											<span className="cm-pill-sub">{aiTierLabel(v)}</span>
										</button>
									))}
								</div>
								<span className="cm-hint">These are the strongest opponents — the same AI that runs in your browser online.</span>
							</CmRow>
							<CmRow label="Length">
								<CmSeg value={setup.winPoints} onChange={pick("winPoints")} options={[
									{ value: 15, label: "Classic 15" }, { value: 21, label: "Long 21" },
								]} />
							</CmRow>
						</>)}
						{game === "coc" && (<>
							<CmRow label="Difficulty">
								<CmSeg value={setup.cocTier} onChange={pick("cocTier")} options={[
									{ value: "hard", label: "Hard" }, { value: "expert", label: "Expert" },
								]} />
								<span className="cm-hint">The client-WASM tiers — the same nets that play online.</span>
							</CmRow>
							<CmRow label="Your Board">
								<select className="input offline-select" value={setup.cocMyBoard}
									onChange={(e) => pick("cocMyBoard")(e.target.value)}>
									{Object.entries(COC_BOARD_NAMES).map(([id, nm]) =>
										<option key={id} value={id}>{id} — {nm}</option>)}
								</select>
							</CmRow>
							<CmRow label="Bot's Board">
								<select className="input offline-select" value={setup.cocOppBoard}
									onChange={(e) => pick("cocOppBoard")(e.target.value)}>
									{Object.entries(COC_BOARD_NAMES).map(([id, nm]) =>
										<option key={id} value={id}>{id} — {nm}</option>)}
								</select>
							</CmRow>
						</>)}
						{game === "dissonance" && (
							<CmRow label="Difficulty">
								<span className="cm-hint">
									Hard — the exact solver, in this browser. Classic rounds to 200.
								</span>
							</CmRow>
						)}
						{/* duel: the Difficulty row above is its whole config (always 2p, one board) */}
						<button type="button" className="cm-create" style={{ marginTop: 10 }}
							onClick={start}>
							Start Game
						</button>
					</div>

					<div className="offline-panel">
						<h3 className="offline-h">Saved games</h3>
						{games == null && <div className="offline-empty">Loading…</div>}
						{games != null && games.length === 0 &&
							<div className="offline-empty">No local games yet — start one above.</div>}
						{(games || []).map(g => (
							<div key={g.id} className="offline-save-row">
								<div className="offline-save-info">
									{g.game === "coc"
										? <><b>Castles</b> · {g.tier === "hard" ? "Hard" : "Expert"}</>
										: g.game === "duel"
											? <><b>Duel</b> · {g.tier === "hard" ? "Hard" : "Expert"}</>
											: g.game === "dissonance"
											? <><b>Dissonance</b> · Hard</>
											: <><b>Spender · {aiPersona(g.aiVariant)}</b> · {g.winPoints === 21 ? "Long 21" : "Classic 15"}</>}
									{" · "}{g.status === "over" ? "finished" : "in progress"}
									<span className="offline-save-time"> · {timeAgo(Math.floor((g.updated || 0) / 1000))}</span>
								</div>
								<div className="offline-save-btns">
									<button className="btn btn-gold btn-sm"
										onClick={() => onPlay(g)}>
										{g.status === "over" ? "View" : "Continue"}
									</button>
									<button className="btn btn-ghost btn-sm" onClick={() => remove(g.id)}>✕</button>
								</div>
							</div>
						))}
					</div>

					{/* READ — the site's other screens, read-only offline. Each works from a copy
					    this device keeps: Puzzles and BGG Filter from the Reading download,
					    Books, Notes and your profile from the last time they were open online
					    (the Reading download takes one too). Nothing here edits: a screen showing
					    a saved copy turns its editing off. Verbs differ from the scorecard's
					    "Open" on purpose — the render gate finds that button by name. */}
					<div className="offline-panel offline-read">
						<h3 className="offline-h">Read</h3>
						{offlineReadRows(authUser, packReady("reading")).map((row) => (
							<div key={row.id} className="offline-save-row" data-read={row.id}>
								<div className="offline-save-info"><b>{row.label}</b> · <span className="offline-read-state">{row.state}</span></div>
								<div className="offline-save-btns">
									<button className="btn btn-outline btn-sm" disabled={!row.enabled}
										onClick={() => onRead(row.id)}>{row.verb}</button>
								</div>
							</div>
						))}
					</div>

					<div className="offline-panel">
						<h3 className="offline-h">Downloads</h3>
						<p className="offline-note">
							Keep a game's AI, or the Read section, on this device so it works with no
							connection — even in airplane mode. Downloads stay up to date on their own
							whenever the site is opened online. Install the site to your home screen
							first for the best experience.
						</p>
						{Object.entries(OFFLINE_PACKS).map(([key, spec]) => {
							const st = downloads.state[key];
							return (
								<div key={key} className="offline-save-row">
									<div className="offline-save-info"><b>{spec.label}</b> · {spec.size}</div>
									<div className="offline-save-btns">
										{st === "ok" && <span className="offline-note ok">✓ Ready offline</span>}
										{st && typeof st === "object" &&
											<span className="offline-note">Downloading… {st.done}/{st.total}</span>}
										{st === "err" &&
											<span className="offline-note err">Unavailable here — open the live site once, then retry. </span>}
										{(st == null || st === "err") &&
											<button className="btn btn-outline btn-sm" onClick={() => downloads.start(key)}>Download</button>}
									</div>
								</div>
							);
						})}
					</div>

					{/* KEEPING SCORE AT A REAL TABLE — the one thing here that needs no
					    engine at all. The card is localStorage plus `pricing.js`, the
					    same mirror of `engine._terms_for` the board prices with, so it
					    works with no connection and no download. It sits in the hub
					    because the hub is the only screen you can REACH with no
					    connection: the Dissonance lobby is behind the backend. */}
					<div className="offline-panel">
						<h3 className="offline-h">Playing with real cards?</h3>
						<p className="offline-note">
							Keep a Dissonance scorecard here — it works with no connection and
							nothing to download, and it scores each round the way the game does.
						</p>
						<div className="offline-save-row">
							<div className="offline-save-info"><b>Paper scorecard</b> · classic</div>
							<div className="offline-save-btns">
								<button className="btn btn-outline btn-sm"
									onClick={() => setCardOpen(true)}>Open</button>
							</div>
						</div>
					</div>
				</div>
				{cardOpen && <DissonanceScorecard onClose={() => setCardOpen(false)} />}
				{toast && <div className="toast">{toast}</div>}
			</div>
		</>
	);
}
