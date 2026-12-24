# Boss Rush — Claude Context

A three-boss speedrun on Halcyon Rift's greybox fight. The fight is `sim.js`, a pure,
deterministic simulation that runs in the browser; the server (`api.py`) deals the arenas,
owns the clock and keeps the boards. Solo runs start with `POST /bossrush/runs`; co-op runs
are opened by the co-op room socket (`coop.py`).

| File | What it owns |
|---|---|
| `sim.js` | the fight: one tick of 1/60 s, `step(state, input)`, every boss |
| `crypt.js` | the Crypt Trio's attack schedules, telegraphs, and area hits — and the framework the two newer trios plug into |
| `clockwork.js` / `eclipse.js` | the Clockwork Trio (Clockhand, Duelist, Hourglass) and the Eclipse Trio (Eclipse, Mirror, Collector) |
| `motion.js` | how those two trios' shots move (curve, fall, hang, come home), and their pattern helpers |
| `trioRender.js` | drawing those two trios' floor marks and bodies |
| `hurtbox.js` | the hero's hitbox, one circle for every attack |
| `render.js` | drawing a state (live, replay and film alike) |
| `replay.js` / `film.js` | a run rebuilt from its controls / a run kept as its frames (the boards' replays) |
| `lockstep.js` | co-op: each seat's controls, tick by tick |
| `BossRush.jsx` | the menu, the boards, the solo run page |
| `Coop.jsx` | the co-op room (shared `WaitingRoom`) and the co-op run page |
| `api.py` / `coop.py` | runs, clock, boards, films / the co-op rooms and the input relay |

## CO-OP (owner's ask, 2026-11-22)

Rift and Crypt support two to four players. Each additional player adds 130% of solo
boss HP, for 2.3x, 3.6x, or 4.9x total. Aimed attacks choose one living hero and attack
counts and schedules match solo. The Schism sweeps the closest living hero's bank. Lantern
keeps its two-player rules. The fight ends when everyone is down, and a fallen hero
comes back for the next boss on the recovery margin.

- **The sim holds party members by SWAPPING them onto the state.** The rules read the hero as
  `st.p` / `st.stats` / a few more keys (`HERO_KEYS`); in co-op each hero's own copies live
  in `st.heroes[i]` and `useHero(st, i)` puts that hero on `st` while it acts, moves, fires
  or is hit. Between ticks hero 0 is on `st` and every record is current, so `heroView(st,
  i)` is all the renderer needs. Solo (`partner` absent from `createSim`) runs the exact
  one-hero code path — the refactor was checked against the old sim's fingerprints over
  every boss and character, both phases and the kill.
- **What is NOT doubled, on purpose.** An enemy walks toward, and its facing follows, the
  NEAREST living hero (`nearestHero`), so the Warden's gavel and chains still come from his
  front (the other player can work his back). The Schism's warning locks in one bank for
  the sweep. Legacy pair replays preserve the previous rotation.
- **CONFIRMED TICKS AND PREDICTION.** Every browser runs the same fight and sends each
  input on the tick it was sampled. The renderer steps ahead with the local input
  and each peer's last held controls, up to the connection's prediction window.
  Late inputs can rebuild that tail from the last confirmed fight. Only ticks with
  all seats' rows drive the clock, the recording and the outcome. Missing rows can be requested from their seat. Every
  `FP_EVERY` ticks each browser sends a hash of `fingerprint(st)`; a mismatch ends the run
  "out of step". Each stage starts after all browsers have installed their input listeners.
  They flush their last input rows and agree on the terminal tick and fingerprint before
  moving on.
- **A DROPPED SEAT CAN COME BACK (2026-11-28).** The server keeps every input row it
  relays (per stage and seat, as compact JSON, `coop.py _remember`). A seat whose socket
  closes mid-fight is AWAY for `GRACE_S` (30 s): the others are told (`away`), stop their
  stall timeout and wait. A browser that rejoins in that time, by reconnecting or by
  reloading, gets `resume` with every stored row. `resume.js restoreRun` replays the
  bosses already beaten (rebuilding the recording and the HP carried forward), and the
  encounter fast-forwards the current boss through the stored rows and samples on from
  the first row it never sent. A resume is only offered when every live peer holds
  exactly the stored rows: a seat whose rows were relayed past a gap, or a run past
  `RESUME_MAX_BYTES`, still ends the fight. Past the grace period the run ends ("left").
  Players can start again from the room, or the host can free an offline seat (a
  browser that cannot prove its seat is told to ask for that, `SEAT_HELD`).
- **A hidden tab keeps the fight moving.** It has no animation frames, so a timer
  (`HIDDEN_TICK_MS`) keeps confirming and sending its rows, with neutral input (the hero
  stands still). The others are told (`hidden`) and wait without timing out. A browser slows
  a hidden tab's timers to one a second, which alone ran the fight at 16 ticks/s, so a
  teammate's rows arriving drive it too (2026-12-24). `bossRushCoopRejoin` fakes that slowing.
- **A dead network does not close its socket (2026-12-24).** The page pings every 1.5 s and
  replaces a socket silent for 5 s (`shared/heartbeat.js`); the server makes a fighter silent
  for `SILENT_S` away (`watch`). Both must stay inside the others' 15 s `STALL_LIMIT_MS`:
  uvicorn's own ping takes up to 40 s, so the grace period used to go unused.
- **A room outlives its last connection by `EMPTY_ROOM_S` (10 min).** A host's phone drops the
  socket while they send the invite. The host's Leave still closes it at once. `create`
  carries a `create_key`, so a page whose answer was lost re-enters the room it made.
- **Joining mid-fight answers `retry: true`** and the page asks again every 5 s.
- **`open_run` runs outside `COOP_LOCK`** (`room["opening"]`): the lock is every room's, and it
  used to be held through the run's database writes. The seats are checked again after it.
- **"Same build" compares `__APP_ID__`**, not the commit: a data refresh must not split a party.
- **Sends never wait.** Every socket has its own outbound queue and writer task
  (`_open_outbox`), so neither the room lock nor the input relay waits on a slow or
  half-dead connection (a 3 s send timeout under the one lock used to hold up every room).
  A socket that stops reading is closed after `OUT_QUEUE_MAX` queued messages. A run carries the occupied lobby
  slots in simulation order so a gap in the lobby slots does not create a phantom player.
- **THEREFORE `sim.js` MUST BE BIT-IDENTICAL IN EVERY BROWSER.** No `Math.sin`, `cos`,
  `atan2`, `hypot`, `exp`, `pow` or `**` (it is `pow`) — engines differ in the last bit —
  use `dsin`/`dcos`, `rotate`, `Math.sqrt` and `sq()`. `bossRushDeterminism.test.mjs`
  scans `sim.js` and `crypt.js` for them. Solo got away with a few (a replay re-runs in the browser that
  recorded it); co-op spans multiple browsers and possibly multiple engines. All seats
  must run the same build. Protocol 3 rooms retain the legacy two-seat game.
- **The host reports, like a solo player.** The host waits for each room's entry request
  before posting its clear. The server relays the next stage and saved time to everyone.
  Co-op runs share their own board, whose five best keep films. The board and personal
  filters include every member of the party.
- **A guest's name is the site's `Guest####`, never the browser's word** (`guest_name`
  in api.py, solo and co-op alike, 2026-11-27/28): anything else a guest sends is
  recorded as "Guest". The name goes on the public boards; an account's comes from its
  session. Solo runs from before 2026-11-28 show every guest as "Guest".
