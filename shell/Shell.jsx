/* The site shell: who this device is, which screen is up, and the way between them.
 *
 * webapp/main.jsx mounts this and nothing else. It draws three screens of its own —
 * the home menu, sign-in (/login) and the offline hub (/offline) — and mounts every
 * other one from the SCREENS table below, Spender included. Until 2026-12-21 it lived
 * inside games/spender/Spender.jsx, where Spender's lobby, board, puzzles and offline
 * games shared one component, and one `screen` variable, with the whole site.
 *
 * THE CONTRACT WITH A SCREEN is `{ myId, authUser, onExit }` (plus `offline`, a saved
 * game's record, for the four games that play offline). The shell owns path segment 1
 * — which screen; a screen owns segment 2 — a room, a tab — through its own
 * shared/router.js subscription. A screen never navigates the site: it calls onExit.
 *
 * Dependencies run one way: shell -> games/features -> shared.
 */
import { useState, useEffect, useRef, lazy, Suspense } from "react";
import { SESSION_EXPIRED, latestSession } from "../shared/lobbyHistory.js";
import { isBackendAwake, whenBackendAwake, markBackendAwake } from "../shared/backend.js";
import { baseCss } from "../shared/theme.js";
import { lobbyCss, createModalCss, rulesModalCss, useOnBackendAwake } from "../shared/lobby.jsx";
import { parsePath, buildPath, pushPath, replacePath, subscribe, navigateTo, cameFromInsideApp, IN_APP } from "../shared/router.js";
import { loadIdentity, readIdentity, writeIdentity, guestAfterLogin, isMember, rememberClaim, claimGuestSeats } from "../shared/identity.js";
import { ScreenBoundary } from "../shared/CrashScreen.jsx";
import SiteHealth, { useUnackedAlerts } from "../shared/SiteHealth.jsx";
import { clearNotesOffline } from "../notes/offlineStore.js";
import { loadOfflineGame } from "../games/spender/offline.js";
import AuthScreen from "./AuthScreen.jsx";
import { pageTitle } from "../shared/pageNames.js";
import HomeScreen, { SITE_NAME, HERO_RULE } from "./HomeScreen.jsx";
import OfflineHub, { useOfflineDownloads, FRESH_OFFLINE_SETUP } from "./OfflineHub.jsx";
import _cssText from "./Shell.css?inline";

const WS_BASE = import.meta.env.VITE_WS_URL || "ws://localhost:8000/ws";
const HTTP_BASE = WS_BASE.replace(/^ws/, "http").replace(/\/ws$/, "");
const css = baseCss + lobbyCss + _cssText + createModalCss + rulesModalCss;

// ─── The screens, code-split ───────────────────────────────────────────────
// Statically importing them put every game into one chunk that every visitor
// downloaded just to see the home menu. Each is a self-contained default export, so
// its chunk is fetched when that screen is opened.
//
// STALE TAB AFTER A DEPLOY — the failure mode code-splitting introduces, and the
// reason for the wrapper below. Chunk filenames carry a content hash, and GitHub
// Pages does not keep the old ones. A tab left open across a deploy still holds the
// PREVIOUS index chunk, so opening a game asks for e.g. SpenderDuel-<oldhash>.js,
// gets a 404, and React surfaces "TypeError: Importing a module script failed".
//
// So: retry once (covers a transient network blip), then reload the page — which
// fetches a fresh index.html with the CURRENT hashes and lands the user where they
// were. The guard is a TIMESTAMP, not a boolean. A boolean has to be cleared somewhere
// for a tab that survives two deploys to heal twice — and clearing it on successful
// load re-arms it immediately after the reload, which loops forever (measured: 284
// navigations). A cooldown needs no reset: a second deploy minutes later is outside the
// window and heals, while a chunk that is genuinely gone reloads once and then reports.
const RELOADED_KEY = "spender_chunk_reloaded_at";
const RELOAD_COOLDOWN_MS = 30_000;
const lazyChunk = (name, load) => lazy(() => load().catch(() => load()).catch((err) => {
	let last = 0;
	try { last = Number(sessionStorage.getItem(RELOADED_KEY)) || 0; } catch { /* private mode */ }
	if (Date.now() - last > RELOAD_COOLDOWN_MS) {
		try { sessionStorage.setItem(RELOADED_KEY, String(Date.now())); } catch {}
		console.warn(`[chunk] ${name} failed to load (stale build?) — reloading once`);
		window.location.reload();
		return new Promise(() => {});   // never settles; the reload takes over
	}
	console.error(`[chunk] ${name} still failing after a reload — surfacing the error`);
	throw err;
}));

