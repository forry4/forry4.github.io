# Bridge

Study pages for contract bridge, frontend-only: no backend, no harvested data file. `/bridge` is suit
combinations, `/bridge/signaling` and `/bridge/squeezes` are the other two (`SECTIONS` in `Bridge.jsx`).

- **`suits.js` is the solver, and every number on the combinations page comes from it**, worked
  examples included (`lessons.js` holds only holdings and prose). It is single-suit declarer play with
  free entries to either hand. A plan is scored per layout and incomparable plans are all kept:
  picking the best guess for each deal separately would be peeking at hidden cards. The defense may
  falsecard.
- **`analysis.worker.js` runs it off the main thread.** A list row asks for a summary; only the chosen
  holding gets the full continuation tree. The worker is inlined so it travels in the offline pack.
- `index.js` is the browsable catalogue of holdings (ranks 8 and below show as x unless exact).
- `squeezes.js` is free of React so the unit tests can play every ending out against best defense.
- Tests: `webapp/test/unit/bridge.test.mjs`, and the `bridgeGuide` block of the browser gate.