- **Solo pauses itself when the tab is hidden** (2026-11-27): a hidden tab stops
  drawing, so the fight froze while the server's clock ran on. `bossRushPlay` hides
  the tab and expects the Paused panel.
- There is no pause in co-op: Esc opens the menu over a fight that keeps going. Any member
  may start the next run (Play again, hold R) once the host has started the first.

## The hero's hitbox (owner's pick, 2026-11-28)

Every attack (shots, the Pyre's arms, round and square mortars, fire pools, the
Crypt Trio's mines and beams) hits a 0.22-tile circle 0.10 tiles below the hero's
position: `hurtbox.js` (`HIT_R`, `HIT_DY`), read by sim.js and crypt.js. It was the
whole body (`PLAYER_R` 0.32, centred, about 85% of the sprite), so a Null Cantor
mine that only crossed the top of the hat hit for 19 (owner's report). The new
circle drops the hat, face and weapons and reaches exactly as low as the body did.
The owner chose it from drawings of each class's sprite; it is fixed to the hero's
position, so the walk bounce and facing left (drawing only) never move it. Walls,
doors, pickups, the lantern, room sealing and the Schism's cracks (a tile under the
hero) keep `PLAYER_R`. No hitbox is drawn (owner, 2026-11-25).
`bossRushHitbox.test.mjs` pins it for every attack kind, and the hat case.
**The file is `hurtbox.js`, never `hitbox.js`** (2026-11-30): "HitBox" is an old web
tracker, so a tracker blocker blocks any request for `hitbox.js`. Under `npm run dev`
every module is its own request, and Boss Rush failed to load in the owner's browser
("Failed to fetch dynamically imported module …/BossRush.jsx"); a clean headless browser
loaded it fine. The production build merges the modules, so the name never reaches the
live site. Keep module names clear of tracker words.

## Whole-number damage (owner, 2026-11-28)

Every hit is a whole number both ways: `hurtPlayer` rounds after Defense (and a hit
that does damage does at least 1; one scaled to 0 still does 0), and `hurtEnemy`
rounds once at its top, after the Warden's multipliers. It was rounded to a tenth,
so a 7-damage fire tick read 2.8 on the Paladin (Defense 6) and Ninja (5), and a
focused Mage shot on the Warden's back 157.5. Defense stays flat (armor: Paladin 6,
Ninja 5, Ranger 4, Mage 3, Simon 2) with the 40% floor. `bossRushWholeDamage.test.mjs`.