// URL mode (a member of shared/router.js MODES) -> the screen behind it. A NEW SCREEN
// IS ONE ROW HERE. `exit` is where its Back goes:
//   home  the menu (the default)
//   read  the menu, or the offline hub when it was opened from there
//   back  wherever it was opened from — the profile, reached by a name in any top bar
// `props` are fixed extras for that mode.
const spender = () => import("../games/spender/Spender.jsx");
const SCREENS = Object.fromEntries(Object.entries({
	spender: { load: spender },
	puzzles: { load: spender, exit: "read", props: { puzzles: true } },
	coc: { load: () => import("../games/castles_of_crimson/CastlesOfCrimson.jsx") },
	werewolf: { load: () => import("../games/wherewolf/WhereWolf.jsx") },
	duel: { load: () => import("../games/spender_duel/SpenderDuel.jsx") },
	dontminion: { load: () => import("../games/dontminion/Dontminion.jsx") },
	dissonance: { load: () => import("../games/dissonance/Dissonance.jsx") },
	ragtag: { load: () => import("../games/rag_tag/RagTag.jsx") },
	orbit: { load: () => import("../games/orbit/Orbit.jsx") },
	blackcastle: { load: () => import("../games/black_castle/BlackCastle.jsx") },
	secretnames: { load: () => import("../games/secretnames/SecretNames.jsx") },
	pinch: { load: () => import("../games/pinch/Pinch.jsx") },
	pipmarket: { load: () => import("../games/pipmarket/PipMarket.jsx") },
	boxpuzzles: { load: () => import("../boxpuzzles/BoxPuzzles.jsx") },
	halcyon: { load: () => import("../halcyon/HalcyonRift.jsx") },
	bossrush: { load: () => import("../bossrush/BossRush.jsx") },
	books: { load: () => import("../books/Books.jsx"), exit: "read" },
	notes: { load: () => import("../notes/Notes.jsx"), exit: "read" },
	bridge: { load: () => import("../bridge/Bridge.jsx"), exit: "read" },
	bggfilter: { load: () => import("../bggfilter/BggFilter.jsx"), exit: "read" },
	steamfilter: { load: () => import("../steamfilter/SteamFilter.jsx"), exit: "read" },
	astral: { load: () => import("../astralguide/AstralGuide.jsx"), exit: "read" },
	animefilter: { load: () => import("../animefilter/AnimeFilter.jsx"), exit: "read" },
	lolstats: { load: () => import("../lolstats/LolStats.jsx"), exit: "read" },
	profile: { load: () => import("../shared/Profile.jsx"), exit: "back" },
}).map(([mode, s]) => [mode, { exit: "home", props: {}, ...s, Component: lazyChunk(mode, s.load) }]));
// Which of them plays a saved offline game, by the record's `game` (a record written
// before that field existed is Spender's).
const offlineScreenOf = (rec) => (rec.game in SCREENS ? rec.game : "spender");

// The boot calls this the moment it reads a deep link, so the chunk downloads alongside
// the fonts and the server probe instead of after the landing mounts. The same import()
// is one module, so lazy() later finds it already loaded (or in flight).
const prefetchScreen = (mode) => {
	SCREENS[mode]?.load().catch(() => {});   // a failure is lazyChunk's to handle at mount
};

const SIGNED_OUT_NOTICE = "You were signed out on this device. Sign in again to pick up where you left off.";

// Shown while a screen's chunk loads. Deliberately an empty full-height panel in the
// site's dark background: each screen injects its OWN stylesheet when it mounts, so
// there is no shared CSS to rely on here, and painting nothing avoids a flash of
// un-themed white and any layout shift when the real screen arrives.
const ChunkLoading = () => (
	<div style={{ minHeight: "100vh", background: "#120c0d" }} />
);

