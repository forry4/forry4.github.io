# Deploy & CI reliability log

Dated postmortems for **red runs** — the deploy gates, the scheduled jobs, and the
harness itself. `CLAUDE.md` keeps the durable rules that come out of these; this file
keeps the measurements and the reasoning, so a conclusion can be re-checked rather
than re-argued.

> Status lines and commit hashes are historical snapshots — trust git and the live
> code over them.

---

## 2026-12-22 — a card that spilled at a third of a pixel, and where the browser gate runs

- **`dmCardFace` went red on a push that touched no Dontminion file** ("over":["Gardens"]).
  `FitBodyText` skipped a refit for any change under half a pixel, and 0.3px can wrap one more
  line. A new check narrows every box in 0.3px steps: five cards spilled before the fix, none
  after. It passed locally the same hour, on the same commit: the deal and the fonts differ.
- **`gameReview` failed and `ragtagFight` hung on a full local run** and passed alone: together
  the blocks opened over 60 sockets a minute from one address, and the throttle closes a socket
  without a message. The harness lifts `WS_CONNECTS_PER_MIN` for its own server.
- **The browser blocks left the pre-push hook.** Measured: 445s of local gates (39 blocks)
  before a ~3 minute Pages run that repeats them; 202s for an 11-block push. If Pages red runs
  climb again, `LOCAL_SCREENS=1` is the old behavior.

---

## 2026-11-26 — `bossRushPlay` walked the hero through the Tidewarden

`bossRushPlay` failed about one local run in three all day, at a 30s `waitFor` for
either "Boss defeated. Approach the blue portal…" or "Time posted to the leaderboard.",
and passed on an immediate re-run with no change. It failed the same way with the day's
Boss Rush changes stashed, so it was older than them.

- **The cause.** Each fight was a FIXED script: hold D and fire to the right for 3.64s,
  then 2.3s more, and expect the boss (HP scaled to 0.003, so one arrow) to be down. The
  solo canvas now reports `data-boss` as co-op's does, and a diagnostic that failed the
  moment the script ended with the boss alive caught three failures in six runs: **every
  one the Tidewarden (The Shallows), with the hero 0.81-1.00 tiles PAST it on the same
  row** (offset from hero `-0.81 0.00`, `-1.00 0.00`), still aiming right. The
  Tidewarden stands nearer the door than the Pyre or the Schism, so the fixed walk
  carries the hero through it, and whether an arrow lands on the way depends on that
  run's fight: the sim's seed is the run id (random per run), which moves the boss and
  times its one-second opening. The Shallows is in every Rift Trio run that opens on the
  Pyre, which is why it was about one in three rather than rare.
- **The fix is the harness's, as `bossRushCoop` already did it**: aim at `data-boss`,
  stop walking within 4 tiles, and fire in 100ms steps until the boss is down (cap 12s
  of game time, then fail naming the boss and where it was). Ten runs in a row passed
  afterwards.