## Class balance notes (2026-11-28)

- **The Mage's focus zone is 3 tiles** (was 2.5; owner's call). Measured with an
  invincible bot inside each weapon's reach, six bosses: Simon 78.8 s, Paladin 136.3,
  Mage 145.6, Ranger 146.7, Ninja 148.0 — so in raw damage the Mage only ties the
  Ranger, while her ability pins her to a spot and his frees him. The wider zone
  lets her dodge inside it. Simon (the Ring Staff's ten shots at point blank) is the
  outlier, not yet addressed.

## The boards (2026-11-28)

- **THE TIME FLOOR.** The browser reports each clear, so `clear()` refuses (409, nothing
  written) a fight the server timed shorter than `MIN_CLEAR_S` for its boss: HALF the
  fastest kill an invincible, perfect-aim, point-blank bot manages with any class. A run
  keeps its boss order (`boss_order`) for this; an older run meets the lowest floor. An
  honest run meets it only when its entry reached the server late (a dropped
  connection), and that fight could not be timed anyway. **A new boss needs a row in
  `MIN_CLEAR_S`** (`test_time_floor.py` fails without one) — measure it the same way,
  never guess. The render gate cuts boss HP, so it runs with `BOSS_RUSH_MIN_CLEAR_SCALE=0`,
  and `bossrush/tests/conftest.py` turns the floor off for every test but its own.
- **Your rank.** With "Top 5" showing, the leaderboard answers `you: {rank, elapsed_ms}`
  when the viewer (a session, or a guest's device id) has a best on that board's filters
  that is NOT among the five; the panel prints "Your best: #N". Rank counts runs, in the
  board's own order.
- **How to play** is `rules.jsx` on the shared rules panel, opened from the header's
  Rules. It lists the classes as literals (the rules-shape gate reads them as text);
  `bossRushRules.test.mjs` holds them to `CLASS_INFO`. `test_rules_kit_shapes.py` globs
  `bossrush/rules.jsx` beside the games' rules.

## The Clockwork and Eclipse Trios (redesigned 2026-12-22)

Owner: "redesign them with end game darza's dominion and end game rotmg in mind. they
should have mild mechanics while it being a bullet hell". This is their THIRD design. The
first was the Crypt Trio's stock attacks plus a gimmick you could wait out ("lame"); the
second went the other way, all rules (immune unless lit, shots reflected, shields) over
thin patterns. **Do not go back to either.** What every one of the six keeps:
- **The pattern is the fight**: two or three layers overlap nearly all the time, one slow
  one that shapes where you can stand and a faster one aimed at you.
- **The boss can always be hurt** (but for the phase break). No shields, no reflected shots.
- **One light rule each**, which changes how you move or pays a bonus.
- **Three levels**: phase one, phase two, and enraged under a fifth of its health
  (`levelOf`). Every per-level number is a three-item array on the boss's constants.

**Owner-only** (`IN_DEVELOPMENT`) until played, and listed only to a page that asks with
`trios=true` (`NEW_TRIO_SETS`), so a cached older bundle never meets a boss it has no code for.

- **Clockhand** (kind `pendulum`): turning arms of shots, tick-tock volleys left and right
  of you, hour rings. The clock STOPS and time runs back, and you go IN, THEN OUT (owner,
  2026-12-23, four passes). The hands go back the way they came and the rest fades; five rings
  come off the walls, and most of a ring's shots wear away early, so its gaps are wide by the
  time it reaches you; each ring that gets home knocks a burst out ON THAT BEAT, so for two
  seconds shots go in and out AT ONCE. What failed: shots that weave separately or rings that
  stay solid to half way in ("dont seem dodgeable"), one burst after everything is home ("too
  late"), and a plain rewind ("a free damage phase").
  Phase two: arms both ways.
- **Duelist**: odd and even fans, a circle of drawn knives that leave one at a time at you,
  knives that curve out and back, and a marked lunge that throws knives square off both sides from every notch on its line
  as it passes (owner, 2026-12-23), leaves more hanging in its wake and lands in a ring.
  A lunge that hits nobody puts it off balance (x1.5 for 1.7 s). Phase two: three in a chain.
- **Hourglass**: rain in rows that lean left and right by turns, then spouts that run back
  and forth along the wall; clods drop on your column and burst at your height; fountains
  arc up and fall. **No column may be safe** (owner, 2026-12-23: its old curtain left a gap
  you could stand in unhurt); a test stands at every column. The glass turns and all the sand falls the other way.
  Phase two: a quarter turn at a time, so from any wall.
- **Eclipse**: petals that curve and cross, and a moon that circles, firing at you. The sun
  FLARES and only the moon's shadow is safe. Phase two: two moons, which turn back mid-flare.
- **Mirror**: it and its reflection (three in phase two) fire every pattern together, and
  some rings bounce off the walls once. All look EXACTLY alike and all can be hit (owner,
  2026-12-23): a false one takes nothing, shows a 0 and throws a shard back at the shooter
  (three when enraged). The glass shatters each cycle and any of them may be real next. Nothing
  drawn may give the real one away: `decoysOf` gives the arena the false ones to draw with
  the same light, shadow, flash and health bar, and none of them is smoothed between ticks.
- **A ring hurts you once as it goes past** (`wave` on its shots, `sameWave` in motion.js):
  all of it starts at one point, so a boss standing on you used to land the whole ring in a
  tick, up to three health bars. A pattern that leaves one point together must be a `ring`
  or call `inWave`. The clod does nearly double its grit (owner, 2026-12-23).
- **Tune against ALL FIVE characters** (owner, 2026-12-23), not the Ranger: Simon reaches 4
  tiles from the boss's middle, the Paladin 5. A ring of n shots has no gap to pass nearer
  than about n x (shot + hero width) / 6.3, which is why the Clockhand's chimes are 14 shots
  and not 20, and the Eclipse's moon circles at 4.8, outside where Simon has to stand.
- **Collector**: ruby (volleys), sapphire (rings), emerald (a curving whip). Breaking a stone
  stops its attack for 8 s, and the boss takes the 200 it took. The hoard: rings of coins
  that hang round you, then fly home (phase two: whirl away).

**How they plug in.** A boss is an object in clockwork.js / eclipse.js: `hp`, `cycle`
[phase one, phase two], `act(st, art, e, t, kit)`, and optional `hazards` (every tick),
`takes` (damage multiplier), `catchShot` (the stones), `onTransition`, `hint`. All state is on
`st.crypt`. **A moving shot's fields are flat numbers** (motion.js): co-op's prediction copies
shots one level deep, so a nested object would be shared with the confirmed fight. Patterns on
`t % every === offset` need `offset < every` at ALL THREE levels, or the layer never fires.

**Tuned with a dodging bot** that looks 40 ticks ahead: it clears each almost untouched
(so every pattern has a way through), and with a 0.2 s delay it takes somewhat less than
from the Crypt Trio. 50-150 shots in the air on average, against the Crypt Trio's 30-40.
**Their sprites** (2026-12-23) are drawn by `tools/trio_art.py` on the other bosses' 32 px
grid: flat colors in two or three steps, lit from the upper left, a black outline. A boss
with a moving part is composed in trioRender.js `BODY`, always on whole art pixels: the
Clockhand's hands over `pendulum-dial`, the Hourglass's turn (`hourglass-turn`, three steps
a quarter), the Collector's emptied sockets. `bossRushTrios.test.mjs` holds each rule, the shot counts
and that each boss can be hurt all through its cycle; the co-op parity test plays all six.

## The look of the pages (owner's ask, 2026-11-26)

The menu, the run header and the pause / result panels take the arena's materials
(`BossRush.css`, "THE DUNGEON LOOK"): a panel is a plain stone slab in a pixel frame
whose corners step in, drawn by offset box-shadows; a hero you pick sits in a carved slot
(`--br-slot-frame` turns gold); the page is the floor's tile grid; shadows are hard; the
shade over a fight is a dither. `KeyHints` shows the controls as key caps and `RunTrail`
(common.jsx) the run's bosses on the result panel. **The owner then chose, from a
side-by-side of options:** no bricks behind any text (they made it hard to read), the
boss-set cards as they were before (rounded, lighter, dark rounded boss boxes), and the
site's own buttons (a pixel button style was tried and rejected). Do not bring those back.

## Frame time (2026-11-27)

Measured on the owner's laptop (Intel graphics, 240 Hz, 2550x1385 canvas): a plain
full-screen canvas misses 0% of frames there, so whatever the fight misses is ours.
Three costs were the fight's, each per frame over the whole screen, and none of them may
come back:
- **The floor copy uses `imageSmoothingQuality = "low"`** (render.js): "high" on that
  stretch was 28.7% of frames missed; "low" looks the same.
- **The vignette is painted once per size and only its outer band is copied**
  (juice.js `edgeLayer`): recomputing the radial gradient over the screen each frame
  was ~5% missed on its own.
- **The arena's shade is baked into the floor** (`ARENA_SHADE`, and the backdrop is
  pre-shaded `#181d1d`), not laid over the screen each frame.
Together: the Pyre went from ~4-6% missed to ~0.1-1.3%. The next cost is the large
additive light under the boss (`drawBossLight`); cutting it changes the look, so it is
the owner's call. It no longer breathes (owner, 2026-11-27: "no need for that"), and
the owner then OK'd shrinking the glows ("the game should run on low-end laptops"): the
boss's light pool is 2.6 boss radii (was 4.2), a shot's halo `SHOT_GLOW` 1.8 shot radii
(was 2.6), and the vignette is clear to 70% of the half-diagonal (was 55%). Phase-two
Orrery on the owner's laptop, plain canvas at 0.0-0.1%: 4.6-4.7% missed before, 0.0%
after, twice each. Keep new glows to the same budget: fill area is what costs here.
**The hit flash** (the red ring over the dark one) was ~5% of frames missed while it
showed against ~0.5% otherwise, and the first hit also stalled to paint its image. Both
vignette images are now painted on the fight's first frame, and the red ring is thin
(clear to 85%, was 62%). Tried and dropped: one combined quarter-size image per flash
strength, stretched — it read worse on the real screen outside hits than the plain
full-size copy did.
**Ruled out, do not retry:** garbage collection (in a phase-two Orrery trace, 5 of
375 missed frames overlapped a GC and none a long task: the misses are the GPU's), and
**adaptive frame pacing** (drawing every 2nd refresh when frames miss): skipping a draw
shifts the browser's own frame timing, the pacer reads that as more misses and keeps
slowing itself; on the real screen it went from 0.4-0.8% hitches to 21-38%. Frames before and after were compared pixel for pixel: at most 5/255
apart (6 in the red hit flash), from rounding. Measure with the GPU cool: after ~40
back-to-back runs the same laptop missed 3.4% on the plain canvas.

## Load times (2026-11-26)

- **Between bosses nothing waits on the server.** Entering a portal queues that fight's
  clear behind the run's other clock calls (`syncClock`'s `pending`, paths in order) and
  opens the next rift at once; the next entry queues behind the clear, so the server
  still times each fight from entry to clear. Only the LAST clear is awaited, because it
  returns the time. A failed send stays at the head of the queue and goes again with the
  next one. `bossRushPlay` drops the first clear and holds its retry until Boss 2 is up.
- **`request()` retries** a dropped connection or a 502/503/504 three times (0.4, 1.2,
  3 s) before the player sees an error (the browser's own words for it are "Failed to
  fetch"). Every route is safe to send twice. `bossRushCoop` fails a clear four times to
  reach the co-op retry path.
- **The arena texture is baked ahead.** A bake is ~100 ms of drawing (more on a phone), so
  `prebakeArena` paints the next arena a few rows per frame while the hero walks to the
  portal, and the first frame that needs it finishes what is left. A sim's `tiles` IS its
  dungeon's array, which is how the next fight's sim finds that bake. The sliced bake is
  pixel-identical to a whole one (checked on all nine arenas).
- **The sound engine is made on the menu's first press** (~100 ms to create), and Start run
  sends its request before the sound, so neither delays the run opening.

## Sounds (owner's picks, 2026-11-26)

`sound.js`: synthesised with Web Audio, no files, as Box Puzzles does (read its
CLAUDE.md "Sounds" before changing the context, the iPhone "ambient" session or the
tanh master bus). The kit is the owner's pick from the "Boss Rush Sounds" audition
artifact, ported as heard: do not re-tune by ear. The big-attack warning was offered
and NOT picked, so telegraphs are silent; the run-start horn and the boss's death
wail were cut after the owner played them, and every sound but the two portal ones
plays at 60% of its auditioned level (`LEVEL`, 2026-11-26).
- **Render-only.** `createHearing()` makes one watcher per fight; the run page calls
  `hear(st, hero)` once per drawn frame and it compares VALUES with the last frame
  (fire and ability cooldowns jumping up, the hurt timer, a new foe damage number, a
  boss's phase, the portal appearing). `sim.js` is untouched, so co-op stays
  bit-identical, and nothing compares objects: co-op draws a predicted copy that can
  be rebuilt between frames.
- The run's beats (portal entered, ended, set cleared) play off the run
  page's `status`; the menu's off their clicks.
- The context is made only inside a press (`primeSound` on keydown / pointerdown, and
  every menu sound); a sound asked for from an animation frame before then is dropped.
- The speaker toggle (`MuteToggle`, common.jsx) is in the run header and beside
  Start run; localStorage `bossrush.muted`. `bossRushPlay` counts voices: a pick
  sounds, it is silent muted, and a whole run makes at least twenty.

## Gates

The Crypt Trio is public in solo and co-op. The set listing requires `crypt=true`
to show it and `crypt_coop=true` to advertise co-op support.
The Orrery's corner emitters rotate every beat in both phases; in phase two it also orbits the center.
Its rails are one width (radius 0.51) in both phases, and its spoke rings are full, none left out:
10 shots in phase one, 12 in phase two (owner, 2026-11-26).
The Glassweaver uses crossing walls of shots with marked gaps. Its second curtain sweeps diagonally in phase two.
When it drops to half, any wall still on its warning is called off (`beginCryptTransition`), so the last
phase-one curtain cannot still be crossing the room when phase two opens with its own (owner, 2026-11-26).
The Null Cantor fires echoes through past player positions while aiming fresh fans.
Its phase-two echoes fire in reverse order.

- `webapp/test/unit/bossRushCoop.test.mjs` — HP multipliers, Crypt attack-count parity,
  targeting, seal on both, down-not-dead, determinism.
- `webapp/test/unit/bossRushLockstep.test.mjs` — the buffer, and two lockstepped fights
  over a jittery link staying identical.
- `webapp/test/unit/bossRushResume.test.mjs` — a rejoin rebuilds the beaten bosses and the
  current one exactly from the kept rows; short rows are refused, not guessed.
- `screens.mjs` → `bossRushCoopRejoin` — a dropped connection waits and rejoins, a reload
  rebuilds the run, a hidden tab is announced; one time and an exact replay after all three.
- `bossrush/tests/test_coop.py` — seats bound to their proof, one run for the pair, the
  relay, the co-op board.
- `screens.mjs` → `bossRushCoop` — two browser contexts through three bosses by invite link.
