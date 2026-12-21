# The site shell

Everything that is the SITE rather than one game. Split out of `Spender.jsx` on 2026-12-21; before that
the shell and Spender were one component and every visitor downloaded Spender to see the menu.

| File | What it is |
|---|---|
| `Shell.jsx` | boot, identity, routing between screens, the `SCREENS` table, the crash boundaries |
| `HomeScreen.jsx` | the menu. Games come from `shared/catalog.js`; the other pages from its own `EXTRAS` |
| `AuthScreen.jsx` | sign-in and register (`/login`) |
| `OfflineHub.jsx` | `/offline`: the games playable with no connection, the read-only copies, `OFFLINE_PACKS` |
| `Shell.css` | the menu, sign-in and hub sheets, imported with `?inline` like every other |

**Direction: `shell/` imports features, features never import `shell/`.** Anything both need goes in
`shared/`. A static import here joins the first load of every visitor, so a screen is reached only
through its `load: () => import(...)`. The offline drivers and the Dissonance scorecard are the
deliberate exceptions (cached for play without signal); that is also why a change to one of those
files runs every browser check (`ciPlan` in `webapp/test/affected.mjs`).

## Adding a screen

1. `shared/router.js`: its path in `MODES`.
2. `Shell.jsx`: a row in `SCREENS`. `exit` says where Back goes: `home` (default, games), `read` (the
   offline hub if it was opened from there, else home) or `back`. The table gives it a lazy chunk, a
   `Suspense` fallback and a `ScreenBoundary`, and passes `myId`, `authUser` and `onExit`.
3. The menu: `shared/catalog.js` + `shared/emblems.jsx` for a game, `EXTRAS` in `HomeScreen.jsx` for a page.
4. `webapp/test/screens/harness.mjs`: a `SCREENS` row (path, chunk, root marker), any new block in a lane
   of `webapp/test/screens.mjs`, an entry in `webapp/test/affected.mjs`, and
   `SCREENS_RECORD_VISITS=1 npm run screens` so `visits.json` knows which blocks open it.
5. Its directory in the paths of `.github/workflows/deploy-pages.yml` and in `.githooks/pre-push`; if it
   has server code, in `deploy-render.yml` and `app.py` as well.

Identity, sign-in and "the first screen never waits for the server" are in the root `CLAUDE.md`; the
wordmark treatments are in `shared/CLAUDE.md`.
