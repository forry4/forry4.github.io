# Forrest Games — Claude Context

A board-game website: twelve multiplayer table games, two catalog games outside `games/` (Halcyon
Rift, Boss Rush) and a set of reading and tool pages, sharing one backend, auth layer and frontend shell. Real-time play over WebSockets, server-authoritative game state,
and per-game AI opponents that range from simple heuristics to client-side neural nets
compiled to WASM.

**This file is the cross-cutting operating manual** — what applies no matter which part you touch.
Per-area detail lives in a `CLAUDE.md` next to the code, loaded when you read files there.
**`CLAUDE.md` is the only name that holds content.** `AGENTS.md` at the root just points here: it was
a second full copy until 2026-12-21, and by then it described seven games and a database driver
that had been replaced. `core/tests/test_one_manual.py` holds both halves.


| File | Covers |
|---|---|
| [`games/spender/CLAUDE.md`](games/spender/CLAUDE.md) | Spender engine/backend, the AI variant zoo, Puzzle mode, and `Spender.jsx` |
| [`shell/CLAUDE.md`](shell/CLAUDE.md) | The site shell — boot, routing, the menu, sign-in, the offline hub, and **what adding a screen takes** |
| [`games/castles_of_crimson/CLAUDE.md`](games/castles_of_crimson/CLAUDE.md) | CoC engine contract, AI tiers, frontend layout maths |
| [`games/wherewolf/CLAUDE.md`](games/wherewolf/CLAUDE.md) | WW roles, redaction matrix, night conductor |
| [`games/spender_duel/CLAUDE.md`](games/spender_duel/CLAUDE.md) | Duel engine, hidden info, and the current coherent/minimax search |
| [`games/dontminion/CLAUDE.md`](games/dontminion/CLAUDE.md) | Dontminion (Dominion) frame-stack engine, the frozen effects API, multi-bot server, decision-prompt frontend |
| [`games/dissonance/CLAUDE.md`](games/dissonance/CLAUDE.md) | Dissonance — parity trick-taking rules, the Rust reference + parity gate, auction/scoring calibration, the five modes (classic / skat / minor / dummy / quartet), and the browser-served Hard tier |
| [`games/rag_tag/CLAUDE.md`](games/rag_tag/CLAUDE.md) | Rag Tag (Tag Team) — the simultaneous turn resolution, the generated fighter data and where it came from, the two-pass declaration |
| [`games/orbit/CLAUDE.md`](games/orbit/CLAUDE.md) | Orbit — engine, the value-only league and its search |
| [`games/black_castle/CLAUDE.md`](games/black_castle/CLAUDE.md) | Black Castle — engine, the BGA-derived card catalogue, `BoardView.jsx` |
| [`games/secretnames/CLAUDE.md`](games/secretnames/CLAUDE.md) | SecretNames (Codenames: Duet) — **the key-card inversion**, the two-sided key composition, the public/private split, and why it has no bot |
| [`games/pinch/CLAUDE.md`](games/pinch/CLAUDE.md) | Pinch (YINSH) — node ids, durable row/ring-removal sub-decisions, the persist boundary |
| [`games/pipmarket/CLAUDE.md`](games/pipmarket/CLAUDE.md) | Pip Market — the original 2–4 player dice auction: stable die ids, the floating 6×6 board, the seed-derived rerolls, the dice-flight animation |
| [`shared/CLAUDE.md`](shared/CLAUDE.md) | Shared frontend kits + URL routing |
| [`books/CLAUDE.md`](books/CLAUDE.md) | The Books feature |
| [`notes/CLAUDE.md`](notes/CLAUDE.md) | Notes — a private notebook per signed-in account (folders, rich-text notes, screenshots); every row scoped to its owner, metered by quota |
| [`boxpuzzles/CLAUDE.md`](boxpuzzles/CLAUDE.md) | Box Puzzles — Mora Jai-style solo boxes; the rules held to the reference simulator's WASM, the per-box leaderboard whose minimum is server-only |
| [`bossrush/CLAUDE.md`](bossrush/CLAUDE.md) | Boss Rush — the three-boss speedrun on a deterministic browser sim; **co-op** (two browsers in LOCKSTEP, so `sim.js` must be bit-identical in every engine: no `Math.sin`/`atan2`/`hypot`), its room socket, the solo and co-op boards and films |
| [`halcyon/CLAUDE.md`](halcyon/CLAUDE.md) | Halcyon Rift (in design) — a real-time ARPG built in the browser; a catalog game whose code lives OUTSIDE `games/` on purpose (public tile since 2026-11-18, `/halcyon`); the item store (one transaction per operation, drops minted once by a UNIQUE index, idempotent run events), the dungeon generator, the HTTP routes and a playable colored-shapes greybox (deterministic browser sim + a device-kept event queue; a walkable town; one screen that never scrolls). Design: `docs/halcyon-rift-*.md` |
| [`bridge/CLAUDE.md`](bridge/CLAUDE.md) | Bridge — three frontend-only study pages: suit combinations (an exact solver in a worker), signaling, squeezes |
| [`bggfilter/CLAUDE.md`](bggfilter/CLAUDE.md) | BGG Filter — the BoardGameGeek harvest + the frontend-only filter page, and its weekly US prices (BoardGamePrices.com, by BGG id) |
| [`steamfilter/CLAUDE.md`](steamfilter/CLAUDE.md) | Steam Filter — the Steam store harvest (English reviews, 90%+ positive) + its filter page, the daily US Steam/eShop prices + sales, and per-account saved / not-interested games |
| [`astralguide/CLAUDE.md`](astralguide/CLAUDE.md) | Astral Ascent Guide — the wiki harvest, the derived-vs-editorial split, the heuristic synergy index, `/astral/<tab>#<entry>` routing |
| [`animefilter/CLAUDE.md`](animefilter/CLAUDE.md) | Anime Filter — the top 1000 anime across MAL, AniList and Kitsu, seasons averaged; harvested on a runner (the container can't reach the sites), the z-score combine, English dubs from MAL-Dubs |
| [`lolstats/CLAUDE.md`](lolstats/CLAUDE.md) | LoL Stats — Worlds seed records (Leaguepedia) and champion stats (Oracle's Elixir), which games count, and the Worlds-qualifier trap in Oracle's Elixir |
| [`docs/deploy-reliability-log.md`](docs/deploy-reliability-log.md) | **Dated postmortems for RED RUNS** — the deploy gates, the scheduled jobs and the harness itself. Measurements behind the rules below (the CI-vs-dev font spread, the screens gate's failure census, the keepalive watchdog). |
| [`docs/ai-research-log.md`](docs/ai-research-log.md) | **AI campaign history, dated sessions, rejected-experiment postmortems.** When something here says "see the research log," that's the blow-by-blow + "do not relitigate" detail. |

---

## Giving the owner a command to run — ALWAYS say where to run it

**Every command for the owner to run starts with the `cd` that gets there, as a full
path, in the same code block** — never "in the `webapp` folder" or "from the repo root",
leaving them to find the folder (owner, 2026-11-19: "ALWAYS give me the cd
instructions"). Use the full Windows path of the checkout that actually has the code:
this repo has several worktrees (`forrestm_projects`, `forrestm_projects-halcyon`, …) on
different branches, so name the right one. The owner has more than one computer: check which paths
exist before writing one (on the laptop the checkout is `C:\Users\forry\Documents\forry4.github.io`). For example:

```powershell
cd C:\Users\Forrest\forrestm_projects-halcyon\webapp
npm run art
```

If the command needs anything else first (a server stopped, a port free), say that too.

---

## UI text — a label is a label

**Say the thing and stop** (owner, 2026-12-22: "stop adding this AI sounding text when it isn't
needed"). A heading is `Genres`, not `Genres — a show must have every one you pick`.

- No dash-and-explanation, subtitle, tooltip or hint that restates a control or says what one
  tap would show.
- No taglines, atmosphere or reassurance ("Watch the board reshape", "Your seat is safe"), and no
  selling ("a real challenge").
- An empty state says what is empty: `No open games.`
- Keep text that carries something the reader cannot see: a rule, a cost, a consequence, a
  data source or its limits, how to recover from an error. One short sentence.

---

## Tech stack

| Layer | Tech |
|-------|------|
| Backend | FastAPI + asyncio, one uvicorn process; SQLite locally / **Turso (libSQL)** in prod |
| Realtime | WebSockets (one per room+player); in-memory `ROOMS` under a single `asyncio.Lock` |
| Frontend | React 18, plain JS (no TypeScript), Vite 6, one self-contained `.jsx` per game |
| AI | determinized MCTS / PUCT; heuristics; learned nets served **client-side via Rust→WASM** |
| Deploy | Backend → Render; Frontend → GitHub Pages (Actions pipeline); Cloudflare staging mirror |

- **Server is authoritative for all game state.** Clients render and send moves; the server
  validates every move through the engine. Client-side AI is safe because tampering only weakens
  the tamperer's own opponent (the move is still validated server-side before it's applied).
- **Games**: Spender (Splendor), Castles of Crimson (Castles of Burgundy), Where Wolf? (One Night
  Ultimate Werewolf), Spender Duel (Splendor Duel), Dontminion (Dominion — Base, Intrigue,
  Seaside, Prosperity, Hinterlands and Cornucopia & Guilds in 2E, plus Alchemy, Dark
  Ages, Adventures, Empires, Renaissance and Menagerie; 368 cards + 114 LANDSCAPE cards
  (53 Events, 21 Landmarks, 20 Projects and 20 Ways) + 5 Artifacts, more sets landing
  per phase).
  Rag Tag (Tag Team — 2 players, 12 fighters, 120 cards; both players reveal and resolve
  at the same time, and the deck is never shuffled).
  SecretNames (Codenames: Duet — 2 players, COOPERATIVE, no bot; 25 words, two private
  key cards, 15 unique agents, 9 timer tokens then sudden death. **A player's key says
  what happens when the OTHER player guesses**, so every guess resolves against
  `keys[1 - guesser_seat]` — see its CLAUDE.md).
  Orbit (Zenith), Black Castle (The White Castle) and Pinch (YINSH — 2 players, 85
  intersections, Standard ends at three removed rings and Blitz at one).
  Pip Market (an ORIGINAL design — 2–4 players, any seat but the host's may be a bot; buy
  dice pairs from a sliding market, build a board that spans at most 6×6, score straight
  lines at least as long as their face; three rounds, points plus money).
  Plus **Books** (a ranking/suggestions page), **Notes** (a private notebook per account) , the study and filter pages in the table above, and **WWSD** (a browser autoplayer for a friend's
  external Splendor site).

### Run it locally
- Backend: `python -m uvicorn app:app --reload --port 8000` (the composition-root app at repo root).
  Spender is a `router` included by the root `app` (no separate Spender server); the deploy shim
  `games/spender/app.py` just re-exports the root `app`.
- Frontend: `cd webapp && VITE_BASE=/ VITE_WS_URL=wss://splendid-nelz.onrender.com/ws npm run dev`
  — HMR against the **prod backend** is the fastest loop (resume a real game from your account).
  For a fully local stack point `VITE_WS_URL` at `ws://localhost:8000/ws`.
- **Vite MUST run on port 5173** — `core/config.py` CORS only allowlists `localhost:5173`; on 5174
  the browser fetch is CORS-blocked and the app hangs on the loader.
- Smoke gate before pushing frontend: `cd webapp && npm run smoke` (see Testing — it reaches the
  first screen with no backend, and no further).
- Distinct local players need **distinct browser storage** — two incognito windows in the same
  browser share `localStorage` → same `spender_user` → they collapse into one identity. Use
  different browsers/profiles.

---

## Repo layout

```
app.py                 # COMPOSITION ROOT: FastAPI app + CORS/security middleware + feature wiring
core/                  # SHARED BACKEND PLATFORM (imported by every feature; imports no game)
  db.py                #   dual sqlite/Turso conn wrapper + get_db_conn + init_core_schema + retention
  auth.py              #   users/sessions/passwords, admin + SITE_OWNER identity, reconnect tokens
  ratelimit.py         #   SlidingWindowLimiter (auth + WebSocket abuse throttle)
  config.py            #   cors_allowed_origins()
  rooms.py             #   shared room-server primitives + the state_json codec
                       #   (encode/decode_state, pack/unpack_rng) — every game uses it
  seats.py             #   the WebSocket loop + the four ways into a seat, once for every game
  backup.py            #   the daily encrypted database copy + restore
  gamestore.py         #   each game's TABLE: write thread, upsert, state read, lobby queries
  build_info.py        #   commit + started_at for /health, so a deploy can be VERIFIED not assumed
  alerts.py            #   owner alerts: dedup + a queue + one thread -> site_alerts table + ntfy/webhook push
  monitor.py           #   site health: periodic checks, event-loop watchdog, 5xx middleware, /admin routes
games/
  spender/             # Spender (Splendor) — main.py exposes `router` (APIRouter), + ai/ stack
                       #   engine.py = the rules (single source of truth); cards.py = static card data
                       #   persist.py = at-rest compaction of the state_json blob (save/load only)
  castles_of_crimson/  # CoC — engine.py + ai.py + main.py (coc_app @ /coc) + CastlesOfCrimson.jsx
                       #   persist.py = at-rest compaction of the state_json blob (save/load only)
  wherewolf/           # Where Wolf? — engine.py + main.py (werewolf_app @ /werewolf) + WhereWolf.jsx
  spender_duel/        # Spender Duel — engine.py + ai.py + main.py (duel_app @ /duel) + SpenderDuel.jsx
  dontminion/          # Dontminion (Dominion) — engine.py + ONE effects_<set>.py per expansion +
                       #   main.py (dontminion_app @ /dontminion) + Dontminion.jsx; expansion
                       #   picker, 2-4p, multi-bot rooms. tools/replay_prod_saves.py is the
                       #   migration gate. EXPANSIONS.md is the phase roadmap + debt ledger
  rag_tag/             # Rag Tag (Tag Team) — 2p SIMULTANEOUS auto battler. 12 fighters,
                       #   120 cards, decks that are never shuffled. fighters.py is
                       #   GENERATED from data/*.json by tools/import_bga.py; effects.py
                       #   is the closed op vocabulary that data is held to
  secretnames/         # SecretNames (Codenames: Duet) — 2p COOPERATIVE word game, NO bot.
                       #   engine.py is the rules + the two-sided key generator; words.py
                       #   is the 399-word deck (data). player_view ships ONE key side per
                       #   socket — that redaction IS the game
  pinch/               # Pinch (YINSH) — 2p abstract, engine.py + bot.py + main.py
                       #   (pinch_app @ /pinch); see its CLAUDE.md
  pipmarket/           # Pip Market — 2-4p dice auction, engine.py + bot.py + main.py
                       #   (pipmarket_app @ /pipmarket); see its CLAUDE.md
  dissonance/          # Dissonance — 2p parity trick-taking. engine.py is a PORT of
                       #   rust-cores/dissonance-core (the solver-validated reference);
                       #   tests/test_rust_parity.py is the drift gate. FIVE modes
                       #   over the shared card play, picked per room
                       #   (`mode: classic|skat|minor|dummy|quartet` — minor
                       #   re-prices even tricks to +1; skat scores the CARDS
                       #   captured, 9/10/J/Q +2 and 7/8/K/A −1; dummy deals a
                       #   THIRD hand whoever leads plays, 3 seats x 13 cards off
                       #   a WIDE 40-card deck, 13 tricks of three; QUARTET deals
                       #   FOUR hands off the full 52, two per player, 9 tricks
                       #   of four, and scores the three cards each own hand is
                       #   left holding) — see its CLAUDE.md
books/                 # Books feature (wired into the app, not a sub-app)
notes/                 # Notes — per-account notebook (setup_notes, like Books); TipTap editor chunk
boxpuzzles/            # Box Puzzles — 71 solo boxes played in the browser (engine.js); the server
                       #   keeps the leaderboard and replays each solve through engine.py
bridge/                # Bridge study pages — frontend-only, no data file; suits.js is the solver
bggfilter/             # BGG Filter — frontend-only; tools/ harvests BGG, the payload ships
                       #   as webapp/public/data/bgg-filter.json (GENERATED, ~1MB, fetched not bundled)
steamfilter/           # Steam Filter — the same shape over Steam; harvested by the scheduled
                       #   steam-harvest.yml workflow into webapp/public/data/steam-filter.json;
                       #   api.py keeps each account's saved / not-interested games (its only server code)
astralguide/           # Astral Ascent Guide — frontend-only; tools/ harvests the game wiki's API, the payload
                       #   ships as webapp/public/data/astral-guide.json (GENERATED); editorial.js is the only hand-written part
animefilter/           # Anime Filter — static payload + api.py (each account's saved shows); anime-harvest.yml harvests AniList/MAL/Kitsu on a runner,
                       #   make_data.py groups seasons -> webapp/public/data/anime-filter.json (GENERATED)
lolstats/              # LoL Stats — frontend-only; tools/ builds webapp/public/data/lol-*.json (GENERATED) from
                       #   Oracle's Elixir (champions) and Leaguepedia (Worlds seeds); derive.js holds all the logic
shared/                # theme.js (baseCss), lobby.jsx, splendor.jsx, router.js — cross-game frontend kits
shell/                 # the SITE: Shell.jsx (boot, identity, routing, the SCREENS table), the menu,
                       #   sign-in, the offline hub. Imports every feature; no feature imports it
webapp/                # Vite + React build (neutral, repo-root) — main.jsx mounts shell/Shell.jsx
  test/                #   smoke.mjs (blank-page/CLS gate) + screens.mjs (real render gate; its blocks
                       #   are in screens/<area>.mjs) + affected.mjs (which blocks a change needs)
wwsd/                  # "What Would Steve Do" — browser autoplayer for a friend's external site
rust-cores/            # Per-game Rust→WASM search crates (client-side serving). NOT the Python core/.
  spender-core/        #   Spender variant S/N search core
  coc-core/            #   CoC Expert (netval) search core
  duel-core/           #   Duel attention-net search core
  dissonance-core/       #   Dissonance rules reference + PIMC/double-dummy Hard tier
docs/                  # GitHub Pages build output + ai-research-log.md
```

**Naming caution:** `core/` (top-level, singular) is the **Python** backend platform every feature
imports. `rust-cores/*-core/` are **Rust→WASM** crates, one per game — build artifacts, imported by
nothing in Python. They are per-game siblings (like `games/*`), not part of `core/`.

**Layering:** `core/` (bottom, depends on nothing) → features (games, books) → `app.py` (top). The
composition root depends on features; features depend only on `core`. This is the extraction that
removed the old circular imports — **never reintroduce a `games.*` import into `core/`.** Each game is
a thin FastAPI sub-app (`rooms`/WS/REST/persistence) that delegates all rules to its pure `engine.py`.
Root-level `render.yaml`/`docs/` stay at root (the Docker image is built from `games/spender/Dockerfile`
per `render.yaml`).

---

## Shared backend platform (`core/`)

- **`core/db.py`** — `get_db_conn()` is a dual backend behind a driver-agnostic wrapper
  (`_Conn`/`_Cursor`/`_Row` — rows work by index AND column name). Local **sqlite3** by default;
  **Turso** when `TURSO_DATABASE_URL`+`TURSO_AUTH_TOKEN` are set, spoken over its **HTTP API
  (Hrana v2 `/v2/pipeline`) by `_HranaConn` with the stdlib — NOT the `libsql` driver** (see the
  GIL bullet below). A boot-time `_turso_selftest()` round-trips a row; if the HTTP client fails it
  tries `libsql` (reported as `turso-libsql`, which the deploy gate fails), and **falls back to local
  sqlite on any further failure** (site stays up, just non-persistent). `init_core_schema(conn)` creates `users`/`admins`/`reconnect_tokens`.
  `cleanup_stale_games(table)` / `maybe_cleanup_games(table)` handle retention (all-guest game 24h,
  any-registered-player 30d, and a never-started `status='open'` lobby 48h regardless of who hosts
  it — a waiting room nobody joined has nothing to resume and otherwise outlives the game version
  it was created under).
- **`core/auth.py`** — sessions/passwords (PBKDF2 + legacy), `create_user`/`authenticate_user`/
  `get_user_by_session`, `validate_credentials` (register: name 1–16 `[A-Za-z0-9]`, password 1–16),
  SITE_OWNER/admin helpers, reconnect-token create/validate/mark-used + throttled cleanup.
- **`core/config.py`** — `cors_allowed_origins()` **merges** `CORS_ALLOWED_ORIGINS` env with the always-on
  defaults (Pages `forry4.github.io`, the Cloudflare staging worker, localhost). Do NOT make it
  replace-semantics — that once silently locked out the staging mirror.
- **`app.py`** creates `app = FastAPI()`, applies CORS + a pure-ASGI `SecurityHeadersMiddleware`
  (threaded into the mounted sub-apps too), `include_router`s Spender's `router`, `setup_books(...)`,
  `setup_puzzles(...)`, and mounts CoC/WW/Duel each behind a **defensive try/except** (so the core
  backend never goes down if a game package is absent). No CSP on the API (it serves JSON).

**Persistence:** Render's free filesystem is ephemeral, so prod uses Turso. **Turso is LIVE and verified
on Render — prod IS persistent; don't tell the user to set it up.** The Turso client is pure stdlib, so
it IS testable anywhere: `core/tests/test_db_hrana.py` runs it against an in-process Hrana stand-in, and
a real `sqld` (the libsql-server release binary) runs the whole stack locally —
`sqld --db-path x.db --http-listen-addr 127.0.0.1:8081` + `TURSO_DATABASE_URL=http://127.0.0.1:8081`.
The sqlite path (identical wrapper) is what the suite uses by default. **A Turso failure is a SILENT fallback** — `core/db.py`
drops to ephemeral local sqlite and the site stays up — so `/health` reports `db_backend` and
`deploy-render.yml` FAILS any deploy that does not come up on `turso`
(`core/tests/test_deploy_verifies_db_backend.py` runs that step's real script).

### Everyone has an identity; sign-in is a page, not a gate (2026-11-13)
- **A visitor who has not signed in IS a guest, from the first paint — `shared/identity.js`.** One
  `localStorage` key, `spender_user`, never empty once the site has loaded: a guest is
  `{id, name, guest:true}`, an account `{id, name, is_admin, session_token}`. The shell's `authUser`
  is therefore never null and `myId` is just `authUser.id`. Sign-in used to be the first screen for
  anyone with no stored login (an invite link stopped its recipient there, with the room stashed
  behind it); a guest was re-asked every visit and never stored. Guests still never touch the
  server for identity — the id and name are made on the device, a seat is proved per room as before.
- **Sign-in is the `/login` route, opened by choice**: "Log in" beside a guest's name on the menu
  and in every lobby's top bar (`LobbyUser`, via `router.navigateTo`, like the profile link — and
  withheld by the same `profile={false}`). It has its own ← Back (an installed app has no browser
  Back), and its Guest tab says what staying a guest means and goes back. **A guest never
  picks a display name** — it is always the site-given `Guest####` (`isGuestName`; `loadIdentity`
  resets any other stored guest name, keeping the id); a name of your own is what an account is for. Leaving it — signing in, Continue as Guest — returns to where Log in was pressed
  (`history.back()` when the entry is in-app, else Home). **One effect in `shell/Shell.jsx` leaves
  `/login` whenever the identity on it is an account**, which covers the form, Forward into
  `/login`, and a typed `/login` alike.
- **Logout and a dead session both end in a NEW guest** (`guestAfterLogin`): never the account's
  id, and not the guest from before either. Logout stays on the menu; a dead session
  (`SESSION_EXPIRED`) goes to `/login` with a notice and comes back to its route after sign-in.
- **A guest's games follow them into an account (2026-12-21).** The device keeps the room token of
  every seat it took as a guest (`guestSeats` in `shared/identity.js`); signing in or up posts them to
  `POST /me/claim-seats` (`core/seat_claims.py`), and `core/seats.py` `claim` proves each one like a
  reconnect, then renames the pid through the whole room, its undo snapshots and its row. A new game
  passes `key=` and `store=` to its `SeatServer`; `shared/tests/test_seat_claims.py` drives all twelve.
- **Never change identity and navigate through `navigateTo` in the same tick.** Its popstate is a
  DISCRETE event to React, so the screen change renders before a `setAuthUser` made beside it; the
  expired-session redirect did that, sign-in rendered for one frame with the old ACCOUNT, and the
  effect above sent it straight back. That redirect writes the URL and `setScreen` directly.
- Gates: `webapp/test/unit/identity.test.mjs`; `authScreen` in `screens.mjs` (an UNSEEDED visitor:
  guest on Home, same guest after reload, Log in from the menu and from a lobby, the Guest tab (no name field), sign in
  and land back, `/login` as an account, Logout into a new guest); `spenderWaitingRoom` (an invite
  link seats a stranger with no sign-in); `historyRecovery`/`profilePage`/`bootWithoutServer` (the
  dead-session path).

### Profiles — `core/results.py` + `shared/Profile.jsx` (2026-09-24)
- **`game_results` is the only record of a finished game that outlives the 30-day prune** —
  one row per REGISTERED player per finished game (guests and bots get none), never deleted.
  Each game's `main.py` calls `_results.register(<catalogue id>, <table>, decode=_decode_state,
  standings=_standings)`, and `_standings(state)` turns a finished blob into win/loss/draw per
  seat via `core.results.standings` (several winners = a DRAW, except team/co-op games, which
  pass `shared_win_is_a_draw=False`). **Forgetting to register compiles and renders fine** —
  that game is simply on nobody's profile — so `shared/tests/test_profile_results.py` derives
  the roster from `shared/catalog.js` and runs the readers on real engine games.
- **Rows arrive by a SYNC, not a save hook**: `sync()` scans `status='over'` rows (ids and seat
  columns only, no blob), diffs against what is recorded, and decodes only the new ones. It runs
  for one player when their profile opens (`GET /profile`) and for everyone on `core.monitor`'s
  hourly tick. The first run after shipping was the backfill, so history starts ~30 days before
  2026-09-24. INSERT OR IGNORE: the first write wins and the two callers can race.
- **Private, and there is no route to anyone else's.** The way in is your NAME — on the menu
  and in every lobby's top bar (`LobbyUser`, via `router.navigateTo`, so no lobby wires a
  callback). Pass `profile={false}` where leaving would abandon something (a board, the waiting
  room, the offline hub).
- **Bot tiers are named from `shared/botTiers.js`** — every game's create-modal tier list moved
  there so the profile names "N" as Expert and "bmplus" as Money+ off the SAME list the picker
  renders. Games import their own list under its old local name.

### Owner alerts, abuse limits and Site health (2026-09-23)
- **`core.alerts.alert(kind, message, key=, severity=, cooldown=)` is the one call, and it is
  safe ANYWHERE** — async route, WS handler, thread, inside a rate-limit check. It never blocks
  and never raises: in-memory dedup (one per `key` per `cooldown`, default 1h; repeats are
  COUNTED and the next push says "+N more"), then a queue drained by one daemon thread that
  writes the `site_alerts` table (kept to the last 500) and POSTs to whichever channels are set:
  `ALERT_NTFY_TOPIC` (+ optional `ALERT_NTFY_SERVER`/`ALERT_NTFY_TOKEN`/`ALERT_EMAIL`) and/or
  `ALERT_WEBHOOK_URL` (Discord/Slack). **No SMTP channel on purpose** — Render's free tier blocks
  outbound SMTP; every channel is one HTTPS POST. With nothing set, alerts still reach the table.
- **Tests never deliver.** The root conftest points `alerts._sink` at a per-test list, so a test
  asserts on exactly what was raised and nothing writes a DB row or pings a phone. The same
  fixture resets the SITE-WIDE caps (accounts/hour, tables/hour from the one "unknown" test
  peer), which a long xdist worker would otherwise trip part-way through.
- **What alerts, and what is REFUSED** (prevention first, the alert tells you it happened):
  account creation (10/h + 20/day per IP, **60/h site-wide**; alert at 15/h), failed passwords on
  the OWNER's name (5 in 15 min, critical) and any lockout, **table creation** (40/h per IP —
  `core.rooms.reject_room_create`, first statement of EVERY game's `create` branch; roster
  derived from the tree by `shared/tests/test_room_create_throttle.py`; `screens` lifts it with
  `ROOM_CREATES_PER_HOUR`), the WS connect/message throttles tripping, Notes quota/rate limits,
  and unhandled 5xx (`ErrorAlertMiddleware`, keyed per route prefix, not per id).
- **`core.monitor` watches what no request sees**: DB size vs `STORAGE_BUDGET_MB` (5120 = Turso
  free; 75% warn / 90% critical), RSS vs `MEMORY_WARN_MB` (420 of Render's 512), open lobbies
  across every game table (found BY SHAPE — `state_json` + `status` — so a new game is counted
  unlisted), live rooms (a gauge app.py registers by scanning `games.*.main` modules), the Turso
  → sqlite silent fallback, and a **frozen event loop**: a heartbeat task on the loop plus a
  watchdog THREAD, so the alert still goes out while the loop is stuck (the CoC outage shape).
  **Nothing runs at import** — the middleware arms it on the first ASGI call (uvicorn's lifespan
  startup), because Starlette 1.x has no `on_event`, and so tests calling endpoints directly
  never start a thread.
- **Site health panel** — `shared/SiteHealth.jsx` in the shared RulesModal chrome, owner-only
  Extras tile with an unread badge; `/admin/alerts`, `/admin/health`, `/admin/alerts/ack`,
  `/admin/alerts/test` (the Test button bypasses dedup, so it always sends). It names the kinds
  whose id does not read as English (`KIND_LABEL`) and folds a browser crash's stack under its
  headline.
- **A page that throws in a player's browser is a `client-error` alert (2026-11-12).**
  `shared/crashReport.js` reports from the error boundaries' `componentDidCatch` and from
  `window` `error` / `unhandledrejection` (installed in `webapp/main.jsx` before the first
  render) to the unauthenticated `POST /ops/client-error` (`core/client_errors.py`, plain
  `def`). The server caps every field by TRUNCATION (a 422 is a lost report), rate-limits 10 per
  IP per 10 min and 200/h site-wide, keeps the PATH only, scrubs anything token-shaped, reduces
  the User-Agent to "Safari on iOS", and stores no IP or id. **Dedup key = build + SCREEN (first
  path segment, so every room of a game is one key) + first line of the message**: one bug on
  one page is one alert with a count. The client stays quiet on a `dev` build (the screens
  harness sets `window.__FG_CRASH_REPORTS__` to force it), offline, after 3 reports per page
  load, and on the known non-bugs — a lazy chunk that failed after a deploy (`lazyChunk`
  already reloads once for it), `ResizeObserver loop`, a contentless "Script error." and an
  extension's own throws; the server drops the first two kinds too.
- **The crash screen is `shared/CrashScreen.jsx`, and `mount()` in `shell/Shell.jsx` puts
  every screen in its own `ScreenBoundary`** (`key={screen}`: they all render at the same position,
  so without a key React reuses one instance — and its error — across screens). A crash inside a
  game leaves the shell mounted, so "Back to menu" is the shell's own `nav("home")` with no
  reload; `AppBoundary` at the root is the last resort for the shell itself and does a full load
  of the home path. Both offer Reload and fold the technical detail behind a disclosure, and
  bring their own sheet, because the game's sheet left with the game. `screens.mjs`'s `crashScreen` block rewrites
  BGG Filter's chunk on the wire to throw and asserts the screen, the report's 200, Back to
  menu WITHOUT a reload (red with only the root boundary) and Reload recovering.

### Auth correctness & security (hard-won — do not regress)
- **WS SEAT IDENTITY IS BOUND IN EVERY GAME, IN ONE PLACE — `core/seats.py`.** The `player` path segment is client-supplied and
  every pid is broadcast in the public players map, so a socket must PROVE it owns its pid before it
  can act as that seat or receive that seat's view. `authed` flips true only via create / join-as-a-new-
  seat / join-with-a-matching-`session_token` / reconnect-with-the-room-token / auth_reconnect; every
  mutating action is gated on it. Frontends send `session_token` on join. Tests: each game's
  `tests/test_ws_auth.py`.
- **AN ACCOUNT'S ID NEEDS THAT ACCOUNT'S SESSION ON A NEW SEAT TOO (2026-12-24).** `create` and a
  first `join` took any pid, and every pid is shown to the table, so anyone could sit down as
  somebody else and leave a loss on their profile. `SeatServer._borrowed_id` refuses it;
  `useGameSocket` puts the session on every create and join.
- **SIZE LIMITS (2026-12-24)**: `core/limits.py` caps a request body (1 MB, more for the uploads in
  `LARGER`) and the Dockerfile's `--ws-max-size` a socket message (256 KB). One 150 MB sign-in had
  taken the server to 357 MB. A new upload route over 1 MB needs a row there.
- **A per-IP limit uses `core.rooms.client_ip(request)`, never `request.client.host`**, which behind
  a proxy can be one address for everybody.
- **NEVER register a socket in `room["sockets"]` before that handshake.** Spender used to, at connect
  time, and `broadcast_room` rebuilds state PER RECIPIENT keyed on the socket's pid — so merely opening
  a socket claiming a victim's pid and sending NOTHING returned that seat's blind reserves AND its
  `reconnect_tokens` entry, which replays as `{"action":"reconnect"}` for a full takeover. It also
  displaced the victim's live socket. (The follow-on trap: that registration was also what made the room
  get cleaned up, so removing it leaked an empty `ROOMS` shell per connect — `core.rooms.release_socket`
  now collects phantom rooms independently of socket ownership.)
- **A SEAT PROOF NEEDS BOTH SIDES PRESENT, AND A RECONNECT TOKEN IS ONLY GOOD FOR THE ACCOUNT THAT
  MINTED IT** (2026-11-09 audit — two takeovers that sat UNDER the binding above, each a property no
  single game's `test_ws_auth.py` thought to ask):
  - Four games compared the room token with `stored != sent`. A **bot seat has no meta entry**, so a
    `reconnect` that sent NO token read `None != None` and an anonymous socket became the bot — its
    private view (a Dontminion hand, Duel's reserves) and its moves — in every vs-bot room of Duel,
    Dontminion and CoC. Every room-token check goes through **`core.rooms.seat_proof_matches`**
    (both sides present, compared as bytes: `hmac.compare_digest` raises on a non-ASCII `str`).
  - `POST /me/session-token` minted a reconnect token for whatever `player_id` the query named, and
    `auth_reconnect` compared room and seat but never who minted it — so any signed-in account could
    take any seat in the five games that redeem those tokens (Spender, Duel, CoC, Dontminion, Where
    Wolf?). The route now mints only for the caller's own id, and the redeeming side goes through
    **`core.rooms.reconnect_token_matches`** (room + seat + `user_id == pid`). No frontend calls the
    route today; it was live on the API regardless.
  - Spender's `auth_reconnect` also registered the socket whether or not the pid held a seat, and an
    authed socket could `abandon` — which ended the game for the people actually playing it. An
    authed socket must always be a SEATED one.
  `shared/tests/test_ws_seat_proof.py` derives its rosters from the tree and drives all of it across
  every game.
- **Every action is gated on the room's STATUS as well as the seat.** Spender's `start` checked the
  host and the seat count and nothing else, so a host could send it again MID-GAME and re-deal the
  board, nobles, bank and turn order under a game in progress. A game's own `actions` still have to check it.
- **The connect gate (`core.rooms.reject_if_connecting_too_fast`) also bounds the room and player
  ids** (`MAX_ID_LEN`, 64). Both are client-chosen path segments that become dict keys, DB columns
  and part of every lobby list; only Spender bounded them. And a WS message must be a JSON OBJECT:
  `[]`/`1`/`null` reached `msg.get("action")` and dropped the socket in every game
  (`_rooms.move_of(msg)` is the same guard for the nested `move`).
- **Any new broadcast field must be per-field redacted** — "an honest client ignores it" is NOT security.
  A 2026-07 audit found 3 of 4 games shipping raw hidden ordered state (Spender `decks`, WW `deck`, CoC
  supplies + `rng_state`).
- **`is_admin` is computed the same way on every path** — `is_admin_id(conn, id)` (plain SELECT) or a
  live `SITE_OWNER` username match. NEVER a correlated subquery — it reads NULL on the libsql driver
  (works on sqlite → invisible in tests), which made the owner lose admin on every session refresh.
- **Usernames are unique case-insensitively** — `users.name` has no UNIQUE constraint, so `create_user`
  checks `WHERE name=? COLLATE NOCASE` and `init_core_schema` builds `idx_users_name_ci`. Login too.
- **A session is per DEVICE, lives 90 days from LAST USE, and is stored hashed** — `user_sessions`
  (`core/auth.py`, SHA-256 of the token as the key). It was ONE token per user in
  `users.session_token`, overwritten by every login, so signing in on the laptop signed the phone
  out, and it died 7 days after login however often the site was used: reported as "I'm often
  asked to log in on mobile". The expiry slides at most once a day (reads stay reads); a legacy
  `users.session_token` is honoured once and migrated, so the switch signed nobody out;
  `POST /auth/logout` ends only this device. `core/tests/test_sessions.py`.
- **Tokens use a CSPRNG** (`secrets`, not `random`) — session/account/reconnect tokens AND password salts.
- **Auth rate-limited** (in-memory, per-process — OK because one uvicorn process): login 20/5min per IP +
  10 failures/15min per username (resets on success); register 10/hr per IP. Over-limit returns HTTP 200
  `{ok:False, message}` so the existing error UI shows it.
- **Session token in `Authorization: Bearer`**, not the URL (with a `?token=` fallback for cached
  clients). WS uses room-meta/reconnect tokens in the message body, never the URL.

---

## Shared room-server pattern (mirrored in every game's `main.py`)

Each game's `main.py` builds the same scaffolding: in-memory `ROOMS: dict[str, dict]` under a single
`ROOM_LOCK`, `save_game`/`load_game_to_memory`, `mk_room_state`, and an async opponent scheduler.

```python
ROOMS[room_id] = {
  "players": {pid: name}, "sockets": {pid: WebSocket},
  "status": "open"|"playing"|"over", "host": pid,
  "game": {...} | None, "meta": {pid: {"token": str, ...}},
}
```

**The generic half lives in `core/rooms.py`** (every game uses it, aliased to their historical
private names): `normalize_room`, `gen_room_token`, `db_conn`, `locked_room` (the off-loop room load), `send_json`,
`delete_open_game(table, host_col, ...)`, and `release_socket` (the stale-socket guard + phantom-room
collection; per-game policy stays explicit as the `disarm_client_ai` / `drop_empty_open_only` flags).
Extracting it was not tidiness: the same hidden-info broadcast leak had to be found and fixed THREE
times because three copies of `mk_room_state` each leaked differently.

**The connection is shared — `core/seats.py` (2026-12-21).** Each game builds one `SEATS =
SeatServer(ROOMS, locked_room=, save=, view=, user_of=, new_room=, can_join=, actions=, …)` and its
`/ws` route is one line, `await SEATS.serve(websocket, room, player)`. That owns accept, the
throttles, parsing, `create` / `join` / `reconnect` / `auth_reconnect`, the authed gate, the
per-seat broadcast and the release. It replaced twelve copies of the same loop, which is how the
seat holes below came to be fixed several times over. A game supplies what is its own: `new_room`
(its room keys, bots, a vs-bot deal), `can_join` (the reason a NEW player may not sit), the
`actions` a seated socket may send, `wake` (restart its bot or timer; called after every handshake)
and optionally `seated`. **A new action goes in `actions`, never in a loop of its own** — that is
what puts it behind the seat check. The arguments are lambdas over the module's names so a test that
patches `m.save_game` is honoured, and `_handle_create`/`_handle_join`/`_handle_reconnect`/
`_handle_auth_reconnect` stay as aliases the tests drive. Gates: `core/tests/test_seats.py` (the
loop), `shared/tests/test_ws_seat_proof.py` (every game's seats), each game's `test_ws_auth.py`.

**The table is shared too — `core/gamestore.py` (2026-11-13).** Each game builds one `STORE =
GameStore(table, seats=, connect=, decode=, label=, cleanup=)` and its persistence goes through it:
the one-thread write executor and its reused connection (`_DB_WRITE_EXEC` is `STORE.executor`), the
SELECT-then-UPDATE/INSERT upsert, the codec-checked state read, and the open / mine / active /
history queries (mine never returns `status='over'`, history binds `core.rooms.HISTORY_LIMIT`, an
unreadable row reaches the shaper as `{}` instead of 500ing the list). What stays in each game is
what is really its own: `save_game`'s snapshot of the room, `_persist_row`'s two column maps (which
columns an UPDATE rewrites differs per game and is part of the row's meaning — CoC and Spender never
rewrite seat 1, Pinch rewrites the host), and each list's row shaping, as a `row(r, state)` nested
in the list function so the source guards that read those `def`s still see it.
`connect`/`decode`/`cleanup` are lambdas over the game's module globals, so a test that patches
`m._db` or `m.maybe_cleanup_games` is still honoured; a test that points the database somewhere new
calls `m.STORE.reset_writer()` (there is no `_save_conn` any more). **Where Wolf?'s "my games" query
stays its own** (over `STORE.fetch`): its seats live in a JSON `player_ids` column, not one column
per seat. Its deletes go through `STORE.remove`, which runs on the write thread so it lands after
pending saves. Gates: `core/tests/test_gamestore.py` (the store, on a connection with no
`rowcount`); `shared/tests/test_persistence_characterization.py` (every game's stored rows, lobby
lists, retention sweeps and reloaded rooms, byte-compared with a baseline captured BEFORE the
extraction — `PERSIST_BASELINE=write` builds one for a new game); and
`shared/tests/test_gamestore_roster.py` (no game grows its own executor, connection or table SQL).

**THE WAITING ROOM IS SHARED — `WaitingRoom` in `shared/lobby.jsx`, and the invite is a LINK,
not a room code.** The screen between "I made a table" and "we are playing" is the one screen whose
entire job is to get a second person to the same URL, and all nine games built their own. They
drifted in every direction available: the way out read "← Back to Menu" / "Leave" / "← Back to
lobby" / "Back to lobby", lived inside a ☰ in two games, was the header's own Back in one — and in
Black Castle **did not exist at all**. The room code was click-to-copy in two, inert text in six and
the page's `<h1>` in two. Four printed a static "Waiting for the host to start…" with nothing moving
on the page.
- **And the thing all nine were FOR was missing from all nine**: what a host could copy was the
  room CODE, so an invite was six letters plus instructions for where to type them. Room URLs have
  worked since `shared/router.js` landed and every game already ENTERS a room from one; `InviteLink`
  puts that URL on the screen as the primary control and keeps the code under it for what a link
  cannot do (read aloud across a table, typed into the lobby's Join field).
- **The link is `/join/<game>?room=<CODE>`, not the room URL**, because GitHub Pages serves only
  files with a 200 and a chat app's preview may drop a 404. The build writes a page per route
  and per invite with its own title and picture (`webapp/sharePages.js`, pictures from
  `npm run share-images`), and `shared/router.js` turns the link into the room URL at load. Old
  room URLs still work. Names come from `shared/pageNames.js`, which also titles the tab: a new
  route needs a row there, and `webapp/test/unit/sharePages.test.mjs` fails without one.
- **`inviteUrl` takes the path segment from the catalogue's `screen`, never the catalogue id** —
  they differ for exactly one game (`wherewolf` → `/werewolf`), which is what makes a hand-built URL
  right eight times and a 404 the ninth. It goes through `buildInvitePath`, which also owns `VITE_BASE`.
- **The copy confirms on the button and a FAILED copy says so.** `navigator.clipboard` is undefined
  outside a secure context and rejects when the document is unfocused, and from the outside that is
  indistinguishable from success — so there is an `execCommand` floor under it and a live region
  that names the failure. A game passes no toast wiring; the kit owns the state.
- **A game brings its accent, its own word for Start only where the ACT differs (`Deal & Start`,
  `Start the fight`), and its own setup in `children`** (Where Wolf's role picker, Dontminion's
  expansion line). Re-typing the DEFAULT label is refused — "Start", "Start game" and "Start Game
  (2 players)" were three spellings of one button, and the seat chips above it already say the count.
- **Two gates, different halves.** `shared/tests/test_waiting_room_kit.py` reads the JSX as text
  (every game mounts it, the words live in one file, nobody rolls their own clipboard call or
  hand-builds a URL); `spenderWaitingRoom`/`waitingRoomKit` in `webapp/test/screens.mjs` copy a real link
  and paste it into a fresh tab, then walk three games asserting the kit's COMPUTED typography is
  identical. The second is not optional: six of nine game sheets are concatenated after the shared
  one, so `.blackcastle button{font-family:inherit}` at (0,1,1) beats `.wr-start` at (0,1,0) and no
  selector scan can see it. Black Castle's `:not()` list is a prefix allowlist of kit prefixes
  (`lby-`/`cm-`/`rl-`/`gm-`/`wr-`) and must be widened whenever the kit grows one.

**THE HOW-TO-PLAY MODAL IS SHARED — `RulesModal` in `shared/lobby.jsx`, reached from a Rules button
in every lobby's create row (right of ↻).** Chrome only: each game's WORDS live in its own
`games/<game>/rules.jsx`. The panel is capped to the viewport and `.rl-body` is the ONLY scroller
(`min-height:0` is load-bearing — a flex item won't shrink below its content, so without it the panel
grows past `max-height`, nothing scrolls, and the close button sits below the fold). On phones the
create row scrolls SIDEWAYS rather than wrapping — with five controls it stops fitting at ~430px —
via `justify-content:safe center`, because plain `center` pushes the overflow off the unreachable
LEFT edge. `screens.mjs` drives every lobby: the button is optional on the component, so a game
that forgets to pass `onRules` renders a perfectly fine lobby with no way into the rules.

**AND THE WORDS HAVE A SHARED SHAPE TOO — every ruleset is built on ORBIT's, which is the one
the site settled on (2026-09-18).** The other eight were written independently and drifted in
the way independently-written prose does. Counted before the pass: **seven of the nine**
opened with a chatty lead paragraph AND a players / length / goal `RulesFacts` strip, and
then no two of those seven agreed on what came next — "What's on the table", "How the game
is shaped", "Setup", "The three ways to win", "The central twist", "The deck and the deal",
"Pick your Fighters", one each. Only Orbit and Black Castle opened on the goal. **Six closed
with an italic `rl-note`**, three of which spent it praising the game's own AI ("Expert runs
a learned neural-network evaluation in your browser"), which is not a rule. The backbone now,
in every `games/<game>/rules.jsx`:
- **`Goal of the Game` → `Setup` → `Turn overview` → the subsystems → `End of turn` / `End of
  the game`**, with an optional `At the table` last for controls a reader cannot guess
  (Dontminion's right-click-to-read-a-card, Spender's click-then-Buy). Six to eleven sections;
  Orbit has seven.
- **Voice is a rulebook's**: terse, present tense, short paragraphs. `RulesDefs` carries the
  turn's alternatives (lettered `A.`/`B.`/`C.` where they are choices, numbered where they are
  steps) and the game's named vocabulary; at most one or two `RulesTip`s for the thing to
  notice. No `<ul>` prose lists — paragraphs and definition lists only.
- **No lead paragraph and no `RulesFacts` strip.** A panel opens on Goal, so the win condition
  is stated there and the player count in Setup — which is where a reader looks, and it is why
  `RulesFacts` now has no call sites (kept in the kit, annotated; see its comment).
- **No closing sales note.** Which bot tiers exist is the create modal's job, and a ruleset that
  ends by praising its own AI is not telling anyone how to play.
A game with big structural differences does not have to follow it to the letter — Where Wolf?
runs `The night` / `The day` / `The vote`, Rag Tag keeps its printed rulebook's order — but the
opening and the closing are the same everywhere.

**NEW GAME CHECKLIST — apply the shared lobby and rules shape before writing game-specific copy.**
Every lobby renders the shared `.lby-cols` with Open, Active and History columns (or the documented
two-column exception), and the first two columns render the kit's `LobbyOpenHd` / `LobbyActiveHd`
section headers and `LobbyNoOpen` / `LobbyNoActive` empty states — the words live in
`shared/lobby.jsx` only, so a lobby that types its own is refused. Use `WaitingRoom` for the between-seats screen; do not add a separate seated-room
banner when the Open row and its Return action already provide the path back to the table. A new
rules file starts with `Goal of the Game` and `Setup`, has no lead paragraph or `RulesFacts` strip,
and keeps its later headings in the rulebook order. The source-derived checks in
`shared/tests/test_lobby_kit.py` and `shared/tests/test_rules_kit_shapes.py` are part of the
first-commit gate for every new game — do not add a per-game exception for a copy difference.
**The board goes on the game kit too:** `fg-table` on the game screen's root with the four tokens
set there, `fg-panel` (+ `fg-lit` for the live one) on its panels, `fg-label` on panel titles,
`fg-log-row` on log lines, and `.btn .btn-gold/.btn-outline/.btn-ghost` for its buttons — see the
next section. `shared/tests/test_game_kit.py` and `gameKit` in `screens.mjs` are first-commit gates
as well.

**THE GAME KIT — a game picks the COLORS, the site owns the MATERIALS (2026-11-17).**
`shared/theme.game-kit.css`, appended to `baseCss` (and exported alone as `gameKitCss` for CoC's
bare mount). The lobbies had been one product since the chrome rule above; the BOARDS were still
three. Twelve games ran on three construction systems: the house look (Crimson Pro + Cinzel, lit
14px panels, the lit 8px plate), a system sans with pill buttons (Pinch, Pip Market, Orbit's
in-game type) and Inter + Georgia with 3-6px corners (Black Castle). A game looking DIFFERENT
is fine; a game looking like a different PRODUCT is what the owner called jarring.
- **A game sets four tokens on the element wearing `fg-table`, and nothing else about its chrome**:
  `--g-ground` (the page color, its hue kept very dark), `--g-accent` (its one accent),
  `--g-ink` (text on the accent) and `--g-label` (panel titles, usually the accent lifted toward
  white). Everything else — `--g-surface`, `--g-surface-2`, `--g-edge`, `--g-lit`, the faces, the
  in-game top bar's `--lby-bar-*` — is DERIVED in the kit. Defaults are the house values inside
  `:where()`, so the five house games (Spender, Duel, Dontminion, CoC, Rag Tag) wear `fg-table`
  and set nothing, and a game's token rule wins on either side of the kit in the cascade. A
  seat-colored game lights a panel by setting `--g-lit` on it (Pip Market's seats, SecretNames'
  result).
- **What the kit owns** (the gate's `OWNS` map): `fg-table` the text face and color; `fg-panel`
  ground, edge, corner and shadow; `fg-lit` the live edge; `fg-label` (+ `fg-label-soft` for a
  caption under a name or a number) the small-caps title; `fg-log-row` (+ `fg-log-head`,
  `fg-log-quiet`) one log line; and the buttons, which now read `--g-accent`/`--g-ink`. A
  game keeps its MATERIAL — board, pieces, cards, art and the layout of all of them. **All
  twelve boards' panels are `fg-panel`, the house games' included** (Spender's `.panel` and
  player boxes, Duel's `.duel-panel`, Dontminion's five, CoC's `.coc-panel`, Rag Tag's five):
  they carried their own copies of the recipe the kit was derived from, and copies drift. What
  a house game kept is what is really its own — Rag Tag's grain layer and its brown ground
  (set as `--g-ground`), CoC's padding.
- **A log row may be tinted, through ONE knob: `--g-row-ink`** on the row. The kit applies it
  (`.fg-log-row`, `-head`, `-quiet` all read it first); a game that sets `color` on a log row
  is refused. SecretNames colors each line by the card it turned up this way.
- **Two gates, the lobby-chrome split again.** `shared/tests/test_game_kit.py` reads the JSX for
  every element wearing a kit class and refuses a kit-owned property on any rule whose last
  compound names one of its co-classes or a kit class itself, with a `SANCTIONED` map that fails
  a row once nothing needs it (today: the phone-docked sheets — Pip Market's `.pm-actions`,
  SecretNames' `.sn-console`, Duel's opened log — and Spender's phone nobles row, which sheds
  its panel). It reads a `className` EXPRESSION as well as a plain string (every class word a
  `{"a" + (x ? " b" : "")}` or a template's `${}` arms can produce), and a selector that ends in
  a bare tag (`.or-log h2`) is resolved against the elements that tag reaches in the JSX — both
  were blind spots that let a repaint through. `gameKit` in `webapp/test/screens.mjs` enters ten
  vs-AI boards, plus SecretNames and Where Wolf? seated by two and three browser contexts
  through the invite link, and asserts the kit's COMPUTED typography and construction are
  identical across them. The second is
  not optional, and it proved it on its first run: Orbit's `.or-sideboards > section` and
  `.or-game .or-log h2` name no kit class, and they had put the log back on 4px corners and its
  title back in Chakra Petch while the text gate was green.
- **Extras stay off `fg-table` on purpose.** Box Puzzles is a game and wears it; Books, Notes,
  the four filters, Astral, Profile and Site health are reading and tool pages with no table,
  panel row or log. They already use the house faces and the kit buttons, and the text gate's
  typeface and repaint scans cover their directories.
- **ONE TOP BAR, everywhere (2026-12-21)** — `LobbyHeader` in `shared/lobby.jsx`, styled only by
  `shared/lobby.bar-css.css`. Its three shapes: a lobby (`onBack` + `user`); a GAME (`title` + `menu`),
  which is 49px tall whatever is in it, so a board gets the room (Dissonance, Pinch, Spender and Where
  Wolf subtract that number); and an EXTRAS page (`page` + `title` + `onBack`), which stays on screen
  and takes its sections as `<HeaderTabs>` children. Put page controls in `user`. The bar must sit
  OUTSIDE a padded container, so it reaches both edges. Extras pages use the house ground and gold:
  Bridge's own green theme went with its bar. **The button at the bar's left always says "← Back"**
  and `LobbyHeader` takes no label for it (`compact` + `onBack` is a board with a Back instead of the
  menu: a puzzle, a review). Any other way out names where it really goes: "Back to lobby", or
  "Back to Offline" in an offline game.
  Below the bar an Extras page uses `shared/extras.jsx`: `PageIntro` (one plain line at the left, a
  heading only where the bar does not already say it), the filter pages' layout (`FilterFind`, `xt-side`,
  `xt-table`: a sidebar when wide, a sticky search row and tap-open cards on a phone; a detail cell needs
  `data-l`, its label there), `xt-chip` for filter chips, `updatedOn` for a
  data date, and `xt` on the root, which lifts the small-text colors to a readable contrast. A
  lobby's empty History column is `LobbyNoHistory`. Five boards and nine Extras each had a bar of their own.
  Gates: `test_lobby_chrome_is_shared.py` (who mounts it, and no sheet repaints it), and in a browser
  `gameKit` (all twelve boards) and `extrasBar` (all nine pages, desktop and phone).

**A GAME THEMES ITS ROWS, NEVER THE KIT'S CHROME — and this is the rule every new game
has broken so far, because using the kit's class names and then restyling them from your
own sheet passes every check that existed.** Black Castle shipped 22 such rules: the
header bar, the identity band, the wordmark, the section titles, the row actions and both
shared modals, re-coloured to its own greens and re-set in Georgia. It used `lby-*`
throughout, pinned every column, wired its tabs and set its accent — so `test_lobby_kit.py`
was green — and the page still shared nothing with its eight siblings but its markup.
- **The line is CHROME vs MATERIAL.** Chrome is the furniture the SITE owns and is the
  same in every lobby: the top bar, the identity band, the section headers, the row
  actions, the create row, the phone tabs, and the two shared modals' panels. A game's own
  material is the card ground, the page ground and the WORDS — Orbit paints `.lby-card`
  over its starfield, CoC tunes `.lby-card-meta`, and every lobby writes its own row
  vocabulary and empty states. Theme those. If the chrome is wrong, fix it in `shared/`
  where all nine games get the fix, rather than patching your own copy — Black Castle was
  the only game whose Rules modal looked right, because it carried a private copy of a
  sizing rule the kit had simply forgotten, and that private copy is why the kit-level bug
  (a 300px book glyph in the other eight) went unseen for months.
- **`LobbyHeader` in a LOBBY takes `onBack` + `user`, and nothing else.** The wordmark is
  the band's job and Rules is in the create row, so passing `title`/`onRules` prints each
  of them twice. `title` + `menu` is the IN-GAME shape and stays.
- **Nothing but the kit's own columns may be a child of `.lby-cols`.** The phone tab bar
  hides columns by their `lby-col-*` class names, so a fourth child cannot be shown or
  hidden at all.
- **TWO GATES, and they cover different halves.**
  `shared/tests/test_lobby_chrome_is_shared.py` reads the sheets as text and refuses an
  appearance property on any chrome class, with a self-policing `SANCTIONED` map.
  `lobbyChrome` in `webapp/test/screens.mjs` walks all nine lobbies and asserts the kit's
  COMPUTED typography and geometry are identical across them — which is the half that
  matters, because the worst of this drift never names a kit class at all. Six of the
  nine sheets are concatenated AFTER the shared one, so
  `.blackcastle button{font-family:inherit}` — (0,1,1) against `.lby-back`/`.lby-cta`/
  `.cm-create` at (0,1,0) — stripped the Cinzel off every shared control in that game,
  and no scan of `.lby-*` selectors can see it. Only a rendered page can.

**REVIEWING A FINISHED GAME IS SHARED — `shared/review.jsx` (2026-12-21).** Every result screen
ends in `ResultActions` (Review game, Back to lobby), every History row has a Review button, and
both open the finished board under one bar, `ReviewHeader` ("<Game> — Review"; Back is the result,
or the lobby when you came from History, which adds a Results button). `useReview(over, roomId)`
holds the state, keyed by room, so leaving a table ends its review. **A new game wires three things**:
hide its result while `review.on`, swap its header for `ReviewHeader`, and pass
`review.fromHistory(id)` before it opens the room. Spender and Duel also STEP through the game, with
one set of controls (`ReviewSteps`: ◀ ▶, Final, and the arrow, Home and End keys). Guests may use
Spender's review route by player id, for finished games only; Where Wolf? ships `dealt_role` at OVER
only. Gates: `shared/tests/test_review_kit.py` and `gameReview` in `screens.mjs`, which concedes and
reviews a real game in each.

**THE LOBBY IS ONE SHARED LAYOUT — `shared/lobby.jsx` + its CSS, used by every table game.**
The column grid (`.lby-cols`), the card list (`.lby-list`), the rows (`.lby-card*`), the section
headers (`LobbySectionHd`), the empty states (`.lby-empty`), the turn pills (`TurnBadge`) and the
phone tab bar (`LobbyTabs`) all live there. **Spender was the last hold-out and was converted
2026-08-05**: the kit had been extracted FROM Spender for the other four, and Spender itself was
never moved onto it, so it carried a parallel `.game-card*` / `.section-hd` / `.empty-state` /
`.your-turn-badge` vocabulary — four rules byte-identical to the shared ones, five differing by a
pixel or 0.02rem, and only three real differences (the card hover, the muted note, the section-header
baseline). Converging also deleted CoC's dead pre-kit `.coc-card*` vocabulary and two of the three
shipped spin keyframes.
- **One responsive ladder, in the shared sheet**: 3 columns ≥1041px, 2 columns 761–1040 (History
  spanning below), 1 column + the tab bar ≤760. It replaced four hand-tuned copies that collapsed at
  1280/1040/—/980 and 780/760/720/640, which left **dead bands** where a lobby was one column with
  the tab bar still hidden — every section stacked full-length (Duel 721–1120px, Dontminion 641–980).
- **`.lby-cols` pins BOTH grid axes at every tier**, so a lobby's layout no longer depends on the
  order its JSX happens to render in. Spender needed that anyway (its DOM is Open, History, Active,
  so column-only placement wrapped Active to row 2 and it read as "pushed down"); making it the
  shared behaviour means no game has to remember.
- **An empty Active or History column is not shown (2026-12-22).** `LobbyNoActive`/`LobbyNoHistory`
  carry `lby-none`; the shared sheet hides their column with `:has()` and gives Open the room, and
  `LobbyTabs` drops a tab with no `count`. So pass the count of the rows actually shown, and use plain
  `.lby-empty` for a "Loading…" plate, or the column vanishes while it loads.
- **The screen before a room opens is `LobbyConnecting`**, and every create window reads the same:
  title `New Game`, button `Create Game`, rows Opponent (`VS Friend`, `VS AI`) or Players then Bots,
  then `AI Difficulty`, then the game's own.
- **A game's CSS must not set `display`/`grid-template-columns`/`gap` on its own lobby-grid class.**
  Every sheet but one is concatenated AFTER the shared one, so a base rule there out-orders the
  shared MEDIA rules and pins the lobby to three columns on a phone. CoC is the exception (its sheet
  comes first), which is exactly the kind of asymmetry that makes this worth stating rather than
  discovering. Per-game tuning goes through `--lby-list-max`, which works from either side.
- Where Wolf? keeps its own 2-column grid (it has no History column) but uses `.lby-list` like
  everyone else.

**A GAME CARD ROW IS THE KIT'S, DOWN TO THE ROW'S ANATOMY — three things a new game gets for free
and cannot get wrong by writing nothing** (all three enforced by `shared/tests/test_lobby_kit.py`,
because each was a per-game decision that looked reasonable in its own file):
- **The create button says `+ Create Game` in every lobby, and there is no prop to change it.**
  `LobbyCreateRow` had a `createLabel` prop and two games themed it (`+ Create Fight`,
  `+ Create Orbit`); the prop was removed (2026-10-09) rather than policed by a test. It is the same
  control in the same corner on every page; theme the rows and the create modal instead.
- **The actions rail is a GRID: buttons top-right, the turn pill UNDERNEATH them.** `.lby-card` is
  `align-items:flex-start` so Resume hangs from the row's top edge (centred, it slid halfway down
  the moment a row went to two lines). The pill's placement is `order`/`grid-row` in the SHARED
  sheet, not DOM order — every game emits the pill before its buttons, and `column-reverse` would
  have flipped the two-button Open rows (Cancel above Return) in passing. Flex was tried first and
  is wrong for a measurable reason: a wrapping flex container is sized by its UNWRAPPED max-content,
  so the rail kept reserving 207px for a 90px stack and still dropped below the title in a narrow
  column. **A game sheet must not set `display`/`flex-direction`/`grid-*` on `.lby-card-actions`** —
  all but CoC's sheet are concatenated after the shared one, so it silently wins.
- **An Active row names YOUR seat, via `LobbyMatchup`** — one seat per line, `(you)` on yours. Five
  lobbies printed the opponent alone (their Active list is `/games/mine`, so "naming yourself is
  noise"); Spender and CoC, whose Active columns are PUBLIC, always showed the full matchup. Two
  treatments of one row, decided by which endpoint a game happened to have. Where Wolf? is the one
  exemption and it is in the test: its `/games/mine` carries no names at all.

**AN ACTIVE OR HISTORY ROW SAYS WHICH BOT IT WAS PLAYED AGAINST — `LobbyBotTier`
in `shared/lobby.jsx`, fed by `core.rooms.state_ai_tier` on the server.** Every
lobby named the SEAT ("Aurelia (you) vs Nina (AI)") and never the STRENGTH, which
is the half History exists to record and the half that makes two vs-bot rows in
Active two different games. Every game's `save_game` has stored the tier beside
the seat since the day it got a bot; no lobby printed it anywhere but the create
modal that chose it.
- **It is TWO facts, and conflating them is the bug the shared reader exists to
  make unwriteable.** A tier is on EVERY blob, bot or not — each game writes
  `room.get("ai_difficulty", DEFAULT_DIFFICULTY)`, which defaults — so the SEAT
  decides whether a bot was at the table and the tier only says which. Reading
  the tier alone labels every human-vs-human row "Normal AI", which reads as a
  real fact and is unfalsifiable from the row. `state_ai_tier` also absorbs the
  two shapes that are not legacy and will not go away: Dontminion's `ai_players`
  LIST (one tier, several seats) and Spender's `ai_variant`, whose seat lives
  inside `game` rather than beside it.
- **The id is the server's, the words are the game's.** The component takes a
  wire id plus the game's own id→label map, because they are genuinely different
  words: Spender's four variant codes read Easy/Medium/Hard/Expert, and
  Dontminion's two bots are not difficulties at all but NAMES (Random, Money+) —
  a component that title-cased the id would print "Bmplus". That map must be
  DERIVED from the option list the create modal renders, never typed a second
  time; three lobbies kept a hand-written copy for their create summary, which
  is how a new tier arrives named in one place and unnamed in the other.
- The chip renders **nothing** without a tier, which is what makes it safe on
  every row unconditionally, and it owns its own ` · ` separator so six lobbies
  cannot each spell it. `shared/tests/test_lobby_bot_tier.py` derives its roster
  from the tree and fails the lobby (or the list endpoint) that does not carry
  it; `screens.mjs` covers the wire→words path end to end in `lobbyHistory` and
  `lobbyFinishSync`. **Where Wolf? has no bot and Rag Tag has one bot and no
  ladder, so both drop out of that roster on their own** — there is no difficulty
  to print. A game that later gains tiers joins the roster automatically.

**A FINISHED game leaves Active and joins History at the moment it ENDS, not when the lobby
next loads — `useFinishedGameSync` in `shared/lobby.jsx`, wired into every lobby.** The
columns paint from the `readLobbyCache` stale-while-revalidate copy, and that copy was last
written the last time the LOBBY was open — i.e. *before* this game started — so the game you just
finished sat under Active, and stayed out of History, until the lobby's own fetch landed (tens of
seconds on a cold backend). The hook fires once per room off `status === "over"`, drops the room
from the Active list (state AND cache, via `dropLobbyGame`) and re-fetches every list while the
player is still on the result screen. Two details are load-bearing: the re-fetch **waits ~700ms**
because not every game saves before it broadcasts, so a fetch fired straight off the "over" message
can beat the row's own `status='over'` write and read the game back as still active (the lobby's
on-entry fetch stays the backstop); and the History row is the **server's**, never synthesized on
the client — every game has its own row shape, each a fresh chance to show a wrong score.
`shared/tests/test_finished_game_sync.py` derives its roster from the tree and fails the lobby that
doesn't wire it (forgetting renders a perfectly normal lobby), and `screens.mjs`'s `lobbyFinishSync`
finishes a real Orbit room and asserts the CACHE while still on the result screen — reading it
before going back is the only thing that tells the fix apart from the on-entry fetch that masks it.

- **`LobbyOpenTitle` owns every Open-row title and seat pill.** It renders `Your game` for the
  host, `<host>'s game` for other viewers, and the occupied/max seat count from the backend's
  available count shape. Every lobby must use it; the shared lobby-kit test is the guard for
  future games, so do not hand-type a game-specific Open-row title.
- **`LobbyOpenActions` owns every Open-row seat lifecycle.** `seatStateOf` distinguishes the
  host, an already-seated guest, a full table, and a joinable table. Return/Resume always uses
  the per-seat reconnect token (or the matching account session); opening a room reserves the
  seat, and backing out to the lobby only closes the socket. A non-host may explicitly Leave
  while the room is still open; the host uses Cancel. Every game exposes the same authenticated
  `/games/{game_id}/leave` endpoint backed by `core.rooms.remove_open_seat`, and its frontend
  calls `shared/roomLifecycle.js`. A new game must wire these primitives before it can ship —
  never hand-write a Join/Return branch or release a seat on navigation.

**The lobby History list pages, and the cap is ONE number seen from two ends.**
`core.rooms.HISTORY_LIMIT` (50) is the SQL row cap in every game's `list_user_history`;
`HISTORY_MAX` in `shared/lobby.jsx` is where `useProgressiveList` stops revealing. They must be equal
and `core/tests/test_history_limit.py` asserts it by reading the JSX as TEXT (core may not import a
feature, and that holds for its tests); `shared/tests/test_history_limit.py` round-trips every
game's `list_user_history` through sqlite to prove the SQL honours the cap, newest first. The list shows `HISTORY_PAGE` (10) rows and reveals another
page when the reader scrolls the end into view — via a **SENTINEL + IntersectionObserver, not a scroll
handler**, because what actually scrolls changes with the tier (the column's own `.lby-list` at the
3-column tier, the page below it, and a third thing again once the phone tab bar takes over), and an
element clipped by an ancestor's `overflow` is correctly reported as not intersecting. Where Wolf? has
no History at all — it never had one.
**Deploy needs no expand/contract**: an old cached bundle renders all 50 at once, a new bundle against
the old server just runs out of pages sooner. Browser coverage is one `screens.mjs` block driving
Dontminion against a STUBBED `/games/history` of 55 rows (the hook is shared, so covering it once
covers the logic; each game's wiring is one line).

**Load-bearing invariants across every game:**
- **Pending sub-decisions are real game-state keys**, not transient message fields — so they survive
  saves/reconnects and are server-enforced (Spender `pending_noble_pid`/`pending_discard_pid`; CoC and
  Duel `pending_pid`/`pending_kind`/`pending`; Dontminion the same pair mirroring the top frame of its
  `pending` stack; WW `night_step`; Dissonance carries no sub-decision — its `phase` is the whole story).
  A stray `room_update` can't clear an unmet requirement.
- **The game dict is JSON-safe** (no sets anywhere; RNG persisted as lists in `rng_state`) → reconnect-
  and save/load-safe. **Persist the RNG only if something actually draws later** — WW spends all of
  its randomness in the deal, so its `rng_state` was 625 words nothing read and **89.5% of the row**
  (incompressible, so it survived zlib untouched while everything around it shrank ~8x). It is now
  not persisted, guarded by a test that plays a full game with the stdlib RNG booby-trapped.
- **An undo snapshot must store a POSITION in the move log, never a copy of it.** `save_game` persists
  the snapshot with the game, so a copied log is written twice on every save and the duplication grows
  all game — it was measured at half the stored blob in CoC and 487KB→150KB in Dontminion. All three
  games that have undo now store an offset (Dontminion `_log_len`, Duel `_log_len`, CoC `moves_seq`).
  **A length only works if the log strictly APPENDS**: CoC's prepends and caps by evicting the tail, so
  at the cap its length stops moving and a length delta silently restores nothing — it needs a
  monotonic counter. Check which shape a log has before copying the pattern across.
- **At-rest compaction is a PERSISTENCE BOUNDARY, never a change to the live dict.** Each game has a
  `persist.py` with `compact_state`/`expand_state`, and **`_encode_state`/`_decode_state` in its
  `main.py` are the only codec sites — every read must funnel through them** (offline tools included:
  Spender's `ai/serving/replay.py` and Dontminion's `tools/replay_prod_saves.py` both expand). The
  live dict, the wire, the engines, the bots and the Rust parity fixtures all keep the verbose shape.
  Blobs carry a `_c` marker, so pre-compaction rows load untouched and need no migration.
- **`rng_state` is the sleeper cost, and you must pack EVERY copy in a blob or none.** 625 words of
  Mersenne noise is incompressible, so it survives the ~8x zlib around it and dominates the row
  (27–34% of a Dontminion blob, ~59% of a Duel one counting the snapshot copy, 90% of a WW one).
  `core.rooms.pack_rng` halves it. But a game and its undo snapshot(s) hold near-identical states
  that zlib was already deduping — packing only the live copy destroys that dedup and the row comes
  out **+49.5% BIGGER than doing nothing** (measured on Duel). Reach every snapshot: Duel
  `turn_undo`, Dontminion all 30 `undo_stack` entries, CoC `turn_undo`.
- **Measure compaction AFTER zlib, and beware marginal costs.** Removing one key at a time
  under-reports anything that has a near-duplicate elsewhere (Duel's `rng_state` marginal reads 1.8%;
  the pair is ~59%). Use a cumulative strip-down to see what is really in a blob.
- **…but a stored RATIO is a measurement, not an invariant — never assert on it tightly.** Its
  denominator is the compressor, not the codec: the same CoC blobs read 0.660 at zlib level 1 and
  0.755 at level 6, and **Python 3.14's WINDOWS build ships zlib-ng** rather than stock zlib (the Linux image — prod and CI — is stock zlib 1.3.1, so moving prod to 3.14 did NOT close this gap). All four games'
  `test_compaction_actually_shrinks_the_blob` guards were written against CI's zlib; CoC's sat 0.005
  under its threshold, so it passed CI and was red on every dev box, and Dontminion's/Duel's margins
  were smaller than that swing. A size guard needs a DETERMINISTIC axis (raw bytes) for the tight
  bound, with the stored bound left loose — and the real no-op detection belongs in a STRUCTURAL
  test (CoC `test_every_tile_in_the_game_is_reached`, Duel/Dontminion's packed-snapshot tests),
  which no compressor can move.
- **Move logs are already as small as they get — do not relitigate this per game.** They are the
  biggest single item in CoC (33%), Duel (28%) and Dontminion (58–67%) rows, but they are hugely
  repetitive and zlib handles it: Dontminion card-names→indices was raw 104,863→93,436 but stored
  only −2.8%; CoC pid→seat-index was −0.5%. Capping instead trades scrollback history (CoC) or breaks
  seed+log reconstruction (Duel `replay.py`) — a product decision, not a compaction one.
- **Anything that nests a whole-game snapshot defeats per-field wire redaction.** CoC's `turn_undo`
  carried its own copies of the four hidden keys (`supply`/`black_supply`/`goods_supply`/`rng_state`)
  and shipped the ordered supply + `rng_state` to every client despite the top-level redaction being
  correct — the 2026-07 audit fixed the top level and missed the nested copy (`turn_undo` is itself
  the fifth `_HIDE` entry today). A redaction test built on a synthetic game dict cannot catch this;
  assert against the whole SERIALIZED payload of a REAL in-progress game.
- **AI turns run in a thread pool, never under `ROOM_LOCK`.** `_schedule_*_turn` snapshots under the lock
  → releases → runs the search via `loop.run_in_executor` → re-locks → re-validates turn/phase hasn't
  changed → applies → saves + broadcasts outside the lock. **OUTAGE LESSON (do not regress): never loop
  heavy synchronous engine work under `ROOM_LOCK` on the event-loop thread** — a CoC rewrite that did
  ~12 sync bot turns + ~12 DB saves under the lock hung the loop and took prod down.
- **An HTTP route is plain `def` unless it needs the loop** (2026-09-25). FastAPI runs a `def`
  route on its thread pool; an `async def` one runs ON the event loop every game socket shares,
  so each synchronous DB call inside it (a Turso network round trip) paused every live game — ~70
  lobby/auth/Books routes did this, and login ran 200k PBKDF2 iterations there. A route that takes
  `ROOM_LOCK` or reads a live room stays `async` and moves each blocking call onto a thread with
  `await asyncio.to_thread(fn, ...)`. `core/tests/test_routes_off_event_loop.py` derives the
  roster and fails the offender. `SlidingWindowLimiter` is locked for the same reason.
  **CPU counts too, not just I/O**: Spender's and Duel's `/review` routes REPLAYED the finished
  game on the loop (Spender 30–250ms with the values overlay, Duel ~50ms, on a dev box — several
  times that on the free instance), so every Review click paused every live game. Both builders
  now run through `asyncio.to_thread` and are on that test's roster.
- **…and the thread pool only helps if the DB client RELEASES THE GIL — `libsql` did not**
  (2026-10-08). libsql 0.1.11, the newest release, holds the GIL while it waits on Turso, so a
  Turso call stalled in a WORKER thread froze the loop exactly as if it ran on it: the Site
  Health alert "the event loop has not run for 24s" arrived in the same minute as a Turso
  storage (S3) error on `POST /boxpuzzles/solve`, a plain-`def` route. Measured: a hung server
  froze the loop >60s through libsql and 0.10s through `http.client`. Hence `_HranaConn`, and
  `test_a_stalled_turso_call_in_a_thread_does_not_freeze_the_loop`. **Never put a DB driver
  back on the request path without re-running that test against it.** Its idle keep-alive connections
  are pooled across ALL threads (2026-12-21); per thread, each request of a page load opened its own TLS
  connection. One in use is out of the pool, so two threads never share it. Each Turso request has
  a 20s socket timeout (`TURSO_HTTP_TIMEOUT`), so no call can hang forever (libsql's could).
  **What is and is not on the loop now (2026-10-08).** Game WRITES never were: every game's
  `save_game` hands the row to a one-thread `_DB_WRITE_EXEC` (they froze the site only
  because libsql held the GIL from there). The account and token READS a WS handler makes
  on join/reconnect are on threads too — `get_user_by_session` via `to_thread`, and a
  reconnect token through `core.auth.consume_reconnect_token`, which validates AND marks it
  under a lock: the two sync calls were single-use only because nothing ran between them
  on the loop, so two separate awaits would let one token reconnect twice
  (`core/tests/test_reconnect_consume.py` races it, and fails with the lock removed).
  `test_routes_off_event_loop.py` holds every `async def` in a game server to that.
  **Room LOADING is off the loop too (2026-11-12) — `core.rooms.locked_room`.** The first
  touch of a room after a restart reads its row, and every game did that synchronously
  as the first statement inside `async with ROOM_LOCK:` (105 call sites across the twelve
  servers, Spender's four included). Neither obvious `to_thread` placement works: reading
  WHILE holding the lock queues that game's other tables behind one cold room, and
  reading BEFORE the lock and installing the result lets a stale copy overwrite a room
  that went live meanwhile. So a handler writes `async with _locked_room(rid) as room:`,
  and the shared loader (1) runs the game's `_read_room` — DB read + build, never touching
  `ROOMS` — on a thread with the lock RELEASED, (2) shares one in-flight read per room
  (keyed by loop, `ROOMS` dict and id; shielded, so a waiter whose socket closes does not
  cancel it for the others), (3) installs only after a RE-CHECK under the lock (a room
  already live wins, always), and (4) retries if the room was dropped from memory between
  the install and the handler's acquire, as the old reload-under-the-lock did; a load
  that found no row is not retried. The lock is passed per call, never captured — the
  root conftest swaps every `ROOM_LOCK` per test. `load_game_to_memory` survives only
  as a SYNC wrapper for tests and offline tools; tests stub `_read_room`.
  Gates: `core/tests/test_room_loading.py` (the race, the shared read, the drop-and-
  reload, the cancelled waiter, the stall — the race test goes red with the re-check
  removed, the shared-read test with the dedup removed, the stall test with a sync
  read), `shared/tests/test_room_load_off_loop.py` (each game's real leave route: a
  hung read of a cold room never delays a live one; roster from the registered routes),
  and `test_routes_off_event_loop.py`, which now refuses any CALL to `_read_room` /
  `load_game_to_memory` / `_ensure_room_loaded` inside an `async def` of a game server
  and requires every server to define and enter `_locked_room`. One window it does not
  close: a lobby cancel deletes the row outside the lock, so a read that began before
  the delete can still install the room it read (the same class of race the cancel
  path already had with a concurrent join's save).
- **A dropped socket must RETRY, or "Reconnecting…" is just a word.** Four of the six
  socket games rendered that label off `!connected` and did nothing about it, so a blip
  left the game frozen until the player reloaded — and in a vs-bot room it is worse than a
  stale view, because the bot's turn is only re-driven when a client reconnects
  (`_handle_reconnect` re-triggers the scheduler), so the BOT stops too. The retry must use
  the `reconnect` action (not `join`), back off (2s, 4s, … capped at 8s) and never give up —
  a Render cold start alone is 30–50s — and must also fire on `visibilitychange`, because
  iOS kills a backgrounded socket WITHOUT firing `onclose`, leaving `connected` a stale
  `true` that no backoff loop will ever notice. **So the focus nudge must read the socket's
  readyState, never `connected`** — every copy (the hook included) used to return early on
  `connected`, which made it a no-op in exactly that case. One implementation:
  **`shared/useGameSocket.js`** owns the browser half of the connection for all twelve games: the
  socket, `send`, `connected`, the retry (`useAutoReconnect`), and the check that a closing socket is
  still the current one, because `connect()` closes the old one first and its late `onclose` would
  otherwise mark a live replacement as down. `useSeatSocket` adds taking a seat and its room token,
  for a game with nothing special there. A game never builds its own socket;
  `shared/tests/test_auto_reconnect.py` refuses one, and `socketDrops` in `screens` cuts every game's
  connection and waits for it to come back. Boss Rush co-op is the exception (its own lockstep protocol).
- **A connection can die without closing** (Wi-Fi to cellular, sleep), and the page then showed a
  live table for good. `shared/heartbeat.js` sends `{"action":"beat"}` every 15 s and treats 8 s of
  silence as a drop. It starts only when the welcome says `beat: true`, so either half may deploy first.
- **A broadcast goes through `core.rooms.fan_out`**: every seat at once, and a socket that has not
  taken a message in 5 s is closed. One at a time, one stalled player held up the table.
- **Stale-socket disconnect guard**: the WS `finally` only removes a socket / deletes a room if
  `r["sockets"].get(pid) is websocket` (the exact object for this handler) — prevents a reconnect race
  (WS1→WS2) from deleting the live room.
- **Cancel/delete must use SELECT-then-DELETE, not `cur.rowcount`** — the libsql wrapper doesn't expose
  `rowcount` (it raised → 500'd the cancel endpoint in prod).
- `_schedule_*_turn` is safe to call any time (internal guards no-op when it's not the AI's turn / not
  playing) — deliberately called after reconnect to unstick socket-dropped games.

---

## Cross-game AI facts (do not relitigate — per-game tiers in each package's `CLAUDE.md`)

- **A client-WASM worker pool must NEVER take every core.** The search is CPU-bound; a pool that pegs
  all of them starves the browser's main/compositor/raster threads and the animations stutter while the
  AI thinks. Each game sizes its own pool by hand, so the rule has to be re-applied every time: Spender,
  Duel and Dissonance all `max(1, min(hc-1, 4))`, CoC `hc<=4 ? max(1, hc-1) : min(hc-2, 8)`. Spender had
  it; **Duel and CoC shipped without it for months.** Only bites at ≤4 cores (the caps dominate above
  that) — and the `max(1, …)` is load-bearing, not decoration: a bare `min(hc-1, 4)` on a single-core
  phone asks for a pool of ZERO workers, which is the server bot wearing the Hard label. All four
  clamp today; keep the clamp when adding the fifth.
- **Determinization is a correctness requirement, not a strength knob** — the AI holds the real game
  dict server-side, so it must resample everything it can't legally see (decks, opponent blind reserves,
  future dice), canonicalizing each pool before reshuffling so the search provably can't read hidden order.
- **Scoring BOTH seats with the same eval and subtracting makes denial fall out of the search for free**
  — no "contested-card" knob (Spender `v_state`, Duel `_standing`, CoC via `heuristic::value`).
- **A resource must not out-score what it converts into** (privileges/gold/reserves vs their sink) — the
  documented buy-nothing / hoard-forever collapse.
- **Break MCTS visit ties by mean value, not first index** — Splendor/Duel have no turn limit, so a
  plain `max(visits)` bot takes tokens forever and the game never ends.
- **Static-vs-rollout leaf is game-specific and MEASURED, never assumed:** Spender/Duel → static leaf
  beats rollout (A/B by equal *time*); CoC → a short rollout is needed (delayed payoffs). The repo has
  opposite precedents on purpose. Note the cost side doesn't transfer either — rollout is ~free behind
  Duel's attention leaf but expensive behind a heuristic one.
- **The strength lever is SEARCH (sims throughput and search *soundness*), not eval re-weighting** —
  every eval-weight and eval-feature tuning campaign saturated. Duel's 2026-07-26 coherent-search and
  minimax fixes are the current proof that soundness bugs can hide under noise for a whole campaign.
- **A client-served tier degrades PER DECISION, never per game.** The server arms one decision, waits
  out a watchdog, and plays it itself if the browser does not answer — an unarmed client, a stale reply,
  an illegal move and a closed tab are all the same path. The armed request lives in ROOM STATE so every
  re-broadcast and reconnect re-ships it, and the opt-in is cleared when the socket drops
  (`release_socket(disarm_client_ai=True)`) so a room never waits on a tab that is gone. Duel, CoC and
  Dissonance all run this shape; **the move is re-validated against the engine on arrival**, which is the
  whole reason a client-side AI is safe.
- **THE CREATE MODAL'S DIFFICULTY DEFAULT IS THE TIER THAT PLAYER LAST PLAYED, in every game with a
  bot** — `useLastDifficulty` in `shared/lobby.jsx`, keyed per game and per identity, written where
  the vs-AI game is CREATED (not from the picker's `onChange`) and validated against the tiers the
  picker currently offers. A new game with an AI opts in with one line;
  `shared/tests/test_ai_difficulty_memory.py` derives its roster from the tree and fails the one
  that doesn't, because forgetting compiles and renders a perfectly normal-looking picker.
- **Benchmark offline only** (per-game `ai_selfplay` / arena / gate bins) — never in a serving path.
  Judge with CRN paired arenas + a mirror sanity that must read exactly 0.5000; the ship criterion is
  EQUAL-TIME, not equal-sims.
- **A measurement harness must reproduce the SERVING shape.** Duel serves a 4-worker root-summed
  ensemble; a whole campaign of single-tree numbers had to be re-confirmed at `--pool 4`.

---

## Testing

- **The suite is defined ONCE** in `pytest.ini` `testpaths`. Python CI runs the bare `pytest` on
  every push and pull request; an automatic Render deploy waits for that exact successful run,
  so the main push no longer runs the whole suite (5,567 tests on 2026-12-21) twice. The manual Render workflow remains
  self-contained and runs the same bare command as a fallback.
- **Tests of OFFLINE AI tooling live in `games/<game>/research_tests/`, outside `testpaths`**
  (2026-10-09). Orbit's league / promotion / neural / value campaigns and offline sampler, Dontminion's
  unshipped champion search, and Spender's self-play trainer — code the server never imports. They
  were ~4% of the tests and ~30% of the suite's CPU. `.github/workflows/research-tests.yml` runs them
  (`pytest games/*/research_tests`) whenever that code changes, weekly, and on demand; they are
  excluded from the Render deploy trigger. **A test of code that SHIPS goes in `tests/`**, including
  research-adjacent ones that guard a served artifact (`test_ai_leaf.py` pins the Python reference of
  the Rust leaf the browser runs; `test_ai_foundations.py` keeps the observation-boundary half).
  `core/tests/test_no_conditional_skips.py` also fails on any `test_*.py` that no suite collects, with
  an `EXPLICIT_ONLY` map for the two torch-only Orbit files run by hand.
- **Frontend unit tests: `npm run test:unit` (`webapp/test/unit/`, plain `node --test`, no new
  dependencies).** They cover the pure shared modules — the router's path grammar and dedup/popstate
  contract, the lobby-history refresh rules, the seat-leave request, bot-tier labels — and run first
  in the Pages build job and in the pre-push hook's frontend gate. Prefer a unit test here to a
  `shared/tests/` text scan or a `screens.mjs` block when the thing under test is a function.
- **The suite runs PARALLEL by default (`addopts = -n auto`) — 6m41s → ~1m04s, and `pytest-xdist` is
  a required dependency, not an optional one.** Two things were wrong, and they are different
  problems worth telling apart:
  1. **It was pure CPU pinned to one core** — 6m41s wall against 6m23s user, three cores idle.
     `-n auto` alone was ~3x and needed no test changes (every DB test already takes a `tmp_path`
     or `:memory:`; the WS connect throttle is per-PROCESS, so workers split that budget instead of
     contending for it; the root conftest's deck restore was already order-independent). `-n0`
     turns it off for `--pdb` or live output.
  2. **Two tests were 46% of the whole suite**, and under `-n auto` the longest one is the wall
     clock — so a parallel suite makes the slowest single test the thing worth measuring, which is
     what turned these up. Both were accidental cost, not coverage:
     - `test_soak.py::_fingerprint` re-`json.dumps`ed the WHOLE game dict per move, and the LOG
       grows: on the King's Court chunk that is 12k entries and a 1MB dump re-serialised 6000
       times — **88s of the test's 112s inside `json.iterencode`, against 21s of actual engine**
       (70.5s → 5.3s). The log is append-only, so its identity is `(length, last entry)`, and
       every entry is still round-tripped once for JSON-safety.
     - `test_bot_champion.py::test_champion_finishes_a_game` ran the research tier at its shipped
       12 paired rollouts per candidate buy — 116s to assert *a game finishes* (116s → 24s at 3).
  **The lesson to carry, not the numbers: profile the slowest test before assuming it is doing
  real work.** Neither of these was covering anything at the cost it charged, and a serial suite
  hid both in the aggregate.
- **Rules/engine unit tests are the most valuable to protect** — each game has them (per-package
  `CLAUDE.md` lists what each covers), plus `core/tests/` (db/auth/ratelimit/retention, in-memory
  sqlite) and Books `tests/` (17, in-memory DB).
- **ZERO STATE-REACHABILITY skips, repo-wide — keep it there** (`pytest.skip` / `skipif` / `xfail`). A
  test that can't reach the state it means to exercise must FAIL, not opt out: a skip is a green tick
  over a test that proved nothing, and the failure it hides looks like a pass in CI. All three that
  existed were real holes — a guessed frame option id that skipped when the guess missed (it swallowed
  a live engine regression during a fix), a hardcoded `range(13)` parametrize whose skip only guarded
  the roster SHRINKING (the next expansion's kingdoms would have gone unsoaked in silence — derive the
  count from the data instead), and a "no seed produced the position" bail. For a SAMPLED choice,
  assert every branch rather than only the interesting one.
  **This rule said "ZERO conditional skips" and was simply FALSE — there were two, and the wording is
  what let them sit.** Worth stating because the rule's whole value is that a reader can trust it: once
  it is inaccurate, someone grepping `skipif` finds hits and cannot tell sanctioned from drift, so the
  rule stops being enforceable by reading. Both were `importorskip`, and they were different problems:
  - `test_train.py`'s `importorskip("numpy")` was **vacuous** — numpy is a hard requirement imported
    unconditionally by five serving modules, so a numpy-less checkout dies at collection and the guard
    could never fire. **Deleted.** A guard that cannot fire is worse than none: it documents an
    optionality that doesn't exist.
  - `test_az_actions.py`'s `importorskip("torch")` is **kept, deliberately, and is the one carve-out**:
    an OPTIONAL-DEPENDENCY guard over code that does not ship. It covers `SpenderNet` in
    `ai/offline/net.py` — the AZ/variant-Z *training* stack, imported only by `train_az`/`arena`/
    `az_vs_h2`/`bootstrap_train`. Variant Z is retired, and the path that still serves it to old saves
    is numpy (`infer_np` + `az_model.npz`), never torch; `ai/offline/` is never imported by the server
    and is deliberately outside the deploy path filter. **Verified 2026-08-07 by installing torch and
    running it: it PASSES** (the file goes 13+1skip → 14, the suite → 3273/0), so it is not hiding a
    regression. Making it run in CI costs a torch install — 4.6GB from PyPI (CUDA build), a few hundred
    MB for the CPU wheel — against a suite that now runs in ~50-80s, to cover code that cannot reach
    prod. **And it must NEVER go in `games/spender/requirements.txt`**, which is the SERVER's
    requirements: the Dockerfile installs that file into the prod image.
  The distinction to carry: a skip over code that SHIPS is a hole; a skip over an optional dep for
  non-shipping research code is a cost decision. If you add a second carve-out, add it here — an
  unlisted `skipif` is drift by definition.
  **The rule is now MECHANICALLY ENFORCED — `core/tests/test_no_conditional_skips.py`**, because a
  rule whose only enforcement is prose is enforced only by whoever re-reads it, and this one had
  already drifted to prove it. It walks every module `pytest.ini` collects plus every
`games/*/research_tests/` module and fails on
  any `skip`/`importorskip`/`xfail` call or `skip`/`skipif`/`xfail` mark outside its `SANCTIONED`
  map, so **a new carve-out must be added in TWO places — that map and this rule.** Two things about
  it are load-bearing and are the local versions of lessons already paid for elsewhere: it parses the
  **AST, not text** (the regex version of the `lost_track` guard scanned a 6-line window and comments
  pushed two real sites out of it — and here two modules DISCUSS `pytest.skip()` in prose, which a
  text search would flag), and its roster is **derived from `testpaths`** rather than hand-written,
  since a hardcoded list only guards the tree SHRINKING and a new test package would join unguarded —
  the `range(13)` bug's exact shape. A second test asserts the sanctioned skip is still *found*, so a
  broken walk or a stale row fails instead of quietly passing. Verified non-vacuous against all four
  skip forms plus a comment-only mention.
- **CI runs `core/tests/` first; Render deploy is gated on tests.** Frontend deploy is gated by
  `npm run test:unit`, `npm run smoke` AND `npm run screens`.
- **`npm run smoke` REACHES THE FIRST SCREEN WITH NO BACKEND, AND NO FURTHER — it is not game render
  coverage.** It asserts Home with a stored identity AND with none (a new guest), the sign-in screen at
  `/login`, the Duel and Dontminion lobbies on a deep link and a Spender room link's join state, all with no server at all (the boot lands from
  local state — see "THE FIRST SCREEN NEVER WAITS FOR THE SERVER"). Until 2026-11-12 the shell pinged
  the backend before it routed, every smoke route sat on the loading screen, and the most smoke could
  say was "something rendered"; a ping creeping back in front of the landing now turns it red. It still
  never plays a game, opens a working socket or reads real data, and catches a blank page, a bundle that
  throws at load, and layout shift. **It refuses a port that is already serving** (4188, or
  `SMOKE_PORT`): its own preview is `--strictPort` and exits quietly, so a leftover `vite preview` from
  another worktree used to be tested IN PLACE of this build, and passed or failed on someone else's code.
  That stranger was smoke's own leftover: it spawned the preview with `shell: true` and `kill()`ed only
  the shell, so vite outlived every run. It now reaps the TREE (`taskkill /T`), as `screens.mjs` does.
- **`npm run screens` is the real render gate** (`webapp/test/screens.mjs`): boots the actual backend,
  builds, serves on **5173** (load-bearing — `core/config.py` only allowlists that port for CORS;
  anywhere else the fetch is blocked and the app hangs on the loader; `SCREENS_PORTS=8011,5183` moves a
  run off 8000/5173 with the bundle and CORS to match, so two checkouts can test at once), seeds a guest identity, and
  asserts each game route mounts ITS OWN markup (`.duel`/`.coc`/`.ww`/`.bk-app`), fetches its lazy
  chunk, and logs no page errors. Proven to work by injecting a mount-time throw into WhereWolf:
  **smoke PASSED, screens FAILED** with the exact TypeError. It builds first on purpose — a failed
  build leaves the previous working `dist/` in place, which once made a broken change look green.
- **CI runs `screens` on FIVE machines at once (three until 2026-12-21): `SCREENS_SHARD=i/5`.** It was
  6m43s of an 8m16s Pages deploy on one runner. Unit tests and smoke run in their own `quick` job. Each shard runs its share of BOTH lanes (so the lane rules below hold
  per machine), balanced by `BLOCK_SECONDS` (measured times; a block missing from it counts 10s), and the
  split is checked to cover every block exactly once before anything runs. The production bundle builds
  in its own job alongside, and deploy needs every shard green. Refresh `BLOCK_SECONDS` from a full run's
  `── block (Ns)` lines if the shards drift uneven; a stale number only unbalances them.
- **CI skips blocks a change cannot affect (2026-12-21) — `ciPlan` in `webapp/test/affected.mjs`.** A
  change inside ONE feature runs that feature's blocks plus every block RECORDED as opening its screen
  (`test/screens/visits.json`); anything in `shared/`, `shell/`, `webapp/`, `core/`, or a feature file
  something outside the feature imports statically, runs everything. The comparison is with the commit
  that is LIVE (`version.json`), so a failed deploy's changes are not skipped by the next push, and one
  `scope` job decides for all five shards. The record is checked on every run: a block that opens a
  screen it does not name fails, and the fix is `SCREENS_RECORD_VISITS=1 npm run screens -- --only=<block>`.
- **`screens` blocks live in `webapp/test/screens/<area>.mjs`** (one file per game or area, helpers in
  `harness.mjs`); `screens.mjs` is only the runner: lanes, shards, the roster checks.
- **`screens` runs its blocks (54 on 2026-12-21) in TWO LANES, and a new block MUST be listed in one** (`laneA`/`laneB`
  in `screens.mjs`; at ~20 blocks it cut 116s to ~60s). The split is not arbitrary and is not
  "parallelise everything": a client-WASM pool takes `max(1, min(hc-1, 4))` workers, so **lane A holds
  every block that arms a pool (Dissonance Hard + the FOUR offline blocks) plus the two that measure
  frame-level TIMING** (skat's panel recorder; the beat block's per-trick dwells, which want ≥550ms out
  of a 700ms hold) — two searching blocks at once oversubscribe a 4-core box. Lane A's ORDER matters
  too: the offline blocks run first so the beat block lands in the tail with the machine nearly to
  itself (measured shortest dwell 691–699ms of 700, i.e. the margin is intact) — **on an UNSHARDED
  run only**: under `SCREENS_SHARD` each share of lane A is ~25-50s against ~115s of lane B, so beat
  always runs beside lane B blocks, which is why its dwells are now timed off DOM mutations rather
  than frames (2026-11-25, reliability log). Lane B holds the
  DOM/geometry blocks, which assert settled layout rather than elapsed time. **Forgetting to list a
  block compiles, runs and PASSES with that block never executing** — a green tick over coverage that
  did not happen — so the harness derives the roster from its own source and fails on any orphan
  (verified non-vacuous by dropping one). The beat block DID turn flaky once, and moving `dmCardFace`
  into lane A was not the fix — under sharding it only moves which lane B blocks beat overlaps. Its
  dwells are timed off a `MutationObserver` now, which load can only lengthen; the per-frame
  ("as painted") dwells are still printed. Output is buffered per block and flushed as one group with its
  wall time, because two lanes logging line-by-line interleave into noise.
- **`screens` runs the backend with `GAMES_DEAL_SEED` set, so its deals are REPRODUCIBLE — and that
  was the single largest cause of failed Pages deploys.** Of the 15 failures in the 500 runs to
  2026-08-28, 11 were this gate, and the ones that were the HARNESS rather than the product were one
  bug wearing four hats: *an assertion that holds on SOME deals*, written green locally and drawn red
  in CI. Four of them went red→green with the application code **byte-identical** — `807155f` (piles
  sampled after a round that ended early), `d1bdc1e` (the Double prompt only fires when the bot wins
  the auction — "real, just rare"), `408bf9e` (a price row that populates depending on which seat
  opened) and `8726c31a` (a regex that collided with the one fighter whose honest output looked like
  the bug). `core.rooms.deal_rng` makes a deal a pure function of who is at the table and
  `core.rooms.bot_seed` does the same for each bot decision — **both halves are needed**: pinning the
  deal alone still branches at the first bot choice, which is exactly what `d1bdc1e` was. The key is
  the sorted player ids, never the room id (generated) and never a global counter (the two LANES hand
  one out in interleaving order, so the same block would draw a different hand every run). Wired into
  Dissonance and Rag Tag, which account for all 11; any other game is one line at its `_start_new_game`.
  **How far that reaches differs by game, and the difference is the SIMULTANEITY, not the seeding.**
  Dissonance is turn-based, so its positions advance deterministically and a seeded run replays whole.
  Rag Tag is simultaneous, so `_position_key` legitimately includes WHO HAS ALREADY SUBMITTED (it has
  to — that is the stale-move guard) and whether the bot is scheduled before or after the human's
  submission lands still moves its seed: the DEAL is pinned, the bot's draft picks are not. Do not
  "fix" that by keying the bot seed on something staler; the guard needs the live position. It is why
  the Rag Tag block's checks are written to hold for ANY fighter, and why the two that cannot be are
  steered and asserted rather than sampled (below).
  **UNSET IN PRODUCTION**, where the unset path is the expression each caller used before — a bot that
  answers every identical position identically is one you can learn by rote, and a seat that could pin
  the deal in a hidden-info game would know the deal. `core/tests/test_deal_rng.py` guards both
  directions.
- **THE RUNNER'S FONTS ARE NOT YOUR FONTS, AND THE GAP IS ~27%, NOT "A HAIR" — measure it before
  budgeting against it.** Every Pages failure in the 26 days to 2026-09-14 was this gate (8 of 8),
  and the 09-13/14 cluster was a layout that fitted by 1.69px here and overflowed on CI: the same
  five glyphs measure 28.4px on Windows and 36.1px on Ubuntu, i.e. **3.85px per side**. An "it fits"
  assertion with less margin than that is a coin flip that lands green locally every time, and a
  first fix that trimmed ~6px against a GUESSED difference shipped and failed again at 0.95px.
  Two rules fall out: prefer a **font-independent lever** (row geometry, dropping a glyph at a
  breakpoint) over a font-denominated one; and assert the **CLEARANCE, not the absence of overflow**
  — a 1px tolerance rates "fits by 0.69px" and "fits" identically, which is precisely the
  distinction that failed the deploy. Detail + the validated glyph model: `docs/deploy-reliability-log.md`.
- **A FAILING SCREEN CHECK EMITS A GITHUB ANNOTATION** (`runLane`, one site). The Actions logs API
  needs auth even on a public repo, so before this the reason a deploy went red was readable only by
  someone who could sign in and unzip a log. Annotations are public. Keep the `detail` argument of
  every `check` carrying real MEASUREMENTS, not just the ids of the things that failed — that string
  is now the whole diagnosis.
- **A FRAME RECORDER IS AN ASYNCHRONOUS OBSERVER OF A SYNCHRONOUS FACT — never answer a
  question from it that the DOM can answer.** Two blocks install a `requestAnimationFrame`
  panel recorder to catch a one-frame blink. `dissonanceSkat` then asserted that a round had
  FINISHED out of the recorder's log, while its play loop broke on a `.dis-result` `count()` —
  which sees the DOM React has already committed, whereas the tick that RECORDS it runs at the
  next frame. Locally that gap is ~16ms and invisible; on a loaded 4-core runner `__panels` gets
  read inside it, and the deploy goes red with the round having played out perfectly (Pages,
  `a547428d`). The tell was the render gate coming in at **178s against 180-189s on the four
  passing runs before it** — a board that never moved cannot be FASTER than one that did, so the
  loop had not waited at all. Split by what each thing knows: the **product** off the DOM, the
  **property** that needs frames off the recorder, and the **instrument's own liveness** asserted
  in between (a tolerant `iRes <= 0 ||` is vacuous exactly when the recorder is blind). Give the
  sampler a bounded wait, not a coincidence — the clearance here was zero, the same shape as the
  CI-font cluster and the rules-modal focus race. The other two recorders were audited in the same
  pass: `dissonanceBeat` was never at risk (its check is already written tolerant, and it drops the
  last dwell for want of a successor), while `orbitPlay`'s deep-link check had the identical
  zero-clearance read and now waits for its observer too. Detail + measurements:
  `docs/deploy-reliability-log.md`.
- **A HARNESS WAITS FOR THE THING, NOT A DURATION — and `SCREENS_SLOW_FRAMES=150` is how to
  find the ones that don't.** It makes every frame on every page take that long (what a stalling
  compositor does to a loaded runner), and it turned a 1-in-6 `orbitPlay` flake and a "flaky"
  `offlineDissonance` into deterministic failures; busy cores and Chrome's CPU throttle
  reproduced neither. Poll for a reply, wait on the page's own frames for anything scheduled by
  frames, wait for a POSITIVE change rather than sleeping for it, scope a click to the thing
  you mean (a page-wide `.play` card picked up a swap card mid-render), and before a "nothing
  replays" check wait for the last thing to LEAVE. Checks that are ABOUT elapsed time
  (`dissonanceBeat`'s dwell) fail under it by design — triage those out. Detail:
  `docs/deploy-reliability-log.md` (2026-09-25, 09-26).
- **`NaN` PASSES EVERY `>` COMPARISON, so a geometry check must assert its ROSTER before its
  geometry.** `getComputedStyle` on a node that has left the DOM returns empty strings, so a card
  caught mid-rerender measures NaN and sails through every bound while proving nothing. The tell was
  a measured count drifting 90 -> 89. Same family as the `range(13)` parametrize and the vacuous
  `importorskip`: a check that cannot fail is worse than no check.
- **A seeded deal makes a CONDITIONAL check permanently vacuous instead of eventually covered, so it
  has to be steered and then ASSERTED.** Rag Tag's board-panel block has two checks that only fire if
  the drafted four include a ring (Joan) or Characters (the Fey Folk); the random draft used to reach
  them eventually, and pinning the deal parked one at zero for good. The harness now DRAFTS for them
  and fails if either count is zero — steering you cannot trust without the assertion, which was
  verified non-vacuous by dropping the preference and watching it go red. Check the same thing before
  seeding any other game's block: what was "sampled over many runs" becomes "fixed forever".
- **…but "red on a commit that cannot have caused it" is NOT automatically a seeding problem — check
  whether the gate is reporting a REAL bug it merely reaches intermittently.** Pages run #779
  (2026-09-05) went red on `dmCardFace`'s "nothing overflows" against a commit touching only Orbit
  files, which is the exact signature the seeding lesson above describes, and Dontminion's kingdom is
  indeed one of the last unseeded deals. Seeding it would have been the wrong fix twice over: it would
  have hidden a live product bug, and it would have broken `dmInfoModal`, whose re-deal loop needs the
  deal to actually vary (it re-deals up to 8 times for a board with both a landscape and an Artifact
  bearer, and FAILS rather than skipping). The real cause was `FitBodyText`'s ResizeObserver guard
  being **width-only while its fit criterion is a HEIGHT test** — its box is `flex:1` between the name
  and the foot, so `FitText` resizing the NAME changes the body's height with its width untouched, the
  refit is skipped, and the rules text is left spilling out of the card for good. Measured on a real
  board: 17 boxes changed height, 0 changed width, **0 re-fitted**, 8 piles overflowing.
  **`settleFits` is structurally blind to this** — a fitter that wrongly declines to refit is
  indistinguishable from one that has converged, so the font size is stable and the text overflows
  anyway. That is the transferable half: a settle-until-stable helper proves the page STOPPED, never
  that it is RIGHT, so a "did it settle" gate needs a companion that drives the input the resize path
  never varies on its own (here: change the names, hold every width, assert the bodies re-fit).
- **The gates hand their build to each other: `SCREENS_REUSE_BUILD=1` (set by CI and `.githooks/pre-push`)
  lets `screens` reuse the bundle `smoke` just built** — the same `vite build` was running twice. It is
  **verified, not trusted**: `runBuild()` rebuilds anyway unless `dist/` is newer than every source file
  of every feature directory, so the build-first invariant survives a stale flag, a bailed
  smoke run, or an edit made between the two gates. Never replace that check with the flag alone.
- **Every screen is CODE-SPLIT, Spender included since the shell left it (2026-12-21)** — one row each in
  the `SCREENS` table of `shell/Shell.jsx`. The first load is ~100KB gzipped (138KB before), in three chunks
  (`vendor`, `kit`, the entry); part of that is deliberate — the offline hub eagerly carries CoC/Duel/Dissonance's
  offline drivers and the Dissonance scorecard so they are cached for play without signal. What adding a screen
  takes is in [`shell/CLAUDE.md`](shell/CLAUDE.md).
- **THE OFFLINE HUB (`/offline`) IS THE ONE DOOR WITH NO CONNECTION (2026-09-26)** — the one screen
  built to need no server at all (it never even checks the stored session), reached from the menu's
  Offline tile. (It used to be
  the only route the boot gate let through; there is no boot gate now — see the next bullet.) Two sections: **Play vs AI** (the local games) and **Read** —
  Spender Puzzles, BGG Filter, Books, Notes, your profile — each READ-ONLY from a copy this device
  keeps, and each returning to the hub on Back. Where the copies come from:
  - **Downloads are PACKS** (`OFFLINE_PACKS` in `shell/OfflineHub.jsx`, mechanics in
    `shared/offlinePacks.js`): static files through the service worker, the screen's own LAZY
    CHUNK (imported so the SW keeps it — the hub used to fetch a game's wasm but never its code),
    and a `warm` step. A download is RECORDED against the build and re-fetched after every deploy,
    because each deploy's SW deletes the previous cache — downloads used to vanish within a day.
  - **The puzzle bank is a static file** (`webapp/public/data/puzzles.json`, GENERATED by
    `python -m games.spender.puzzle.export_static`; `test_puzzle_static.py` fails when it is
    stale). A puzzle is a scripted line checked by comparison, so it needs no engine or backend.
  - **Books, Notes and Profile keep their own copies** whenever they load online (Books
    `books.offline.v1`, Profile `profile.history.<uid>`, Notes the tree in localStorage plus
    bodies and pictures in IndexedDB `forrest-notes`, `notes/offlineStore.js`), and show them
    read-only when the server cannot be reached. **Notes and the profile are PRIVATE, so a real
    sign-out wipes them** (an expired session does not). `screens.mjs` `offlineRead` takes each
    copy online, blocks the API origin, and reads them back.
- **THE FIRST SCREEN NEVER WAITS FOR THE SERVER (2026-11-12).** The shell used to ping `/games` (a
  250ms race, then a 2s poll with a 5s abort), validate the session, wait for the fonts and then a fixed
  350ms before drawing ANYTHING — measured on the live site at ~23.5s of "Waking the server…" on a cold
  Render instance and ~1s warm with no open connection, in front of a menu that needs no server. Now the
  boot effect in `shell/Shell.jsx` lands from `localStorage` once the fonts are in: on Home (or its deep link),
  as the stored identity or — having none — as a new guest (next section). The question "is the server up?" moved to **`shared/backend.js`**:
  - **ONE `/health` probe, started in `webapp/main.jsx`, that HOLDS each request up to 90s** and retries
    a refusal or 503 with a backoff capped at 8s — never a short abort, for the reason the keepalive
    bullets give. Awake once is awake for the page (later drops are the sockets' business).
  - **The session check runs alongside it, in the background**, with the old rules: ok:true refreshes
    name/is_admin (so the owner's Site health tile can show from the cached identity, then correct
    itself), a definite ok:false ends the login (the device becomes a guest) and goes to sign-in through
    `SESSION_EXPIRED` with a notice saying why, and a transport error/5xx waits for the server and asks again, never signing out.
  - **What needs the server rides the wake instead of failing or hanging.** Every game socket is
    `openSocket(url)`: a socket that dies before it ever opened while the server is waking is retried
    once the probe answers, reporting CONNECTING meanwhile (so `useAutoReconnect` does not stack
    retries). Every lobby calls `useOnBackendAwake(<its list fetch>)`, because a list fetched during the
    wake may have been 503'd and the cached rows would otherwise sit until a manual refresh. A
    `LobbyLoading label="Connecting…"` reads "Waking the server…" until it answers; the 15s connect bail
    (Spender/CoC/Dontminion) starts only once the server is up; sign-in resends a refused/503'd POST once.
    `shared/tests/test_backend_wake.py` derives both rosters from the tree.
  - **No site-wide "waking" banner** (one shipped 2026-11-12 and was removed 2026-11-13 at the
    owner's request): a page painted from its cache has nothing to announce. The waiting is said only
    where something actually waits — the empty lobby's `LobbyLoading` and a room's connecting screen.
  - **A deep link to a ROOM goes straight to that game's own connecting screen** — no shell-level wait.
    Its "Connecting…" reads "Waking the server…", its socket completes when the server does, and the
    screen's lazy chunk was already fetched at boot (`prefetchScreen`, in parallel with the fonts and the
    probe). Chosen over holding the shell on a "taking you to table X" screen because every game already
    owns that state, and it costs a warm server nothing.
  - **Measured** (fresh browser context against the live backend, median of 5 when warm): navigation to
    Home 326ms → 167ms warm (the old path also had 1.1–2.5s outliers whenever the 250ms race missed);
    unreachable never → 175ms; a held 20s cold start 22.1s → 184ms; a deep link to the Orbit lobby
    324ms → 276ms warm and 22.2s → 314ms asleep (its list then fills when the server answers).
  - Gates: `smoke` (first screens with no backend), `screens.mjs`'s `bootWithoutServer` (API blocked →
    Home, a lobby with no banner; unblocked → list re-fetched; the
    stale-session pair), `webapp/test/unit/backend.test.mjs` (probe never aborts early, socket retry).
- **The WS throttle is process-global and keyed on client IP** (`core.rooms`, 60 connects/min,
  300 msgs/min). Test fake sockets all report `"unknown"`, so they share ONE budget: any test module
  driving `ws_room_player` MUST reset `_rooms._ws_connect_limiter` per test, or the suite eventually
  throttles itself and the failures look like anything but a rate limit (measured: 90 of 150
  in-process connects rejected without the reset).
- **Rust parity:** CoC — regen fixtures via **BOTH** `gen_engine_fixtures.py` (→ `games.jsonl`, feeds
  `python_fixture_replay`) **and** `gen_value_fixtures.py` (→ `values.jsonl`, feeds
  `heuristic_value_parity`), then `cargo test --release --features bridge`. The fixtures are
  **gitignored**, so on a fresh clone the gate fails with a `FAILED` that looks like a parity break and
  is really just a missing file — read the panic, it names the generator. Run the tools with
  `PYTHONPATH=<repo root>`. Spender — `cargo test --lib` (`src/bin/*` need `--features bridge`);
  Duel — `cargo test --lib` (37 lib tests); Dissonance — `cargo test --release --features bridge`
  (fixtures committed — and the ONE crate whose gate CI also runs, via `rust-dissonance.yml`, after
  its engine suite silently stopped compiling for a whole release).

---

## Footguns (grouped — the expensive-to-relearn traps)

**Shell / MSYS / worktrees**
- **Git Bash auto-converts `/c/...` args for native exes but SKIPS args containing `*`, `:`, or `;`** — so
  globs, `path:spec` gate args, and `a.csv;b.csv` reach the exe unconverted → silent no-op. Pass
  Windows-style `C:/...` paths (cygpath) to native tools.
- **`python -m pkg.mod` runs the CWD's worktree code, not `PYTHONPATH`'s** — always `cd <worktree>` before
  `python -m` / `cargo` / `wasm-pack` / `cythonize`. rustup is at `~/.cargo/bin` (off PATH → prepend it).

**Frontend / CSS**
- **A package imported from OUTSIDE `webapp/` must be in `resolve.dedupe`** (`webapp/vite.config.js`).
  The only `node_modules` is webapp's and Vite resolves a bare import from the importing file's
  directory, so `import "@tiptap/react"` in `notes/` fails the build outright. `react` never hit
  this only because plugin-react dedupes it. Dedupe also keeps ProseMirror single-copy.
- **CSS lives in real `.css` files, imported with `?inline`** (`games/*/X.css`, `shared/*.css`) — the
  string is still injected by each component's own `<style>` tag, only while mounted, so CoC's bare
  mount and its `html,body` reset are unaffected. This RETIRED the repo's most expensive footgun: CSS
  used to be a `const css = ` \` … \` template literal, where one stray backtick terminated the literal,
  reparsed the rest of the file as a tagged template, and blanked the page — it shipped a blank deploy
  twice. **Do not move CSS back into a JS literal.** The smoke test's backtick guard is kept as a net.
  `build.cssMinify` is **on** (2026-12-21). It was off to keep the move byte-identical, which by then
  shipped every comment in every sheet: ~176KB gzipped site-wide, 51KB of it in the first load. Turned on
  after comparing every rule's parsed declarations in Chromium, original against minified.
- **Media-query cascade ordering**: mobile `@media` blocks sit BEFORE the base rules, so a single-class
  mobile override loses to a later equal-specificity base rule. Every mobile override must be
  higher-specificity (e.g. `.coc `-prefixed).
- Shared-kit CSS with `var(--token, fallback)` must be appended AFTER a game's `* {margin:0;padding:0}`
  reset (CoC's bare mount) or the reset zeros its padding.
- **A FORM CONTROL UNDER 16px MAKES iOS ZOOM THE WHOLE PAGE, AND IT DOES NOT ZOOM BACK.** Safari
  scales the page up on focusing any text-entry control whose COMPUTED font-size is below 16px,
  keeps that scale after blur, and restores it on the next load of the same URL — so the symptom
  arrives detached from its cause and reads as a render bug. `.lby-code`, the lobby's room-code
  field, had no `font-size` at all and so sat at the UA default 13.333px, in all nine lobbies;
  it was reported as *"sometimes when I load in, the game looks like this on mobile"* with a
  screenshot of a lobby zoomed ~1.2x and panned to its right stop, missing the Back button, the
  emblem and the first letter of its own wordmark off the LEFT edge. Measured off that shot
  against the live boxes: page scale 1.1932/1.1917/1.1932 from three independent controls
  (16/13.333 = 1.2000), scrollLeft 61.3–63.5 of a 63.1 maximum.
  **Why every existing check was green, which is the transferable half:** the page was correctly
  laid out at 390px and then DISPLAYED bigger than 390px. Every geometry assertion in the repo
  measures CSS pixels inside the layout viewport, and that is the one frame a page zoom does not
  change — so `rulesModal`'s "the page does not scroll sideways" and `phoneLobbyColumns` could
  not see it and would not see it come back. A stylesheet scan cannot either: the defect was a
  rule with no `font-size` property, so there is nothing to read, and what matters is the
  CASCADED value anyway (`.bgf-search input` is `font:inherit` and lands on 16 only because of
  what it inherits). Hence ONE gate rather than this repo's usual two —
  **`formControlZoom` in `webapp/test/screens.mjs`** walks every lobby (roster derived from
  `LOBBY_PAGES`), the scorecard modal, the sign-in screen and `/bggfilter` and fails any text-entry
  control under 16px. It asserts its control COUNT per surface first, because a surface that
  failed to render contributes zero controls and would otherwise pass loudly.
  Three rules fall out: **16px is a floor on anything you can type into**, not a size preference;
  **buttons beside a field are exempt** (Safari only zooms for text entry, so the create row is
  not inconsistent for having `.82rem` labels next to a 1rem field); and **`maximum-scale` /
  `user-scalable=no` is not the fix** — it takes pinch-zoom from everyone and iOS has ignored it
  since 10. Also **a field's width was sized for its old type**: bumping `.lby-code` to 16px took
  the widest possible six-letter code from +15.9px of clearance to −1.8px, so the box grew
  130→148px to restore it (free — same row height, line count and overflow at 18 widths from
  320 to 1920). Books' editor is the one surface the gate cannot reach (`.bk-in` needs a
  registered session and a seeded shelf); it is fixed but held by reading the sheet alone.

**Backend / DB**
- **The DB wrapper has no `cur.rowcount`** (libsql's raised; the HTTP client has none) → use
  SELECT-then-DELETE/UPDATE for any affected-row count (it 500'd the cancel endpoint).
- **A DB driver that holds the GIL freezes the site from ANY thread** — see the libsql bullet under the
  room-server invariants. Turso is spoken over HTTP by `core/db.py` for that reason.
- Never use a correlated subquery for `is_admin` (NULL on libsql); usernames are unique NOCASE.

**Cython (Spender `valuation3`)**
- **A compiled `valuation3.pyd`/`.so` SHADOWS the `.py`** — recompile (`cythonize -i -3 …/valuation3.py`)
  after ANY edit or workers silently run stale code. Prod builds its own Linux `.so` in the Dockerfile
  (build FAILS on miscompile, so a bad compile can't reach prod).

**Deploy verification**
- **Verify a Pages deploy by a CONTENT marker in the live bundle, not the filename hash** (CDN lag / Vite
  chunking can keep the hash looking unchanged). The `deploy-pages.yml` run status is authoritative.
- **A stale `vite preview --port 5173` process serves an OLD `dist/`** — kill listeners on the port before
  serving, confirm the fresh bundle by a content marker.
- **Never blind-push `staging:main`** — `staging` has DIVERGED (behind main on backends). A force-push
  would wipe main's backend history. To ship staging frontend, branch off `origin/main` and selectively
  take/merge only the intended files.

---

## Build + deploy

**The build is CI-owned — NEVER build or commit the frontend bundle by hand.** Pages source = "GitHub
Actions" (since 2026-07-05). `.github/workflows/deploy-pages.yml` fires on every push to `main` touching
the frontend (`webapp/**`, `shell/**`, `shared/**`, each feature's dir): a `build` job builds `webapp/`
(bakes `VITE_WS_URL=wss://splendid-nelz.onrender.com/ws`), runs the smoke gate, uploads via
`upload-pages-artifact`; a `deploy` job publishes via `deploy-pages`. It commits/pushes nothing. If deploy
flakes, re-run the workflow's `deploy` job. `gh-pages` branch + `docs/` are kept only as rollback nets.
**The deploy step's auto-retry WAITS 30s first, and that wait is the point of it.** Run 717
(2026-08-17) flaked at 18:34:45, retried at 18:34:46 and failed again at 18:34:48 — both attempts
inside three seconds, which is the same dice re-rolled within the same second rather than a second
chance, and it is the only Pages-backend failure that ever reached a red run. Do not "tidy" the sleep
away. (Deploy-side flakes are rare: 2 of 15 failures in 500 runs, and the other one, run 317, was the
run reporting failure after a retry that SUCCEEDED — fixed same-day by `continue-on-error`.)

```bash
git sync-main                 # ff the primary main worktree to origin/main (global alias)
# edit source only — do NOT npm run build, do NOT touch docs/ or gh-pages
git add <files> && git commit -m "..."
git push                      # deploy-pages.yml builds + publishes (~4 min)
```

- **Pre-push gate (opt-in, once per clone): `git config core.hooksPath .githooks`.**
  `.githooks/pre-push` gates a push that updates `main` with `vite build`, the frontend unit
  tests, and pytest on `core/tests` + `shared/tests` (they read the whole tree as text) + each
  touched package's tests (the FULL suite when `core/*.py`/`app.py`/`pytest.ini`/requirements
  change): about a minute. **The browser blocks run on GitHub only (the owner's call,
  2026-12-22)**: they gate the publish there on five machines, and running them here first
  doubled the time to live. So **run the `screens` blocks for what you changed while you work**
  (`npm run screens -- --only=a,b`); `GATES_DRY_RUN=1` names them, from the map in
  `webapp/test/affected.mjs`, which `screens.mjs` checks on every run (`assertAffectedMap`) so
  a renamed block or a new game with no entry fails CI. And **watch the Pages run after a
  push**: a red one leaves the site on the old build while a backend change may already be live.
  `LOCAL_SCREENS=1` adds the touched games' blocks to the push, `FULL_LOCAL_GATES=1` is the
  full rehearsal (~6.5 min), `QUICK_GATES=1` build only, `--no-verify` / `SKIP_GATES=1` skip it.
  **Do not cut it further**: with a bare build (2026-09-04) Pages red runs went from 4.9% to
  ~11.5% (reliability log, 2026-10-07). Caveat:
  `core.hooksPath` redirects ALL hooks to `.githooks/`, so personal hooks in `.git/hooks` stop
  firing — move them in if you have any.
- **Every workflow pins `ubuntu-24.04`, never `ubuntu-latest`.** The label moves to Ubuntu 26
  from 2026-10-19, and the screens gate measures text against the runner's fonts. Move the
  image deliberately, in a push of its own, with a full `screens` run — not under a commit
  that cannot have caused what the new image changes.

- **Backend serving code deploys to Render on push to main.** `deploy-render.yml` carries a
  hand-curated path list, one entry per game; tests, docs, and offline tooling are excluded, and
  **a game that is mounted in `app.py` but missing from that list is served in prod off whatever
  code an unrelated deploy happened to carry.** Orbit shipped without its entry and was found on
  2026-09-05 running a build from the previous day with 22 commits since — a rewrite of its
  server-authoritative `engine.py` passed every gate and would never have reached the server. **The
  symptom is silence, not a red run**, because no workflow fires at all. Adding a game to `app.py`
  means adding it here in the same push; the file also triggers on itself, so a fix to the list can
  actually land. Automatic deploys wait for the matching successful Python CI run; manual Render
  runs execute the same suite in the workflow. The deploy job **verifies itself** by polling
  `/health` until it reports the pushed commit and FAILS if that never happens. **A newer live
  commit that CONTAINS the pushed one also passes** (GitHub compare): the hook has no ref, so a
  second push inside the Python CI wait is what Render builds, and the first run's SHA never
  appears (a 20-minute false red on 2026-11-13).
- **The deploy hook returning 200 is NOT a successful deploy** (this cost a real gap): it only means
  Render accepted the request. A failed Docker build — the Dockerfile's Cython parity gate is *designed*
  to fail one — or a boot crash used to leave prod silently on the old code behind a green tick.
  `core/build_info.py` puts `commit` + `started_at` in every `/health`, and `deploy-render.yml` polls
  for the pushed SHA (falling back to "a process booted after we fired the hook", with a loud warning,
  if `RENDER_GIT_COMMIT` isn't set). A timeout means the build failed — check Render's logs; nothing was
  rolled back, prod is still serving the previous build.
- **Deploy preference (user):** land changes on `main` directly — don't hand over a PR (branch off `origin/main`, push `<branch>:main` to fast-forward).
- **COUPLED backend+frontend changes: use expand/contract, don't guess an order.** One push fires both
  workflows in parallel, and Pages caches the bundle ~10 min on top of that, so *some* client always
  runs the old frontend against the new backend. The old "ship backend first" rule only covers one
  direction — when the BACKEND adds a requirement the FRONTEND must satisfy, backend-first is wrong (the
  seat-binding release: a cached bundle omitted `session_token` on join, so re-entering your own seat
  answered "seat already taken"). Instead, in three pushes:
    1. **expand** — backend accepts BOTH the old and new shapes;
    2. ship the frontend that sends the new shape;
    3. **contract** — remove the compatibility path.
  Order-independent, zero broken window. The exception is a change whose whole point is to STOP
  accepting the old shape (closing a security hole): there the compat window *is* the vulnerability.
- **CHUNK NAMES MUST SURVIVE A DEPLOY (2026-12-21) — `stableChunks` in `webapp/vite.config.js`.** Pages
  caches for only 10 minutes, so the service worker's cache-first `/assets/` is what makes a return visit
  fast, and it only helps if an unchanged file keeps its name. Two things broke that: the commit was
  compiled into the entry, and lazy screens imported shared code FROM the entry, so each deploy renamed 29
  of 35 files. Now the build ids live on a page global set by `index.html` (`__BUILD_ID__` /
  `__APP_ID__` are defined as reads of it), and first-load code is split into `vendor` (React), `kit`
  (shared code) and the entry, which no other chunk may import. `npm run smoke` fails if one does.
  `sw.js` gets the build's file list and `activate` carries the unchanged files into the new cache.
  Fonts are cache-first too, revalidated at each deploy's install, because the first screen waits on them.
- **Stale-tab nudge**: the build stamps `__BUILD_ID__` (the commit) and `__APP_ID__` into
  `index.html` and emits a matching `version.json`; `shared/update-nudge.js` re-checks it on tab-focus
  and offers a Refresh. **It compares the APP id, never the commit** — the price/LoL/anime
  refresh jobs redeploy a data file several times a day, and comparing commits asked every open
  tab to Refresh for an identical page. `__APP_ID__` hashes the build's INPUTS (every module's
  source, `public/` minus `public/data/`, the `VITE_*` env) in `webapp/vite.config.js`, so a file
  that reaches the bundle any other way must be added there. The service worker and offline
  downloads stay on `__BUILD_ID__`, because a data-only deploy still has to refresh offline data.
- **WASM is a committed artifact** — CI does not rebuild Rust. Build with `wasm-pack build --target web
  --release --no-typescript`, copy `pkg/*.{js,_bg.wasm}` into `webapp/public/wasm/`, commit. **Same
  filename ⇒ browsers may serve the cached old wasm** (~10 min Pages TTL / hard-refresh). The crates are
  in **neither deploy path filter**, so committing one never deploys anything on its own
  (`rust-cores/dissonance-core/**` does trigger `rust-dissonance.yml` — a test job that deploys
  nothing). CoC is the
  exception where a *model* swap needs no rebuild (the `.bin` is fetched); Spender and Duel embed nets.
- **Render keep-alive** (free tier spins down ~15min idle, ~30-50s cold start): **ONE warmer, ONE
  watchdog, on two providers (2026-11-14).** `keepalive-worker/` is a Cloudflare Worker cron firing every
  5 min, so the box never reaches the idle timeout inside the window; each tick's wake is three attempts
  of up to 55s, which outlasts a cold start. `keepalive.yml` (GitHub Actions) is only a WATCHDOG now —
  twice a day (05:47 and 17:47 UTC) it checks `/health` (recovering a transient failure first) and that
  the Worker still answers, and it is on `pipeline-alerts.yml`, so a failure pushes to the owner. It
  used to warm too, with ~20 daily 90-minute holds; once the Worker existed those only duplicated it
  from a scheduler that drops half its firings, and were removed. **Key lesson (do not regress):** a
  SHORT 30s pinger is worse than nothing — it disconnects mid-spin-up and ABORTS the wake, which was the
  actual cause of the 7-9am outages. **The second lesson, and why the warmer is not on GitHub: the
  ping was never the weak part — the SCHEDULER was.** GitHub drops over half of all scheduled firings
  and whole hour-bands go dead for weeks; UTC 13 and 14 fired ZERO times from 2026-08-27 to 09-06 and
  measured warm coverage was **39%**. **The trade accepted:** a Worker that stops is caught only at
  the next watchdog run, up to ~12h later.
- ⚠ **The warm window is an INSTANCE-HOUR BUDGET, set JUST UNDER the cap (owner's call, 2026-11-14).**
  Render's free tier gives **750 instance-hours/month per workspace, shared across every free
  service**, and exhausting them SUSPENDS the service until the next month. With ONE free service a
  31-day month can run at most 744h, so the window is **11:00-09:59 UTC — 23h/day, asleep only
  10:00-10:59 UTC (3-4am PDT / 2-3am PST)**: ~713h warm plus the 15-minute idle tail ≈ 721h, leaving
  ~29h for deploy overlaps and stray wakes. `core/tests/test_keepalive_budget.py` models that (cap 725h,
  so 24/7 fails) and pins that the Worker and the watchdog check the SAME backend URL. **A second free
  service in the Render workspace breaks this budget — narrow the window first.** The watchdog exits
  green without pinging when GitHub delivers it outside the window; its constants must equal the
  Worker's (`test_keepalive_monitor.py` reads both). Changing the window means REDEPLOYING the Worker.
- **THE WORKER IS DEPLOYED (2026-11-13) — it once was not.** Until then
  `forrestgames-keepalive.forry4.workers.dev` answered Cloudflare's 404 (error 1042), and nothing said
  so. Deploy with `npx wrangler deploy --config keepalive-worker/wrangler.jsonc` (the owner's Cloudflare
  login) or `deploy-keepalive-worker.yml` (needs a `CLOUDFLARE_API_TOKEN` secret, skips green without
  one). It runs on Cloudflare, so a restart of any machine changes nothing; it needs redeploying ONLY
  when `keepalive-worker/` changes. **Check the live URL before telling anyone to deploy it.**
- **A cold start is also OUR boot, and `/health` measures it** — its `boot` block
  (`core/build_info.py`) splits process start → top of `app.py` (`interpreter_s`) → bottom of
  `app.py` (`import_s`) → first ASGI call (`startup_s`). Read it on prod, never a laptop: the first
  prod reading was **import 12.1s of a 13.7s boot** where a dev box says 2-5s. What fixed it, and
  must not regress: the Dockerfile **precompiles bytecode** (the official image strips the stdlib's
  `.pyc`, `.dockerignore` drops ours, and a woken instance keeps nothing it wrote), and the
  **puzzle bank and the retired AZ net load on first use** (`serve._bank()`,
  `legacy_variants.az_evaluator()`, each behind a lock) — the net was the only thing pulling numpy
  in at boot. `games/spender/tests/test_lazy_boot.py` imports the app in a clean interpreter and
  fails if any of the three comes back. Before/after numbers: `docs/keepalive-reliability.md`.
- **The $7/mo Starter tier remains the only *guaranteed* fix**, and is explicitly declined (user
  directive, 2026-09-06). Don't propose it again; propose another free scheduler instead.
- **Staging** (Cloudflare Worker `webprojectsstaging.forry4.workers.dev`, tracks the `staging` branch,
  reuses the prod backend) — test frontend/layout changes on a real URL first. Local↔Cloudflare bundle
  hashes differ; verify by served content. Use vs-AI games so test data stays private.

### The data refresh schedule (set 2026-11-03, the owner's cadences)

Each cadence follows how often its SOURCE changes. Every job commits only when the data moved
(a quiet run commits and deploys nothing) and dispatches `deploy-pages.yml` itself (a
`GITHUB_TOKEN` push triggers no workflow) — unless `vars.DATA_COMMITS=off`, when the data
store below is the only destination. A data-only deploy does not prompt open tabs to
Refresh — the update nudge compares the APP id, not the commit (see Stale-tab nudge).

| Data | Workflow | When (UTC; GitHub fires schedules hours late) | Why |
|---|---|---|---|
| Steam + eShop prices | `steam-prices.yml` | daily 08:17 + 17:43 | prices move on most runs; sales start at both ends of the day |
| Steam store list (full) | `steam-harvest.yml` | first Friday of the month, ~7h over ≤3 chained runs | releases cross the review floor slowly |
| Switch marks + Steam categories | `steam-harvest.yml` (enrich) | every other Friday, ~5 min | eShop releases land Thursdays; an unmarked game is never priced on the eShop |
| LoL champion stats | `lol-stats-refresh.yml` | the 15th, Jan–Nov (January also rebuilds last year); retries daily through the 28th, which do nothing once the month has landed | the pro season runs Jan to Worlds; nothing in December. The retries are for Google Drive's per-file download quota |
| LoL Worlds seeds | `lol-worlds.yml` | daily in Oct and Nov, a no-op once the year is complete | Worlds is played then; ONE Leaguepedia query a run. Daily because a shared runner IP can be refused (`lolstats/tools/polite.py`: a block or a spent backoff budget → exit 75, green until Nov 30); ONE hand step a year (SEEDS/SEED_YEARS), and the job fails until it is done |
| Anime Filter | `anime-harvest.yml` | the 10th of Jan/Apr/Jul/Oct | anime airs in seasons starting those months |
| BGG Filter | `bgg-harvest.yml` | Mar 1 + Sep 1, ≤3 chained runs | ratings move slowly; first harvested 2026-08-29 |
| BGG Filter prices | `bgg-prices.yml` | Wednesdays 20:37 | from BoardGamePrices.com by BGG id; restocks, not daily sales, and the source is a widget endpoint, so weekly and paced |
| Astral Ascent guide | none — by hand | after a game patch | half of it is editorial |

**THE DATA STORE — a refresh without a commit (every scheduled feed, 2026-11-11).**
Pages serves only what was in the build, so every job above used to reach the site as a
commit plus a full Pages build. `data-worker/` is the way out: a Workers KV namespace behind a
small Cloudflare Worker at `forrestgames-data.forry4.workers.dev` (KV, not R2: R2 needs a billing
subscription even for free use; KV's free plan has hard limits and cannot be charged for).
`GET /<name>.json` is public and CORS-open; `PUT` needs the `PUBLISH_TOKEN` bearer and a JSON body.
- **Every job above** (both price jobs, the Steam harvest, BGG, anime, LoL stats, LoL Worlds) runs
  `data-worker/datastore.py take <files>` before its build and `publish <files>` after it.
  TAKE matters as much as publish: every builder builds ON the previous file (prices carries sale
  starts forward AND reads the Steam game list, enrich re-reads the payload, anime/BGG refuse a
  payload under 90% of the current one, LoL rebuilds its index from the year files on disk), so
  once commits stop, building on the repo's copy would publish a regression. A store that answers
  anything but 200/404 FAILS the job. Publish uploads only what changed (or was never published)
  and reads it back until KV serves it (eventually consistent, up to ~a minute).
- **Every page** reads through `shared/dataUrl.js` `fetchData(name)`: the store first (the build
  bakes `VITE_DATA_URL` from `vars.DATA_URL`), the bundled copy on ANY failure. A store read is
  also written into the service worker's cache under the BUNDLED path, and the offline reading
  pack's `warm` calls `fetchData` for each file — the SW is same-origin only, so this is the only
  way an offline reader gets the store's copy rather than the build's.
- **Repo settings drive it, not code**: `vars.DATA_URL` unset = everything as before;
  `secrets.DATA_PUBLISH_TOKEN` must match the Worker's `PUBLISH_TOKEN`; `vars.DATA_COMMITS=off`
  stops the commits and deploys (each job's `Commit and deploy` step is gated on it). With
  commits off the repo's `public/data/` copies are only the fallback and go stale.
- **Not in the store, on purpose**: `puzzles.json` (generated from code and held to it by
  `test_puzzle_static.py`) and `astral-guide.json` (hand-refreshed with its editorial half) change
  only alongside code. The anime job still force-pushes its RAW harvest to the `anime-harvest`
  branch — an archive, not a site commit.
- Set-up is in `data-worker/wrangler.jsonc`; nothing in CI deploys the Worker. `data-seed.yml`
  (by hand) uploads the repo's copy of any file the store does not have yet, and never
  overwrites one it does. Tests:
  `webapp/test/unit/dataWorker.test.mjs` (Worker + reader) and `data-worker/tests/` (take/publish).

**A FAILED PIPELINE PUSHES AN ALERT (2026-11-11).** `pipeline-alerts.yml` runs on
`workflow_run` for every data job, both deploys and Python CI (main only; failure or timeout,
never a cancel) and POSTs to the backend's `/ops/alert` (`core/monitor.py`), which raises it
like any site alert: the Site health panel plus the ntfy/webhook push. It needs the Actions
secret `ALERT_INGEST_TOKEN` to equal the Render env var of the same name; unset, the route
refuses everything and the job only warns. A harvest round that hands off to its next round
("Continue in a new run") is not alerted. **The list is by workflow `name:`**, so
`core/tests/test_pipeline_alerts.py` derives who must be on it (anything running
`datastore.py`, every `deploy-*`, Python CI) and fails on a missing or misspelt name. **The half
it cannot see is a run GitHub never started**: `core.monitor.check_data_freshness` reads the
store's `steam-prices.json` age hourly and alerts past 48h. Only near-every-run feeds belong in
`DATA_MAX_AGE` — the store is rewritten only when data moved, so a slow feed would read stale.

**An unattended publish needs a guard against a half-answered harvest**, because the failure
mode of every one of these sources is a 200 OK with less in it: anime and BGG `make_data.py`
refuse a payload that falls below 90% of the current file (`--force` overrides), Steam's enrich
refuses an eShop read missing its canaries, and `prices.py` refuses a thin answer. A new
scheduled job gets one before its cron.

### Database backups (2026-12-21) — `core/backup.py`, restore steps in `docs/backup/README.md`
The private repo `forry4/forrestgames-backups` runs `docs/backup/backup.yml` daily: the server copies
every table on a thread, encrypts it to `core/backup_public.pem` with `openssl`, and the job stores
the file as a release there. No secret is shared: the job proves itself with GitHub's signed identity
token. Two days without a stored copy is an owner alert. **A change to the workflow has to be copied
to that repo by hand**, and the private key is the owner's alone — it is on no server.

### Querying the prod DB directly
Turso creds live in gitignored `C:\Users\Forrest\.spender_turso`; query via `curl` POST to the libSQL
HTTP `/v2/pipeline` (no libsql wheel needed — use a BOUND arg for an id; a double-quoted SQL id is read
as a column). Note `list_user_games` excludes `status='over'` — query the DB directly for finished games.

---

## Design decisions & hard-won conclusions (do not relitigate)

**Product/design**
- Noble-path commitment is rejected — the AI must never LOCK onto a noble target; noble value is instead
  scaled inversely with board efficiency (few efficient L2/L3 targets ⇒ go wide on L1 ⇒ nobles come free).
- **Strategy model** (from a strong human, informs AI feature design): backward-plan from cost-effective
  high-point targets (5/8, 4/7, 3/6 deals); scarcity → nobles; contested cards are worth more
  (acquisition + denial); endgame denial (reserve a card the opponent is one buy from).

**AI strength (the campaigns)**
- **Eval-weight tuning is saturated** — one gain (learned weights 0.725 vs original), nothing since.
  Static eval accuracy plateaus ~0.65 regardless of model class or features; the missing info (future
  draws, deep lines) needs LOOKAHEAD, not a better static eval.
- **Search was the bottleneck, and it's been realized** — Spender variant S then variant N each broke the
  plateau via search + better inductive bias; CoC's r2 net serves via netval search; Duel's coherent +
  minimax fixes did it again in 2026-07. The remaining lever after search saturates is the training
  DISTRIBUTION.
- **Self-play is blind to tactics the opponent never demonstrates** (denial/racing/development) — a
  documented blind-spot class. Every "ceiling" or "exhausted" verdict in the research log is CONDITIONAL
  on the net + encoder that produced it — **re-run the probes if the net materially changes.**
- **The AZ degenerate-equilibrium fix** (reward shaping so a 0-0 tiebreak game becomes neutral, not a
  buy-nothing reward) is the most important single AZ finding.

---

*Full AI campaign history, dated sessions, and rejected-experiment postmortems:*
[`docs/ai-research-log.md`](docs/ai-research-log.md).