export default function Shell() {
	// ── Persistent identity ────────────────────────────────────────────────
	// There is always one (shared/identity.js): an account, or the guest every
	// visitor is until they sign in. `myId` is the seat id every game plays under.
	const [authUser, setAuthUser] = useState(loadIdentity);
	const myId = authUser.id;
	const [authNotice, setAuthNotice] = useState("");

	// "loading" (the boot), "home", "login", "offline", or a key of SCREENS.
	const [screenName, setScreen] = useState("loading");
	const screenRef = useRef(screenName);
	screenRef.current = screenName;

	// The tab says which page it is. Spender's turn alert flashes this same title.
	useEffect(() => { document.title = pageTitle(screenName); }, [screenName]);

	// The owner's Site health panel: its unread-alert count badges the Home tile, and
	// is re-read each time Home shows so it is never an hour stale.
	const [siteAlerts, refreshSiteAlerts] = useUnackedAlerts(authUser);
	const [siteHealthOpen, setSiteHealthOpen] = useState(false);
	useEffect(() => { if (screenName === "home") refreshSiteAlerts(); }, [screenName, refreshSiteAlerts]);
	// Home shows before the server answers, so on a cold start that first read is
	// refused; read again the moment it is up, or the owner's badge sits at 0.
	useOnBackendAwake(() => { if (screenRef.current === "home") refreshSiteAlerts(); });

	// ── The offline hub ────────────────────────────────────────────────────
	// Held here, not in the hub, because they outlive it: opening a saved game unmounts
	// the hub, and coming back must find the same picks and a download still counting.
	const [offlineSetup, setOfflineSetup] = useState(FRESH_OFFLINE_SETUP);
	const downloads = useOfflineDownloads({ authUser, siteUp: screenName !== "loading" && screenName !== "login" });
	// A saved game in play: its own screen is mounted with this record.
	const [offlinePlay, setOfflinePlayState] = useState(null);
	const offlinePlayRef = useRef(null);
	const setOfflinePlay = (rec) => { offlinePlayRef.current = rec; setOfflinePlayState(rec); };

	// ── URL routing (shared/router.js) ─────────────────────────────────────
	const initialRouteRef = useRef(parsePath());   // parsed once at first render; the boot lands on it
	const applyPopRouteRef = useRef(() => {});     // fresh-closure mirror for the mount-once popstate effect
	useEffect(() => subscribe((route) => {
		// Back/Forward. While still booting, just retarget the landing; otherwise
		// apply the route now.
		if (screenRef.current === "loading") { initialRouteRef.current = route; return; }
		applyPopRouteRef.current(route);
	}), []);

	// nav(): user-initiated navigation — write the URL FIRST, then the screen, so a
	// screen always mounts with its URL already correct (they read it at mount).
	const nav = (name) => {
		pushPath(buildPath(name));
		if (name === "offline") enterOffline(null);
		else setScreen(name);
	};
	const goHome = () => nav("home");

	// The hub, or (from a link, a reload, Forward) the saved game `rid` names. A dead id
	// just leaves you on the hub, with the URL replaced so a reload does not re-try it.
	const enterOffline = (rid) => {
		setScreen("offline");
		setOfflinePlay(null);
		if (!rid) return;
		const stillThere = () => { const r = parsePath(); return r.game === "offline" && r.room === rid; };
		loadOfflineGame(rid).catch(() => null).then((rec) => {
			if (!stillThere()) return;   // gone elsewhere while the save was being read
			if (rec) setOfflinePlay(rec);
			else replacePath(buildPath("offline"));
		});
	};
	const playOffline = (rec) => {
		pushPath(buildPath("offline", rec.id));
		setOfflinePlay(rec);
	};

	// A Read screen opened FROM THE HUB returns to it, not to the menu: offline the hub
	// is the one place to go next. Profile needs none of this — it already returns
	// through history (navigateTo marks the entry as in-app).
	const readFromHubRef = useRef(false);
	const openReadFromHub = (what) => {
		readFromHubRef.current = true;
		if (what === "profile") navigateTo("profile");
		else nav(what);
	};
	const EXITS = {
		home: goHome,
		read: () => {
			if (!readFromHubRef.current) { goHome(); return; }
			readFromHubRef.current = false;
			nav("offline");
		},
		back: () => (cameFromInsideApp() ? window.history.back() : goHome()),
	};

	// enterRoute(): state-only navigation to a parsed route — used by boot and popstate.
	// NEVER pushes (the URL is already what it should be); only an unknown path is
	// normalized (replace, not push).
	const enterRoute = (route) => {
		if (!route?.game) { replacePath(buildPath("home")); setScreen("home"); return; }
		if (route.game === "offline") { enterOffline(route.room); return; }
		setScreen(route.game);
	};

	// applyPopRoute(): Back/Forward while on a real screen. A pop within one mode belongs
	// to that screen's own subscription, except /offline, whose segment 2 (the save id)
	// is the shell's: Back out of a saved game is the hub, Forward into one resumes it.
	applyPopRouteRef.current = (route) => {
		const target = route.game === null ? "home" : route.game;
		if (target !== screenRef.current) {
			setOfflinePlay(null);
			enterRoute(route);
			return;
		}
		if (target === "offline" && (route.room || null) !== (offlinePlayRef.current?.id || null)) enterOffline(route.room);
	};

	// ── Boot: land from LOCAL state, never wait for the server ──────────────
	// The first screen used to be gated on the backend: ping /games (250ms race),
	// show "Waking the server…" and poll until a 200, validate the session, wait for
	// the fonts, then a fixed 350ms — ~23s of progress bar on a cold Render instance
	// and ~1s even when warm, in front of a menu that needs no server at all.
	// Now: the URL decides where the visitor lands — Home, or a deep link — as soon as
	// the fonts are in, and as WHOEVER THIS DEVICE ALREADY IS: an account, or a guest.
	// Nobody is stopped at a sign-in screen first; that is a page a guest opens, from
	// "Log in" beside their name. Everything that needs the server asks
	// shared/backend.js, whose /health probe webapp/main.jsx started at load.
	useEffect(() => {
		if (screenName !== "loading") return;
		let cancelled = false;
		// Wait for the web fonts (Cinzel/Crimson) to actually finish loading before
		// revealing a real screen, so the first paint already uses them — otherwise the
		// page paints in the fallback serif then "snaps" wider when the fonts swap in.
		// document.fonts.load() is what TRIGGERS + awaits the load (document.fonts.ready
		// alone resolves early, since the blank loading screen has no text to pull the
		// fonts). Capped at 1.5s so a slow/failed font load never blocks the app; on
		// reload the fonts are cached, so this resolves ~instantly.
		const waitFonts = async () => {
			try {
				if (!document.fonts?.load) return;
				await Promise.race([
					Promise.all([
						document.fonts.load('700 1rem Cinzel'),
						document.fonts.load('600 1rem Cinzel'),
						document.fonts.load('400 1rem Cinzel'),
						document.fonts.load('400 1rem "Crimson Pro"'),
						// the ITALIC face is a separate file and a separate
						// display:optional decision — leaving it out of the gate
						// (and out of index.html's preloads) is what made every
						// italic on the site render in the heavier Georgia
						// fallback until a reload warmed the cache
						document.fonts.load('italic 400 1rem "Crimson Pro"'),
					]),
					new Promise(r => setTimeout(r, 1500)),
				]);
			} catch {}
		};
		const route = initialRouteRef.current;
		// A deep link's screen is a lazy chunk: start fetching it NOW, alongside the
		// fonts and the probe, rather than after the landing mounts its <Suspense>.
		prefetchScreen(route.game);
		// OFFLINE route: identity is local (a guest, or a cached login) and needs no
		// network, so it never checks the session either.
		if (route.game !== "offline") checkStoredSession(authUser);
		(async () => {
			await waitFonts();
			// Read the route AFTER the fonts: a session the check has already found
			// dead has retargeted the landing to sign-in in the meantime.
			if (!cancelled) enterRoute(initialRouteRef.current);
		})();
		return () => { cancelled = true; };
	}, [screenName]); // eslint-disable-line react-hooks/exhaustive-deps

	// Validate a stored login in the BACKGROUND. The token can be silently dead
	// (unused for 90 days, or logged out — each device has its own session, see
	// core.auth), which downgrades every authenticated request to anonymous while the
	// UI still shows you logged in. Same rules as when this gated the boot:
	//  - ok:true refreshes the cached identity (name / is_admin);
	//  - a definite ok:false ends the stale login and sends the player to sign-in
	//    (through the SESSION_EXPIRED path every lobby already uses, which returns
	//    them to this route once they sign in and says why on the sign-in screen);
	//  - a transport error, a 5xx or a non-JSON body NEVER signs anyone out: it waits
	//    for the server to answer and asks again, a few times, then lets it be.
	// It runs alongside the /health probe rather than after it; a cold start holds
	// this request open just the same, and a success here marks the server awake.
	const checkStoredSession = (user) => {
		if (!isMember(user)) return;
		(async () => {
			for (let attempt = 0; attempt < 4; attempt++) {
				let data = null;
				try {
					const res = await fetch(`${HTTP_BASE}/auth/session`,
						{ headers: { Authorization: `Bearer ${user.session_token}` } });
					if (res.ok || (res.status >= 400 && res.status < 500)) data = await res.json();
				} catch { data = null; }
				const current = readIdentity();
				// Signed out, or signed in as someone else, while this was in flight.
				if (!current || current.id !== user.id || current.session_token !== user.session_token) return;
				if (data?.ok && data.user) {
					markBackendAwake();
					setAuthUser(writeIdentity({ ...current, name: data.user.name, is_admin: !!data.user.is_admin }));
					return;
				}
				if (data && data.ok === false) {
					markBackendAwake();
					window.dispatchEvent(new CustomEvent(SESSION_EXPIRED,
						{ detail: { ...user, notice: SIGNED_OUT_NOTICE } }));
					return;
				}
				// No answer: wait for the server (or a short pause if it is up), then retry.
				if (!isBackendAwake()) await whenBackendAwake();
				else await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
			}
		})();
	};

	// ── Auth actions ───────────────────────────────────────────────────────
	// The FORM lives in AuthScreen.jsx, at /login; the shell keeps identity
	// (shared/identity.js). Signing in only changes WHO: the effect below is what
	// leaves the screen, so every way of becoming an account while on it — the form,
	// Forward into /login when already signed in, a typed /login — exits the same way.
	// A guest's games come along (shared/identity.js). Waited for, briefly, because the
	// lobby this returns to lists games by the new id the moment it opens.
	const handleAuthenticated = async (user) => {
		rememberClaim(authUser);
		await Promise.race([claimGuestSeats(HTTP_BASE, user), new Promise((r) => setTimeout(r, 8000))]);
		setAuthUser(writeIdentity(user));
	};
	useEffect(() => { if (isMember(authUser)) whenBackendAwake().then(() => claimGuestSeats(HTTP_BASE, authUser)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

	// Back to wherever "Log in" was pressed; opened cold (a typed URL), to Home.
	const leaveLogin = () => {
		if (cameFromInsideApp()) { window.history.back(); return; }
		replacePath(buildPath("home"));
		setScreen("home");
	};
	useEffect(() => {
		if (screenName === "login" && !authUser.guest) leaveLogin();
		// The notice explains one arrival at sign-in; it does not outlive the visit.
		if (screenName !== "login") setAuthNotice("");
	}, [screenName, authUser]); // eslint-disable-line react-hooks/exhaustive-deps

	// Only Home offers it, so there is nowhere to go: the menu redraws for the guest
	// this device now is, with Log in where Logout was.
	const handleLogout = () => {
		// End this device's session on the server too (sessions last 90 days from last
		// use, so forgetting the token locally is not a logout). Best effort: the local
		// sign-out below happens regardless, even offline.
		if (isMember(authUser)) {
			fetch(`${HTTP_BASE}/auth/logout`, { method: "POST", headers: { Authorization: `Bearer ${authUser.session_token}` }, keepalive: true })
				.catch(() => {});
		}
		// The PRIVATE copies kept for reading offline leave with the login that made them
		// (a shared device must not keep someone's notebook). Only on a real sign-out: an
		// expired session is the same person, who will sign straight back in.
		clearNotesOffline().catch(() => {});
		try {
			for (const k of Object.keys(localStorage)) if (k.startsWith("profile.history.")) localStorage.removeItem(k);
			localStorage.removeItem("spender_roomId");
		} catch {}
		setAuthUser(guestAfterLogin());
	};

	// Lobby refreshes can discover a session that expired while this tab was
	// open. The player becomes a guest and is taken to sign-in, which says why;
	// the cached lists stay, and signing in returns to the lobby they were in.
	useEffect(() => {
		const syncLogin = () => {
			if (!isMember(authUser)) return;
			try {
				const latest = latestSession(authUser);
				if (latest.session_token !== authUser.session_token) setAuthUser(latest);
			} catch {}
		};
		const expired = ({ detail }) => {
			if (!isMember(authUser) || detail.id !== authUser.id) return;
			try { if (latestSession(authUser).session_token !== detail.session_token) { syncLogin(); return; } } catch { return; }
			try { localStorage.removeItem("spender_roomId"); } catch {}
			setAuthUser(guestAfterLogin());
			setAuthNotice(detail.notice || "Your session expired. Sign in again to load your game history.");
			// To sign-in, as an entry Back (and signing in) returns from. Written here
			// rather than through navigateTo: its popstate is a DISCRETE event, so React
			// would render the new screen before the new identity, and for that one
			// frame sign-in would be showing an account — which is what leaves it.
			pushPath(buildPath("login"), IN_APP);
			if (screenRef.current === "loading") initialRouteRef.current = parsePath();   // the boot lands there
			else setScreen("login");
		};
		const storage = (event) => { if (event.key === "spender_user") syncLogin(); };
		window.addEventListener(SESSION_EXPIRED, expired);
		window.addEventListener("storage", storage);
		return () => {
			window.removeEventListener(SESSION_EXPIRED, expired);
			window.removeEventListener("storage", storage);
		};
	}, [authUser]);

	// ── Screens ────────────────────────────────────────────────────────────

	// Boot: a blank frame while the fonts land (≤1.5s, ~0 when cached) — then a real
	// screen from local state.
	if (screenName === "loading") return <style>{css}</style>;

	if (screenName === "login") return (
		// heroRule is the home menu's ornament, handed over rather than re-drawn:
		// this screen and the menu behind it are one title plate.
		<AuthScreen siteName={SITE_NAME} httpBase={HTTP_BASE} css={css} guestName={authUser.name}
			heroRule={HERO_RULE} notice={authNotice}
			onAuthenticated={handleAuthenticated} onBack={leaveLogin} />
	);

	// One mounted screen. The boundary draws the shared crash screen in its place and
	// leaves the shell, and the way home, intact; its key keeps React from reusing one
	// screen's boundary (and its error) for the next.
	const mount = (mode, key, extra, onExit) => {
		const { Component, props } = SCREENS[mode];
		return (
			<ScreenBoundary key={key} onHome={extra?.offline ? onExit : goHome}><Suspense fallback={<ChunkLoading />}>
				<Component myId={myId} authUser={authUser} onExit={onExit} {...props} {...extra} />
			</Suspense></ScreenBoundary>
		);
	};

	if (screenName === "offline") return offlinePlay
		? mount(offlineScreenOf(offlinePlay), `offline-${offlinePlay.id}`, { offline: offlinePlay }, () => nav("offline"))
		: <OfflineHub css={css} myId={myId} authUser={authUser} downloads={downloads}
			setup={offlineSetup} onSetup={setOfflineSetup}
			onPlay={playOffline} onRead={openReadFromHub} onExit={goHome} />;

	if (SCREENS[screenName]) return mount(screenName, screenName, null, EXITS[SCREENS[screenName].exit]);

	return (
		<HomeScreen authUser={authUser} css={css}
			onOpen={nav}
			onProfile={() => navigateTo("profile")}
			onLogin={() => navigateTo("login")}
			onSiteHealth={() => setSiteHealthOpen(true)} siteAlerts={siteAlerts}
			siteHealth={siteHealthOpen && (
				<SiteHealth authUser={authUser} onClose={() => setSiteHealthOpen(false)} onChanged={refreshSiteAlerts} />
			)}
			onLogout={handleLogout} />
	);
}