- **Not done, on purpose: seeding the run.** `GAMES_DEAL_SEED` could pin the order and
  the fight, but that would have made this block deterministically pass or fail rather
  than fixing a script that only works on some fights (CLAUDE.md's seeding notes).
- **`SCREENS_SLOW_FRAMES` cannot run this block** (nor any block that calls
  `page.clock.install()`): its frame stall busy-waits on `performance.now()`, which the
  fake clock freezes until the test advances it, so the first slowed frame never ends
  and the page hangs (a run was stopped after 31 minutes). That is the stress mode's
  limit, not this block's.

## 2026-11-25 — `dissonanceBeat` reads a 144ms hold: frames dropped, not the hold

Pages `45720030048` went red on `a07fb2c` (Boss Rush hero art only) in render-gate
shard 3: "every finished trick is held, even at full tilt (shortest 144ms of 700)".
The per-frame dwells were `699,699,699,702,711,699,1455,144,700,697,700,699,701`.

- **Not the product.** Every trick arms a fresh `setTimeout(…, 700)`
  (`Dissonance.jsx`'s hold effect); no path shortens a hold while the same two cards
  stay up. And 1455 + 144 ≈ 1600 = two 700ms holds plus the click/bot gap: the page
  drew no frame for ~750ms across the end of trick 7 and the start of trick 8, so the
  `requestAnimationFrame` sampler attributed most of trick 8's hold to trick 7.
- **Why now: sharding broke the "quiet tail".** The lane comment said beat runs last
  with the box to itself. Replaying `shardOf` with `BLOCK_SECONDS`: shard 3's lane A is
  `offlineDuel → dissonanceHard → dissonanceBeat` (beat at ~27–49s) while its lane B
  runs `dmCardFace` at ~21–39s — the exact overlap the comment warned about. Moving
  `dmCardFace` into lane A (the documented remedy) was replayed too: beat then lands
  beside `phoneLobbyColumns` and `dissonanceQuartet`. Under sharding there is no quiet
  tail to buy.
- **Fix: time the dwell off the DOM.** A `MutationObserver` stamps each trick change
  in the task React commits it, frame or no frame, and a starved machine can only make
  the timer fire late. Both bugs the block exists for are DOM-level and still read (the
  0ms final trick, the 18ms run-together). The rAF trace stays for the paint checks and
  is printed beside the DOM number ("…ms as painted"), so a starving runner still shows.
  Threshold unchanged at 550. First failure of this check in the 40 Pages runs before it.

---

## 2026-11-20 — four pipeline alerts in five days: two already fixed, two LoL jobs out of tries

The owner's Site health panel showed four `Pipeline failed` alerts.

- **Pages `44175968701` (Nov 17) and `44403290565` (Nov 18)** were both real gate catches,
  and both were already fixed on main before this pass; every Pages run since is green.
  The first was `orbitPlay` refusing card 301's text running 0.14–20.9px past its card,
  caused by "Orbit: one typeface for all rules text" (Inter is not bundled; Linux
  substitutes a much wider face) and fixed by its revert `b1471e6b`. The second was
  `halcyonPlay` reading the stage before the canvas had drawn (`colors: 1`), fixed by
  `3d4e5ad7`, which waits for the draw.
- **LoL Stats `44794777445` (Nov 20)** was the retry schedule from the entry below running
  out: the 15th, 17th and 20th ALL met Drive's "Quota exceeded" page, so the 20th went red
  as designed. The same file downloaded fine from a home connection at ~03:30 UTC on the
  21st (79.8MB, CSV header first), so the quota does clear; three tries spread over five
  days were simply too few after a Worlds final. The cron is now **daily, 15th–28th, at
  08:07 UTC** (just after midnight Pacific, so a try lands early in Drive's day rather than
  at GitHub's usual several-hours-late afternoon delivery), and only the 28th goes red.
  `refresh_due.py` still makes every retry after a good build a no-op.
- **LoL Worlds `43942633653` (Nov 16)** failed `worlds.py fetch 2026` in 7 seconds with the
  cache restored, i.e. on its FIRST Liquipedia request. Its only annotation was "exit code
  1" and the log needs a sign-in to read, so the Nov 16 response itself is unseen, but the
  cause was then reproduced: a full 21-page fetch from the dev box (31s apart, as the API
  terms ask) drew **HTTP 429** on page 17, and four retries over six minutes all met it.
  The body is Liquipedia's "Rate Limited" page: the IP "has been temporarily blocked",
  lifted by a CAPTCHA or by time, and one listed cause is "a dynamic / shared IP address
  that was rate limited by someone else" — a GitHub runner exactly. A 429 there is a
  BLOCK, not a throttle, so retrying it in-run is wrong. `worlds.py` now exits **75** on a
  429 at once (still retrying a 5xx or the API's own `ratelimited`), and `lol-worlds.yml`
  runs DAILY through Oct–Nov instead of Mondays: each run is a new runner and IP, a 75 is a
  warning while a later day remains, and only Nov 30 goes red. `worlds.py due` makes every
  run a no-op once the year is in `complete` with its matches, so the daily cadence costs
  nothing after the bracket lands. Every failure on a runner is now an `::error::`
  annotation naming the status and body.

**Not verified:** either LoL job succeeding on a runner. The Worlds fix assumes some runner
IPs are not blocked on a given day (Nov 9's run fetched all 21 pages from one); if every
runner is blocked, the fetch needs another route — Liquipedia's terms point scrapers at
their API, which needs a key.

**Side effect:** the dev box's own IP was blocked by Liquipedia on 2026-11-21 by the
diagnosis above (an extra 3-page probe plus a cache-less 21-page fetch inside ~15 minutes).
It lifts by time or by the CAPTCHA on any Liquipedia page.

**Same day — the source moved to Leaguepedia, and both harvesters to one polite client.**
Leaguepedia's Cargo `MatchSchedule` answers a whole year in ONE query (Liquipedia: three
rendered pages, HTML-parsed). Its October verdict, "answers scripts with a rate-limit
error", was its anonymous limit at a few seconds' spacing: six queries 3s apart drew
`ratelimited` on the 5th and 6th, while seven queries 10s apart all passed. Held to the
Liquipedia payload before shipping: **all 453 series of 2020–2025 identical** (stage,
teams, seeds, regions, both scores); the one new series is 2026's final (BLG 3–1 GEN), so
2026 is now `complete`. `lolstats/tools/polite.py` is now how `worlds.py` and `harvest.py`
ask for anything: named User-Agent, gzip, a floor between requests, `maxlag=5`,
exponential backoff with jitter inside a time budget, a bare 429 never retried, and exit 75
with a public `::notice::` when a site asks us to stop. The page's credit line reads the
payload's `source`/`sourceUrl`, so the data says where it came from.

**Carry:** "this source rate-limits us" is a statement about a REQUEST RATE, not about the
source. Measure the spacing before ruling a source out.

**Carry:** the public annotation is the only diagnosis anyone without a sign-in can read,
so a scheduled tool that can fail should put its reason THERE, not only in the log.

---

## 2026-11-15 — LoL Stats met Google Drive's download quota the morning after Worlds

Run `43740083922` (scheduled, 17:15 UTC) failed in `Download` after two seconds with
"Drive did not return the CSV". Reproduced locally the same hour: the folder listing
resolves all thirteen files, and every request for the 2026 CSV — the harvester's own
URL, a browser User-Agent, the older `drive.google.com/uc` form — gets a 200 HTML page
titled **"Google Drive - Quota exceeded"**. Drive caps downloads of one file per day, and
the run fired the morning after the Worlds final (Nov 14), when everyone who keeps stats
wants that file. Nothing of ours is wrong, and nothing of ours can lift the cap; it resets
on its own.

So the failure became a schedule rather than a fix:

- `harvest.py` tells the quota page apart from every other refusal and exits **75**
  (sysexits' TEMPFAIL). A sign-in wall or a moved file is still the old hard failure.
  It also checks the first bytes before creating its `.part` file, which a refusal used
  to leave behind.
- The cron runs the 15th, 17th and 20th. `refresh_due.py` makes a retry a no-op once any
  year's `built` is on or after the 15th, so a good month still costs one download.
- A 75 on the 15th or 17th is a warning and a green run; on the 20th, or by hand, it
  is red. The alert still comes, but only when the month has actually run out of tries.

**Not verified:** a successful download. The quota was still exhausted when this shipped;
the 17th's run is the first that can show the retry path working end to end.

**Carry:** a source that refuses with a 200 needs its refusal NAMED before it can be
scheduled around. "Did not return the CSV" covered a quota that resets in a day and a file
that will never come back, and only the first is worth waiting for.

---

## 2026-11-13 — a deploy that waited for a commit Render never built, and an endpoint Steam moved

Census of the 300 runs from 11-03 to 11-13: **Pages 1 red of 36, Render 1 of 8, Python CI
0 of 29, the data jobs 7 of 35.** Ten reds; four causes were still live.

| Run | Step | What it was | Kind | State |
|---|---|---|---|---|
| 11-13 Render `ea0b823e` | verify, 20 min timeout | prod was serving `cdfa23e`, its child, 18 minutes before the timeout | harness | **fixed here** |
| 11-13 Pages `85da021d` | `crashScreen` build id | the check compared the report's build with the wrong source | harness | fixed same hour (`1da4c4ff`) |
| 11-06 Steam harvest x3 | Harvest | `/appreviews/` now 302s to the store front page | **product** | **fixed here** |
| 11-11 Steam prices | Publish | `DATA_URL` set before the `DATA_PUBLISH_TOKEN` secret | setup, by hand | resolved |
| 11-11 Pipeline alerts | Alert the owner | the by-hand test, token not yet matching | setup, by hand | resolved (`cb97c3e5`) |
| 11-03 Anime harvest x3 | Harvest | the workflow's first hour: Jikan, IPv6, Kitsu's media type | new job | resolved same hour |

### The Render deploy waited for a SHA that could not appear

The deploy hook carries no ref: Render builds whatever `main` is when the hook fires.
`ea0b823e` was pushed at 16:22:04 and `cdfa23e` at 16:23:49, while the first run was
still waiting on Python CI. Its hook fired at 16:24:28 and Render built `cdfa23e`. The
second run saw its own SHA and passed at 16:26:16. The first polled `/health` for
`ea0b823` until 16:44:33 and failed with "the Render build likely FAILED", which it had
not. Any two backend pushes inside the CI wait (~2.5 min) do this, and the gate that
waits for Python CI (which made the window) is newer than the verify step.

The verify step now also passes when the live commit CONTAINS the pushed one, asked of
GitHub's compare API (`compare/<pushed>...<live>` is `ahead` or `identical`). Checked on
the real pair: `ea0b823e...cdfa23e9` answers `ahead`, the reverse `behind`. An older or
diverged live commit still waits, a compare that errors is asked again rather than
counted, and the superseding build is held to `db_backend == turso` like any other.
Tests run the workflow's own script (`core/tests/test_deploy_verifies_db_backend.py`).

### Steam's review endpoint moved, and the harvest found out after an hour of search

Inferred from timings, not read from the log (the logs API needs a sign-in): round 1
failed at 76 minutes, which is the ~68-minute search plus one lookup's retries, and
rounds 2 and 3, with the search cached, at 6 minutes each. Measured today:
`store.steampowered.com/appreviews/<id>?json=1` answers **302 to the store's front
page** for every app and every parameter set tried. `/ajaxappreviews/<id>` with the
same query answers the JSON, with the same English totals (Portal 2 212,805 against
212,185 in the 10-15 file; a small game identical at 163/181). `num_per_page=0` is no
longer honored there (twenty review bodies, ~25KB an app), so the harvester asks for 1.

Nothing had fixed this: the 11-13 run was the weekly enrich, which makes no review
request, so the next full harvest (12-04) would have gone red three more times.
`preflight_reviews` now asks about one known game before the search and refuses both a
non-answer and a count too low to be Portal 2's, so a moved endpoint costs seconds.

**Not verified:** a full harvest on the new path. The preflight and three lookups ran
against live Steam; the ~7h run did not. Steam's throttle on `/ajaxappreviews/` may
differ from the ~60 a minute measured on the old path.

### Carry

- **A gate that waits for "my SHA" must accept a descendant** wherever the thing
  deployed is "the branch head", not the SHA. Same family as the keepalive watchdog
  (09-13): measure the property (is my code served), not the mechanism (did my id appear).
- **A harvest's cheapest request that can fail goes first.** The search could not fail
  in the way that mattered and took an hour; the lookup that did fail took a second.

---

## 2026-11-03 — `pipMarketPlay` measured a board while its cells were still gliding

Census of the 300 runs from 10-21 to 11-03: **Pages 2 red of 46, Python CI 0 of 30,
Render 0 of 2.** Both reds were the screens gate.

| Run | Block | What it was | Kind |
|---|---|---|---|
| 10-21 `7d26fcbe` | `astralGuide` quick table | `Magma Comets21554`, the stats run together; fixed by the follow-up astralguide commits, green since | **product** |
| 10-25 `e1dde154` | `pipMarketPlay` 320x568 | `docW` 334 in a 320px page, on a run triggered by the Steam prices job (no Pip Market change) | harness |

The 10-25 detail named the board, the stalls and the action bar, and all three fitted.
Something else was 14px wide, and the check could not say what. With the overflowing
elements added to the detail, `SCREENS_SLOW_FRAMES=150` reproduced it every time: the
human's OWN board cells, at exactly their 1920px positions (`--x` 4.5 x 65.9px cells
+ 32 = 328px). `.pm-cell` transitions `left`/`top` over .45s so the board window glides
when it re-centers, and the block read the layout `waitForTimeout(120)` after each
resize. The cells were still crossing from the previous width. The page is right once
they land, so the fix is the wait: two frames for the transitions to start, then the
board's own `CSSTransition`s' `finished`, with a 5s bound. The check now also prints what
overflowed.

The same slow-frames run turned up a second race in the block, and CI had not drawn it
yet: "three stalls of ten dice" counted the MARKET, and when the bot opened first two of
the thirty were already on its board (`28 dice`). The deal is now counted as the market
plus every board.

Both checks went from failing on every slow-frames run to passing.

**Open:** one of eleven local normal-speed runs threw `locator.click: Timeout 30000ms`,
and a grep on the output hid where (the two unguarded clicks are the buyable column
and the target cell). The next ten passed. If CI draws it, the block's
`test-results/screens/pipMarketPlay.json` has the checks that ran before it.

---

## 2026-10-07 — a census, a hook that had stopped gating, and an image about to move

Asked to find why deploys keep going red. **Since 09-21: Pages 6 red of 52, Python CI
0 of 55, Render 0 of 25.** Every red Pages run was the screens gate, as on 09-13.

| Run | Block | What it was | Kind |
|---|---|---|---|
| #884 | `orbitPlay` mulligan | read on the clock, not frames (09-25) | harness |
| #888 | `notesEditor` list tap | the assertion was wrong (`5944f630`) | harness |
| #890 | `offlineDissonance` | the offline game really froze (09-26) | **product** |
| #899 | `dmCardFace` right inset | 4-across tiles at 320px put "Province" at 8.32px; CI's wider font spilled it (`68f95a0d`) | **product** |
| #900 | `pinchPlay` 768x1024 | board 975px tall in a 905px frame; the frame now sizes from the SVG (`dc6a96fc`) | **product** |
| #912 | `offlineRead` | read an IndexedDB delete before it finished (10-06) | harness |

#899 and #900 came from ONE 15-file "phone pass" commit (`5826a1c1`), followed by two fix
pushes twelve minutes apart. The three keepalive reds on 10-05 were GitHub not
assigning a runner ("The job was not acquired by Runner of type hosted even after
multiple attempts"), not this repo.

### The pre-push hook had stopped gating

`2a2725f9` (09-04, titled "Speed up Orbit Pages validation") cut `.githooks/pre-push`
to a bare `vite build` unless `FULL_LOCAL_GATES=1`; CLAUDE.md still described the full
gate. Pages red rate by window: **4.9%** (08-20..09-04), **11.6%** (09-05..09-20),
**11.5%** (09-21..10-07). Those weeks were also the heaviest UI work, so this is a
correlation, but the 09-09 Python CI streak (six consecutive red runs) is exactly what
the original hook was written to stop.

The reason for the cut was real: measured today, the full local rehearsal is ~6.5
minutes (pytest 75s; screens 5m12s including the build). So the hook now runs a
TARGETED gate (`webapp/test/affected.mjs`): build, `core/tests` + `shared/tests` + the
touched packages' tests, and only the touched games' screens blocks. A Pinch-only push
replayed through it took **36s** end to end; the phone-pass push would have run both
`dmCardFace` and `pinchPlay`. Honestly: #899 is the font gap and would probably still
have passed on Windows, but #900 was a 70px overflow, not a font measurement.

### `ubuntu-latest` becomes Ubuntu 26 on 2026-10-19

Every run since late September carries that notice. A gate that measures text against
the runner's fonts should not change image underneath an unrelated commit, so every
workflow now pins `ubuntu-24.04`; moving is a deliberate push with a full screens
run. Same push: actions bumped off the deprecated Node 20 runtime (checkout v5,
setup-node v5, setup-python v6, cache v5, upload-artifact v6, upload-pages-artifact
v5, deploy-pages v5 — each checked to declare `node24`), and the Pages build moved
from Node 20 (EOL) to 22, which is what the dev box runs.

### One local reading worth keeping

The full local screens run failed `dissonanceBeat` with **397ms of 700** on one trick
(the other twelve 697-720), on a box running nothing else. 09-18 measured the shortest
dwell at 691-699, so that margin is thinner than recorded. CI has not tripped it; if
it does, the documented remedy (move `dmCardFace` into lane A) comes before any
threshold change. It is left out of the hook's targeted set for that reason.

### Not done, and why

- **The pinned Linux font is applied to ONE check** (Orbit's numeric cell,
  `font-profiles.mjs`). #899 is the font gap again. Applying it everywhere needs more
  than the Bold face the fixture carries; the exact alternative is running screens in
  Playwright's Ubuntu image. Worth doing if the font gap costs another deploy.
- **`SCREENS_SLOW_FRAMES=150` on new or changed blocks** would have caught the three
  harness races above locally. Still manual.

## 2026-10-06 — `offlineRead` read an IndexedDB delete before it finished

**Red:** Pages run for `efbbc7b5` (a commit touching only the update banner and a new
screens block). `offlineRead` › "signing out deletes this device's copy of your notes
and history" failed with `{"dbs":["forrest-notes","forrest-offline"],"keys":[]}`: the
localStorage copies were gone, the `forrest-notes` database was still listed.

**Cause: the harness, not the product.** Sign-out calls `clearNotesOffline()`
fire-and-forget (`games/spender/Spender.jsx`), and that function opens, closes and then
`deleteDatabase`s — all asynchronous — while the sign-in card paints at once. The check
waited for the card and read `indexedDB.databases()` once. The localStorage half is
synchronous, which is exactly why it passed and the database half did not. 3/3 green
locally and green on every earlier run: a race a loaded runner loses occasionally.

**Fix:** wait for the database to LEAVE (polled, 10s bound), and still fail if it never
does. Same family as "before a nothing-replays check, wait for the last thing to LEAVE"
(2026-09-26). Not changed: the product. Awaiting the wipe before showing the sign-in
card would only make sign-out slower, and the wipe is not something the user waits on.

## 2026-09-26 — a flake hunt with long frames: three harness races and one frozen game

Asked "what else is flaky?", the history answered first: of 12 red Pages runs in
the last 100, every one but the latest was already explained and fixed in this
log; the 7 red Python CI runs were real breakages fixed the same day. The one
open failure was `offlineDissonance` on `edd28958`. So the hunt was for races that
had not fired YET, with the instrument the previous entry found:
`SCREENS_SLOW_FRAMES=<ms>` now slows every page in every block (it wraps
`browser.newContext`), not just Orbit's.

### What long frames found

| frames | failed | what it was |
|---|---|---|
| 50ms | `dissonanceQuartet`: go button still disabled (x8, then 3 knock-ons) | **check-then-act across branches.** The loop asks "lead buttons?" then, separately, "any `.dis-card.play`?". When the commit panel rendered between the two reads, the second branch clicked a SWAP card: a take with no give disables Go for the rest of the loop. Other Dissonance blocks were always scoped to `.dis-seat`; this one and Skat's dummy loop were not. |
| 50ms | `historyRecovery`: "a valid empty history still clears" | a POSITIVE check after a fixed 100ms, where the clear needs a second request (`/auth/session`) first. |
| 150ms | `offlineDissonance`: stalled before trick 1 | **the Pages failure, reproduced — and a product bug.** See below. |
| 150ms | `orbitPlay` threw a 30s click timeout | an unbounded `.click()` on a decision button that an automatic response can remove between `count()` and the click; the throw took the whole block. |
| 150ms | `dissonanceBeat`: shortest dwell 168ms of 700 | **triaged out**: the check measures how long a trick is painted, and 150ms frames eat the paint window. It is about elapsed time by design. |

Each fix was run against the unfixed harness under the same frames: 50ms reproduced
the quartet and history failures exactly (12 checks) and the fixed version passed
twice.

A second 150ms pass (the failures vary run to run at that speed) found four more,
all fixed the same way:

| block | what it was |
|---|---|
| `dmCardFace` log follow | **`settle()` sampled by wall clock.** Two reads 60ms apart can land in ONE long frame and agree before anything rendered. It now waits a real frame between samples, which fixes every caller. |
| `historyRecovery` "an older empty response…" | the "newer result" was assumed on screen after a 100ms sleep; it is now awaited before the older response is released. |
| `notesEditor` autosave | "Saved" can be the status of the save BEFORE the picture had an id; the check now waits for the stub server to receive the save naming it. |
| `orbitPlay` resource flight | a ~1s animation read several frames later had finished and left `getAnimations()`, and the unguarded read threw the block. Animations are now PAUSED in the frame the new state is first seen (once the pieces exist), and a missing one fails its check rather than the block. |

After both passes the whole gate at `SCREENS_SLOW_FRAMES=150` fails exactly one
check, `dissonanceBeat`'s dwell, which measures elapsed time by design.

### offlineDissonance was never flaky; the game froze

Online, the talon and the swap stay on the server bot (`CLIENT_AI_PHASES`). The
offline driver armed the bot's swap as an ordinary search; the pool answered
"play card N"; the local referee refused a card play in the swap phase; and
nothing re-armed. Every offline round the bot declared froze with nothing to
press. It looked like a flake because offline deals are random. Both stalls on
record show it: the bot won `2♣` (CI) and `5♠` (here), then searched a card.
Fixed in the product (the bot stands pat offline; a refused bot answer plays a
legal fallback) and FORCED in the gate: a round that only passes, retried on a
fresh deal until the bot declares, must reach trick 1. The unfixed build fails it.

### Python: one real flake, and a lock bound to a dead event loop

No flake in 150 runs of the Spender files on fresh random deals. Three full suites
found ONE: `test_mcts_tier_plans_and_applies` (Duel) timed out with the game stuck
mid-way, 1 run in 3, and never alone — not in 20 solo runs, 60 global seeds, a
time-bound search, or 60 games under full CPU load (the game is a fixed 129 plies).
The cause is cross-test: every game server holds ONE module-level
`ROOM_LOCK = asyncio.Lock()`, and an asyncio.Lock binds to the first loop it is
CONTENDED in. Each test runs its own `asyncio.run`, so a lock contended by an earlier
test in the same worker raises "is bound to a different event loop" at the next
contention — inside the bot's scheduler, whose `finally` needs the same lock, so
`_bot_running` never clears and the game stops. Reproduced on demand (a test that
contends the lock, then a game with one forced contention: stuck at ply 14 with
`bot_running=True`). Nine test files had patched this one at a time; the root
conftest now gives every `games.*.main` a fresh lock per test, found by name.
Production is unaffected: it runs one loop.

Eleven polling loops still bounded their wait by ITERATION COUNT (the
shape that blocked a deploy on 2026-08-07); a count's real budget depends on
sleep granularity (~15ms on Windows vs ~1ms on Linux) and machine speed, so each
is now a 60s wall-clock deadline that exits on its condition as before. One of
them also passed without checking anything when the bot was slow (it gave up
after 500 yields); it now requires the turn it waits for.

### Carry

`SCREENS_SLOW_FRAMES=150` is a cheap pre-flight for a new block: anything that
fails there and is not ABOUT elapsed time is a race waiting for a loaded runner.
And a failure that cannot have been caused by the commit is not automatically the
harness — the one that looked most like a flake here was a frozen game.

---

## 2026-09-25 — orbitPlay waited on the clock for things the page schedules by frames

The Orbit block failed intermittently on the dev box, and never the same way twice:
the recruit trio (`clicking sends the move without animating unconfirmed state`,
`the replacement card draws into the hand`, `the drawn card … settles in its own
slot`, the last 33px off), `leader`/`technology` variants of the first, and
`mobilize`/`exile: duplicate column snapshot does not replay`. It failed on a clean
checkout of `57f81966` as well, so it was the harness, not a change. Measured on
`edd28958`: 1 run in 6 failed on a quiet machine, always the recruit trio.

### The mechanism

Orbit starts a card flight TWO animation frames after the render that caused it
(`cardMotion.js`, a double `requestAnimationFrame`, so it can measure the settled
layout). The block judged that with wall-clock sleeps: "sleep 100ms, then wait
until no flight is running" before a click, "finish the flights, sleep 80ms, then
count them" before a duplicate snapshot, "sleep 120ms, then read the socket reply".
Each holds when a frame takes 16ms and fails when frames stretch — and on this
laptop they do (see the GPU note in memory), as they do on a loaded runner. The
recruit trio is one stale draw flight: the pre-click wait passed before the setup
hand's draw flights existed, they then spawned mid-check, and the "33px" landing
was a leftover flight whose slot had since moved. Several reply checks read
`fixtureReplies` straight after a click with no wait at all.

### Reproducing it on demand

Neither loading all 12 cores with busy processes (8 runs, 0 failures either
version) nor Chrome's CPU throttle at 6x reproduced it; at 15x a different,
genuinely duration-based check failed instead. What reproduces it is LONG FRAMES:
`ORBIT_SLOW_FRAMES=<ms>` busy-waits every frame from the fixture section on.

| frames | old harness | frame-counted harness |
|---|---|---|
| 70ms, 2 runs | 3 and 6 failures (reply sleeps) | 0 and 0 |
| 150ms, 1 run | 9 failures, incl. `mobilize: duplicate … does not replay` | 0 |

The trio itself was never forced; its race is the same shape and the same fix.

### The fix

Wait for the thing, not for a duration. `frames()` waits on the page's own frames,
registered after the render's, so a flight that render schedules exists before they
resolve; `noFlights()` then waits for flights to end. `finishFlights()` waits for the
finished ghost to LEAVE (it goes in the `onfinish` that follows `finish()`) before a
duplicate is sent. Socket replies are polled (`repliesReach`) and fixture renders
are proved from the DOM (`columnsShow`, the disc's `aria-label`). The resize check
now PAUSES the flight first, so only the resize can remove it and the wait can be
as patient as the machine needs without becoming vacuous. The 326-check roster is
unchanged.

### Carry

A fixed sleep before a NEGATIVE check ("nothing replays") is only safe once the
thing being counted has provably settled; a fixed sleep before a POSITIVE check
("the reply arrived") is a wait that should be a poll. When a flake will not
reproduce under CPU load, try long frames: the two are different stresses.

---

## 2026-09-18 — the skat check asked the game a question and read the answer off a camera

`a547428d` (SecretNames, the tenth game) went red on Pages with exactly one
annotation, in a block that touches none of its code:

    dissonanceSkat  a skat round 1 plays out to its result panel
    tail=[... [16114,"board :: Bot +11 pts – – – ♦ 8 ... ♦ Q ... Skat +1 Tric"]]

Nothing was wrong with Dissonance, and nothing was wrong with SecretNames.

### What the tail actually said

Read forward, the last six entries are a round FINISHING normally: trick 12
completes at 15696ms, trick 13's first card lands at 15963, the second at 16096,
and the round settles at 16114. The recorded tail ends on a complete, correct
final trick. The check then reports that the result panel never came.

### The measurement that settled it

`.dis-result` renders only when `phase === "over" && !heldTrick`, so a stuck
700ms trick hold would have frozen the board and cost the block its whole
`400 x 120ms` budget. **It cost nothing.** The render-gate step:

| run | commit | render gate |
|---|---|---|
| **failed** | **a547428d** | **178s** |
| passed | d9b33cf8 | 188s |
| passed | d035cefc | 189s |
| passed | ac8e89d4 | 180s |
| passed | f8dddcfb | 184s |

The red run was the FASTEST of the five. A board that never moved cannot come in
under a board that did — so the loop broke promptly on seeing `.dis-result`, the
round finished, and the failure is downstream of the game entirely.

### The defect

The block installs a `requestAnimationFrame` panel recorder to catch a
one-frame blink, then asserts round-completion out of the recorder's log:

```js
for (...) { if (await page.locator(".dis-result").count() > 0) break; ... }
const skatPanels = await page.evaluate(() => window.__panels || []);
check("a skat round 1 plays out to its result panel", sRes >= 0, ...);
```

The loop breaks on a `count()`, which sees the DOM React has already committed.
The rAF tick that RECORDS that state runs at the next frame. Locally that is
~16ms and the two are indistinguishable; on a loaded 4-core runner it is not, and
`__panels` gets read in the gap. **The clearance was zero**, which is the same
shape as the 09-13/14 font cluster and the 09-17 focus race: an assertion whose
greenness measured the runner's load.

Adding a tenth game is what tipped it — five roster-driven lane B blocks now walk
10 lobbies instead of 9, several of them early, in dissonanceSkat's window. That
is load, not a regression, and there is nothing to fix in SecretNames.

### The fix, and why it is three checks

The check was asking a question about the GAME and reading the answer off a
camera. Split by what each thing actually knows:

- **the product** — `endState.resultInDom`, off the live DOM, which cannot race;
- **the instrument** — the recorder saw RESULT, after a bounded 5s wait against a
  ~16ms nominal frame;
- **the property** — what preceded RESULT was the board, which genuinely needs
  frames and so genuinely needs the recorder.

Without the middle one the third is vacuous whenever the recorder is blind, which
is the "green tick over coverage that did not happen" rule. Verified non-vacuous
by stopping the rAF chain after 120 ticks: the product check stayed **OK**, and
the instrument check went red naming itself —
`recorderStaleMs: 14695, resultInDom: true`.

The failure detail now carries the live board state (phase markers, playable
cards, cards on the table, the reconnect banner) rather than the tail alone. The
old string could not tell a frozen board from a blind camera, and that ambiguity
is what made a five-minute diagnosis take an afternoon.

The other two frame recorders were audited in the same pass. `dissonanceBeat`
reads the same `__panels` and was never at risk: its equivalent check is written
`iRes <= 0 || ...`, and its dwell maths drops the last entry for want of a
successor, so a missed final frame weakens it rather than reddening it.
`orbitPlay`'s deep-link check had the identical zero-clearance read —
`painted.includes("game")` off `__orbitFrames`, evaluated the instant
`waitForSelector(".or-influence")` returned — and now waits for its observer
first. It has not failed, which is the point: the same defect twice in a file
means the pattern needs the rule, not the one site that happened to lose.

### A measurement worth keeping: the beat block's real headroom

Reproducing CI's 4 cores by pegging 8 of this box's 12 with busy loops did NOT
reproduce the skat failure (it passed twice), which is itself the evidence that
the defect is a protocol/frame race rather than a load one. It did move
`dissonanceBeat`, the other lane A timing block: its shortest per-trick dwell,
documented at **691-699ms of a 700ms hold** when the machine is nearly to itself,
measured **545ms against its 550ms floor** on the harsher of the two synthetic
runs (the block itself ran 36.5s vs 25.3s, so that run was genuinely more
contended). Under CI's real load it has stayed green across 25+ runs.

Not acted on, deliberately. The synthetic load is far harsher than CI's, the
documented remedy is a lane move (`dmCardFace` into lane A) rather than a
threshold change, and that remedy is reserved for the block actually turning
flaky in CI. Recorded here so that if it ever does, the headroom curve is already
measured and nobody re-derives it.

### Carry

**A recorder is an asynchronous observer of a synchronous fact.** Reading its log
the instant the DOM changes reads it before it has looked. If a check can be
answered from the DOM, answer it from the DOM; use the sampler only for the
questions that are genuinely about frames, and give it a bounded wait rather than
a coincidence.

---

## 2026-09-17 — a raced assertion and a test that read one file

`c10733c2` (the Black Castle UI redesign) went red on BOTH gates at once, for two
unrelated reasons. Neither was a bug in what shipped.

### Python CI #1105 — the menu check measured file layout, not the product

    test_every_game_uses_the_shared_in_game_menu
    AssertionError: these render a game board without the shared MENU: ['BlackCastle.jsx']

Black Castle renders `<GameMenu` correctly. The redesign extracted its board into a
sibling `BoardView.jsx`, and the test read exactly one file per game — the one
holding `lby-cols`, which is the LOBBY. That roster is right for every other check
in the file (they are all lobby questions by construction) and wrong for the only
one about the game BOARD, which lives wherever a game puts it. The check now reads
the game's whole JSX via `_game_frontend`. Verified non-vacuous by renaming the tag
in `BoardView.jsx` and watching it go red.

The transferable half: **a roster derived from the tree can still be derived at the
wrong granularity.** This one was correctly not hardcoded, and still silently
measured how a game chose to split its modules.

### Pages #840 — the focus check sampled a race

Eight annotations, all `rulesModal`: `receive keyboard focus` failed on 7 of the 9
lobbies and `trap keyboard focus` on `/coc`. It passed here every time.

The new `RulesModal` focus trap took focus inside a `requestAnimationFrame`; the
gate read `document.activeElement` ONCE, right after the panel appeared. Locally
the intervening round-trips covered the frame. On a two-lane CI runner they did
not. Whether that check was green measured the runner's load, not the product.

Fixed on both sides, because they are two different defects:
- **The modal takes focus synchronously** in its effect. The panel is laid out by
  then (it has no entry animation), so the frame bought nothing — and rAF is
  throttled to a standstill in a background tab, which left a real keyboard user
  outside an open dialog for as long as the tab stayed hidden, with focus still on
  the Rules trigger behind the backdrop. The frame is kept as a second attempt only.
- **The gate waits for the condition** instead of sampling it, bounded at 5s, so a
  modal that never takes focus still fails — just not by luck.

To keep the product half honest, the `/spender` pass now opens the modal with
`requestAnimationFrame` stubbed dead and restores it straight after. A timing
assertion cannot catch a frame that is merely late; removing the frame catches it
outright. Verified by reverting the modal fix: `FAIL /spender rules receive keyboard
focus without an animation frame — active button.lby-rules`.

That detail string is the other lesson. All eight CI annotations read `no detail`,
so the public annotation — the whole reason it is public — said only which check
failed. Every focus check now names the element that actually held focus.

---

## 2026-09-16 — the guard against the font gap had the font gap

Pages [#837](https://github.com/forry4/forry4.github.io/actions/runs/35117138329)
and [#838](https://github.com/forry4/forry4.github.io/actions/runs/35167446295)
both failed the render gate on the same annotation, and neither published:

    orbitPlay threw: Linux font fixture did not load with the expected metrics: 70

Nothing was wrong with the layout, the font file, or Orbit. `259c2562` had already
fixed the overflow and #829-#836 published fine. What failed was the fixture's own
guard, added the day before to make that overflow reproducible on Windows: it
measured the digit `0` at 100px and required `69.580078125` to within `0.01`.

`0.6958em` is a property of the FILE and is the same everywhere. The RASTERISED
width is not: Chrome positions glyphs subpixel on Windows and hints the advance to
whole pixels on Linux, so 69.580078125px here is 70px on the runner — 0.42px, 42x
the tolerance. Measured, not assumed: locally the fixture reads 69.580078125 at
100px and 695.80078125 at 1000px, exactly `0.69580078125em` both times.

This is the CI-vs-dev font rule from 2026-09-14 landing on the check written to
enforce it. The generalisable half is that **an exact device-pixel equality is the
same coin flip as a 1px clearance margin** — the axis has to be one the renderer
cannot move. The guard now asserts the em ratio probed at 2000px with a `0.002em`
window: integer hinting moves it by at most `0.0005em`, while the nearest font that
could stand in for a silent fallback (Arial/Liberation Bold digits at `0.556em`,
Verdana Bold at `0.7139em`) is `0.018em` clear.

Two things kept in the fix. The width check is not what proves the fixture loaded —
`readFileSync`, `face.load()` and `document.fonts.check` are, and they have to be,
because the Ubuntu runner's own sans IS DejaVu and a silent fallback there measures
identically to a successful load. And the tolerance is checked for vacuity on every
run by pure arithmetic in the module body: a window wide enough to swallow a
fallback is the green-tick-over-nothing this fixture exists to prevent.

Validated by running `npm run screens:orbit` to completion: the Linux-font check
passes (0 spills, 2.90625px clearance, identical row and cell geometry to the
native pass), and the tolerance rejects `0.556em` while accepting the real ratio.

---

## 2026-09-14 — reproduce the runner's font before the next push

The latest failed deployment was [Pages #828](https://github.com/forry4/forry4.github.io/actions/runs/34797488411),
at `baebb007`: Orbit's 320px, 18-Agent check reported two spills and 0.953125px
clearance. The publish job never ran. `259c2562` fixed the layout; Pages
#829–#832 and the latest Render deploy (#432) subsequently succeeded. Both live
`version.json` and backend `/health` reported `9dbc9517` during this investigation.

The remaining prevention gap was local reproduction. A clearance assertion still
measures only the installed font. `screens.mjs` now measures the same widest
position again with a pinned, test-only DejaVu Sans Bold font on every platform.
The helper checks the font's actual digit width before applying it, so a missing
fixture cannot silently turn into the same Windows fallback that missed the bug.
The native-font check stays in place; the font adds no production bytes or runtime
dependency. Each block also writes its measurements, browser version, deal seed,
and full exception to JSON; Pages uploads those reports on failure. The Linux
numeric check saves its HTML and screenshot if it fails.

Validation: smoke and the full screen suite passed on Windows. Replaying
`baebb007`'s stylesheet against the saved 320px position with the pinned font
reproduced the CI result exactly: **2 spills, 0.953125px clearance**. The current
stylesheet produced **0 spills, 2.90625px clearance**. This proves the new check
detects the historical failure without needing an Ubuntu runner.

The newer [keepalive #850](https://github.com/forry4/forry4.github.io/actions/runs/34896541406)
failure is separate: its watchdog reported a 16:54 UTC backend restart during
play hours with no matching deployment. The expected Worker URL returned 404
(Cloudflare error 1042) with a browser user agent. Neither Wrangler nor the
available browser was signed in to Cloudflare, so the Worker's deployed state
and cron activity could not be verified. A 404 alone does not establish that a
cron is absent. This remains an access-dependent follow-up, not a resolved outage.

## 2026-09-13/14 — every Pages failure is one gate, and the daily keepalive alarm was real

### The census

26 days, 600 runs, 34 failures:

| Workflow | Runs | Failed | What failed |
|---|---|---|---|
| Deploy to GitHub Pages | 92 | 8 (8.7%) | **the screens gate — 8 of 8** |
| Keep backend warm | 315 | 14 (4.4%) | `warm-window-watchdog`, twice a day since 09-07 |
| Python CI | 111 | 6 (5.4%) | one iterating session on 09-09, 21:03→23:32 |
| Deploy Backend to Render | 37 | 4 (10.8%) | 2× test gate blocking, 2× `/health` verify |
| Rust CI (orbit-core) | 41 | 0 | — |

**Nothing but the screens gate has ever failed a Pages deploy.** That is the number
worth carrying: the gate is the single point of failure for shipping the frontend, so
its false-failure rate *is* the deploy's failure rate.

The two Render failure modes were both the system working — the test gate refusing a
bad backend deploy, and the `/health` verify catching a build that never came up.

### Root cause: assertions that are true here and false on the runner

All 8 share one signature. Two sub-classes:

- **Sampling** — random deals. Already fixed by `core.rooms.deal_rng` / `bot_seed`;
  CLAUDE.md records it as 11 of 15 earlier failures.
- **Environment — fonts.** Not previously covered, and the cause of all three failures
  on 09-13/14.

**The font gap is much larger than "a hair", and that assumption is what cost two
failed deploys.** Measured on the played-Agent cell at 320px:

| | dev box (Windows) | CI (Ubuntu) |
|---|---|---|
| the same five glyphs | 28.4px | **36.1px — 27% wider** |
| clearance from the cell | 1.69px | **−2px (spilling)** |

3.85px **per side**. Any "it fits" assertion with less margin than that is a coin
flip that lands green locally every time.

A first fix trimmed ~6px of gaps against a *guessed* difference, shipped, and failed
again at 0.95px. The second was sized from a model validated against both platforms
(DejaVu Sans Bold: digits 0.696em, `×` 0.838em — predicted the measured width to
**0.04px**) and prefers levers that are identical everywhere: row geometry, and
dropping the `×` glyph below 360px. 0.95px → ~5.8px.

**The rule:** measure the platform spread before budgeting against it, and prefer a
font-independent lever to a font-denominated one.

### The gate could not report why it failed

The Actions logs API needs authentication even on a public repo, so a screens failure
was readable only by someone who could sign in and unzip a log. Annotations *are*
public. Every failing check now emits one (`runLane`, one site — all 28 per-block
`check` helpers funnel through that buffer). That single change turned the second fix
from a blind guess into a measurement.

### Assert the margin, not the absence of overflow

An overflow check with a 1px tolerance rates *"fits by 0.69px"* and *"fits"*
identically — and that is exactly the distinction that failed the deploy. The three
Orbit fit assertions now report their narrowest **clearance** and require ≥2px.
Verified non-vacuous: the check fails on the old CSS at exactly 1.6875px.

### A wait on one card, measured six

`all 90 card sentences fit` failed roughly 1 run in 10, always naming cards
201/301/401/501 — every one the **first id of its own batch**. The batch wait returned
as soon as React committed the first face, so the other five were measured mid-render:
they report empty computed styles (`NaN`) or a pre-fit geometry.

Two lessons, and the second is the bigger one:

- Wait for the whole batch, not its first member.
- **`NaN` passes every `>` comparison.** The new title checks were `m.nameH > x` style,
  so mid-render rows sailed through all three assertions while proving nothing; the
  measured count drifting 90 → 89 was the only outward sign. A geometry check must
  assert its **roster** before its geometry.

### The keepalive watchdog: right alarm, wrong evidence

`warm-window-watchdog` failed twice a day from 09-07, saying the 11:00–13:59 UTC warm
ramp had fired zero times. The histogram confirms it — **UTC hours 11, 12 and 13 have
fired 0 times in 14 days**, and note the dead band *moved* (it was 13–14 in the
previous incident), so spreading the ramp across five hours did not help. The earliest
reliably-firing hours are 15–17.

The first read was that this had become a false alarm, since `keepalive-worker/` fires
every 5 minutes from 13:00 UTC and covers 7am PDT on its own. **That read was wrong.**
Measured 2026-09-14 03:59 UTC — *inside* the 13:00–06:59 warm window — the backend was
cold and a probe woke it. Both pingers had missed it: GitHub had dropped the 03:13 and
03:47 firings, and the Worker answered 404 at the URL its own `wrangler.jsonc`
documents. A cron-only Worker needs no route, so the 404 is suggestive rather than
proof — **but the cold box is not**. Open item: confirm the Worker is deployed.

What *was* wrong was the evidence. "A GitHub cron did not fire" stopped implying "the
backend was cold" the moment a second independent pinger existed. The watchdog now
measures the property — `/health`'s `started_at` answers *"was it already up when the
play window opened?"* whichever pinger did the work — with a carve-out for deploys
(which also restart the process; without it, 09-13's 16:00 boot, deploy `d8ff7259` at
15:57, would have read as an outage). A stated blind spot: `started_at` is the current
boot only, so the 00:00–07:00 UTC stretch is not covered, because a watchdog can only
run when the scheduler runs it — and that is the scheduler it is auditing.

**The transferable rule: an alarm must measure the property, not a mechanism that
used to imply it.** One that cries daily is one nobody reads, and it shares a
dashboard with the gates that matter.

### A note on measuring flakiness

Three screens blocks appeared to go flaky during this work. They were not: running
several harnesses at once (a background loop plus foreground runs, each spawning a
browser, a backend and a vite preview) starves the frame-timing blocks that lane A
exists to protect. On a quiet box the same build passed 4/4. **Do not attribute a
timing failure until the machine is idle** — and kill stale `vite preview` / `uvicorn`
listeners before re-running, or the next run measures the previous one's leftovers.
