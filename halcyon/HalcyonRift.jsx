// Halcyon Rift — a walkable town, three rifts, and a persistent roster.
//
// ONE SCREEN, NEVER SCROLLED. The stage (a canvas) is the town or the dungeon; the
// side panel beside it is the character — roster, equipment, inventory — and is on
// screen the whole time, in town and in a run. Everything is sized to the window.
//
// THE TOWN (town.js) is walked with WASD and shot in with the mouse (two practice
// posts show the damage); its places are used with E: the vault opens a panel over
// the stage, the forge lets you pick two items in your bag to fuse, a realm's portal
// starts a run. Items move by drag and drop, click-then-click, a double click (on
// and off) or the number keys 1-8 (the first eight bag slots, swapped on); the
// server does every move, and the page re-reads the state after each.
//
// THE DUNGEON runs in this browser (sim.js, a fixed 60 Hz deterministic step) and
// is drawn on a canvas (render.js). The server generated it and pre-rolled its
// drops; what the fight reports goes through client.js's queue, which is saved on
// the device before it is sent. Nothing here decides what an item IS — a pickup
// names a drop id, and the server mints the item it rolled for that drop.
//
// Route: /halcyon. No room segment — there is nothing to share a link to.
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { baseCss } from "../shared/theme.js";
import { lobbyCss, LobbyHeader, LobbyUser, LobbyLoading, RulesModal, RulesSection, RulesDefs } from "../shared/lobby.jsx";
import { GAME_ACCENTS } from "../shared/accents.js";
import { useNoContextMenu } from "../shared/useNoContextMenu.js";
import { makeClient } from "./client.js";
import { createSim, step, TPS, REACH, xpProgress, WEAPONS, statsFor, enchantValue, recoveryLimit, roomRegenMultiplier, CLASS_INFO, SPECIAL, isSpecial, lineLevel,
	STAT_SCALE, ABILITY_COST, ABILITY, SLOW_DURATION, SLOW_FACTOR, SLOW_PULSE,
	STARFALL_DELAY, STARFALL_RADIUS, STARFALL_RANGE, COUNTER_WINDOW, COUNTER_GUARD, POTION_HEAL, POTION_COOLDOWN, UNIQUE, EMBER } from "./sim.js";
import { camera, draw, drawTown, promptFor, formatRiftTime, TIER_COLORS, UNIQUE_COLOR } from "./render.js";
import { createTown, stepTown, setTownGear, postDps, STATIONS, SPAWN, standAt, REALMS, TOWN_SIZE } from "./town.js";
import { artUrl, itemArtUrl, MANIFEST, loadArt, setArtEnabled } from "./art.js";
import { setRiftScene, mixRiftSound, previewTheme, stopRiftSound, muteRiftSound, playRiftSound, primeRiftSound } from "./sound.js";
import { createSceneMotion } from "./motion.js";
import cssText from "./HalcyonRift.css?inline";
import tidegate from "./tidegate.png";

/* The art gallery (ArtGallery.jsx) is a dev-server page, /halcyon?art: the
 * production build drops the import with the branch. */
const ArtGallery = import.meta.env.DEV ? lazy(() => import("./ArtGallery.jsx")) : null;

const styles = baseCss + lobbyCss + cssText;
const ACCENT = { "--lby-accent": GAME_ACCENTS.halcyon };
const STEP_MS = 1000 / TPS;
const BOSS_ART = { shallows: "tidewarden", fracture: "breach", ashen: "pyre" };
const BOSS_NAMES = { shallows: "the Tidewarden", fracture: "the Schism", ashen: "the Pyre" };
const CLASS_MOVE = { ranger: "Volley", paladin: "Stillness Field", diviner: "Starfall", ninja: "Counter" };
const RIFT_BRIEF = {
	shallows: { difficulty: "First rift", danger: "Crossfires over tidal pools. The Tidewarden marks the ground before its mortar lands.", sample: "tidecaller" },
	fracture: { difficulty: "Advanced", danger: "Cracks open underfoot. The Schism cuts across the arena with fault lines.", sample: "oathhammer" },
	ashen: { difficulty: "Expert", danger: "Vents flare from below. The Pyre leaves burning ground behind its attacks.", sample: "phoenix_feather" },
};

function Portrait({ art, className = "", pose = false }) {
	const entry = MANIFEST[art];
	if (!entry) return null;
	const columns = entry.frames || 1;
	const firing = pose && columns > 1 ? columns - 3 : 0;
	return <span className={"hr-portrait " + className} aria-hidden="true" style={{
		backgroundImage: 'url("' + artUrl(art) + '")',
		backgroundSize: (columns * 100) + '% ' + ((entry.facings || 1) * 100) + '%',
		backgroundPosition: (firing * 100 / Math.max(1, columns - 1)) + '% 0%',
		aspectRatio: entry.w + ' / ' + entry.h,
	}} />;
}

function ItemIcon({ item }) {
	return <img className="hr-item-icon" src={itemArtUrl(item.base_id)} alt="" draggable={false} />;
}

const FILTER_ICONS = { weapon: "longbow", armor: "plate_armor", ability: "star_tome", ring: "band_of_vigor", key: "boss_rush_key", unique: "oathhammer" };

function SlotArt({ item }) {
	return <>
		<ItemIcon item={item} />
		{item.kind === "unique" ? <span className="hr-tier hr-star" aria-hidden="true">★{item.tier}</span>
			: item.kind === "key" ? <span className="hr-tier hr-key" aria-hidden="true">⚷</span>
			: <span className="hr-tier">{item.tier}</span>}
		{item.slot_count > 0 && <span className="hr-dots">{"•".repeat(item.slot_count)}</span>}
	</>;
}

const itemTierColor = (item) => item.kind === "unique" ? UNIQUE_COLOR : TIER_COLORS[item.tier];

const NAMES = { shortbow: "Shortbow", longbow: "Longbow", mace: "Mace", greatsword: "Greatsword",
	wand: "Wand", starstaff: "Starstaff", repeater: "Repeater", tidecaller: "Tidecaller",
	leather_vest: "Leather Vest", volley_quiver: "Volley Quiver", plate_armor: "Plate Armor",
	grounding_aegis: "Grounding Aegis", seer_robes: "Seer Robes", stillness_orb: "Stillness Orb",
	band_of_vigor: "Band of Vigor", band_of_focus: "Band of Focus", kingfisher_eye: "Kingfisher's Eye",
	star_tome: "Star Tome", shuriken: "Shuriken", kunai: "Kunai", shadow_garb: "Shadow Garb", mirror_charm: "Mirror Charm",
	dream_key: "Dream Key", boss_rush_key: "Boss Rush Key",
	ember_loop: "Ember Loop", misers_coil: "Miser's Coil", leechstone: "Leechstone", glass_ring: "Glass Ring",
	windrunner_cloak: "Windrunner's Cloak", full_moon_mantle: "Mantle of the Full Moon", thornplate: "Thornplate",
	duskmail: "Duskmail", gale_quiver: "Gale Quiver", oathhammer: "Oathhammer", anchor_orb: "Anchor Orb",
	comet_rod: "Comet Rod", echo_codex: "Codex of Echoes", chakram: "Ricochet Chakram", echo_charm: "Echo Charm",
	phoenix_feather: "Phoenix Feather", ash_sigil: "Ash Sigil", banked_coal: "Banked Coal", emberweave: "Emberweave",
	cinderguard: "Cinderguard", flare_bow: "Flare Bow", censer: "Censer", meteor_tome: "Meteor Tome", ember_kunai: "Ember Kunai" };
/* KEYS (owner's ask, 2026-11-18): carried in the bag, spent on entering. */
const KEY_TEXT = { dream_key: "Opens the Dream Rift for one practice run. Spent on entering.",
	boss_rush_key: "Lets you pick Boss Rush at a realm portal: every level is only its boss. Spent on entering; no time is recorded." };
const BOSS_RUSH = "boss_rush";
/* A run's modifiers in words (Boss Rush first: it is the run's shape), for the HUD
 * under the minimap and the game menu. */
const runModRows = (run) => !run ? [] : [
	...(run.dungeon?.boss_rush ? [{ id: BOSS_RUSH, name: run.bossRush?.name || "Boss Rush", text: run.bossRush?.text || "" }] : []),
	...(run.dungeon?.mods || []).map((id) => ({ id, name: run.modInfo?.[id]?.name || id, text: run.modInfo?.[id]?.text || "" }))];
// Every enchantment reads as flat points ("+4 Attack"), never a percentage.
const ENCHANT_NAMES = { max_hp: "Max HP", max_mp: "Max MP", attack: "Attack", defense: "Defense",
	attack_speed: "Dexterity", ability_power: "Ability power", mp_regen: "MP regen", hp_regen: "HP regen",
	fury: "Fury", glass_mind: "Glass Mind", fleetfoot: "Fleetfoot", kindling: "Kindling", second_wind: "Second Wind", bulwark: "Bulwark" };
const ROMAN = ["I", "II", "III", "IV"];
/* One line as a player reads it: "+5 Attack III", or a SPECIAL line's name, level and
 * what it does ("Fury III: +7 Attack, −3 Defense"). */
function lineText(e) {
	const v = enchantValue(e.id, e.q), lv = ROMAN[lineLevel(e.q) - 1];
	if (!isSpecial(e.id)) return `+${v} ${ENCHANT_NAMES[e.id] || e.id} ${lv}`;
	const what = {
		fury: `+${v} Attack, −${SPECIAL.fury.def} Defense`,
		glass_mind: `+${v} Ability power, −${SPECIAL.glass_mind.hp} HP`,
		fleetfoot: `+${v} Dexterity, −${SPECIAL.fleetfoot.hp} HP`,
		kindling: `after your ability, your next ${SPECIAL.kindling.shots} shots burn for ${v} a pulse`,
		second_wind: `a kill gives back ${v} MP (once a second)`,
		bulwark: `a hit gives +${v} Defense for ${SPECIAL.bulwark.last / TPS}s (every ${SPECIAL.bulwark.cooldown / TPS}s at most)`,
	}[e.id] || "";
	return `${ENCHANT_NAMES[e.id] || e.id} ${lv}: ${what}`;
}
/* ONE ORDER FOR EVERY STAT, on every item (owner's ask, 2026-11-18): two tooltips side
 * by side line up row for row. The base's stats (STAT_WORDS) and the enchantments
 * (ENCHANT_ORDER) follow the same sequence. */
const ENCHANT_ORDER = ["max_hp", "max_mp", "attack", "attack_speed", "defense", "ability_power", "hp_regen", "mp_regen",
	"fury", "glass_mind", "fleetfoot", "kindling", "second_wind", "bulwark"];
const byEnchantOrder = (a, b) => ENCHANT_ORDER.indexOf(a.id) - ENCHANT_ORDER.indexOf(b.id);
const sortedEnchants = (it) => [...(it.enchants || [])].sort(byEnchantOrder);
const SLOT_NAMES = { weapon: "Weapon", armor: "Armor", ability: "Ability", ring1: "Ring", ring2: "Ring" };
const FAMILY = { weapon: "Weapon", armor: "Armor", ability: "Ability", ring: "Ring", key: "Key" };
const WEAPON_FEEL = { shortbow: "Fast and close: twin arrows that spread with distance.",
	longbow: "Slow and far: one heavy arrow.",
	mace: "Melee range: a quick, solid strike.", greatsword: "Short range: a heavy sweeping strike.",
	wand: "A steady bolt with medium range.", starstaff: "Long range: a heavy star that reaches eight tiles.",
	tidecaller: "Three arrows in a wide fan that glance off a wall once.",
	repeater: "A three-bolt burst, then a reload.",
	shuriken: "A spinning star with a short reach.",
	kunai: "A slow, heavy blade thrown hard and far.",
	oathhammer: "A mace whose every hit also strikes what stands beside its target.",
	comet_rod: "A slow bolt that bursts into shards where it lands.",
	chakram: "Flies out, turns back half way, and cuts through everything both ways.",
	flare_bow: "A steady bow whose every fourth shot is a flare that sets the ground burning.",
	ember_kunai: "A kunai that sticks where it hits and bursts a second later." };
const ITEM_FEEL = {
	...WEAPON_FEEL,
	anchor_orb: "Plant a wider, stronger field where you cast it. It stays as you move.",
	echo_codex: "Starfall lands twice at the same spot and costs more MP.",
	echo_charm: "A successful Counter sends blades outward.",
	gale_quiver: "Volley becomes one piercing wind blade.",
	grounding_aegis: "Put down a ward that catches incoming shots.",
	stillness_orb: "Carry a field that slows and damages nearby enemies.",
	star_tome: "Call a delayed strike to the aimed spot within range.",
	mirror_charm: "Catch an incoming hit and empower your next attack.",
};
/* Every item but a key says its tier; a UNIQUE is tiered too since 2026-11-19 (owner's
 * call), and is marked by its gold, not by a missing tier. */
const nameOf = (it) => (it.kind === "key" ? NAMES[it.base_id] || it.base_id : `${NAMES[it.base_id] || it.base_id} · T${it.tier}`);
const num = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(1));
const classInfo = (id) => CLASS_INFO[id] || CLASS_INFO.ranger;
/* An item's class: none (any class), one id, or a list (shared armor, 2026-11-19). */
const classOk = (cls, id) => !cls || (Array.isArray(cls) ? cls.includes(id) : cls === id);
const classWords = (cls) => [].concat(cls).map((c) => CLASS_INFO[c]?.name || c).join(" or ");
const className = (id) => classInfo(id).name;

/* A weapon's numbers, one per line, off the sim's own (so they cannot drift). Range
 * lives here, not in the character's stats: it is the bow's, not the Ranger's. */
function weaponLines(it) {
	const w = WEAPONS[it.base_id];
	if (!w) return [];
	const s = statsFor([{ ...it, enchants: [] }]);
	const noun = { star: "star", blade: "blade" }[w.look] || "arrow";      // what the weapon throws
	return [w.burst > 1 ? `${w.burst}-bolt burst` : w.shots > 1 ? `${w.shots} ${noun}s a shot` : `1 ${noun} a shot`,
		`${s.weaponDmg} damage a ${noun}`, `${num(w.rate)} shots a second`, `Range ${w.range} tiles`,
		...(w.pierce ? [`Pierces ${w.pierce}`] : []), ...(w.bounce ? ["Bounces off a wall once"] : [])];
}

/* What an item's base gives, flat, worked out by the sim (what it adds to bare stats). */
const STAT_WORDS = [["maxHp", "Max HP"], ["maxMp", "Max MP"], ["att", "Attack"], ["dex", "Dexterity"],
	["def", "Defense"], ["ap", "Ability power"], ["hpRegen", "HP regen"], ["mpRegen", "MP regen"], ["abilityDmg", "Ability damage"], ["pierce", "Pierce"]];
function baseLines(it) {
	if (WEAPONS[it.base_id]) return [];
	const bare = statsFor([]), s = statsFor([{ ...it, enchants: [] }]);
	return STAT_WORDS.filter(([k]) => s[k] !== bare[k]).map(([k, w]) => `${s[k] > bare[k] ? "+" : "−"}${num(Math.abs(s[k] - bare[k]))} ${w}`);
}

/* What a UNIQUE does besides its stats, in words, off the sim's own numbers. */
function uniqueLines(it) {
	const s = statsFor([{ ...it, enchants: [] }]), secs = (t) => num(Math.round(t / TPS * 10) / 10), pct = (m) => `${Math.round((m - 1) * 100)}%`;
	const w = WEAPONS[it.base_id];
	switch (it.base_id) {
	case "ember_loop": return [`Weapon hits set enemies burning: ${s.burn} damage every ${secs(UNIQUE.burn.every)}s for ${secs(UNIQUE.burn.last)}s`, "A new hit restarts the burn; it never stacks"];
	case "misers_coil": return [`Abilities cost ${s.costCut} less MP`];
	case "leechstone": return [`Each kill heals ${s.leech} HP, up to your recovery limit`];
	case "windrunner_cloak": return [`Move ${pct(UNIQUE.windrunner)} faster`];
	case "full_moon_mantle": return [`While your MP is full, your shots do ${pct(UNIQUE.fullMoon)} more damage`];
	case "thornplate": return [`Each hit you take throws ${UNIQUE.thorns.n} shards outward for ${s.thorns} damage each`];
	case "duskmail": return [`A kill makes your next shot do ${pct(UNIQUE.dusk)} more damage`];
	case "oathhammer": return [`Each hit also does ${Math.round(UNIQUE.splash.share * 100)}% to enemies within ${UNIQUE.splash.r} tile of the target`];
	case "comet_rod": return [`Bursts into ${UNIQUE.comet.n} shards (${Math.round(UNIQUE.comet.share * 100)}% damage each) where it hits or ends`];
	case "chakram": return [`Turns back after ${num(w.range / 2)} tiles; passes through every enemy, both ways`];
	// the Ashen Breach's
	case "phoenix_feather": return ["Once each dungeon level, a hit that would kill you leaves you at 1 HP instead",
		`and sets the ground around you burning for ${secs(UNIQUE.phoenix.last)}s: ${s.phoenix} damage every ${secs(EMBER.every)}s to enemies in it`];
	case "ash_sigil": return [`An enemy that dies while burning explodes for ${s.ashSigil} damage to enemies within ${UNIQUE.ash.r} tiles`];
	case "banked_coal": return [`+1 Attack for every ${secs(UNIQUE.coal.every)}s you go without being hit, up to +${s.coalCap}`, "A hit starts it over"];
	case "emberweave": return [`Moving leaves a trail of fire behind you: ${s.trail} damage every ${secs(EMBER.every)}s to enemies in it`];
	case "cinderguard": return ["Burning ground does not hurt you", `+${s.cinderDef} Defense while you stand in it`];
	case "flare_bow": return [`Every ${w.flare}th shot is a flare: where it lands the ground burns for ${secs(UNIQUE.flare.last)}s`,
		`for ${Math.round(UNIQUE.flare.share * 100)}% of the shot's damage every ${secs(EMBER.every)}s, to enemies in it`];
	case "ember_kunai": return [`Sticks in what it hits, and bursts ${secs(UNIQUE.kunai.delay)}s later for ${Math.round(UNIQUE.kunai.share * 100)}% more damage`];
	default: return [];
	}
}

/* What an ability item DOES, at the Ability power the character has now (owner's ask,
 * 2026-11-18: AP is the ability's stat, as Attack is the weapon's). */
function abilityLines(it, ap = 0) {
	const s = statsFor([{ ...it, enchants: [] }]), pw = 1 + ap / STAT_SCALE, secs = (t) => num(Math.round(t / TPS * 10) / 10);
	const kind = s.abilityKind, cost = `Costs ${s.abilityCost ?? ABILITY_COST} MP`;
	const r2 = (x) => num(Math.round(x * 100) / 100);
	if (kind === "volley" && s.gale) return [`Space: one great arrow through every enemy in ${UNIQUE.gale.range} tiles`,
		`${Math.round(s.abilityDmg * pw)} damage to each enemy it passes`, cost];
	if (kind === "volley") return [`Space: a fan of ${s.arrows} arrows`, `${Math.round(s.abilityDmg * s.arrows * pw)} damage in all, shared by the arrows`, cost];
	if (kind === "slow") return [s.anchored ? "Space: a field where you stand that STAYS there, slowing enemy shots inside it" : "Space: a field around you that slows enemy shots inside it",
		`and burns enemies inside it for ${r2(s.abilityDmg * pw)} damage every ${secs(SLOW_PULSE)}s`,
		`${r2(s.slowRadius * pw)}-tile radius (its tier and Ability power widen it)`,
		`${Math.round((1 - (s.censer ? UNIQUE.censer.slow : SLOW_FACTOR)) * 100)}% slower, lasts ${secs(SLOW_DURATION)}s`,
		...(s.censer ? [`Burns ${UNIQUE.censer.burn}x as hard as a Stillness Orb, but slows shots less`] : []), cost];
	if (kind === "starfall") return [`Space: a star falls where you aim (up to ${STARFALL_RANGE} tiles)`,
		`Lands after ${secs(STARFALL_DELAY)}s, ${Math.round(s.abilityDmg * pw)} damage to all within ${STARFALL_RADIUS} tiles`,
		...(s.echo ? [`Lands again ${secs(UNIQUE.echo.delay)}s later for ${Math.round(s.abilityDmg * s.echo * pw)}`] : []),
		...(s.crater ? [`Leaves a burning crater for ${secs(UNIQUE.meteor.last)}s: ${Math.max(1, Math.round(s.abilityDmg * pw * UNIQUE.meteor.share))} damage every ${secs(EMBER.every)}s to enemies in it`] : []), cost];
	if (kind === "counter") return [`Space: the next hit within ${secs(COUNTER_WINDOW)}s is ignored`,
		`Then ${secs(COUNTER_GUARD)}s untouchable, and your next attack does ${r2(s.counterMult * pw)}x damage`,
		"A second counter before attacking does not stack",
		...(s.echoRing ? [`A caught hit also throws ${UNIQUE.echoRing.n} blades out around you for your weapon's damage`] : []),
		cost, `Cooldown ${secs(ABILITY.counter.cooldown)}s`];
	if (kind === "shield") return ["Space: plant a shield in front of you",
		`Blocks ${1 + Math.floor(ap / 8)} enemy shot${ap >= 8 ? "s" : ""}, lasts ${secs(s.shieldTime * pw)}s`, cost];
	return [];
}

// The three places an item can be in town, as the wire writes them.
const at = {
	vault: (i) => ["vault", i],
	inv: (c, i) => ["inventory", c, i],
	eq: (c, s) => ["equipped", c, s],
	floor: (c) => ["floor", c],                 // the town's ground under that character
};
const TOWN_FLOOR = "town:";
const onTownFloor = (it, charId) => it.loc === "ground" && it.run_id === TOWN_FLOOR + charId;
const keyOf = (to) => to.join(":");
function placeKey(it) {
	if (it.loc === "vault") return keyOf(at.vault(it.slot_index));
	if (it.loc === "inventory") return keyOf(at.inv(it.char_id, it.slot_index));
	if (it.loc === "equipped") return keyOf(at.eq(it.char_id, it.equip_slot));
	return null;
}

/* Where any town item is, as a place tuple; and an item put somewhere else (a version on). */
function placeOf(it) {
	if (it.loc === "ground" && String(it.run_id).startsWith(TOWN_FLOOR)) return at.floor(it.run_id.slice(TOWN_FLOOR.length));
	return it.loc === "vault" ? at.vault(it.slot_index) : placeAt_(it);
}
function putAt(it, to) {
	const [loc] = to;
	if (loc === "floor") return { ...it, loc: "ground", run_id: TOWN_FLOOR + to[1], char_id: null, slot_index: null,
		equip_slot: null, version: it.version + 1 };
	return { ...it, loc, version: it.version + 1, run_id: null,
		char_id: loc === "vault" ? null : to[1],
		slot_index: loc === "vault" ? to[1] : loc === "inventory" ? to[2] : null,
		equip_slot: loc === "equipped" ? to[2] : null };
}

/* Where an item on a character is, as a place tuple (the inverse of placeKey). */
function placeAt_(it) {
	return it.loc === "equipped" ? at.eq(it.char_id, it.equip_slot) : at.inv(it.char_id, it.slot_index);
}

/* SETTINGS (design §19.1), kept on this device: the keys, reduced flashing and the
 * interface size. `livePrefs` is what the fight's and the town's loops read on each
 * key and frame; the page's state is what the settings panel draws. */
const PREFS_KEY = "halcyon.prefs.v1";
export const ACTIONS = [
	["up", "Move up", ["KeyW"]], ["left", "Move left", ["KeyA"]], ["down", "Move down", ["KeyS"]], ["right", "Move right", ["KeyD"]],
	["ability", "Ability", ["Space", "KeyQ"]], ["interact", "Use / pick up", ["KeyE"]], ["potion", "Healing potion", ["KeyR"]],
	["takeAll", "Take all the loot here", ["KeyG"]], ["recall", "Recall to town", ["KeyF"]], ["auto", "Auto-fire on / off", ["KeyT"]],
	["drop", "Drop the item under the pointer", ["KeyX"]],
];
const DEFAULT_KEYS = Object.fromEntries(ACTIONS.map(([id, , k]) => [id, k]));
// Keys that are never rebound: Escape (the menu), the arrows (always move), 1-8 (the bag).
const FIXED_KEY = (code) => code === "Escape" || /^Arrow/.test(code) || /^(?:Digit|Numpad)[1-8]$/.test(code);
const UI_SIZES = [[0.9, "Small"], [1, "Normal"], [1.12, "Large"], [1.25, "Larger"]];
function loadPrefs() {
	let p = {};
	try { p = JSON.parse(localStorage.getItem(PREFS_KEY) || "{}") || {}; } catch { p = {}; }
	const keys = { ...DEFAULT_KEYS };
	for (const [id] of ACTIONS) if (Array.isArray(p.keys?.[id]) && p.keys[id].every((c) => typeof c === "string" && !FIXED_KEY(c))) keys[id] = p.keys[id];
	// auto-fire is never read back: every visit starts with it off (below)
	const volume = (id, fallback) => Number.isFinite(p[id]) ? Math.min(100, Math.max(0, p[id])) : fallback;
	return { keys, music: volume("music", 32), effects: volume("effects", 85), ambience: volume("ambience", 38), calm: !!p.calm, wide: !!p.wide, ui: UI_SIZES.some(([v]) => v === p.ui) ? p.ui : 1,
		artStyle: p.artStyle === "greybox" ? "greybox" : "pixel", muted: !!p.muted, customize: !!p.customize, auto: false };
}
const livePrefs = { current: loadPrefs() };
/* AUTO-FIRE IS REMEMBERED FOR THE VISIT, NOT THE NEXT ONE (owner, 2026-11-18 and
 * 2026-11-19): it stays on across town and every run, but a fresh load of the game
 * starts with it off. So it is never written to storage; the loops read it live. */
function toggleAuto() {
	livePrefs.current = { ...livePrefs.current, auto: !livePrefs.current.auto };
	return livePrefs.current.auto;
}
const actionOf = (code) => ACTIONS.find(([id]) => livePrefs.current.keys[id]?.includes(code))?.[0] || null;
export function keyLabel(code) {
	if (!code) return "—";
	if (/^Key[A-Z]$/.test(code)) return code.slice(3);
	if (/^Digit\d$/.test(code)) return code.slice(5);
	const names = { Space: "Space", ShiftLeft: "Shift", ShiftRight: "Right Shift", ControlLeft: "Ctrl", ControlRight: "Right Ctrl",
		AltLeft: "Alt", AltRight: "Right Alt", Tab: "Tab", CapsLock: "Caps Lock", Enter: "Enter", Backquote: "`", Minus: "-", Equal: "=",
		BracketLeft: "[", BracketRight: "]", Semicolon: ";", Quote: "'", Comma: ",", Period: ".", Slash: "/", Backslash: "\\" };
	return names[code] || code.replace(/^Numpad/, "Num ");
}
const keysOf = (id) => (livePrefs.current.keys[id] || []).map(keyLabel).join(" · ") || "—";
/* Where the movement keys point, for both loops: the bound four, and the arrows always. */
const ARROWS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
const MOVE = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
const dirOf = (code) => ARROWS[code] || MOVE[actionOf(code)] || null;
const editing = (e) => e.target?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable=false])");
const activating = (e) => (e.code === "Space" || e.code === "Enter") &&
	e.target?.closest?.("button, a[href], summary, [role=button], [role=tab]");
const systemChord = (e) => e.metaKey || e.ctrlKey || e.altKey;
const TRIP_STEPS = ["practice", "enter", "dodge", "upgrade", "return", "vault", "forge"];

function useFirstTrip(owner) {
	const key = `halcyon.firstTrip.v1:${owner}`;
	const [saved, setSaved] = useState(() => {
		try { return JSON.parse(localStorage.getItem(key) || "{}") || {}; } catch { return {}; }
	});
	const current = useRef(saved);
	const update = useCallback((id) => {
		const before = current.current;
		if (id !== "reset" && (before.hidden || before[id])) return;
		const next = id === "reset" ? {} : { ...before, [id]: true };
		current.current = next;
		setSaved(next);
		try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* this visit */ }
	}, [key]);
	return [saved, update];
}

/* The run's own model of the character's bag and equipment, owned OUTSIDE React so
 * the fight's loop can ask it synchronously (is there room? which slot does this
 * pickup go to?) on the tick the pickup happens. Every change is mirrored into the
 * page's state for drawing; `gear` is the equipment the fight takes on its next tick. */
function runControl(mine, charId, view, setRunItems) {
	const ctl = {
		charId,
		items: mine.map((it) => ({ ...it })),
		gear: null,
		floor: new Map(),              // key -> the item, for what the player put down
		drops: [],                     // keys to put on the floor on the fight's next tick
		equipped: () => ctl.items.filter((it) => it.loc === "equipped"),
		room: () => ctl.items.filter((it) => it.loc === "inventory").length < view.limits.inventory,
		take(drop, spec) {
			const used = new Set(ctl.items.filter((it) => it.loc === "inventory").map((it) => it.slot_index));
			const slot = [...Array(view.limits.inventory).keys()].find((i) => !used.has(i));
			if (slot === undefined) return undefined;
			ctl.items = [...ctl.items, { ...spec, item_id: `drop:${drop}`, drop, fresh: true, char_id: charId,
				loc: "inventory", slot_index: slot, kind: view.bases[spec.base_id]?.kind || "standard" }];
			setRunItems(ctl.items);
			return slot;
		},
		freeSlot() {
			const used = new Set(ctl.items.filter((it) => it.loc === "inventory").map((it) => it.slot_index));
			return [...Array(view.limits.inventory).keys()].find((i) => !used.has(i));
		},
		drop(it) {
			ctl.items = ctl.items.filter((x) => x.item_id !== it.item_id);
			ctl.floor.set(it.item_id, it);
			ctl.drops.push(it.item_id);
			if (it.loc === "equipped") ctl.gear = ctl.equipped();
			setRunItems(ctl.items);
		},
		lift(key) {
			const it = ctl.floor.get(key), slot = ctl.freeSlot();
			if (!it || slot === undefined) return undefined;
			ctl.floor.delete(key);
			ctl.items = [...ctl.items, { ...it, loc: "inventory", slot_index: slot, equip_slot: null }];
			setRunItems(ctl.items);
			return slot;
		},
		move(it, to, other, back) {
			const put = (x, p) => ({ ...x, loc: p[0], equip_slot: p[0] === "equipped" ? p[2] : null,
				slot_index: p[0] === "inventory" ? p[2] : null });
			const gearBefore = it.loc === "equipped" || other?.loc === "equipped" || to[0] === "equipped";
			ctl.items = ctl.items.map((x) => (x.item_id === it.item_id ? put(x, to) : other && x.item_id === other.item_id ? put(x, back) : x));
			if (gearBefore) ctl.gear = ctl.equipped();
			setRunItems(ctl.items);
		},
	};
	return ctl;
}

export default function HalcyonRift(props) {
	useNoContextMenu();
	const [gallery] = useState(() => !!ArtGallery && new URLSearchParams(window.location.search).has("art"));
	if (gallery) return <Suspense fallback={null}><style>{styles}</style><ArtGallery onExit={props.onExit} /></Suspense>;
	return <HalcyonGame {...props} />;
}

function HalcyonGame({ authUser, onExit }) {
	const [trip, markTrip] = useFirstTrip(authUser?.id ?? authUser?.name ?? "guest");
	const [rules, setRules] = useState(false);
	const [entryStatus, setEntryStatus] = useState(null);
	const [returning, setReturning] = useState(null);
	const savingReturn = useRef(null);
	const [deeperError, setDeeperError] = useState("");
	const entering = useRef(false);
	useEffect(() => { loadArt(); }, []);
	const client = useMemo(() => makeClient(authUser), [authUser?.id, authUser?.session_token]); // eslint-disable-line react-hooks/exhaustive-deps
	const [view, setView] = useState(null);
	const [error, setError] = useState(null);
	const [busy, setBusy] = useState(false);
	const [selChar, setSelChar] = useState(null);
	const [picked, setPicked] = useState(null);       // an item id, for click-to-move
	const [drag, setDrag] = useState(null);           // the item id being dragged
	const [tip, setTip] = useState(null);             // { item, el }
	const tipClose = useRef(null);
	useEffect(() => () => clearTimeout(tipClose.current), []);
	const [panel, setPanel] = useState(null);         // "vault" | "forge" | "dream" | null
	const [lootPanel, setLootPanel] = useState(null);
	const lootButtonRef = useRef(null);
	const closeLoot = () => {
		setLootPanel(null);
		requestAnimationFrame(() => lootButtonRef.current?.focus());
	};
	const [createSlot, setCreateSlot] = useState(null);
	const [classPick, setClassPick] = useState("ranger");
	const [forge, setForge] = useState([]);           // the item ids picked for fusion (at most two)
	const [forged, setForged] = useState(null);
	const [forgeTab, setForgeTab] = useState("reroll");   // "reroll" (one item) | "fuse" (two)
	const [keep, setKeep] = useState([]);                 // the reroll's locked lines, by index
	const [breaking, setBreaking] = useState(false);      // Break down asks twice
	const [near, setNear] = useState(null);
	const [run, setRun] = useState(null);
	// THE GAME MENU (owner's ask, 2026-11-18): Escape opens it over the town or the run
	// — the keys, Resume, and the way back to the main menu, which is the only screen
	// that wears the site's banner. NOTHING PAUSES under it (owner's call): the fight
	// goes on, and the keys still work.
	const [gameMenu, setGameMenu] = useState(false);
	const [deeper, setDeeper] = useState(false);
	const [descending, setDescending] = useState(false);
	// The death screen (owner's ask, 2026-11-18): what killed you and what was lost,
	// before the main menu. The outcome of the run that ended.
	const [fallen, setFallen] = useState(null);
	const toMenuAfterRun = useRef(false);
	// During a run, this character's equipment and bag as the PAGE knows them: what it
	// carried in, what it picked up (named by drop until the server mints it), moved
	// wherever the player moved it. Kept until the town's refresh replaces it.
	const [runItems, setRunItems] = useState(null);
	// NOTIFICATIONS (owner's ask, 2026-11-18): a line in the top left that fades on its
	// own, kept in a log you can open again — never a banner you have to click away.
	const [notices, setNotices] = useState([]);
	const noticeId = useRef(0);
	const notify = useCallback((text, tone = "info", extra = null) => {
		const id = ++noticeId.current;
		setNotices((l) => [...l.slice(-49), { id, text, tone, at: Date.now(), ...(extra || {}) }]);
	}, []);
	// A run's summary, opened from its line in the log (never on its own: owner's call).
	const [report, setReport] = useState(null);
	const [graveyard, setGraveyard] = useState(false);
	const [settings, setSettings] = useState(false);
	const [prefs, setPrefsState] = useState(() => livePrefs.current);
	const setPrefs = useCallback((fn) => {
		// From the LIVE prefs: auto-fire changes there without a render.
		const next = typeof fn === "function" ? fn(livePrefs.current) : fn;
		livePrefs.current = next;
		try { localStorage.setItem(PREFS_KEY, JSON.stringify(next)); } catch { /* kept for this visit only */ }
		setPrefsState(next);
	}, []);
	useEffect(() => {
		window.addEventListener("pointerdown", primeRiftSound);
		window.addEventListener("keydown", primeRiftSound);
		return () => {
			window.removeEventListener("pointerdown", primeRiftSound);
			window.removeEventListener("keydown", primeRiftSound);
			stopRiftSound();
		};
	}, []);
	useLayoutEffect(() => {
		mixRiftSound(prefs);
		muteRiftSound(prefs.muted);
	}, [prefs]);
	useEffect(() => { setRiftScene(run?.realm || "town"); }, [run]);
	useLayoutEffect(() => {
		setArtEnabled(prefs.artStyle === "pixel");
		return () => setArtEnabled(true);
	}, [prefs.artStyle]);
	// THE INTERFACE SIZE scales every rem on the page; the page is the whole window,
	// so the root's font size is ours while it is mounted (and given back after).
	useEffect(() => {
		const root = document.documentElement, was = root.style.fontSize;
		root.style.fontSize = prefs.ui === 1 ? was : `${16 * prefs.ui}px`;
		return () => { root.style.fontSize = was; };
	}, [prefs.ui]);
	const [vaultQuery, setVaultQuery] = useState("");
	const [vaultFam, setVaultFam] = useState("");
	const [vaultUsable, setVaultUsable] = useState(false);
	const [flash, setFlash] = useState(null);         // an item id lit in the panel for a moment
	// THE MAIN MENU (owner's ask, 2026-11-18): where you make or pick a character,
	// and where a death sends you. The town is entered from it with one character.
	const [menu, setMenu] = useState(true);
	const townRef = useRef(null);
	if (!townRef.current) townRef.current = createTown();
	const floorAt = useRef(new Map());                 // item id -> where it was put down in town
	const townNotes = useRef([]);
	const [mods, setMods] = useState([]);             // the rift modifiers picked at a portal

	const flushReports = useCallback(async () => {
		const reply = await client.flush();
		if (reply?.unapplied) notify("The rift closed before every event could be saved. Your gear reflects the server’s record.", "bad");
		return reply;
	}, [client, notify]);
	const refresh = useCallback(async (deliver = true) => {
		try {
			if (deliver) await flushReports();
			const v = await client.state();
			setView(v);
			setError(null);
			setSelChar((cur) => (v.characters.some((c) => c.char_id === cur) ? cur : v.characters[0]?.char_id || null));
			return v;
		} catch (e) {
			setError(e.message || "Could not reach the server.");
			return null;
		}
	}, [client, flushReports]);
	useEffect(() => { refresh(); }, [refresh]);
	// Once the page is up, a failure is a notification; before, it is the page.
	useEffect(() => { if (error && view) { notify(error, "bad"); setError(null); } }, [error, view, notify]);

	// One heartbeat for the queue: during a run it delivers the fight's reports every
	// few seconds, and after one it keeps trying until the last of them has landed.
	useEffect(() => {
		const id = setInterval(() => { if (client.pendingRun()) flushReports(); }, 3000);
		const bye = () => client.flush({ keepalive: true });
		window.addEventListener("pagehide", bye);
		return () => { clearInterval(id); window.removeEventListener("pagehide", bye); };
	}, [client, flushReports]);

	// Town moves are applied on the page at once and sent in order behind it (see
	// townMove); anything else waits for them, so it never acts on a stale version.
	const moveChain = useRef(Promise.resolve());
	const movesOut = useRef(0);
	const act = useCallback(async (fn) => {
		setBusy(true);
		let failed = null;
		try { await moveChain.current; await fn(); }
		catch (e) { failed = e.message || "That did not work."; }
		setBusy(false); setPicked(null);
		await refresh();
		// After the refresh, which clears it. The store's reasons are lower-case clauses.
		if (failed) setError(failed[0].toUpperCase() + failed.slice(1));
	}, [refresh]);

	const items = view?.items || [];
	const onChar = (it, id) => (it.loc === "inventory" || it.loc === "equipped") && it.char_id === id;
	// How many of a key the selected character carries in its bag (the only place a key counts).
	const carried = (baseId) => items.filter((it) => it.base_id === baseId && it.loc === "inventory" && it.char_id === char?.char_id).length;
	// (The roster is locked during a run, so the selected character IS the one in it.)
	const shown = useMemo(() => (runItems ? [...items.filter((it) => !onChar(it, selChar)), ...runItems] : items),
		[items, runItems, selChar]);
	const byPlace = useMemo(() => Object.fromEntries(shown.map((it) => [placeKey(it), it]).filter(([k]) => k)), [shown]);
	const byId = useMemo(() => Object.fromEntries(shown.map((it) => [it.item_id, it])), [shown]);
	const char = view?.characters.find((c) => c.char_id === selChar) || null;
	const realmLocks = Object.fromEntries((view?.dungeons || []).flatMap((d) => {
		const reason = riftShut(view, d, char);
		return reason ? [[d.id, reason]] : [];
	}));
	const locked = busy || !!returning?.saving;

	// A picked item that has gone (fused, moved off the character) leaves the forge.
	useEffect(() => { setForge((f) => (f.every((id) => byId[id]) ? f : f.filter((id) => byId[id]))); }, [byId]);
	// Walking away from the vault or the forge closes it; leaving the forge drops its picks.
	useEffect(() => { if (panel && near !== panel) setPanel(null); }, [near, panel]);
	useEffect(() => { if (lootPanel && panel !== lootPanel) setLootPanel(null); }, [panel, lootPanel]);
	useEffect(() => { if (panel !== "forge") setForge([]); }, [panel]);
	useEffect(() => { setKeep([]); setBreaking(false); }, [forge[0], forgeTab]); // eslint-disable-line react-hooks/exhaustive-deps

	const chooseChar = (c) => {
		const select = () => {
			setPicked(null); setPanel(null);
			setSelChar(c.char_id);
			Object.assign(townRef.current.p, SPAWN);
			setMenu(false);
		};
		// Opening closes an abandoned run as recall, so send its events first.
		if (view.open_runs[c.char_id] || client.pendingRun()) {
			act(async () => {
				await client.openCharacter(c.char_id);
				const latest = await refresh(false);
				if (!latest) throw new Error("Could not load your saved gear. Try again.");
				select();
			});
		} else select();
	};
	const newChar = (slot, classId) => act(async () => {
		const c = await client.createCharacter(slot, classId);
		setCreateSlot(null); setClassPick("ranger");
		setSelChar(c.char_id); setPanel(null);
		Object.assign(townRef.current.p, SPAWN);
		setMenu(false);
	});

	const enter = (realm, practice = false, picked = []) => {
		if (!char) { setMenu(true); return; }
		if (entering.current || (!practice && realmLocks[realm])) return;
		// Boss Rush is picked beside the modifiers but is not one: it is the run's shape.
		const bossRush = picked.includes(BOSS_RUSH), riftMods = picked.filter((m) => m !== BOSS_RUSH);
		entering.current = true;
		const station = practice ? "dream" : "realm:" + realm;
		setEntryStatus({ station, text: client.pendingRun() ? "Saving your last trip…" : "Opening the rift…", waiting: true });
		act(async () => { try {
			await flushReports();
			if (client.pendingRun()) throw new Error("Your last trip is still being saved. Try again in a moment.");
			setEntryStatus({ station, text: "Opening the rift…", waiting: true });
			const guided = realm === "shallows" && !practice && !bossRush && !riftMods.length && !trip.hidden && !trip.upgrade;
			const { run_id, dungeon, class_id, spent = [] } = await client.startRun(char.char_id, realm, practice, riftMods, bossRush, guided);
			client.beginRun(run_id);
			// The keys the server spent on the way in are gone from the bag.
			if (spent.length) setView((v) => ({ ...v, items: v.items.filter((x) => !spent.includes(x.item_id)) }));
			if (bossRush) setMods((cur) => cur.filter((m) => m !== BOSS_RUSH));
			const ctl = runControl(items.filter((it) => onChar(it, char.char_id) && !spent.includes(it.item_id)), char.char_id, view, setRunItems);
			setPanel(null); setTip(null); setPicked(null);
			setRunItems(ctl.items);
			setEntryStatus(null);
			setReturning(null);
			setDeeperError("");
			if (!practice) markTrip("enter");
			setRun({ run_id, dungeon, gear: ctl.equipped(), ctl, realm, bases: view.bases, practice,
				alreadyCleared: (char.cleared || []).includes(realm),
				modInfo: Object.fromEntries((view.rift_mods || []).map((m) => [m.id, m])), bossRush: view.boss_rush,
				class_id: class_id || char.class_id,
				hero: { level: char.level, xp: char.xp, levels: view.levels, class_id: class_id || char.class_id, practice } });
		} catch (e) {
			setEntryStatus({ station, text: e.message || "Could not open the rift.", waiting: false });
		} finally { entering.current = false; } });
	};
	const enterRef = useRef(enter);
	enterRef.current = enter;
	const modsRef = useRef(mods);
	modsRef.current = mods;
	const panelRef = useRef(panel);
	panelRef.current = panel;
	const lootPanelRef = useRef(lootPanel);
	lootPanelRef.current = lootPanel;

	const use = useCallback((station) => {
		// A portal opens its modifiers first; Enter (or E again) goes in.
		if (station.kind === "portal") {
			if (lootPanelRef.current === station.id) return;
			if (panelRef.current === station.id) enterRef.current(station.realm, false, modsRef.current);
			else { setEntryStatus(null); setPanel(station.id); }
			return;
		}
		if (station.kind === "dream") { setEntryStatus(null); setPanel("dream"); setForged(null); return; }
		setPanel((p) => (p === station.kind ? null : station.kind));
		setForged(null);
	}, []);

	/* Go deeper (design §14.6): everything the fight reported goes first, so the
	 * server has seen this level's boss fall; then the next level comes back and the
	 * run carries on in it — the same run, the same bag, HP and MP as they were. */
	const descend = async (mod) => {
		const r = run, from = r?.ctl.st?.depth;
		if (!r?.ctl.st?.deeper || r.ctl.ended || r.ctl.descending || from == null) return;
		r.ctl.descending = true;
		setDescending(true);
		setDeeperError("");
		try {
			await client.flush();
			if (client.pendingRun()) throw new Error("The fight is still being saved. Try again in a moment.");
			const { dungeon } = await client.descend(r.run_id, mod, from);
			const st = r.ctl.st;
			if (r.ctl.ended || !st || st.status !== "play") return;   // it ended while we asked
			r.ctl.floor.clear();                                    // what was put down stays behind
			r.ctl.ticksDone = (r.ctl.ticksDone || 0) + st.tick;     // the death screen's time in the rift
			setDeeper(false);
			setRun({ ...r, dungeon, gear: r.ctl.equipped(),
				hero: { ...r.hero, level: st.hero.level, xp: st.hero.xp },
				carry: { hp: st.p.hp, low: st.p.low, mp: st.p.mp } });
		} catch (e) {
			setDeeperError(e.message || "Could not go deeper.");
		} finally {
			r.ctl.descending = false;
			setDescending(false);
		}
	};

	const saveReturn = useCallback(async (outcome, eligible) => {
		if (savingReturn.current === outcome.runId) return;
		savingReturn.current = outcome.runId;
		try {
			const result = await client.runResult(outcome.runId);
			if (!result) return;
			const v = await refresh(false);
			if (!v) return;
			setRunItems((cur) => (cur === outcome.items ? null : cur));
			const expected = outcome.status === "dead" ? "died" : outcome.status;
			const confirmed = result.status === expected;
			const warning = !confirmed ? "The server could not confirm this ending. Your gear reflects its record."
				: result.unapplied || result.refused?.length ? "Some run events were not saved. This summary shows the gear the server kept." : null;
			const carried = v.items.filter((it) => it.char_id === outcome.charId && ["inventory", "equipped"].includes(it.loc));
			const finds = carried.filter((it) => it.origin_run_id === outcome.runId);
			const summary = confirmed && outcome.status !== "dead" ? {
				...outcome, items: carried.map((it) => ({ ...it, fresh: it.origin_run_id === outcome.runId })),
			} : null;
			if (summary) setNotices((l) => l.map((n) => n.runId === outcome.runId ? { ...n, report: summary } : n));
			setReturning((r) => r?.outcome === outcome ? {
				...r, saving: false, finds, summary, warning,
				unlock: eligible && confirmed && v.characters.find((c) => c.char_id === outcome.charId)?.cleared?.includes(outcome.realm)
					? v.dungeons.find((d) => d.requires === outcome.realm)?.name : null,
			} : r);
		} finally {
			if (savingReturn.current === outcome.runId) savingReturn.current = null;
		}
	}, [refresh, client]);
	useEffect(() => {
		if (!returning?.saving) return undefined;
		let timer, cancelled = false;
		const save = async () => {
			await saveReturn(returning.outcome, returning.eligible);
			if (!cancelled) timer = setTimeout(save, 3500);
		};
		save();
		return () => { cancelled = true; clearTimeout(timer); };
	}, [returning, saveReturn]);
	useEffect(() => {
		if (!returning || returning.saving) return undefined;
		const timer = setTimeout(() => setReturning(null), 12000);
		return () => clearTimeout(timer);
	}, [returning]);
	const hadClear = run?.alreadyCleared;
	const endRun = useCallback((outcome) => {
		const t = townRef.current;
		t.arrivedAt = t.tick;
		Object.assign(t.p, standAt(`realm:${outcome.realm}`));    // back out of the portal you took
		setRun(null); setDeeper(false);
		setGameMenu(false); setSettings(false);
		setPicked(null); setDrag(null); setTip(null);
		const said = outcome.status === "dead" ? null : outcomeNotice(outcome);   // a death has its own screen
		if (said) notify(...said, { runId: outcome.runId });
		if (outcome.status !== "dead" && !outcome.practice) markTrip("return");
		setReturning({ outcome, saving: true, unlock: null, eligible: !hadClear });
		// The XP the fight already showed stays on screen until the server's copy lands.
		if (outcome.status !== "dead" && !outcome.practice) setView((v) => v && ({ ...v, characters: v.characters.map((c) =>
			c.char_id === selChar ? { ...c, xp: Math.max(c.xp, outcome.heroXp), level: Math.max(c.level, outcome.level) } : c) }));
		if (outcome.status === "dead") setFallen(outcome);        // the death screen; it goes on to the menu
		if (toMenuAfterRun.current) { toMenuAfterRun.current = false; setMenu(true); }
	}, [selChar, notify, markTrip, hadClear]);

	// A town move lands on the page in the same frame: the item and whatever it
	// swaps with change places, each one version on (the server bumps both by one,
	// so the next move in a quick series names the version it will find). Requests
	// go one at a time, in order; once the last has answered, the server's state is
	// read back — a refusal shows its reason and that read puts things back.
	const sendMoves = (moves) => {
		let failed = false;
		for (const [id, to, version] of moves) {
			movesOut.current += 1;
			moveChain.current = moveChain.current
				.then(async () => {
					if (failed) return;
					await client.move(id, to, version);
					if (to[0] === "vault") markTrip("vault");
				})
				.catch((e) => { failed = true; const m = e.message || "That did not work."; setError(m[0].toUpperCase() + m.slice(1)); })
				.then(async () => {
					if ((movesOut.current -= 1) > 0) return;
					try {
						const v = await client.state();
						if (movesOut.current === 0) setView(v);   // a move made meanwhile reads back after itself
					} catch { /* the next refresh will do */ }
				});
		}
	};
	const townMove = (it, to) => {
		const from = placeOf(it), there = byPlace[keyOf(to)];
		setView((v) => ({ ...v, items: v.items.map((x) => (x.item_id === it.item_id ? putAt(x, to)
			: there && x.item_id === there.item_id ? putAt(x, from) : x)) }));
		sendMoves([[it.item_id, to, it.version]]);
	};

	// SORT (owner's ask, 2026-11-18): the bag by kind (weapon, armor, ability, ring),
	// uniques first, then tier and slots, highest first. A LOCKED item keeps its slot
	// and the rest sort around it. In town it is a series of swaps worked out here and
	// sent in order; in a run, the run's own moves. The vault sorts the same way.
	const sortKey = (it) => [{ weapon: 0, armor: 1, ability: 2, ring: 3, key: 4 }[view.bases[it.base_id]?.slot] ?? 9, it.kind === "unique" ? 0 : 1,
		-(it.tier || 0), -(it.slot_count || 0), NAMES[it.base_id] || it.base_id, String(it.item_id)];
	const cmpItems = (a, b) => { const x = sortKey(a), y = sortKey(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1; return 0; };
	/* Where each item should go: `list` the items, `n` the slots; locked items stay. */
	const sortPlan = (list, n) => {
		const fixed = new Set(list.filter((it) => it.locked).map((it) => it.slot_index));
		const free = [...Array(n).keys()].filter((i) => !fixed.has(i));
		const want = list.filter((it) => !it.locked).sort(cmpItems);
		return want.map((it, k) => [it, free[k]]);
	};
	const sortPlaces = (list, n, placeFor, what) => {
		const plan = sortPlan(list, n);
		if (plan.every(([it, i]) => it.slot_index === i)) { notify(`Your ${what} is already sorted.`); return; }
		const local = Object.fromEntries(list.map((it) => [it.item_id, { ...it }]));
		const bySlot = new Map(list.map((it) => [it.slot_index, it.item_id]));
		const moves = [];
		for (const [w, i] of plan) {
			const me = local[w.item_id];
			if (me.slot_index === i) continue;
			const from = me.slot_index, other = bySlot.get(i);
			moves.push([me.item_id, placeFor(i), me.version]);
			me.version += 1; me.slot_index = i; bySlot.set(i, me.item_id);
			if (other) { local[other].version += 1; local[other].slot_index = from; bySlot.set(from, other); } else bySlot.delete(from);
		}
		setView((v) => ({ ...v, items: v.items.map((x) => local[x.item_id] || x) }));
		sendMoves(moves);
	};
	const sortBag = () => {
		if (!char || locked) return;
		const bag = [...Array(view.limits.inventory).keys()].map(invItem).filter(Boolean);
		if (run) {
			const plan = sortPlan(bag, view.limits.inventory);
			if (plan.every(([it, i]) => it.slot_index === i)) { notify("Your bag is already sorted."); return; }
			for (const [w, i] of plan) {
				const cur = run.ctl.items.find((x) => x.item_id === w.item_id);
				if (cur && cur.slot_index !== i) runMove(cur, at.inv(char.char_id, i));
			}
			return;
		}
		sortPlaces(bag, view.limits.inventory, (i) => at.inv(char.char_id, i), "bag");
	};
	const sortVault = () => {
		if (locked || run) return;
		sortPlaces(items.filter((it) => it.loc === "vault"), view.limits.vault, (i) => at.vault(i), "vault");
	};

	/* LOCK (design §19.1): right-click an item. It changes nothing about where the
	 * item is, so the page shows it at once and the server is told behind it. */
	const toggleLock = (it) => {
		if (locked || !it || it.fresh && !run) return;
		const nextLock = !it.locked, flip = (x) => (x.item_id === it.item_id ? { ...x, locked: nextLock } : x);
		setView((v) => ({ ...v, items: v.items.map(flip) }));
		if (run) { run.ctl.items = run.ctl.items.map(flip); setRunItems(run.ctl.items); }
		setTip((t) => (t && t.item.item_id === it.item_id ? { ...t, item: { ...t.item, locked: nextLock } } : t));
		// An item found this run has no id on the server yet: its lock rides the run's
		// events, naming the drop, and lands with the pickup before it.
		if (it.fresh) client.report({ type: "lock", drop: it.drop, locked: nextLock });
		else client.lock(it.item_id, nextLock).catch((e) => { setError(e.message || "Could not lock that."); refresh(); });
	};

	// ── moving items: drag and drop, or click one and then click where it goes ──
	const fits = (it, to) => {
		if (to[0] !== "equipped") return true;
		const b = view.bases[it.base_id];
		return !!b && classOk(b.cls, char?.class_id)
			&& (b.slot === to[2] || (b.slot === "ring" && to[2].startsWith("ring")));
	};
	/* Why an item does not go in a place, in words (owner's ask, 2026-11-19: "does not
	 * go there" said nothing). The class first: that is the one a player cannot see. */
	const whyNot = (it, to) => {
		const b = view.bases[it.base_id], cls = b?.cls;
		if (!classOk(cls, char?.class_id))
			return `Only a ${classWords(cls)} can use ${nameOf(it)}; this is a ${CLASS_INFO[char?.class_id]?.name || "different class"}.`;
		if (b?.slot === "key") return `${nameOf(it)} is carried, not worn.`;
		return `${nameOf(it)} goes in ${b?.slot === "ring" ? "a ring" : `the ${b?.slot || "right"}`} slot.`;
	};
	// Something the open character could put on: a worn slot, and its class (or any).
	const usable = (it) => {
		const b = view.bases[it.base_id];
		return !!b && b.slot !== "key" && classOk(b.cls, char?.class_id);
	};
	const accepts = (target, it) => (target.kind === "place" ? fits(it, target.to) : true);
	// Mid-run, a move is a run EVENT (queued with the fight's reports, so it lands after
	// the pickup that minted the item) and the fight takes the new gear on its next tick.
	const runMove = (it, to) => {
		const ctl = run.ctl, here = placeAt_(it);
		if (ctl.ended) return;                         // the run is closed; the server takes nothing more
		if (keyOf(here) === keyOf(to)) return;
		const other = ctl.items.find((x) => placeKey(x) === keyOf(to));
		if (!fits(it, to) || (other && !fits(other, here))) { const bad = other && fits(it, to) ? other : it; notify(whyNot(bad, bad === it ? to : here), "bad"); return; }
		ctl.move(it, to, other, here);
		client.report({ type: "move", ...(it.fresh ? { drop: it.drop } : { item: it.item_id }), to: [to[0], to[2]] });
	};
	// Mid-run, an item can be put on the floor at the Ranger's feet: the bin's place
	// in a run, or anywhere on the stage. E picks it back up; the run's end takes
	// whatever is still lying there (the server destroys it, design §19).
	const runDrop = (it) => {
		const ctl = run.ctl;
		if (ctl.ended || !ctl.items.some((x) => x.item_id === it.item_id)) return;
		if (run.practice) { notify("Nothing can be dropped in a Dream Rift.", "bad"); return; }   // the store refuses it too
		if (it.locked) { notify(`${nameOf(it)} is locked. Right-click it to unlock.`, "bad"); return; }
		ctl.drop(it);
		client.report({ type: "drop_item", ...(it.fresh ? { drop: it.drop } : { item: it.item_id }) });
	};
	const placeAt = (target, it) => {
		if (!it) return;
		if (run) {
			if (target.kind === "place" && target.to[0] !== "vault") runMove(it, target.to);
			else if (target.kind === "trash") runDrop(it);
			setPicked(null);
			return;
		}
		if (it.fresh) return;
		if (target.kind === "place") {
			if (placeKey(it) === keyOf(target.to)) { setPicked(null); return; }
			const other = byPlace[keyOf(target.to)];
			if (!fits(it, target.to) || (other && it.loc === "equipped" && !fits(other, placeAt_(it)))) {
				const bad = fits(it, target.to) ? other : it; setError(whyNot(bad, bad === it ? target.to : placeAt_(it))); setPicked(null); return;
			}
			townMove(it, target.to);
		} else if (target.kind === "trash") {
			// IN TOWN TOO, DROPPING PUTS IT ON THE GROUND (owner's ask, 2026-11-18): at the
			// player's feet, where E picks it up again, until the character leaves town.
			if (it.locked) notify(`${nameOf(it)} is locked. Right-click it to unlock.`, "bad");
			else if (char) {
				const p = townRef.current.p;
				floorAt.current.set(it.item_id, { x: p.x, y: p.y });
				townMove(it, at.floor(char.char_id));
				notify(`Dropped ${nameOf(it)}. It is gone when you leave town.`);
			}
		}
		setPicked(null);
	};
	const firstFreePlace = (toVault = false) => {
		const limit = toVault ? view.limits.vault : view.limits.inventory;
		for (let i = 0; i < limit; i++) {
			const to = toVault ? at.vault(i) : at.inv(char.char_id, i);
			if (!byPlace[keyOf(to)]) return to;
		}
		notify(toVault ? "Your vault is full." : "Your bag is full.", "bad");
		return null;
	};
	// Where a double click or a number key sends an item: from the bag, onto the
	// slot it fits (a ring: the empty ring slot, else the first), swapping whatever
	// is there; from the equipment or the vault, into the first empty bag slot.
	const quickTo = (it) => {
		if (!char || !it) return null;
		if (it.loc === "inventory") {
			const fam = view.bases[it.base_id]?.slot;
			const slot = fam !== "ring" ? fam : !byPlace[keyOf(at.eq(char.char_id, "ring1"))] ? "ring1"
				: !byPlace[keyOf(at.eq(char.char_id, "ring2"))] ? "ring2" : "ring1";
			return slot ? at.eq(char.char_id, slot) : null;
		}
		return firstFreePlace();
	};
	const quick = (it) => {
		if (!it || locked || panel === "forge") return;
		const to = quickTo(it);
		if (to) placeAt({ kind: "place", to }, it);
	};
	const quickRef = useRef(null);
	quickRef.current = (i) => !menu && char && quick(byPlace[keyOf(at.inv(char.char_id, i))]);
	// Escape: close what is open (a tooltip, a station's panel, a question), else the game menu.
	const escRef = useRef(null);
	escRef.current = () => {
		if (fallen) return;                         // the death screen is left by its own button
		if (menu && !run && !report && !graveyard && !settings) return;
		if (tip) { setTip(null); return; }
		if (report) { setReport(null); return; }
		if (graveyard) { setGraveyard(false); return; }
		if (settings) { setSettings(false); return; }
		if (gameMenu) { setGameMenu(false); return; }
		if (deeper) { setDeeper(false); return; }
		if (lootPanel && panel === lootPanel) { closeLoot(); return; }
		if (panel && !run) { setPanel(null); return; }
		setGameMenu(true);
	};
	useEffect(() => {
		const onKey = (e) => {
			if (e.defaultPrevented || e.code !== "Escape" || e.repeat || editing(e)) return;
			e.preventDefault();
			escRef.current();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);
	useEffect(() => { if (menu) setGameMenu(false); }, [menu]);
	const toMainMenu = () => {
		setGameMenu(false); setPanel(null); setTip(null); setPicked(null);
		if (run) { toMenuAfterRun.current = true; run.ctl.recall = true; return; }   // leave the rift first
		// Leaving town: what lies on its ground is gone (the server clears it).
		if (char && items.some((it) => onTownFloor(it, char.char_id))) {
			setView((v) => ({ ...v, items: v.items.filter((it) => !onTownFloor(it, char.char_id)) }));
			client.leaveTown(char.char_id).catch(() => { /* opening the character clears it too */ });
		}
		setMenu(true);
	};
	// THE DROP KEY (owner's ask, 2026-11-18: dropping should be easier): the item under
	// the pointer goes on the ground, in town or in a run.
	const tipRef = useRef(tip);
	tipRef.current = tip;
	const dropKeyRef = useRef(null);
	dropKeyRef.current = () => {
		const it = tipRef.current?.item;
		if (!it || locked || it.fresh && !run || String(it.item_id).startsWith("drop:") && !run) return;
		const mine = run ? run.ctl.items.some((x) => x.item_id === it.item_id) : items.some((x) => x.item_id === it.item_id && x.loc !== "ground");
		if (!mine) return;
		setTip(null);
		placeAt({ kind: "trash" }, it);
	};
	useEffect(() => {
		const onKey = (e) => {
			if (e.defaultPrevented || e.repeat || systemChord(e) || editing(e) || activating(e) || e.target?.closest?.(".rl-panel")) return;
			if (actionOf(e.code) === "drop") { e.preventDefault(); dropKeyRef.current(); }
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);
	// The number keys 1-8 put the matching bag slot's item on (in town and in a run).
	useEffect(() => {
		const onKey = (e) => {
			if (e.defaultPrevented || e.repeat || systemChord(e) || editing(e) || e.target?.closest?.(".rl-panel")) return;
			const m = /^(?:Digit|Numpad)([1-8])$/.exec(e.code);
			if (m) { e.preventDefault(); quickRef.current(Number(m[1]) - 1); }
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);
	// At the forge a click PICKS an item for fusion (it stays where it is, lit).
	const forgePick = (it) => {
		if (it.locked && !forge.includes(it.item_id)) { notify(`${nameOf(it)} is locked. Right-click it to unlock.`, "bad"); return; }
		if (it.kind === "key") { notify("Keys cannot be forged.", "bad"); return; }
		if (!forge.includes(it.item_id)) markTrip("forge");
		setTip(null);
		if (forged) setForged(null);
		const most = forgeTab === "fuse" ? 2 : 1;
		setForge((f) => (f.includes(it.item_id) ? f.filter((id) => id !== it.item_id) : [...f, it.item_id].slice(-most)));
	};
	const vaultOpen = panel === "vault" && !run;
	const slotCtx = {
		bases: view?.bases || {}, picked, drag, flash, dragItem: drag ? byId[drag] : null, accepts, inRun: !!run, forge, quick, vaultOpen,
		startDrag: (it) => { setDrag(it.item_id); setTip(null); },
		endDrag: () => setDrag(null),
		dropAt: (target) => placeAt(target, byId[drag]),
		clickAt: (target, it, shift) => {
			if (shift && vaultOpen && (it?.loc === "inventory" || it?.loc === "vault")) {
				if (busy || !char) return;
				const to = firstFreePlace(it.loc === "inventory");
				if (to) { placeAt({ kind: "place", to }, it); setTip(null); }
				return;
			}
			if (panel === "forge" && !run && target.to?.[0] !== "vault") { if (it) forgePick(it); return; }
			const held = picked ? byId[picked] : null;
			if (!held) { if (it && (run || !it.fresh)) setPicked(it.item_id); return; }
			if (it && it.item_id === held.item_id) { setPicked(null); return; }
			placeAt(target, held);
		},
		showTip: (it, el, canLock) => {
			clearTimeout(tipClose.current);
			if (!drag && panel !== "forge") setTip({ item: it, el, canLock });
		},
		lock: toggleLock,
		hideTip: (e) => {
			clearTimeout(tipClose.current);
			if (e && !run) tipClose.current = setTimeout(() => setTip(null), 240);
			else setTip(null);
		},
		enterTip: (e) => {
			if (e.key !== "Tab" || e.shiftKey || tip?.el !== e.currentTarget) return;
			const selector = document.querySelector(".hr-tip-select");
			if (selector) { e.preventDefault(); selector.focus(); }
		},
	};

	const header = <LobbyHeader onBack={run ? null : menu ? onExit : () => { setPanel(null); setMenu(true); }}
		title={run ? run.dungeon.name : "Halcyon Rift"} user={<LobbyUser user={authUser} profile={!run} />} />;

	if (!view) {
		return (
			<div className="app halcyon fg-table" style={ACCENT}><style>{styles}</style>
				{header}
				{error ? <div className="hr-error-page fg-panel"><p>{error}</p>
					<button className="btn btn-gold" onClick={refresh}>Try again</button></div>
					: <LobbyLoading label="Connecting…" />}
			</div>
		);
	}

	const slots = [...Array(view.limits.characters).keys()];
	const [fa, fb] = [byId[forge[0]] || null, byId[forge[1]] || null];
	const fusable = fa && fb && fa.base_id === fb.base_id;
	const shards = view.shards ?? 0;
	// The reroll's price, as the store works it out (content.reroll_cost): special lines are always kept.
	const rr = view.odds?.reroll || { base: 8, per_tier: 2, per_slot: 6 };
	const kept = fa ? new Set([...keep, ...(fa.enchants || []).map((e, i) => (isSpecial(e.id) ? i : -1)).filter((i) => i >= 0)]) : new Set();
	const rerollCost = fa ? (rr.base + rr.per_tier * Math.max(0, fa.tier) + rr.per_slot * fa.slot_count) * 2 ** kept.size : 0;
	const canReroll = fa && (fa.enchants || []).length > kept.size && shards >= rerollCost;
	const salvageValue = fa ? 2 + 2 * Math.max(0, fa.tier) + 4 * fa.slot_count : 0;
	const reroll = () => act(async () => {
		const out = await client.reroll(fa.item_id, [...keep].sort(), fa.version);
		setFlash(out.item_id);
		setTimeout(() => setFlash((f) => (f === out.item_id ? null : f)), 1400);
	});
	const breakDown = () => {
		if (!breaking) { setBreaking(true); return; }
		const it = fa;
		act(async () => {
			const out = await client.salvage(it.item_id, it.version);
			setForge([]);
			notify(`${nameOf(it)} broke down into ${out.gained} shards.`);
		});
	};
	const fuse = () => act(async () => {
		const made = await client.fuse(fa.item_id, fb.item_id);
		setForged({ item: made, a: fa, b: fb });
		setForge([]);
		setFlash(made.item_id);
		setTimeout(() => setFlash((f) => (f === made.item_id ? null : f)), 2600);
	});
	const invItem = (i) => (char ? byPlace[keyOf(at.inv(char.char_id, i))] : null);
	// What lies on the town's ground, and picking it up (E beside it): into the first
	// empty bag slot.
	const townFloor = char ? items.filter((it) => onTownFloor(it, char.char_id)) : [];
	const liftFromFloor = (itemId) => {
		const it = items.find((x) => x.item_id === itemId);
		if (!it || !char || locked) return;
		const free = [...Array(view.limits.inventory).keys()].find((i) => !byPlace[keyOf(at.inv(char.char_id, i))]);
		if (free === undefined) { notify("Your bag is full.", "bad"); return; }
		floorAt.current.delete(itemId);
		townMove(it, at.inv(char.char_id, free));
		if (it.kind === "unique") notify(`Picked up ${nameOf(it)}`, "unique");   // only a unique is worth a line
	};
	// The vault's search and filter dim what does not match; nothing moves.
	const vaultMatch = (it) => {
		const fam = view.bases[it.base_id]?.slot;
		if (vaultFam === "unique" ? it.kind !== "unique" : vaultFam && fam !== vaultFam) return false;
		if (vaultUsable && !usable(it)) return false;
		const q = vaultQuery.trim().toLowerCase();
		if (!q) return true;
		const words = [nameOf(it), FAMILY[fam] || "", it.kind === "unique" ? `unique tier ${it.tier}` : `tier ${it.tier}`,
			...(it.enchants || []).map((e) => ENCHANT_NAMES[e.id] || e.id)].join(" ").toLowerCase();
		return q.split(/\s+/).every((w) => words.includes(w));
	};
	const equipped = char ? view.limits.equip.map((s) => byPlace[keyOf(at.eq(char.char_id, s))]).filter(Boolean) : [];
	const liveLevel = run?.ctl.st?.hero.level ?? char?.level;
	const stats = char ? statsFor(equipped, liveLevel, char.class_id) : null;
	// What a hovered item is set beside: what is worn in its slot (both rings for a ring).
	const compareFor = (it) => {
		if (!char || !it || it.loc === "equipped" || String(it.item_id).startsWith("grave:")) return [];
		const fam = view.bases[it.base_id]?.slot;
		return fam ? equipped.filter((e) => e.item_id !== it.item_id && (fam === "ring" ? e.equip_slot?.startsWith("ring") : e.equip_slot === fam)) : [];
	};
	const reportView = report && (
		<div className="hr-report-scrim">
			<RunReport r={report} equip={view.limits.equip} ctx={{ ...slotCtx, lock: null }} overlay doneLabel="Close" onDone={() => { setReport(null); setTip(null); }} />
		</div>);
	const rulesView = rules && <RiftRules onClose={() => setRules(false)} onFirstTrip={() => { markTrip("reset"); setRules(false); }} />;
	const returnToTown = () => {
		if (!run || run.ctl.ended) return;
		run.ctl.recall = true;
		setSettings(false); setGameMenu(false);
	};
	const openDescent = () => { setDeeperError(""); setDeeper(true); };
	const bankLoot = () => {
		if (!run?.ctl.st?.portal || run.ctl.ended || run.ctl.descending) return;
		run.ctl.bank = true;
		setDeeper(false);
	};
	const settingsView = settings && <Settings prefs={prefs} setPrefs={setPrefs}
		onClose={() => setSettings(false)} onReturn={run ? returnToTown : null}
		onFirstTrip={() => { markTrip("reset"); setSettings(false); setGameMenu(false); }} />;

	if (fallen && !run && !report) {
		const gear = fallen.items.filter((it) => it.loc === "equipped");
		const done = () => { const r = fallen; setFallen(null); setTip(null); if (!r.practice) setMenu(true); };
		return (
			<div className="app halcyon fg-table hr-playing" style={ACCENT}><style>{styles}</style>
				<main className="hr-death-page">
					<RunReport r={fallen} equip={view.limits.equip} ctx={{ ...slotCtx, lock: null }} onDone={done} />
					{returning?.outcome === fallen && (returning.saving || returning.warning) && <p className="hr-travel-status" role="status">
						{returning.saving ? "Saving this run…" : returning.warning}</p>}
				</main>
				{tip && <ItemTip tip={{ ...tip, canLock: false }} bases={view.bases} ap={statsFor(gear, fallen.level, fallen.classId).ap} classId={fallen.classId} />}
			</div>
		);
	}

	if (menu && !run) {
		const firstCharacter = view.characters.length === 0;
		const activeSlot = firstCharacter ? slots[0] : createSlot;
		return (
			<div className="app halcyon fg-table" style={ACCENT}><style>{styles}</style>
				{header}
				<main className="hr-menu" style={{ "--hr-scene": `url("${tidegate}")` }}>
					<Notices list={notices} onReport={(r) => { setReport(r); setTip(null); }} />
					{!firstCharacter && <>
						<h1 className="hr-menu-title">Your characters</h1>
						<div className="hr-menu-cards" role="group" aria-label="Characters">
							{slots.map((slot) => {
								const c = view.characters.find((x) => x.slot === slot);
								if (!c) return <button key={slot} className={"hr-menu-card hr-menu-new" + (activeSlot === slot ? " sel" : "")}
									disabled={busy} onClick={() => { setClassPick("ranger"); setCreateSlot(activeSlot === slot ? null : slot); }}>
									<span className="hr-menu-plus" aria-hidden="true">+</span> New character
								</button>;
								const weapon = items.find((it) => it.char_id === c.char_id && it.loc === "equipped" && it.equip_slot === "weapon");
								return <button key={slot} className="hr-menu-card" disabled={busy} onClick={() => chooseChar(c)}
									aria-label={className(c.class_id) + ", level " + c.level}>
									<Portrait art={"player." + c.class_id} className="hr-roster-portrait" />
									<span className="hr-char-name">{className(c.class_id)}</span>
									<span className="fg-label-soft">Level {c.level}</span>
									<XpBar levels={view.levels} xp={c.xp} />
									<span className="hr-menu-weapon">{weapon && <ItemIcon item={weapon} />}{weapon ? nameOf(weapon) : "No weapon"}</span>
								</button>;
							})}
						</div>
					</>}
					{activeSlot != null && <section className="hr-character-menu" aria-label="New character">
						<h2 className="hr-menu-title">Choose your character</h2>
						<div className="hr-class-options" role="group" aria-label="Classes">
							{Object.entries(CLASS_INFO).map(([id, info]) => <button key={id} className={"hr-class-option hr-class-" + id}
								aria-pressed={classPick === id} disabled={busy} onClick={() => setClassPick(id)}>
								<Portrait art={"player." + id} className="hr-class-portrait" /><strong>{info.name}</strong>
							</button>)}
						</div>
						<div className="hr-class-preview">
							<Portrait art={"player." + classPick} pose />
							<div><h3>{CLASS_MOVE[classPick]}</h3><p>{CLASS_INFO[classPick].description}</p></div>
						</div>
						<div className="hr-actions hr-create-actions">
							<button className="btn btn-gold" disabled={busy} onClick={() => newChar(activeSlot, classPick)}>
								Create {className(classPick)}
							</button>
							<span>A character keeps its class permanently.</span>
						</div>
					</section>}
					<div className="hr-menu-foot">
						<button className="btn btn-ghost btn-sm" onClick={() => setRules(true)}>How to play</button>
						<button className="btn btn-ghost btn-sm" onClick={() => setSettings(true)}>Settings</button>
						{view.best_level > 0 && <span className="hr-best">Best level reached: <strong>{view.best_level}</strong></span>}
						{(view.fallen_count ?? view.fallen.length) > 0 && <button className="btn btn-ghost btn-sm" onClick={() => setGraveyard(true)}>
							Graveyard ({view.fallen_count ?? view.fallen.length})</button>}
					</div>
					<p className="hr-desktop-note">Halcyon Rift plays with a keyboard and mouse.</p>
					{graveyard && <Graveyard fallen={view.fallen} count={view.fallen_count ?? view.fallen.length}
						onOpen={(c) => { const r = reportOfFallen(c); if (r) { setReport(r); setGraveyard(false); } }}
						onClose={() => setGraveyard(false)} />}
					{settingsView}
					{rulesView}
					{reportView}
				</main>
				{tip && <ItemTip tip={{ ...tip, canLock: false }} bases={view.bases} ap={0} />}
			</div>
		);
	}

	const menuButton = <button className="hr-menu-btn" onClick={(e) => { e.currentTarget.blur(); setGameMenu((m) => !m); }}
		aria-expanded={gameMenu} title="Menu (Esc)"><span aria-hidden="true">☰</span> Menu <kbd aria-hidden="true">Esc</kbd></button>;
	return (
		<div className={"app halcyon fg-table hr-playing" + (run ? " hr-in-run" : "")} style={ACCENT}><style>{styles}</style>
			<main className="hr-main">
				<section className="hr-stage" aria-label={run ? run.dungeon.name : "The town"}
					data-near={near || ""} data-panel={panel || ""}
					onDragOver={(e) => { if (drag && !busy) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } }}
					onDrop={(e) => { if (drag && !busy && !e.defaultPrevented) { e.preventDefault(); slotCtx.dropAt({ kind: "trash" }); setDrag(null); } }}>
					<div className="hr-view">
						{run
							? <Dungeon run={run} client={client} onEnd={endRun} notify={notify} tips={slotCtx} prefs={prefs}
								onDeeper={openDescent} guideDodge={!trip.hidden && !trip.dodge} markTrip={markTrip} menuButton={menuButton} />
							: <Town st={townRef.current} notes={townNotes} ready={!!char && !busy} gear={equipped} level={char?.level || 1}
								classId={char?.class_id || "ranger"} realmLocks={realmLocks} floor={townFloor} floorAt={floorAt.current}
								practiceGuide={!trip.hidden && !trip.practice && !panel && !gameMenu}
								onUse={use} onNear={setNear} onLift={liftFromFloor} onPractice={() => markTrip("practice")} />}

						{!run && menuButton}
						{run?.ctl.st?.portal && !run.ctl.ended && !gameMenu && !settings && <ClearRoutes run={run} rule={lootRule(view)}
							expanded={deeper} onExpand={openDescent} onClose={() => setDeeper(false)}
							onBank={bankLoot} onDescend={descend} busy={descending} error={deeperError} />}
						{gameMenu && !settings && <GameMenu inRun={!!run} mods={runModRows(run)}
							onSettings={() => setSettings(true)}
							onRules={() => { setGameMenu(false); setRules(true); }}
							onResume={() => setGameMenu(false)}
							onRecall={returnToTown}
							onMainMenu={toMainMenu} />}
						{settingsView}
						{rulesView}
						{reportView}

						<Notices list={notices} onReport={(r) => { setReport(r); setTip(null); }} />
						{!run && !panel && !gameMenu && !settings && !report && returning && !returning.outcome.practice
							&& returning.outcome.status !== "dead" && <ReturnReceipt data={returning}
							onClose={() => setReturning(null)} onOpen={() => setReport(returning.summary)}
							onRetry={() => saveReturn(returning.outcome, returning.eligible)} />}
						{!panel && !gameMenu && !settings && !report && !rules && <FirstTrip trip={trip} run={run}
							hasSpare={items.some((it) => it.char_id === selChar && it.loc === "inventory" && it.kind !== "key")}
							returning={returning} onHide={() => markTrip("hidden")} />}

						{vaultOpen && (
							<Overlay title="Vault" onClose={() => setPanel(null)} className="hr-vault">
								<div className="hr-vault-intro"><Portrait art="town.vault" /><div>
									<strong>{items.filter((it) => it.loc === "vault").length} of {view.limits.vault} slots used</strong>
									<p className="hr-hint">Shift-click to transfer between your bag and the shared vault.</p>
								</div></div>
								<div className="hr-vault-tools">
									<input className="hr-vault-search" type="search" placeholder="Search: name or enchantment" value={vaultQuery}
										aria-label="Search the vault" onChange={(e) => setVaultQuery(e.target.value)} />
									<div className="hr-vault-fams" role="group" aria-label="Show only">
										{[["", "All"], ["weapon", "Weapons"], ["armor", "Armor"], ["ability", "Abilities"], ["ring", "Rings"], ["key", "Keys"], ["unique", "Uniques"]].map(([f, label]) =>
											<button key={f || "all"} className={"hr-chip" + (vaultFam === f ? " on" : "")} aria-pressed={vaultFam === f}
												aria-label={label} title={label} onClick={() => setVaultFam(f)}>
												{f && <ItemIcon item={{ base_id: FILTER_ICONS[f] }} />}<span>{label}</span></button>)}
										<button className={"hr-chip hr-chip-usable" + (vaultUsable ? " on" : "")} aria-pressed={vaultUsable}
											title={`What this ${CLASS_INFO[char?.class_id]?.name || "character"} can equip`}
											onClick={() => setVaultUsable((u) => !u)}>Equippable</button>
									</div>
									<button className="btn btn-ghost btn-sm" disabled={locked} onClick={sortVault} title="Weapons, armor, abilities, rings; best first. Locked items stay put.">Sort</button>
								</div>
								<div className="hr-grid hr-grid-vault">
									{[...Array(view.limits.vault).keys()].map((i) => {
										const it = byPlace[keyOf(at.vault(i))];
										return <Slot key={i} item={it} target={{ kind: "place", to: at.vault(i) }} dim={!!it && !vaultMatch(it)}
											locked={locked} ctx={slotCtx} />;
									})}
								</div>
							</Overlay>)}

						{panel === "forge" && !run && (
							<Overlay title="Forge" onClose={() => setPanel(null)} className="hr-forge-panel">
								{forged ? <ForgeReveal forged={forged} ap={stats?.ap || 0}
									where={forged.item.loc === "equipped" ? `Equipped as your ${(SLOT_NAMES[forged.item.equip_slot] || "gear").toLowerCase()}`
										: forged.item.loc === "inventory" ? `In your bag, slot ${forged.item.slot_index + 1}` : "In the vault"}
									onAgain={() => setForged(null)} onDone={() => { setForged(null); setPanel(null); }} />
								: <>
									<div className="hr-forge-top">
										<div className="hr-forge-tabs" role="tablist">
											{[["reroll", "Reroll"], ["fuse", "Fuse"]].map(([id, label]) =>
												<button key={id} role="tab" aria-selected={forgeTab === id}
													className={"btn " + (forgeTab === id ? "btn-gold" : "btn-ghost")}
													onClick={() => { setForgeTab(id); setForge((f) => f.slice(0, id === "fuse" ? 2 : 1)); }}>{label}</button>)}
										</div>
										<span className="hr-shards" aria-label="Your shards">◈ {shards} shards</span>
									</div>
									{forgeTab === "reroll" ? <>
										{fa ? <div className="hr-forge-card hr-reroll-card">
											<div className="hr-forge-inspect">
												<span className="hr-forge-glyph"><ItemIcon item={fa} /></span>
												<div><strong>{nameOf(fa)}</strong>
													{(ITEM_FEEL[fa.base_id] || uniqueLines(fa)[0]) && <p>{ITEM_FEEL[fa.base_id] || uniqueLines(fa)[0]}</p>}
													<Dots n={fa.slot_count} />
												</div>
											</div>
											<p className="hr-hint">{fa.enchants?.length
												? `${fa.enchants.length - kept.size} reroll · ${kept.size} kept. Click a line to keep it and double the cost.`
												: "Break this item down for shards."}</p>
											<ul className="hr-reroll-lines">
												{(fa.enchants || []).map((e, i) => {
													const special = isSpecial(e.id), on = kept.has(i);
													return <li key={i}><button className={"hr-line" + (on ? " kept" : "") + (special ? " special" : "")}
														disabled={special} aria-pressed={on}
														onClick={() => setKeep((k) => (k.includes(i) ? k.filter((x) => x !== i) : [...k, i]))}>
														<i aria-hidden="true">{special ? "✦" : on ? "◆" : "○"}</i>{lineText(e)}
														<small>{special ? "Fixed" : on ? "Kept" : "Rerolls"}</small></button></li>;
												})}
												{!fa.enchants?.length && <li className="hr-hint">No enchantment slots: nothing to reroll</li>}
											</ul>
											<button className="hr-forge-clear btn btn-ghost" onClick={() => forgePick(fa)}>Put it back</button>
										</div> : <div className="hr-furnace"><div><span className="hr-forge-socket"><ItemIcon item={{ base_id: "oathhammer" }} /></span>
											<strong>Select an item</strong><p className="hr-hint">Choose gear from your bag or equipment to inspect its enchantments.</p>
										</div></div>}
										<div className="hr-actions hr-forge-go">
											<button className="btn btn-gold" disabled={!canReroll || locked} onClick={reroll}>
												Reroll{fa && fa.enchants?.length > kept.size ? ` · ${rerollCost} shards` : ""}</button>
											<button className="btn btn-outline" disabled={!fa || locked} onClick={breakDown}>
												{breaking ? `Click again: break it down for ${salvageValue}` : fa ? `Break down · +${salvageValue} shards` : "Break down"}</button>
										</div>
										{fa && shards < rerollCost && (fa.enchants || []).length > kept.size &&
											<p className="hr-hint">You need {rerollCost - shards} more shards. Kills in a rift pay them, more with modifiers and deeper levels.</p>}
									</> : <>
										<p className="hr-hint">Click two of the same item, any tier. Both are used up; one comes back
											with the higher tier, at least the fewer slots, and fresh lines.</p>
										<div className="hr-forge">
											<ForgeCard item={fa} label="First item" ap={stats?.ap || 0} onClear={fa ? () => forgePick(fa) : null} />
											<span className="hr-plus" aria-hidden="true">+</span>
											<ForgeCard item={fb} label="Second item" ap={stats?.ap || 0} onClear={fb ? () => forgePick(fb) : null} />
											<span className="hr-plus" aria-hidden="true">=</span>
											<div className={"hr-forge-card hr-forge-out" + (fusable ? " ready" : "")}>
												{fusable ? <>
													<span className="hr-forge-glyph"><ItemIcon item={fa} /><b>?</b></span>
													<strong>{nameOf({ ...fa, tier: Math.max(fa.tier, fb.tier) })}</strong>
													<span className="hr-forge-slots">At least {Math.min(fa.slot_count, fb.slot_count)} slot{Math.min(fa.slot_count, fb.slot_count) === 1 ? "" : "s"}</span>
													<ul className="hr-forge-odds">
														{(view.odds?.fuse_slots?.[Math.min(fa.slot_count, fb.slot_count)] || []).map(([n, pr]) =>
														<li key={n}>{n} slot{n === 1 ? "" : "s"}: {Math.round(pr * 1000) / 10}%</li>)}
													</ul>
													<span className="hr-hint">Every line rolled fresh</span>
													{[fa, fb].some((x) => (x.enchants || []).some((e) => isSpecial(e.id))) &&
														<span className="hr-warn">A special line (✦) will be lost</span>}
												</> : <span className="hr-hint">{!fa || !fb ? "Pick two items" : "Not the same item"}</span>}
											</div>
										</div>
										<div className="hr-actions hr-forge-go">
											<button className="btn btn-gold" disabled={!fusable || locked} onClick={fuse}>Fuse</button>
										</div>
									</>}
								</>}
							</Overlay>)}

						{panel?.startsWith?.("realm:") && !run && (() => {
							const realm = panel.slice(6), d = (view.dungeons || []).find((x) => x.id === realm);
							const brief = RIFT_BRIEF[realm];
							const r = mods.filter((m) => m !== BOSS_RUSH).length, rule = lootRule(view), cap = rule.start_mods;
							const plus = (x) => `+${Math.round(x * 100)}%`;
							const shut = riftShut(view, d, char);
							if (lootPanel === panel) return <RiftLoot dungeon={d} rarity={shut ? 0 : r} rush={!shut && mods.includes(BOSS_RUSH)}
								classId={char?.class_id} gear={view.loot_gear} keys={view.loot_keys} onClose={closeLoot} />;
							const preview = <RiftBrief brief={brief} realm={realm} boss={d?.boss_name}
								lootButtonRef={lootButtonRef} onLoot={() => setLootPanel(panel)} />;
							if (shut) return (
								<Overlay title={d?.name || "Rift"} onClose={() => setPanel(null)} className="hr-rift-panel hr-rift-shut">
									{preview}
									<p className="hr-hint">{shut}</p>
								</Overlay>);
							return (
								<Overlay title={d?.name || "Rift"} onClose={() => setPanel(null)} className="hr-rift-panel">
									{preview}
									<div className="hr-rift-commit">
										<button className="btn btn-ghost btn-sm hr-customize" aria-expanded={prefs.customize}
											onClick={() => setPrefs((p) => ({ ...p, customize: !p.customize }))}>Customize run</button>
										<button className="btn btn-gold" disabled={!char || busy}
											onClick={() => enterRef.current(realm, false, mods)}>{entryStatus?.waiting ? "Opening…" : <>Enter {d?.name?.replace(/^The /, "the ")}</>}</button>
										<dl className="hr-mod-sum" hidden={!prefs.customize && !r}>
											<div><dt>Loot</dt><dd>{plus(Math.min(rule.cap, rule.per_mod * r))}</dd></div>
											<div><dt>XP</dt><dd>{plus(rule.xp_per_mod * r)}</dd></div>
										</dl>
									</div>
									{entryStatus?.station === panel && <TravelStatus status={entryStatus} />}
									{mods.length > 0 && <p className="hr-hint">{mods.map((id) => id === BOSS_RUSH ? "Boss Rush" :
										(view.rift_mods || []).find((m) => m.id === id)?.name || id).join(" · ")}</p>}
									{prefs.customize && <div className="hr-rift-custom">
										<p className="hr-hint">Choose up to {cap} modifiers. Each deeper level adds one.</p>
										<div className="hr-mods" role="group" aria-label="Rift modifiers">
											{(view.rift_mods || []).map((m) => {
												const on = mods.includes(m.id);
												return <button key={m.id} className={"hr-mod" + (on ? " on" : "")} aria-pressed={on} disabled={!on && r >= cap}
													onClick={() => setMods((cur) => on ? cur.filter((id) => id !== m.id) : [...cur, m.id])}>
													<strong>{m.name || m.id}</strong><span>{m.text}</span></button>;
											})}
										</div>
										{carried("boss_rush_key") > 0 && <button className={"hr-mod hr-mod-rush" + (mods.includes(BOSS_RUSH) ? " on" : "")}
											aria-pressed={mods.includes(BOSS_RUSH)} onClick={() => setMods((cur) =>
												cur.includes(BOSS_RUSH) ? cur.filter((id) => id !== BOSS_RUSH) : [...cur, BOSS_RUSH])}>
											<strong>Boss Rush · {carried("boss_rush_key")} in bag</strong><span>{view.boss_rush?.text}</span></button>}
										{mods.length > 0 && <button className="btn btn-ghost btn-sm" onClick={() => setMods([])}>Clear selection</button>}
									</div>}
								</Overlay>);
						})()}

						{panel === "dream" && !run && (
							<Overlay title="Dream Rifts" onClose={() => setPanel(null)} className="hr-dream-panel">
								<p className="hr-hint">Practice any rift without loot, XP, stats, item drops or character death. A fallen practice run returns you to town.</p>
								<p className={"hr-dream-keys" + (carried("dream_key") ? "" : " none")}>{carried("dream_key")
									? `Each practice run spends a Dream Key from your bag. You carry ${carried("dream_key")}.`
									: "Each practice run spends a Dream Key, and your bag has none. Bosses drop them now and then."}</p>
								<div className="hr-dream-list">
									{(view.dungeons || []).map((d) => {
										const best = view.leaderboards?.[d.id] || [], shut = riftShut(view, d, char);
										return <article className="hr-dream-rift" key={d.id}>
											<div><h3 className="fg-label">{d.name}</h3><p className="hr-hint">{shut || (best.length ? "Your five fastest boss times" : "No recorded times yet")}</p></div>
											{best.length > 0 && <ol className="hr-times">{best.map((t, i) => <li key={`${t.time_ticks}-${i}`}>
												<span>{formatRiftTime(t.time_ticks)}</span><small>{t.practice ? "Dream" : "Rift"}</small>
											</li>)}</ol>}
											<button className="btn btn-gold" disabled={!char || busy || !carried("dream_key") || !!shut}
												onClick={() => enterRef.current(d.id, true)}>Practice</button>
										</article>;
									})}
								</div>
								{entryStatus?.station === "dream" && <TravelStatus status={entryStatus} />}
							</Overlay>)}

					</div>
				</section>

				<aside className="hr-side fg-panel fg-lit" aria-label="Your character" style={{ "--hr-scene": `url("${tidegate}")` }}>
					<div className="hr-who">
						{char ? <>
							<Portrait art={"player." + char.class_id} className="hr-side-portrait" />
							<span className="hr-char-name">{className(char.class_id)}</span>
							{run ? <LiveHero levels={view.levels} read={() => run.ctl.st?.hero} />
								: <><span className="fg-label-soft">Level {char.level}</span>
									<XpBar levels={view.levels} xp={char.xp} /></>}
						</> : null}
					</div>

					{char && <Vitals read={() => vitalsOf(run ? run.ctl.st : townRef.current)} />}
					{char && <Stats gear={equipped} level={liveLevel} classId={char.class_id} />}
					<h2 className="fg-label">Equipment</h2>
					<div className="hr-equip">
						{view.limits.equip.map((s) => {
							const to = char ? at.eq(char.char_id, s) : null;
							return <Slot key={s} label={SLOT_NAMES[s]} item={to ? byPlace[keyOf(to)] : null}
								target={to && { kind: "place", to }} locked={locked} ctx={slotCtx} />;
						})}
					</div>
					<div className="hr-inv-hd">
						<h2 className="fg-label">Inventory</h2>
						<button className="btn btn-ghost btn-sm hr-sort" disabled={!char || locked} onClick={sortBag}
							title="Weapons, armor, abilities, rings; best first">Sort</button>
					</div>
					<div className="hr-grid hr-grid-inv">
						{[...Array(view.limits.inventory).keys()].map((i) => {
							const to = char ? at.inv(char.char_id, i) : null;
							return <Slot key={i} num={i < 8 ? i + 1 : null} item={invItem(i)} target={to && { kind: "place", to }} locked={locked} ctx={slotCtx} />;
						})}
					</div>
					<AbilityReadout item={equipped.find((it) => it.equip_slot === "ability")} read={() => run ? run.ctl.st : townRef.current} />
					<div className={"hr-trash hr-ground" + (drag && !run?.practice ? " armed" : "")} aria-label="Drop on the ground"
						onDragOver={(e) => { if (drag && !locked) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } }}
						onDrop={(e) => { e.preventDefault(); if (!locked) slotCtx.dropAt({ kind: "trash" }); setDrag(null); }}>
						{run?.practice ? "Swap gear any time · nothing can be dropped in a Dream Rift"
							: `Drop on ground · ${keysOf("drop")}`}
					</div>
				</aside>
			</main>
			{tip && <ItemTip key={tip.item.item_id} tip={tip} bases={view.bases} ap={stats?.ap || 0} compare={compareFor(tip.item)}
				classId={char?.class_id} gear={equipped} level={liveLevel} inRun={!!run} ui={prefs.ui}
				onKeep={() => clearTimeout(tipClose.current)} onLeave={slotCtx.hideTip} />}
		</div>
	);
}

/* An item slot: a drag source, a drop target, and a click target. `target` says
 * what dropping here means: a place, a forge input, or nothing. */
function Slot({ label, item, target, locked, ctx, num: n = null, dim = false }) {
	const fam = item ? ctx.bases[item.base_id]?.slot : null;
	const ok = ctx.dragItem && target ? ctx.accepts(target, ctx.dragItem) : null;
	const name = item ? nameOf(item) + (item.locked ? ", locked" : "") : `${label || "Empty"} slot`;
	const forged = item && ctx.forge.includes(item.item_id);
	return (
		<button className={"hr-slot" + (item ? ` has fam-${fam}` : "") + (item && item.item_id === ctx.picked ? " sel" : "") + (dim ? " dim" : "")
			+ (item?.kind === "unique" ? " unique" : "") + (forged ? " forging" : "") + (item && item.item_id === ctx.flash ? " flash" : "")
			+ (ok === true ? " ok" : ok === false ? " no" : "") + (item && item.item_id === ctx.drag ? " dragging" : "")}
			style={item ? { "--hr-tier": itemTierColor(item) } : undefined}
			aria-label={name} aria-pressed={forged || undefined} disabled={!target && !item}
			draggable={!!item && !locked && (!item.fresh || ctx.inRun)}
			onDragStart={(e) => { e.dataTransfer.setData("text/plain", item.item_id); e.dataTransfer.effectAllowed = "move"; ctx.startDrag(item); }}
			onDragEnd={(e) => { ctx.endDrag(); if (ctx.inRun) e.currentTarget.blur(); }}
			onDragOver={(e) => { if (ctx.drag && target && !locked) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; } }}
			onDrop={(e) => { e.preventDefault(); if (target && !locked) ctx.dropAt(target); ctx.endDrag(); }}
			onMouseEnter={(e) => item && ctx.showTip(item, e.currentTarget, !!(ctx.lock && target))}
			onMouseLeave={ctx.hideTip}
			onFocus={(e) => item && ctx.showTip(item, e.currentTarget, !!(ctx.lock && target))}
			onBlur={ctx.hideTip}
			onKeyDown={ctx.enterTip}
			onClick={(e) => { if (!locked && target) ctx.clickAt(target, item, e.shiftKey); if (ctx.inRun) e.currentTarget.blur(); }}
			onDoubleClick={(e) => { if (!locked && item && target && !(ctx.vaultOpen && e.shiftKey)) ctx.quick(item); if (ctx.inRun) e.currentTarget.blur(); }}
			onContextMenu={(e) => { e.preventDefault(); if (item && target && ctx.lock) ctx.lock(item); }}>
			{n && <span className="hr-num" aria-hidden="true">{n}</span>}
			{item?.locked && <span className="hr-lock" aria-hidden="true">🔒︎</span>}
			{item ? <SlotArt item={item} />
				: label && (label === "Ring" ? <span className="hr-empty-ring" title={label} aria-hidden="true" />
					: <span className="hr-slot-label">{label}</span>)}
		</button>
	);
}

/* What an item is, beside the slot under the pointer — kept inside the window. With
 * `compare` (what is equipped in that slot: both rings for a ring), the cards stand
 * SIDE BY SIDE (owner's ask, 2026-11-18: not stat deltas), every stat in one order. */
function ItemTip({ tip, bases, ap = 0, compare = [], classId = null, gear = [], level = 1, ui = 1, inRun = false, onKeep, onLeave }) {
	const ref = useRef(null);
	const [pos, setPos] = useState(null);
	const [width, setWidth] = useState(() => window.innerWidth);
	const [slot, setSlot] = useState(0);
	const compact = inRun || width < 16 + (compare.length + 1) * 15.6 * 16 * ui + compare.length * 8;
	const inspectable = compact && !inRun && !!onKeep;
	const switchable = inspectable && compare.length > 1;
	useLayoutEffect(() => {
		const resize = () => setWidth(window.innerWidth);
		window.addEventListener("resize", resize);
		return () => window.removeEventListener("resize", resize);
	}, []);
	const key = `${tip.item.item_id}|${compare.map((c) => c.item_id).join(",")}`;
	useLayoutEffect(() => {
		const place = () => {
			const el = ref.current, r = tip.el.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
			const left = compact ? r.left + (r.width - w) / 2 : r.left > width / 2 ? r.left - w - 10 : r.right + 10;
			const top = compact ? (r.top > h + 16 ? r.top - h - 8 : r.bottom + 8) : r.top;
			setPos({ left: Math.max(8, Math.min(width - w - 8, left)),
				top: Math.max(8, Math.min(window.innerHeight - h - 8, top)) });
		};
		place();
		const observer = new ResizeObserver(place);
		observer.observe(ref.current);
		return () => observer.disconnect();
	}, [tip, key, width, compact, ui]);
	const unique = tip.item.kind === "unique";
	const sameClass = classOk(bases[tip.item.base_id]?.cls, classId);
	const current = sameClass && compare.length ? statsFor(gear, level, classId) : null;
	const deltaFor = (c) => current ? gearDelta(current, statsFor(gear.map((g) => g === c ? tip.item : g), level, classId), bases[c.base_id]?.slot) : [];
	const active = compare[Math.min(slot, compare.length - 1)];
	const comparison = compact && active && <>
		{switchable && <label className="hr-tip-slot">Compare with
			<select className="hr-tip-select" value={compare.indexOf(active)} onChange={(e) => setSlot(Number(e.target.value))}>
				{compare.map((c, i) => <option key={c.item_id} value={i}>Ring {c.equip_slot.slice(-1)}</option>)}
			</select></label>}
		<SwapDelta delta={deltaFor(active).slice(0, 3)} label={`Replace ${nameOf(active)}`} />
		{inRun && compare.length > 1 && <SwapDelta delta={deltaFor(compare[1]).slice(0, 3)} label={`Ring 2 · ${nameOf(compare[1])}`} />}
	</>;
	return (
		<div ref={ref} className={"hr-tip" + (compact ? " hr-tip-compact" : compare.length ? " hr-tip-compare" : "")
			+ (inspectable ? " hr-tip-inspectable" : "")} role={switchable ? "group" : "tooltip"}
			aria-label={switchable ? "Gear comparison" : undefined}
			onPointerEnter={onKeep} onPointerLeave={onLeave} onFocusCapture={onKeep} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) onLeave?.(e); }}
			style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: "hidden" }}>
			<TipCard it={tip.item} bases={bases} ap={ap} lit={unique} kicker={compare.length ? "This item" : null}
				classId={classId} canLock={tip.canLock} brief={inRun} comparison={comparison} />
			{!compact && compare.map((c) => <TipCard key={c.item_id} it={c} bases={bases} ap={ap} classId={classId} equipped delta={deltaFor(c)} />)}
		</div>
	);
}

function SwapDelta({ delta, label = "Swap from this" }) {
	return <div className="hr-gear-change"><span>{label}</span>
		{delta.length > 0 && <ul>{delta.map(({ label, diff, better }) => <li key={label} className={better ? "up" : "down"}>
			<strong>{diff < 0 ? "−" : "+"}{num(Math.abs(diff))}</strong> {label}</li>)}</ul>}
	</div>;
}

function gearDelta(before, after, family) {
	const extra = family === "weapon" ? [["dmg", "Damage per hit"], ["range", "Range"], ["rate", "Shots/sec"]]
		: family === "ability" ? [["abilityCost", "MP cost"]] : [];
	return [...extra, ...STAT_WORDS].flatMap(([key, label]) => {
		const diff = Math.round(((after[key] || 0) - (before[key] || 0)) * 10) / 10;
		return diff ? [{ label, diff, better: key === "abilityCost" ? diff < 0 : diff > 0 }] : [];
	}).slice(0, 4);
}

/* One item's card in a tooltip: name, kind, its own stats, then its enchantment slots. */
function TipCard({ it, bases, ap, lit = false, equipped = false, kicker = null, classId = null, canLock, delta, brief = false, comparison }) {
	const fam = bases[it.base_id]?.slot, cls = bases[it.base_id]?.cls, mechanics = uniqueLines(it);
	const feel = ITEM_FEEL[it.base_id] || KEY_TEXT[it.base_id] || mechanics[0];
	const lines = [...weaponLines(it), ...abilityLines(it, ap), ...baseLines(it), ...mechanics.filter((line) => line !== feel)];
	const ench = sortedEnchants(it);
	return (
		<div className={"hr-tip-card fg-panel" + (it.kind === "unique" ? " unique" : "") + (lit ? " fg-lit" : "")}>
			{(equipped || kicker) && <p className="hr-tip-kicker">{equipped ? (it.equip_slot?.startsWith("ring") ? "Equipped ring " + it.equip_slot.slice(-1) : "Equipped") : kicker}</p>}
			<h3 className="fg-label hr-tip-title"><ItemIcon item={it} />{it.locked && <span className="hr-lock-mark" aria-label="Locked">🔒︎ </span>}{nameOf(it)}</h3>
			{feel && <p className="hr-tip-weapon">{feel}</p>}
			{delta?.length > 0 && <SwapDelta delta={delta} />}
			{comparison}
			{!brief && <p className="fg-label-soft">{it.kind === "key" ? "Key" : it.kind === "unique" ? `Unique ${(FAMILY[fam] || "item").toLowerCase()} · Tier ${it.tier}` : `${FAMILY[fam] || ""} · Tier ${it.tier}`}</p>}
			{fam && fam !== "key" && (classId && !classOk(cls, classId)
				? <p className="hr-tip-class cant">{classWords(cls)} only — your {CLASS_INFO[classId]?.name || "character"} cannot use it</p>
				: !brief && <p className="hr-tip-class">{cls ? `${classWords(cls)} only` : "Any class"}</p>)}
			{!brief && bases[it.base_id]?.home && <p className="hr-tip-class hr-tip-home">Found in {REALMS.find((r) => r.id === bases[it.base_id].home)?.name || bases[it.base_id].home}</p>}
			{lines.length > 0 && (!brief || !comparison) &&
				<ul className="hr-tip-lines hr-q">{(brief ? lines.slice(0, 3) : lines).map((l) => <li key={l}>{l}</li>)}</ul>}
			{/* The item's own stats above; its enchantment slots below a rule, one row a
			    slot — filled or empty — so a count never has to be read (owner's ask). */}
			{!brief && it.slot_count > 0 && (
				<ul className="hr-tip-lines hr-enchants" aria-label="Enchantment slots">
					{[...Array(it.slot_count).keys()].map((i) => {
						const e = ench[i];
						return e ? <li key={i} className={isSpecial(e.id) ? "special" : ""}><i aria-hidden="true">{isSpecial(e.id) ? "✦" : "◆"}</i>{lineText(e)}</li>
							: <li key={i} className="empty"><i aria-hidden="true">◇</i>Empty slot</li>;
					})}
				</ul>)}
			{!brief && !equipped && (canLock ?? (it.item_id && !String(it.item_id).startsWith("drop:") && !it.fresh && it.loc)) &&
				<p className="hr-tip-hint">{it.locked ? "Locked: Sort, discard and fuse leave it alone. Right-click to unlock." : "Right-click to lock."}</p>}
		</div>
	);
}

function Dots({ n, of = n, lit = 0 }) {
	return <span className="hr-forge-dots" aria-label={`${n} enchantment slot${n === 1 ? "" : "s"}`}>
		{[...Array(Math.max(n, of)).keys()].map((i) => <i key={i} className={(i < n ? "on" : "") + (i >= n - lit && i < n ? " new" : "")} />)}</span>;
}

const enchantLine = lineText;

/* One input on the forge: the item picked, or an empty socket. */
function ForgeCard({ item, label, onClear }) {
	if (!item) return <div className="hr-forge-card empty"><span className="hr-hint">{label}</span></div>;
	return (
		<button className={"hr-forge-card" + (item.kind === "unique" ? " unique" : "")} onClick={onClear} title="Click to put it back">
			<span className="hr-forge-glyph"><ItemIcon item={item} /></span>
			<strong>{nameOf(item)}</strong>
			<Dots n={item.slot_count} />
			<ul className="hr-forge-ench">{sortedEnchants(item).map((e, i) => <li key={i}>{enchantLine(e)}</li>)}</ul>
		</button>
	);
}

/* What came out of the forge, side by side with what went in: the slot count before
 * and after (a gained slot is the headline), and each enchantment against the best
 * of the same kind on either input. */
function ForgeReveal({ forged, where, onAgain, onDone }) {
	const { item, a, b } = forged;
	const before = Math.min(a.slot_count, b.slot_count), after = item.slot_count, gained = after - before;
	const best = {};
	for (const e of [...(a.enchants || []), ...(b.enchants || [])]) best[e.id] = Math.max(best[e.id] ?? -Infinity, enchantValue(e.id, e.q));
	return (
		<div className={"hr-reveal" + (gained > 0 ? " gained" : "")}>
			<div className="hr-reveal-in" aria-label="Used up">
				{[a, b].map((x, i) => <span key={i} className="hr-reveal-used">{nameOf(x)}</span>)}
			</div>
			<div className={"hr-forge-card hr-reveal-card" + (item.kind === "unique" ? " unique" : "")}>
				<span className="hr-forge-glyph"><ItemIcon item={item} /></span>
				<strong>{nameOf(item)}</strong>
				<Dots n={after} lit={Math.max(0, gained)} />
				{gained > 0
					? <p className="hr-reveal-gain">+{gained} enchantment slot{gained > 1 ? "s" : ""}! {before} → {after}</p>
					: <p className="hr-hint">{after} slot{after === 1 ? "" : "s"}: the fewer of the two</p>}
				<ul className="hr-forge-ench hr-reveal-ench">
					{sortedEnchants(item).map((e, i) => {
						const v = enchantValue(e.id, e.q), was = best[e.id];
						const tag = was === undefined ? ["new", "New"] : v > was ? ["up", `was +${was}`] : v < was ? ["down", `was +${was}`] : ["same", "same"];
						return <li key={i} className={"tag-" + tag[0]} style={{ animationDelay: `${300 + i * 180}ms` }}>
							{enchantLine(e)} <small>{tag[1]}</small></li>;
					})}
					{!item.enchants?.length && <li className="hr-hint">No enchantments</li>}
				</ul>
			</div>
			<p className="hr-hint hr-reveal-where">{where}.</p>
			<div className="hr-actions">
				<button className="btn btn-gold" onClick={onAgain}>Fuse again</button>
				<button className="btn btn-ghost" onClick={onDone}>Done</button>
			</div>
		</div>
	);
}

/* The game menu: Escape (or the Menu button) over the town or a run. The keys live
 * here now, not in a line under the stage, so the stage can have the room. They read
 * off the player's own bindings (Settings). */
const keyRows = () => [
	[[keysOf("up"), keysOf("left"), keysOf("down"), keysOf("right")].join(" "), "Move (the arrow keys too)"],
	["Mouse", "Aim; hold the left button to shoot"], [keysOf("auto"), "Auto-fire on / off"],
	[`${keysOf("ability")} · right-click`, "Your ability"], [keysOf("interact"), "Use: vault, forge, portal, Dream Rift; pick up loot"],
	[keysOf("potion"), `Healing potion: +${POTION_HEAL} HP, then ${Math.round(POTION_COOLDOWN / TPS)}s to refill (in a rift)`],
	[keysOf("takeAll"), "Take all the loot here"], ["1 – 8", "Equip that bag slot (or double-click it)"],
	["Right-click an item", "Lock or unlock it"], [keysOf("recall"), "Recall to town (in a rift)"], ["Esc", "This menu; closes a panel"],
];
/* What dealt the killing blow, in words: the sim tags every enemy shot (and a
 * chaser's charge) with "<enemy>:<attack>" and keeps the last hit that landed. */
const ENEMY_NAMES = { chaser: "a Chaser", shooter: "a Shooter", radial: "a Radial", boss: "the boss",
	shard: "a Shard", splitter: "a Splitter", splinter: "a Splinter", flicker: "a Flicker", rift: "the Rift",
	cinder: "a Cinder", kiln: "a Kiln", smolder: "a Smolder" };
const ATTACK_NAMES = { touch: "charge", spit: "spit", bolt: "bolt", ring: "ring of shots", spiral: "spiral",
	fan: "fan of shots", nova: "nova", burst: "dying burst", mortar: "mortar", fire: "burning ground",
	cross: "cross of shots", pair: "pair of shots", fault: "fault line", shatter: "shatter shard", tear: "tear", blink: "ring", crack: "opening crack",
	bomb: "firebomb", flame: "cross of fire", eruption: "vent eruption", vent: "vent fire" };
function causeOf(hit, realm) {
	if (!hit || !hit.src) return "Fell in the rift";
	return `Slain by ${attackOf(hit, realm)}`;
}
function attackOf(hit, realm) {
	if (!hit?.src) return "Unknown attack";
	const [who, how] = hit.src.split(":");
	return `${(who === "boss" ? BOSS_NAMES[realm] : ENEMY_NAMES[who]) || ENEMY_NAMES[who] || "an enemy"}’s ${ATTACK_NAMES[how] || "attack"}`;
}

/* THE RUN REPORT. A death shows it at once (owner's ask, 2026-11-18): what killed you,
 * how the run went, what was on the character — lost for good, or (a Dream Rift)
 * kept. A clear or a recall shows it only when its line in the log is clicked, and
 * the graveyard keeps every death's. `r` is the run's outcome (see Dungeon's finish). */
function RunReport({ r, equip, ctx, onDone, doneLabel = null, overlay = false }) {
	const dead = r.status === "dead";
	const lost = dead && !r.practice;
	const gear = r.items.filter((it) => it.loc === "equipped");
	const bag = r.items.filter((it) => it.loc === "inventory").sort((a, b) => a.slot_index - b.slot_index);
	const found = r.items.filter((it) => it.fresh);
	const hit = r.lastHit;
	const attacker = hit?.src?.split(":")[0];
	const killer = attacker === "boss" ? BOSS_ART[r.realm] : attacker;
	const highlights = lost ? r.items : found;
	const standout = bestFind(highlights);
	const btn = useRef(null);
	useEffect(() => { btn.current?.focus(); }, []);
	const kicker = dead ? (r.practice ? "Dream Rift failed" : "Fallen")
		: r.status === "completed" ? (r.practice ? "Dream Rift complete" : "Cleared") : "Recalled";
	return (
		<section className={"hr-death fg-panel" + (dead ? "" : " hr-report-won") + (overlay ? " hr-report-overlay" : "")}
			role="dialog" aria-labelledby="hr-death-title">
			<div className="hr-report-hero">
				<Portrait art={"player." + r.classId} />
				<div><p className="hr-death-kicker">{kicker}</p>
					<h1 id="hr-death-title" className="hr-death-title">{className(r.classId)} · Level {r.level}</h1></div>
			</div>
			{dead && <div className="hr-report-feature">
				{killer && <Portrait art={"enemy." + killer} />}
				<p className="hr-death-cause">{causeOf(hit, r.realm)}{hit && hit.dmg > 0 && <small> · Final hit {Math.round(hit.dmg * 10) / 10}</small>}</p>
			</div>}
			{dead && r.hits?.length > 0 && <section className="hr-hit-recap" aria-label="Last hits">
				<h2 className="fg-label">Last hits</h2>
				<ol>{r.hits.map((h, i) => {
					const last = i === r.hits.length - 1;
					return <li key={i} className={last ? "final" : ""}>
						<span className="hr-hit-when">{last ? "Final hit" : `${Math.max(0, (r.hits.at(-1).tick - h.tick) / TPS).toFixed(1)}s before`}</span>
						<span>{attackOf(h, r.realm)}</span><strong>−{num(h.dmg)} HP</strong>
					</li>;
				})}</ol>
			</section>}
			{standout && !r.practice && <div className="hr-report-feature hr-report-item">
				<ItemIcon item={standout} />
				<div><small>{lost ? "Most notable item lost" : "Best find brought back"}</small><br /><strong>{nameOf(standout)}</strong></div>
			</div>}
			<dl className="hr-death-facts">
				<div><dt>Rift</dt><dd>{r.practice ? "Dream: " : ""}{r.dungeonName}{r.depth > 1 ? `, level ${r.depth}` : ""}</dd></div>
				<div><dt>Modifiers</dt><dd>{r.mods?.length ? r.mods.map((m) => m[0].toUpperCase() + m.slice(1)).join(", ") : "None"}</dd></div>
				{r.ticks != null && <div><dt>Time in the rift</dt><dd>{formatRiftTime(r.ticks)}</dd></div>}
				{!dead && r.timeTicks != null && <div><dt>Boss time</dt><dd>{formatRiftTime(r.timeTicks)}</dd></div>}
				{r.kills != null && <div><dt>Enemies slain</dt><dd>{r.kills}</dd></div>}
				{r.taken != null && <div><dt>Damage taken</dt><dd>{Math.round(r.taken)}</dd></div>}
				{r.diedAt && <div><dt>Fell</dt><dd>{new Date(r.diedAt * 1000).toLocaleDateString()}</dd></div>}
			</dl>
			<div className="hr-death-gear">
				<div>
					<h2 className="fg-label">{lost ? "Equipment lost" : "Equipment"}</h2>
					<div className="hr-equip">{equip.map((s) => <Slot key={s} label={SLOT_NAMES[s]}
						item={gear.find((it) => it.equip_slot === s) || null} locked ctx={ctx} />)}</div>
				</div>
				<div>
					<h2 className="fg-label">{lost ? "Bag lost" : "Bag"}</h2>
					{bag.length ? <div className="hr-death-bag">{bag.map((it) => <Slot key={it.item_id} item={it} locked ctx={ctx} />)}</div>
						: <p className="hr-hint">The bag was empty.</p>}
				</div>
			</div>
			{found.length > 0 && <p className="hr-hint">{dead ? "Found this run" : "Brought back"}: {found.map(nameOf).join(", ")}.</p>}
			{!dead && !found.length && !r.practice && <p className="hr-hint">Nothing new was brought back.</p>}
			{dead && <p className="hr-hint">{r.practice ? "Nothing changed: a Dream Rift never costs your character anything."
				: "Everything it carried is gone. The vault is untouched."}</p>}
			<div className="hr-actions">
				<button ref={btn} className="btn btn-gold" onClick={onDone}>{doneLabel || (dead ? (r.practice ? "Back to town" : "Main menu") : "Close")}</button>
			</div>
		</section>
	);
}

/* A fallen character's death screen, from the graveyard's record of it (the store
 * wrote it as the character died). An older death, from before the record, has none. */
function reportOfFallen(c) {
	const d = c.death_summary;
	if (!d) return null;
	return { status: "dead", practice: false, classId: c.class_id, level: c.level, diedAt: c.died_at,
		lastHit: d.src ? { src: d.src, dmg: d.hit || 0 } : null, hits: d.hits || [],
		realm: d.dungeon_id || REALMS.find((r) => r.name === d.dungeon_name)?.id,
		dungeonName: d.dungeon_name, depth: d.depth || 1, mods: d.mods || [],
		ticks: d.ticks ?? null, kills: d.kills ?? null, taken: d.taken ?? null,
		items: (d.items || []).map((it, i) => ({ ...it, item_id: `grave:${c.char_id}:${i}`, fresh: it.origin_run_id === d.run_id })) };
}

/* The graveyard: every fallen character, newest first; each opens its death screen. */
function Graveyard({ fallen, count, onOpen, onClose }) {
	return (
		<Overlay title="Graveyard" onClose={onClose} className="hr-graveyard">
			{fallen.length ? <ol className="hr-grave-list">
				{fallen.map((c) => {
					const d = c.death_summary;
					return <li key={c.char_id}>
						<button className={`hr-grave hr-class-${c.class_id}`} onClick={() => onOpen(c)} disabled={!d}>
							<Portrait art={"player." + c.class_id} className="hr-grave-portrait" />
							<strong>{className(c.class_id)} · Level {c.level}</strong>
							<span className="hr-grave-cause">{d ? `${causeOf(d.src ? { src: d.src } : null, d.dungeon_id)} in ${d.dungeon_name}${d.depth > 1 ? `, level ${d.depth}` : ""}` : "Fell before the graveyard kept records"}</span>
							{c.died_at && <small>{new Date(c.died_at * 1000).toLocaleDateString()}</small>}
						</button></li>;
				})}
			</ol> : <p className="hr-hint">Nobody has fallen yet.</p>}
			{count > fallen.length && <p className="hr-hint">The newest {fallen.length} of {count}.</p>}
		</Overlay>
	);
}

/* SETTINGS (design §19.1), kept on this device: the keys, reduced flashing, the
 * interface's size. A key is rebound by clicking it and pressing the new one; a key
 * already in use moves over (the other action loses it). */
function Settings({ prefs, setPrefs, onClose, onFirstTrip, onReturn }) {
	const [wait, setWait] = useState(null);      // the action waiting for a key
	useEffect(() => {
		if (!wait) return undefined;
		const onKey = (e) => {
			e.preventDefault(); e.stopImmediatePropagation();
			if (e.code === "Escape") { setWait(null); return; }
			if (FIXED_KEY(e.code)) return;            // Escape, the arrows and 1-8 are fixed
			setPrefs((p) => {
				const keys = Object.fromEntries(Object.entries(p.keys).map(([id, ks]) => [id, ks.filter((k) => k !== e.code)]));
				keys[wait] = [e.code];
				return { ...p, keys };
			});
			setWait(null);
		};
		window.addEventListener("keydown", onKey, { capture: true });
		return () => window.removeEventListener("keydown", onKey, { capture: true });
	}, [wait, setPrefs]);
	return (
		<Overlay title="Settings" onClose={onClose} className="hr-settings">
			{onReturn && <div className="hr-settings-return"><button className="btn btn-outline btn-sm" onClick={onReturn}>Return to town</button></div>}
			<h3 className="fg-label">Display</h3>
			<div className="hr-sizes" role="group" aria-label="Art style">
				<span>Art style</span>
				{[["pixel", "Pixel art"], ["greybox", "Greybox"]].map(([v, label]) => <button key={v}
					className={"hr-size" + (prefs.artStyle === v ? " on" : "")} aria-pressed={prefs.artStyle === v}
					onClick={() => setPrefs((p) => ({ ...p, artStyle: v }))}>{label}</button>)}
			</div>
			<label className="hr-check"><input type="checkbox" checked={prefs.calm}
				onChange={(e) => setPrefs((p) => ({ ...p, calm: e.target.checked }))} />
				<span>Reduced effects · softer flashes and dimmer friendly effects</span></label>
			<label className="hr-check"><input type="checkbox" checked={prefs.wide}
				onChange={(e) => setPrefs((p) => ({ ...p, wide: e.target.checked }))} />
				<span>Wide rift view · see more around your character</span></label>
			<div className="hr-sizes" role="group" aria-label="Interface size">
				<span>Interface size</span>
				{UI_SIZES.map(([v, label]) => <button key={v} className={"hr-size" + (prefs.ui === v ? " on" : "")} aria-pressed={prefs.ui === v}
					onClick={() => setPrefs((p) => ({ ...p, ui: v }))}>{label}</button>)}
			</div>
			<label className="hr-check"><input type="checkbox" checked={!prefs.muted}
				onChange={(e) => {
					if (e.target.checked) { muteRiftSound(false); primeRiftSound(); }
					setPrefs((p) => ({ ...p, muted: !e.target.checked }));
				}} /> Game audio</label>
			<div className="hr-mixer">
				{[["music", "Music"], ["effects", "Effects"], ["ambience", "Ambience"]].map(([id, title]) =>
					<label key={id}>{title}<input type="range" min="0" max="100" value={prefs[id]} disabled={prefs.muted}
						onChange={(e) => { const value = Number(e.target.value); setPrefs((p) => ({ ...p, [id]: value })); }} />
						<output>{prefs[id]}%</output></label>)}
				<button type="button" className="btn btn-ghost btn-sm" onClick={previewTheme}
					disabled={prefs.muted || !prefs.music}>Preview town melody</button>
			</div>
			<h3 className="fg-label">Keys</h3>
			<p className="hr-hint">Click a key, then press the new one. Escape, the arrow keys and 1 – 8 stay as they are.</p>
			<dl className="hr-binds">
				{ACTIONS.map(([id, what]) => <div key={id}>
					<dt>{what}</dt>
					<dd><button className={"hr-bind" + (wait === id ? " waiting" : "") + (!prefs.keys[id]?.length ? " unbound" : "")}
						onClick={() => setWait((w) => (w === id ? null : id))}>
						{wait === id ? "Press a key…" : (prefs.keys[id] || []).map(keyLabel).join(" · ") || "Not set"}</button></dd>
				</div>)}
			</dl>
			<div className="hr-actions">
				<button className="btn btn-ghost" onClick={() => setPrefs((p) => ({ ...p, keys: { ...DEFAULT_KEYS } }))}>Reset keys</button>
				<button className="btn btn-ghost" onClick={onFirstTrip}>Restart first-trip guide</button>
				<button className="btn btn-gold" onClick={onClose}>Done</button>
			</div>
		</Overlay>
	);
}

function GameMenu({ inRun, mods = [], onResume, onRecall, onMainMenu, onSettings, onRules }) {
	if (inRun) return (
		<Overlay title="Menu" onClose={onResume} className="hr-game-menu hr-run-menu">
			<p className="hr-combat-live"><i aria-hidden="true" /> Combat continues</p>
			<div className="hr-run-actions">
				<button className="btn btn-gold" onClick={onResume}><span>Resume</span><kbd aria-hidden="true">Esc</kbd></button>
				<button className="btn btn-outline" onClick={onRecall}><span>Recall to town</span><kbd aria-hidden="true">{keysOf("recall")}</kbd></button>
			</div>
			<div className="hr-run-menu-links">
				<button className="btn btn-ghost" onClick={onSettings}>Settings</button>
				<button className="btn btn-ghost" aria-label="Recall & exit to main menu" onClick={onMainMenu}>Recall &amp; exit</button>
			</div>
			{mods.length > 0 && <details>
				<summary>This rift’s modifiers</summary>
				<dl className="hr-keylist hr-run-mods">
					{mods.map((m) => <div key={m.id}><dt>{m.name}</dt><dd>{m.text}</dd></div>)}
				</dl>
			</details>}
		</Overlay>
	);
	return (
		<Overlay title="Menu" onClose={onResume} className="hr-game-menu">
			<div className="hr-game-menu-acts">
				<button className="btn btn-gold" onClick={onResume}>Resume</button>
				<button className="btn btn-outline" onClick={onMainMenu}>Main menu</button>
				<button className="btn btn-ghost" onClick={onSettings}>Settings</button>
				<button className="btn btn-ghost" onClick={onRules}>How to play</button>
			</div>
			<h3 className="fg-label">Keys</h3>
			<dl className="hr-keylist">
				{keyRows().map(([k, what]) => <div key={what}><dt><kbd>{k}</kbd></dt><dd>{what}</dd></div>)}
			</dl>
		</Overlay>
	);
}

function Overlay({ title, onClose, className = "", children }) {
	return (
		<section className={"hr-overlay fg-panel fg-lit " + className} role="dialog" aria-label={title}>
			<header className="hr-overlay-hd">
				<h2 className="fg-label">{title}</h2>
				<button className="hr-x" aria-label="Close" onClick={onClose}>×</button>
			</header>
			{children}
		</section>
	);
}

function RiftBrief({ brief, realm, boss, lootButtonRef, onLoot }) {
	if (!brief) return null;
	return <div className={"hr-rift-preview realm-" + realm}>
		<Portrait art={"enemy." + BOSS_ART[realm]} />
		<div className="hr-rift-profile">
			<span className="hr-rift-rating">{brief.difficulty}</span>
			<strong>{boss || BOSS_NAMES[realm]}</strong>
			<p>{brief.danger}</p>
		</div>
		<button ref={lootButtonRef} className="hr-rift-loot-icon" aria-label="Show loot table" aria-haspopup="dialog"
			title="Loot table" onClick={onLoot}><ItemIcon item={{ base_id: brief.sample }} /><span>Loot table</span></button>
	</div>;
}

const lootPct = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
const lootChance = (p) => p == null ? "—" : lootPct.format(p);

function RiftLoot({ dungeon, rarity, rush, classId, gear, keys, onClose }) {
	const odds = dungeon?.loot?.[rarity], quality = odds?.gear_quality;
	const uniques = dungeon?.loot_uniques?.[classId] || [];
	const enemyQuality = rush ? {} : quality?.enemy || {};
	const results = [...new Set([...Object.keys(enemyQuality), ...Object.keys(quality?.boss || {})])].sort();
	const bossKeys = Object.entries(keys || {}).filter(([id]) => !rush || id !== "boss_rush_key");
	return <Overlay title="Loot table" onClose={onClose} className="hr-rift-loot-table">
		<div className="hr-rift-loot-body" tabIndex={0} role="region" aria-label="Drop rates and items">
			<p className="hr-loot-context">{dungeon?.name} · {rush ? "Boss Rush" : "Entry depth"}{rarity > 0 && ` · +${lootPct.format(odds?.loot_bonus || 0)} loot`}</p>
			{quality ? <>
				<table className="hr-odds-table">
					<thead><tr><th scope="col">Gear quality per roll</th>{!rush && <th scope="col">Enemy</th>}<th scope="col">Boss</th></tr></thead>
					<tbody>{results.map((result) => <tr key={result}>
						<th scope="row">{result === "unique" ? "Unique" : result.toUpperCase()}</th>
						{!rush && <td>{lootChance(enemyQuality[result])}</td>}<td>{lootChance(quality.boss[result])}</td>
					</tr>)}</tbody>
				</table>
				{!rush && <p className="hr-hint">Gear drops from {lootChance(odds.enemy_drop)} of regular enemy kills.
					{dungeon.id === "fracture" && ` Splinters drop gear ${lootChance(odds.splinter_drop)} of the time.`}</p>}
				<section className="hr-rift-loot-section" aria-label="Boss drops per kill">
					<h3>Boss drops per kill</h3>
					<dl className="hr-boss-drops">
						{Object.entries(odds.boss_counts).map(([count, p]) => <div key={count}>
							<dt>{count} {count === "1" ? "gear drop" : "gear drops"}</dt><dd>{lootChance(p)}</dd>
						</div>)}
						<div><dt>At least one unique</dt><dd>{lootChance(odds.boss_unique)}</dd></div>
						{bossKeys.map(([id, p]) => <div key={id}><dt>{NAMES[id]}</dt><dd>{lootChance(p)}</dd></div>)}
					</dl>
				</section>
				{uniques.length > 0 && <section className="hr-rift-loot-section" aria-label="Class uniques">
					<h3>{className(classId)} uniques</h3>
					<ul className="hr-rift-uniques">{uniques.map((id) => <li key={id}><ItemIcon item={{ base_id: id }} />{NAMES[id]}</li>)}</ul>
				</section>}
				{gear?.[classId]?.length > 0 && <details className="hr-rift-loot-section">
					<summary>{className(classId)} gear</summary>
					<ul className="hr-rift-gear">{gear[classId].map((id) => <li key={id}>{NAMES[id]}</li>)}</ul>
				</details>}
			</> : <p className="hr-hint">Loot rates are unavailable.</p>}
		</div>
		<button className="btn btn-outline btn-sm hr-loot-back" autoFocus onClick={onClose}>Back to portal</button>
	</Overlay>;
}

function TravelStatus({ status }) {
	return <p className={"hr-travel-status" + (status.waiting ? "" : " failed")}
		role={status.waiting ? "status" : "alert"}>{status.text}{!status.waiting && " Use the entry button to retry."}</p>;
}

function ClearRoutes({ run, rule, expanded, onExpand, onClose, onBank, onDescend, busy, error }) {
	const st = run.ctl.st, mods = run.dungeon.mods || [], depth = st.depth;
	const finds = run.ctl.items.filter((it) => it.fresh), best = bestFind(finds);
	const onFloor = st.bags.reduce((count, bag) => count + bag.drops.length, st.floor.length);
	const plus = (count, floor) => `+${Math.round(100 * Math.min(rule.cap, rule.per_mod * count + rule.per_level * (floor - 1)))}%`;
	const canDescend = !!st.deeper && st.offers.length > 0;
	const carry = <div className="hr-clear-haul">
		{best && <ItemIcon item={best} />}
		<div><strong>{run.practice ? "Dream Rift" : `${finds.length} ${finds.length === 1 ? "find" : "finds"} carried`}</strong>
			{best && <p>{nameOf(best)}</p>}
			{onFloor > 0 && <p>{onFloor} on the ground · left behind on departure</p>}
		</div>
	</div>;
	const bank = <button className="btn btn-gold btn-sm" disabled={busy} onClick={onBank}>{run.practice ? "Return to town" : "Bank & return"}</button>;
	const forecast = canDescend && <p className="hr-clear-forecast">Depth {depth + 1} of {rule.max_depth}
		{!run.practice && <> · Loot {plus(mods.length, depth)} → {plus(mods.length + 1, depth + 1)}</>}</p>;
	if (!expanded || !canDescend) {
		return <section className="hr-clear-routes" aria-label="Rift cleared">
			<h2>Rift cleared</h2>
			{carry}
			{forecast}
			<div className="hr-clear-actions">{bank}
				{canDescend && <button className="btn btn-outline btn-sm" disabled={busy} onClick={onExpand}>Go deeper</button>}
			</div>
		</section>;
	}
	return <Overlay title="Choose your next step" onClose={onClose} className="hr-deeper-panel">
		{carry}
		<div className="hr-clear-actions">{bank}<p className="hr-hint">{run.practice ? "End the practice run." : "Keep the items you’re carrying."}</p></div>
		<hr />
		<h3 className="fg-label">Go deeper</h3>
		{forecast}
		<p className="hr-hint">Pick a modifier for the rest of this run. You carry your gear into the next fight.</p>
		<div className="hr-mods hr-mods-3" role="group" aria-label="Pick a modifier">
			{st.offers.map((id) => <button key={id} className="hr-mod" disabled={busy} onClick={() => onDescend(id)}>
				<strong>{run.modInfo[id]?.name || id}</strong><span>{run.modInfo[id]?.text}</span>
			</button>)}
		</div>
		{busy && <p className="hr-hint" role="status">Descending…</p>}
		{error && <p className="hr-travel-status failed" role="alert">{error}</p>}
	</Overlay>;
}

function RiftRules({ onClose, onFirstTrip }) {
	return <RulesModal title="How to play Halcyon Rift" onClose={onClose}>
		<RulesSection title="Goal of the Game"><p>Explore rifts, grow your character, and defeat each realm’s guardian. Bring better gear back alive and bank spares in the shared vault.</p></RulesSection>
		<RulesSection title="Setup"><p>Choose a class and enter town. Use a keyboard and mouse. Shoot the practice targets before taking the Shallows portal.</p></RulesSection>
		<RulesSection title="Combat"><RulesDefs items={[
			{ t: "Move and fire", d: keyRows()[0].join(" · ") + ". Aim with the mouse and hold the left button to shoot." },
			{ t: "Ability", d: `${keysOf("ability")} or right-click. Your equipped ability spends MP. The Diviner aims Starfall with the mouse.` },
			{ t: "Read the attacks", d: "Dodge round pellets and pointed heavy shots. A growing glow warns of a fire impact. Step out of the orange pools of burning ground." },
			{ t: "Recover", d: `After a hit, the pale HP segment marks how far you can regenerate. Use ${keysOf("potion")} for the refillable healing potion. Healing drops also let you recover more HP.` },
		]} /></RulesSection>
		<RulesSection title="Loot and gear"><p>Use {keysOf("interact")} beside a loot bag, or {keysOf("takeAll")} to collect everything that fits. Hover a piece of gear to compare it with what you wear. Double-click or press 1–8 to equip from the corresponding bag slot.</p></RulesSection>
		<RulesSection title="End of a trip"><p>Use {keysOf("recall")} to leave with what you’re carrying, even during combat. A defeated guardian opens a way out and a route deeper. If you die in a real rift, that character and the items they carried are lost. Vault items stay available to your other characters.</p></RulesSection>
		<RulesSection title="At the forge"><p>Reroll enchantments for shards. Keeping a line doubles the cost, and special lines stay fixed. Fuse two copies of the same item to make one with fresh lines.</p>
			<button className="btn btn-outline btn-sm" onClick={onFirstTrip}>Restart first-trip guide</button></RulesSection>
	</RulesModal>;
}

function FirstTrip({ trip, run, returning, hasSpare, onHide }) {
	if (trip.hidden || TRIP_STEPS.every((step) => trip[step])) return null;
	if (run?.practice) return null;
	const moveKeys = ["up", "left", "down", "right"].map(keysOf).join(" ");
	const firstRing = run?.ctl.items.find((it) => it.fresh && it.base_id === "band_of_vigor" && it.loc === "inventory");
	const roomForRing = run && run.ctl.equipped().filter((it) => it.equip_slot?.startsWith("ring")).length < 2;
	const teacher = run?.dungeon.teacher;
	const readyFind = teacher && run.ctl.st?.bags.some((bag) => bag.enemy === teacher);
	const dodge = ["dodge", "Dodge a volley", teacher
		? `Enter the Breakwater. When the Radial flashes, use ${moveKeys} to slip between its shots.`
		: `Move sideways with ${moveKeys} when an enemy winds up a shot.`];
	const upgrade = ["upgrade", "Pick up an upgrade", `Walk to the bag and press ${keysOf("interact")}. Compare the find with what you wear.`];
	const lessons = run ? [
		...(firstRing && roomForRing ? [["equip", "Equip your first ring", firstRing.slot_index < 8
			? `Press ${firstRing.slot_index + 1} to equip the Band of Vigor.` : "Double-click the Band of Vigor in your bag."]] : []),
		...(readyFind ? [upgrade, dodge] : [dodge, upgrade]),
		["return", "Bring your gear back", `Use ${keysOf("recall")} to recall when you’re ready.`],
	] : [
		["practice", "Hit a practice target", `Walk to the marked spot with ${moveKeys}, aim at the straw target and hold left-click.`],
		["enter", "Take the Shallows portal", `Walk to the blue portal and press ${keysOf("interact")} to read the briefing.`],
		["return", "Make it back to town", `Use ${keysOf("recall")} inside the Shallows. Grab a spare item on the way.`],
		...(!hasSpare && trip.return ? [["forge", "Try the forge", `Press ${keysOf("interact")} at the forge and select a piece of gear.`]] : []),
		hasSpare
			? ["vault", "Bank a spare", `Press ${keysOf("interact")} at the vault, then Shift-click a spare item in your bag.`]
			: ["vault", "Bring back a spare", "Take another Shallows trip and keep a find in your bag for the vault."],
		["forge", "Inspect an item at the forge", `Press ${keysOf("interact")} at the forge and select an item to see what you can change.`],
		[!trip.dodge ? "dodge" : "upgrade", "Take another trip", "Try a different approach in the Shallows and bring another find back."],
	];
	const lesson = lessons.find(([id]) => !trip[id]);
	if (!lesson || (!run && returning?.saving)) return null;
	const [, title, hint] = lesson, count = TRIP_STEPS.filter((id) => trip[id]).length;
	return <aside className="hr-first-trip" aria-label="First-trip guide">
		<div className="hr-trip-label"><span>First trip</span><span>{count}/{TRIP_STEPS.length}</span>
			<button type="button" aria-label="Hide first-trip guide" onClick={onHide}>×</button></div>
		<strong>{title}</strong><p>{hint}</p>
	</aside>;
}

function bestFind(items) {
	return items.reduce((best, it) => {
		const score = (x) => Number(x.kind === "unique") * 1000 + (x.tier || 0) * 10 + (x.slot_count || 0);
		return !best || score(it) > score(best) ? it : best;
	}, null);
}

function ReturnReceipt({ data, onClose, onOpen, onRetry }) {
	const { outcome, saving, unlock, finds = [], summary, warning } = data;
	const best = bestFind(finds || []);
	return <section className="hr-return-receipt" aria-label="Trip receipt">
		{best && <ItemIcon item={best} />}
		<div>
			<strong>{saving ? "Saving your return…" : unlock ? `${unlock} unlocked`
				: warning && !summary ? "Return needs review" : outcome.status === "completed" ? "Back from a clear" : "Back in town"}</strong>
			<p>{best ? `${finds.length} brought back · ${nameOf(best)}` : outcome.dungeonName}</p>
			{warning && <p role="status">{warning}</p>}
		</div>
		<div className="hr-receipt-actions">
			{saving ? <button type="button" onClick={onRetry}>Retry save</button>
				: summary && <button type="button" onClick={onOpen}>Summary</button>}
			{!saving && <button type="button" aria-label="Dismiss trip receipt" onClick={onClose}>×</button>}
		</div>
	</section>;
}

const ABILITY_NAMES = { volley: "Volley", slow: "Stillness", shield: "Shield", starfall: "Starfall", counter: "Counter" };

function AbilityReadout({ item, read }) {
	const [state, setState] = useState(null);
	const live = useRef(read);
	live.current = read;
	useEffect(() => {
		const update = () => {
			const st = live.current();
			if (!st?.stats) return;
			const { abilityCost, abilityKind } = st.stats;
			const cd = st.p.abilityCd || 0, missing = Math.ceil(abilityCost - st.p.mp);
			const text = cd > 0 ? (Math.ceil(cd * 10 / TPS) / 10).toFixed(1) + "s"
				: missing > 0 ? "Need " + missing + " MP" : "Ready";
			const kind = ABILITY_NAMES[abilityKind], fill = cd ? cd / ABILITY.counter.cooldown : 0;
			setState((last) => last?.text === text && last?.kind === kind && last?.cost === abilityCost
				? last : { text, kind, cost: abilityCost, fill });
		};
		update();
		const timer = setInterval(update, 85);
		return () => clearInterval(timer);
	}, []);
	if (!item || !state?.kind) return null;
	return <div className="hr-ability" data-ready={state.text === "Ready"}>
		<span style={{ "--wait": state.fill + "turn" }}><ItemIcon item={item} /></span>
		<div><strong>{state.kind} · </strong>{state.cost} MP</div>
		<kbd>{keyLabel(livePrefs.current.keys.ability?.[0]) || "RMB"}</kbd>
		<b>{state.text}</b>
	</div>;
}

function LootSummary({ run, item }) {
	const { ctl, bases } = run, st = ctl.st;
	const base = bases[item.base_id];
	if (!st || !base) return null;
	const gear = ctl.equipped(), family = base.slot;
	const worn = gear.filter((it) => bases[it.base_id]?.slot === family);
	const open = worn.length < (family === "ring" ? 2 : 1);
	const replace = open ? null : worn[0];
	const preview = [...gear.filter((it) => it !== replace), item];
	const caption = family === "key" ? "Portal key" : !classOk(base.cls, st.classId) ? "For another class"
		: open ? "Empty " + family + " slot" : "Replace " + nameOf(replace);
	const delta = family !== "key" && classOk(base.cls, st.classId)
		? gearDelta(statsFor(gear, st.hero.level, st.classId), statsFor(preview, st.hero.level, st.classId), family) : [];
	return <div className="hr-find">
		<strong>{nameOf(item)}</strong>
		<span>{caption}</span>
		{delta.slice(0, 2).map(({ label, diff, better }) => <b key={label} className={better ? "up" : "down"}>
			{diff > 0 ? "+" : ""}{num(diff)} {label}</b>)}
	</div>;
}

/* The character's numbers, all flat: what the sim will use with this gear on. */
function Stats({ gear, level, classId = "ranger" }) {
	const s = statsFor(gear, level, classId);
	// Damage and fire rate are the WEAPON's (its tooltip), not the character's.
	const cells = [["ATT", s.att, "Attack: each point adds to your weapon's damage"], ["DEX", s.dex, "Dexterity: each point adds to how fast you shoot"],
		["DEF", s.def, "Defense: taken off every hit"], ["AP", s.ap, "Ability power: each point makes your ability stronger"]];
	return (
		<dl className="hr-stats" aria-label="Stats">
			{cells.map(([k, v, t]) => <div key={k} title={t}><dt>{k}</dt><dd>{v}</dd></div>)}
		</dl>
	);
}

/* HP and MP from the live fight or the town. HP has three parts: what you have (red),
 * what regeneration can still bring back up to the recovery limit (light gray), and
 * what it cannot until a heal raises the limit (dark gray). */
function vitalsOf(st) {
	if (!st || !st.stats) return null;
	const s = st.stats, p = st.p, town = p.hp === undefined, regen = roomRegenMultiplier(st);
	return { hp: town ? s.maxHp : p.hp, limit: town ? s.maxHp : recoveryLimit(st), maxHp: s.maxHp, mp: p.mp, maxMp: s.maxMp,
		hpRegen: s.hpRegen * regen, mpRegen: s.mpRegen * regen };
}

/* The bars repaint themselves each frame from `read()` and touch the DOM only when a
 * number changes, so a fight at 60 Hz never re-renders the page. */
function Vitals({ read }) {
	const ref = useRef(null);
	const readRef = useRef(read);
	readRef.current = read;
	useEffect(() => {
		let raf = 0, last = "";
		const el = ref.current;
		const [hpFill, hpRec, hpText, mpFill, mpText, hpReg, mpReg] = ["hp-fill", "hp-rec", "hp-text", "mp-fill", "mp-text", "hp-reg", "mp-reg"]
			.map((k) => el.querySelector(`[data-k="${k}"]`));
		const frame = () => {
			const v = readRef.current();
			if (v) {
				const hp = Math.ceil(v.hp), lim = Math.ceil(v.limit), mp = Math.floor(v.mp);
				const key = `${hp}|${lim}|${v.maxHp}|${mp}|${v.maxMp}|${v.hpRegen}|${v.mpRegen}`;
				if (key !== last) {
					last = key;
					hpFill.style.width = `${(100 * Math.min(v.hp, v.maxHp)) / v.maxHp}%`;
					hpRec.style.width = `${(100 * Math.min(v.limit, v.maxHp)) / v.maxHp}%`;
					hpText.textContent = `${hp} / ${v.maxHp}`;
					mpFill.style.width = `${(100 * Math.min(v.mp, v.maxMp)) / v.maxMp}%`;
					mpText.textContent = `${mp} / ${v.maxMp}`;
					hpReg.textContent = `+${num(v.hpRegen)}/s`;
					mpReg.textContent = `+${num(v.mpRegen)}/s`;
					el.dataset.hp = hp; el.dataset.limit = lim; el.dataset.maxHp = v.maxHp;
				}
			}
			raf = requestAnimationFrame(frame);
		};
		frame();
		return () => cancelAnimationFrame(raf);
	}, []);
	return (
		<div className="hr-vitals" ref={ref}>
			<div className="hr-bar hr-bar-hp" title="Health, and what it regenerates a second. Light gray: regeneration brings it back. Dark gray: only a heal does.">
				<i className="hr-bar-rec" data-k="hp-rec" /><i className="hr-bar-fill" data-k="hp-fill" />
				<span className="hr-bar-name">HP <span className="hr-bar-reg" data-k="hp-reg" /></span><span className="hr-bar-num" data-k="hp-text" />
			</div>
			<div className="hr-bar hr-bar-mp" title="Mana, and what it regenerates a second">
				<i className="hr-bar-fill" data-k="mp-fill" />
				<span className="hr-bar-name">MP <span className="hr-bar-reg" data-k="mp-reg" /></span><span className="hr-bar-num" data-k="mp-text" />
			</div>
		</div>
	);
}

/* During a run the level and XP move as kills land (the boss's carries the clear), read
 * off the sim each frame like the vitals — so nothing is left to arrive on the way back. */
function LiveHero({ levels, read }) {
	const ref = useRef(null);
	const readRef = useRef(read);
	readRef.current = read;
	useEffect(() => {
		let raf = 0, last = "";
		const el = ref.current, lv = el.querySelector(".fg-label-soft"), bar = el.querySelector(".hr-xp"), fill = bar.firstChild;
		const frame = () => {
			const h = readRef.current();
			if (h && `${h.level}|${h.xp}` !== last) {
				last = `${h.level}|${h.xp}`;
				const { into, span } = xpProgress(levels, h.xp);
				lv.textContent = `Level ${h.level}`;
				fill.style.width = `${span ? (100 * into) / span : 100}%`;
				bar.setAttribute("aria-valuenow", span ? into : 1);
				bar.setAttribute("aria-valuemax", span || 1);
				bar.title = span ? `${into} / ${span} XP` : "Top level";
			}
			raf = requestAnimationFrame(frame);
		};
		frame();
		return () => cancelAnimationFrame(raf);
	}, [levels]);
	return (
		<span className="hr-live-hero" ref={ref}>
			<span className="fg-label-soft" />
			<span className="hr-xp" role="meter" aria-label="Experience" aria-valuemin={0}><i /></span>
		</span>
	);
}

/* How far into its level a character is. The server's table decides the level. */
function XpBar({ levels, xp }) {
	if (!levels) return null;
	const { into, span } = xpProgress(levels, xp);
	const label = span ? `${into} / ${span} XP` : "Top level";
	return (
		<span className="hr-xp" role="meter" aria-label="Experience" aria-valuemin={0}
			aria-valuemax={span || 1} aria-valuenow={span ? into : 1} aria-valuetext={label} title={label}>
			<i style={{ width: `${span ? (100 * into) / span : 100}%` }} />
		</span>
	);
}

/* The loot rule the panels say (the server's; an older server sends none, so the
 * same numbers stand in). */
function lootRule(view) {
	return { per_mod: 0.10, per_level: 0.075, cap: 1, xp_per_mod: 0.10, start_mods: 3, max_depth: 5, ...(view.loot_rule || {}) };
}
/* Why this character cannot enter a rift yet (a rift opened by clearing another), or null. */
function riftShut(view, d, char) {
	if (!d?.requires || (char?.cleared || []).includes(d.requires)) return null;
	const need = (view.dungeons || []).find((x) => x.id === d.requires);
	return `Fell ${need?.boss_name || "the boss"} in ${need?.name || "the first rift"} with this character to open ${d.name}.`;
}

/* How a run ended, as one notification (text, tone) — or null. A CLEAR says nothing
 * on the way back (owner's ask, 2026-11-18): the run already said "cleared" when
 * the boss fell, with the time. */
function outcomeNotice(r) {
	if (r.status === "completed") return null;
	const time = r.timeTicks != null ? ` Time ${formatRiftTime(r.timeTicks)}.` : "";
	if (r.practice) return [{ completed: "Dream Rift complete.", recalled: "Dream Rift left.", dead: "Dream Rift failed." }[r.status]
		+ time + " Nothing changed; your character is safe.", r.status === "dead" ? "bad" : "info"];
	if (r.status === "dead") return [`Your ${className(r.classId)} has fallen. Everything it carried is gone; the vault is untouched.`, "bad"];
	return ["Recalled to town.", "info"];   // nothing about what came back (owner's ask)
}

/* The notifications: the newest few in the top left, each fading after a few
 * seconds; the button opens every one of them again. */
const NOTICE_MS = 6000;
function Notices({ list, onReport }) {
	const [open, setOpen] = useState(false);
	const [now, setNow] = useState(() => Date.now());
	const live = list.filter((n) => now - n.at < NOTICE_MS);
	useEffect(() => {
		if (!live.length) return undefined;
		const id = setInterval(() => setNow(Date.now()), 500);
		return () => clearInterval(id);
	}, [live.length, list]);
	if (!list.length) return null;
	return (
		<div className={"hr-notices" + (open ? " open" : "")}>
			<button className="hr-notices-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}
				title={open ? "Hide messages" : "Show every message"}>{open ? "Hide" : `Log ${list.length}`}</button>
			{open
				? <ol className="hr-notice-log fg-panel" aria-label="Messages">
					{[...list].reverse().map((n) => <li key={n.id} className={"hr-notice tone-" + n.tone + (n.report ? " has-report" : "")}>
						{n.report && onReport ? <button className="hr-notice-open" onClick={() => onReport(n.report)}
							title="Open this run's summary">{n.text}<span className="hr-notice-more">Summary ›</span></button> : n.text}</li>)}</ol>
				: <div className="hr-notice-live" role="status" aria-live="polite">
					{live.slice(-5).map((n) => <div key={n.id} className={"hr-notice tone-" + n.tone}
						style={{ animationDelay: `${Math.min(0, n.at - Date.now())}ms` }}>{n.item && <ItemIcon item={n.item} />}{n.text}</div>)}</div>}
		</div>
	);
}


/* A canvas's backing size and the tile size: about 16 x 12 tiles of view. */
function fitCanvas(cv) {
	const dpr = window.devicePixelRatio || 1, r = cv.getBoundingClientRect();
	const width = Math.max(1, Math.round(r.width * dpr)), height = Math.max(1, Math.round(r.height * dpr));
	if (cv.width !== width) cv.width = width;
	if (cv.height !== height) cv.height = height;
	// Use the same base scale for the courtyard and a rift.
	return Math.max(12, Math.min(height / (TOWN_SIZE.h + 0.4), width / (TOWN_SIZE.w + 0.4)));
}

// ── the town ────────────────────────────────────────────────────────────────
/* The plaza, walked at the same fixed 60 Hz step as the fight and drawn between
 * ticks the same way. `st` lives in the page, so the town keeps where you stood. */
function Town({ st, notes, ready, onUse, onNear, onLift, onPractice, practiceGuide, gear, level, classId, realmLocks, floor = [], floorAt }) {
	const canvasRef = useRef(null);
	const cb = useRef(null);
	cb.current = { ready, onUse, onNear, onLift, onPractice, practiceGuide, realmLocks };
	// The town's ground as the plaza draws it: each item where it was put down (one
	// whose spot this page never saw lies by the spawn).
	st.floor = floor.map((it) => ({ key: it.item_id, ...(floorAt.get(it.item_id) || { x: SPAWN.x + 0.8, y: SPAWN.y + 0.6 }),
		color: it.kind === "unique" ? UNIQUE_COLOR : it.kind === "key" ? "#f0d27a" : TIER_COLORS[it.tier] || TIER_COLORS[1], name: nameOf(it) }));
	const gearKey = JSON.stringify([gear.map((g) => [g.base_id, g.tier, g.enchants]), level]);
	useEffect(() => { setTownGear(st, gear, level, classId); }, [gearKey, classId]); // eslint-disable-line react-hooks/exhaustive-deps

	useEffect(() => {
		const cv = canvasRef.current;
		const g = cv.getContext("2d");
		const keys = new Set();
		const mouse = { x: 0, y: 0, down: false, over: false };
		const motion = createSceneMotion(st), reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
		let px = 32, dpr = 1, raf = 0, prev = null, lastNear, lastShot, ability = false, cam = { ox: 0, oy: 0 };
		let lastHit = Math.max(0, ...st.posts.map((post) => post.hits.at(-1)?.t || 0));
		// The whole plaza is always in view: where everything is should never be a search.
		const fit = () => {
			const scale = fitCanvas(cv);
			// Leave space above the north wall for the lantern towers.
			px = Math.min(scale, cv.height / (TOWN_SIZE.h + 2.8));
			dpr = cv.width / Math.max(1, cv.getBoundingClientRect().width);
			cam = camera(st, cv.width, cv.height, px);          // aim is right before the first frame
		};
		const ro = new ResizeObserver(fit);
		ro.observe(cv);
		fit();

		const tick = () => {
			prev = [st.p.x, st.p.y];
			let mx = 0, my = 0;
			for (const k of keys) { const d = dirOf(k); if (d) { mx += d[0]; my += d[1]; } }
			stepTown(st, { mx: Math.sign(mx), my: Math.sign(my), ax: (mouse.x - cam.ox) / px - st.p.x,
				ay: (mouse.y - cam.oy) / px - st.p.y, fire: mouse.down || livePrefs.current.auto, ability });
			motion.advance();
			if (st.p.shotPose?.tick !== lastShot) { lastShot = st.p.shotPose?.tick; playRiftSound("shot"); }
			const hit = Math.max(0, ...st.posts.map((post) => post.hits.at(-1)?.t || 0));
			if (hit && hit !== lastHit) { lastHit = hit; playRiftSound("hit"); cb.current.onPractice(); }
			ability = false;
			if (st.near !== lastNear) { lastNear = st.near; cb.current.onNear(st.near); }
		};
		let acc = 0, last = performance.now();
		const frame = (now) => {
			acc += Math.min(250, now - last);
			last = now;
			while (acc >= STEP_MS) { acc -= STEP_MS; tick(); }
			const a = acc / STEP_MS;
			const atPos = (o) => (o === st.p && prev ? { x: prev[0] + (o.x - prev[0]) * a, y: prev[1] + (o.y - prev[1]) * a } : o);
			const list = notes.current;
			while (list.length && list[0].until < st.tick) list.shift();
			const station = STATIONS.find((s) => s.id === st.near);
			const pp = atPos(st.p);
			cam = camera(st, cv.width, cv.height, px, pp);
			drawTown(g, st, { width: cv.width, height: cv.height, px, dpr, at: atPos, notes: list, dps: (q) => postDps(st, q),
				practiceGuide: cb.current.practiceGuide,
				auto: livePrefs.current.auto, aiming: mouse.down || livePrefs.current.auto, motion, frameTick: st.tick + a,
				calm: livePrefs.current.calm || reduced.matches,
				aim: mouse.over ? { x: (mouse.x - cam.ox) / px - pp.x, y: (mouse.y - cam.oy) / px - pp.y } : null,
				realmLocks: cb.current.realmLocks,
				prompt: st.nearFloor ? keysOf("interact") + " · Pick up " + (st.floor.find((f) => f.key === st.nearFloor)?.name || "item")
					: cb.current.realmLocks[station?.realm] || promptFor(station, cb.current.ready, keysOf("interact"))
						|| (st.posts.some((post) => Math.hypot(post.x - st.p.x, post.y - st.p.y) < 2.1)
							? "Mouse · Fire     " + keysOf("ability") + " · Ability" : null) });
			raf = requestAnimationFrame(frame);
		};
		raf = requestAnimationFrame(frame);
		// DEV ONLY (stripped from a production build), like the dungeon's hook.
		if (import.meta.env.DEV) window.__halcyonTown = { st, advance: (n) => { for (let i = 0; i < n; i++) tick(); return st.near; } };

		const onKeyDown = (e) => {
			if (e.defaultPrevented || editing(e) || systemChord(e) || activating(e)) return;
			if (dirOf(e.code)) { keys.add(e.code); e.preventDefault(); return; }
			if (e.repeat) return;
			const act = actionOf(e.code);
			if (act === "interact") {
				if (st.nearFloor) { cb.current.onLift(st.nearFloor); return; }   // what lies here comes first
				const s = STATIONS.find((x) => x.id === st.near);
				if (s) cb.current.onUse(s);
			} else if (act === "auto") toggleAuto();
			else if (act === "ability") { ability = true; e.preventDefault(); }
		};
		const onKeyUp = (e) => keys.delete(e.code);
		const onBlur = () => { keys.clear(); mouse.down = false; };
		const toCanvas = (e) => {
			const r = cv.getBoundingClientRect(), dpr = cv.width / Math.max(1, r.width);
			mouse.x = (e.clientX - r.left) * dpr; mouse.y = (e.clientY - r.top) * dpr;
			mouse.over = true;
		};
		const onMove = (e) => toCanvas(e);
		const onLeave = () => { mouse.over = false; };
		const onDown = (e) => { toCanvas(e); if (e.button === 0) mouse.down = true; if (e.button === 2) ability = true; };
		const onUp = (e) => { if (e.button === 0) mouse.down = false; };
		const noMenu = (e) => e.preventDefault();
		window.addEventListener("keydown", onKeyDown);
		window.addEventListener("keyup", onKeyUp);
		window.addEventListener("blur", onBlur);
		window.addEventListener("mouseup", onUp);
		cv.addEventListener("mousemove", onMove);
		cv.addEventListener("mouseleave", onLeave);
		cv.addEventListener("mousedown", onDown);
		cv.addEventListener("contextmenu", noMenu);
		return () => {
			cancelAnimationFrame(raf);
			ro.disconnect();
			window.removeEventListener("keydown", onKeyDown);
			window.removeEventListener("keyup", onKeyUp);
			window.removeEventListener("blur", onBlur);
			window.removeEventListener("mouseup", onUp);
			cv.removeEventListener("mousemove", onMove);
			cv.removeEventListener("mouseleave", onLeave);
			cv.removeEventListener("mousedown", onDown);
			cv.removeEventListener("contextmenu", noMenu);
		};
	}, [st, notes]);

	return <canvas ref={canvasRef} className="hr-canvas hr-canvas-town"
		aria-label="The town. Walk with WASD, shoot with the mouse; press E at the vault, forge, Dream Rift gate or portal." />;
}

// ── the dungeon ─────────────────────────────────────────────────────────────
function riftStatusOf(st, auto) {
	return {
		potion: Math.ceil(st.p.potionCd / TPS), auto,
		timer: formatRiftTime(st.bossTimeTicks ?? st.elapsedTicks), depth: st.depth,
	};
}

function RiftStatus({ status, prefs }) {
	if (!status) return null;
	const { potion, timer, depth, auto } = status;
	return <section className="hr-rift-status" aria-label="Rift status">
		{auto && <span className="hr-auto-status">Auto-fire</span>}
		<span className="hr-rift-clock">{depth > 1 && `L${depth} · `}{timer}</span>
		<span className={!potion ? "ready" : ""}><kbd>{keyLabel(prefs.keys.potion?.[0])}</kbd> Potion {potion ? `${potion}s` : "ready"}</span>
	</section>;
}

function Dungeon({ run, client, onEnd, notify, tips, onDeeper, prefs, guideDodge, markTrip, menuButton }) {
	const canvasRef = useRef(null);
	const notifyRef = useRef(notify);
	notifyRef.current = notify;
	const onDeeperRef = useRef(onDeeper);
	onDeeperRef.current = onDeeper;
	const guide = useRef(guideDodge);
	guide.current = guideDodge;
	// What lies within reach (the bags and what the player put down), shown as slots in
	// the stage's bottom right; and the bag under the mouse, named in a tooltip.
	const [loot, setLoot] = useState([]);
	const [hover, setHover] = useState(null);
	const [status, setStatus] = useState(null);
	const lootApi = useRef(null);

	useEffect(() => {
		const cv = canvasRef.current;
		const g = cv.getContext("2d");
		const st = createSim(run.dungeon, run.gear, run.hero);
		const ctl = run.ctl;
		const guardian = st.enemies.find((e) => e.type === "boss");
		let awake = false, phase = 1;
		if (run.carry) Object.assign(st.p, run.carry);   // a level deeper: as you left the last one
		ctl.st = st;                                 // the side panel's HP and MP bars read it live
		const keys = new Set();
		const mouse = { x: 0, y: 0, down: false, cx: 0, cy: 0, over: false };
		const want = [];                             // takes asked for from the loot panel, one a tick
		let lootKey = "", hoverKey = "";
		const edge = { ability: false, interact: false, recall: false, potion: false };
		let px = 32, fit = 32, raf = 0, ended = false, endedAt = 0;
		const motion = createSceneMotion(st), reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
		let statusKey = "", dodge = null, dodged = false;
		// Where each moving thing was before the last tick, so a frame can draw it part
		// of the way to where it is now (the sim steps at 60 Hz; a screen may run at 144).
		let prev = new WeakMap(), alpha = 1;
		let cam = camera(st, 1, 1, px, st.p, true);              // the camera of the last drawn frame
		// The rift camera keeps the hero centered. Derive firing and display aim
		// from that center, independent of which tick last updated the camera.
		const aimFromCenter = () => ({ x: (mouse.x - cv.width / 2) / px, y: (mouse.y - cv.height / 2) / px });
		// DEV ONLY (stripped from a production build): the live sim, and a seam for a
		// scripted driver, so a whole run can be played through the real page.
		if (import.meta.env.DEV) window.__halcyon = { st, drive: null };

		const note = (text, tone = "info") => notifyRef.current(text, tone);
		const specOf = (dropId) => { const d = run.dungeon.drops[dropId]; return { ...d, kind: run.bases[d.base_id]?.kind || "standard" }; };
		// Everything in reach, nearest bag first: what the loot panel shows.
		const inReach = () => {
			const out = [];
			const d2 = (o) => (o.x - st.p.x) ** 2 + (o.y - st.p.y) ** 2;
			for (const b of [...st.bags].sort((x, y) => d2(x) - d2(y))) if (d2(b) <= REACH * REACH)
				for (const id of b.drops) out.push({ key: `d:${id}`, take: id, item: { ...specOf(id), item_id: `drop:${id}` } });
			for (const f of st.floor) if (d2(f) <= REACH * REACH) {
				const it = ctl.floor.get(f.key);
				if (it) out.push({ key: `f:${f.key}`, lift: f.key, item: it });
			}
			return out;
		};
		lootApi.current = {
			take: (entry) => { if (!want.some((w) => w.key === entry.key)) want.push(entry); },
			takeAll: () => { for (const e of inReach()) if (!want.some((w) => w.key === e.key)) want.push(e); },
		};
		let dpr = 1;
		const resize = () => { fit = fitCanvas(cv); px = fit * (livePrefs.current.wide ? 0.82 : 1); dpr = cv.width / Math.max(1, cv.getBoundingClientRect().width); };
		// A bag's best item (unique, else the highest tier), for its color.
		const bests = new WeakMap();
		const bagBest = (b) => {
			const key = b.drops.join(","), had = bests.get(b);
			if (had && had.key === key) return had;
			const specs = b.drops.map(specOf);
			const best = { key, unique: specs.some((d) => d.kind === "unique"), tier: Math.max(1, ...specs.map((d) => d.tier || 1)) };
			bests.set(b, best);
			return best;
		};
		const ro = new ResizeObserver(resize);
		ro.observe(cv);
		resize();

		// The nearest thing E would take: a loot bag or an item the player put down.
		const nearestLoot = () => {
			let best = null, bd = REACH * REACH;
			for (const b of st.bags) {
				const d = (b.x - st.p.x) ** 2 + (b.y - st.p.y) ** 2;
				if (d <= bd) { bd = d; best = { bag: b }; }
			}
			for (const f of st.floor) {
				const d = (f.x - st.p.x) ** 2 + (f.y - st.p.y) ** 2;
				if (d <= bd) { bd = d; best = { floor: f }; }
			}
			return best;
		};

		const input = () => {
			let mx = 0, my = 0;
			for (const k of keys) { const d = dirOf(k); if (d) { mx += d[0]; my += d[1]; } }
			const aim = aimFromCenter();
			const loot = edge.interact ? nearestLoot() : null;
			let take = null, lift = null;
			if (loot && ctl.room()) { if (loot.bag) take = loot.bag.drops[0]; else lift = loot.floor.key; }
			else if (loot) note("Your bag is full.", "bad");
			else if (want.length) {
				const w = want.shift();
				if (!ctl.room()) { want.length = 0; note("Your bag is full.", "bad"); }
				else if (w.take) take = w.take; else lift = w.lift;
			}
			const out = { mx: Math.sign(mx), my: Math.sign(my), ax: aim.x, ay: aim.y,
				fire: mouse.down || livePrefs.current.auto, ability: edge.ability, take, lift, drop: ctl.drops.shift() || null,
				recall: edge.recall, enter: edge.interact && !loot && !ctl.descending, bank: ctl.bank, potion: edge.potion };
			if (ctl.recall) { out.recall = true; ctl.recall = false; }      // Recall / Main menu in the game menu
			ctl.bank = false;
			edge.ability = edge.interact = edge.recall = edge.potion = false;
			return out;
		};

		const handle = (ev) => {
			if (ev.type === "level") note(`Level ${ev.level}!`, "good");
			if (ev.type === "phoenix") note("The Phoenix Feather caught you at 1 HP.", "good");
			if (ev.type === "kill") {
				ctl.kills = (ctl.kills || 0) + 1;
				if (!run.practice) markTrip("practice");
				if (ev.enemy === run.dungeon.teacher) {
					if (!run.practice) markTrip("dodge");
					note("The Radial dropped a Band of Vigor.", "loot");
				}
			}
			if (ev.type === "damage") {
				ctl.taken = (ctl.taken || 0) + ev.amount;
				ctl.hits = [...(ctl.hits || []).slice(-3), { src: ev.src, dmg: ev.amount, tick: (ctl.ticksDone || 0) + st.tick }];
				playRiftSound("hurt");
			}
			if (ev.type === "deeper") { onDeeperRef.current?.(); return; }
			if (ev.type === "cleared") {
				setRiftScene(run.realm); playRiftSound("clear");
				const time = st.bossTimeTicks != null ? ` ${formatRiftTime(st.bossTimeTicks)}` : "";
				// The log keeps this line; once the run is over, clicking it opens the run's summary.
				notifyRef.current(`${run.practice ? "Dream Rift" : run.dungeon.name}${st.depth > 1 ? ` level ${st.depth}` : ""} cleared!${time}${ev.xp > 0 ? ` +${ev.xp} XP` : ""}`,
					"good", { runId: run.run_id });
			}
			if (ev.type === "death") {
				// The graveyard's death screen: what killed it and the run's tallies (the
				// server adds what it wore, where, and the rift's facts of its own).
				const h = st.lastHit;
				client.report({ ...ev, summary: { src: h?.src || "", hit: h?.dmg || 0, taken: ctl.taken || 0,
					kills: ctl.kills || 0, ticks: (ctl.ticksDone || 0) + st.tick, hits: ctl.hits || [] } });
				return;
			}
			if (ev.type === "lift") {
				const it = ctl.floor.get(ev.key), slot = ctl.lift(ev.key);
				if (slot === undefined) return;
				client.report({ type: "pickup_item", ...(it.fresh ? { drop: it.drop } : { item: it.item_id }), slot });
				playRiftSound(it.kind === "unique" ? "unique" : "pickup");
				if (it.kind === "unique") notifyRef.current("Picked up " + nameOf(it), "unique", { item: it });
				return;
			}
			if (ev.local) return;
			if (ev.type === "pickup") {
				const d = run.dungeon.drops[ev.drop];
				const slot = ctl.take(ev.drop, d);
				if (slot === undefined) return;            // input() never takes into a full bag
				client.report({ ...ev, slot });
				const kind = run.bases[d.base_id]?.kind;
				playRiftSound(kind === "unique" ? "unique" : "pickup");
				const base = run.bases[d.base_id], worn = ctl.equipped().filter((it) => run.bases[it.base_id]?.slot === base?.slot);
				if (!run.practice && base && base.slot !== "key" && classOk(base.cls, st.classId)
					&& (!worn.length || worn.some((it) => d.tier > it.tier || kind === "unique"))) markTrip("upgrade");
				if (kind === "unique") {
					const item = { ...d, kind };
					notifyRef.current("Picked up " + nameOf(item), "unique", { item });
				}
				return;
			}
			client.report(ev.type === "kill" && ev.enemy === run.dungeon.boss
				? { ...ev, elapsed_ticks: st.bossTimeTicks } : ev);
		};

		const finish = (status) => {
			if (status === "recalled") playRiftSound("recall");
			ended = true;
			endedAt = performance.now();
			ctl.ended = true;
			setLoot([]); setHover(null);
			client.flush();
			const h = st.hero;
			// What came back is what is still carried (an item put down and left is gone).
			setTimeout(() => onEnd({ status, runId: run.run_id, charId: ctl.charId, items: ctl.items, realm: run.realm, dungeonName: run.dungeon.name,
				classId: run.class_id || st.classId, practice: run.practice, timeTicks: st.bossTimeTicks,
				heroXp: h.xp, level: h.level, startLevel: run.startLevel ?? h.startLevel,
				lastHit: st.lastHit || null, hits: ctl.hits || [], depth: st.depth, mods: run.dungeon.mods || [],
				kills: ctl.kills || 0, taken: ctl.taken || 0, ticks: (ctl.ticksDone || 0) + st.tick, maxHp: st.stats.maxHp }),
				status === "dead" ? 1400 : 700);
		};

		const tick = () => {
			const sealed = st.sealed;
			prev = new WeakMap();
			prev.set(st.p, [st.p.x, st.p.y]);
			for (const e of st.enemies) if (e.hp > 0) prev.set(e, [e.x, e.y]);
			for (const b of st.bullets) prev.set(b, [b.x, b.y]);
			const drive = import.meta.env.DEV && window.__halcyon?.drive;
			const gear = ctl.gear;                      // a swap made in the side panel
			ctl.gear = null;
			step(st, gear ? { ...(drive ? drive(st) : input()), gear } : drive ? drive(st) : input());
			motion.advance();
			if (!run.practice && guide.current && !dodged) {
				if (dodge && st.tick >= dodge.until) {
					if (st.p.hitAt <= dodge.at && Math.hypot(st.p.x - dodge.x, st.p.y - dodge.y) >= 1.1 && st.status === "play") {
						dodged = true; markTrip("dodge");
					}
					dodge = null;
				}
				const threat = !dodge && st.bullets.find((b) => !prev.has(b) && b.owner === "e"
					&& Math.hypot(b.x - st.p.x, b.y - st.p.y) <= 5);
				if (threat) dodge = { x: st.p.x, y: st.p.y, at: st.tick - 1, until: st.tick + 38 };
			}
			if (!awake && guardian?.active) {
				awake = true; setRiftScene("boss"); playRiftSound("boss");
			}
			if (awake && guardian.phase !== phase) {
				phase = guardian.phase;
				if (phase === 0) playRiftSound("phase");
			}
			if (st.p.castPose?.tick === st.tick) playRiftSound("cast");
			if (st.p.shotPose?.tick === st.tick) playRiftSound("shot");
			if (st.damageNumbers.some((num) => num.foe && num.until === st.tick + 36)) playRiftSound("hit");
			if (st.sealed !== sealed) playRiftSound("gate");

			for (const ev of st.events) handle(ev);
			if (st.status === "dead" || st.status === "recalled" || st.status === "complete") {
				finish(st.status === "complete" ? "completed" : st.status);
			}
		};

		// What is in reach is in the loot panel; the canvas keeps only the way out.
		const by = (o) => o && Math.hypot(o.x - st.p.x, o.y - st.p.y) <= REACH;
		const bagHint = () => (nearestLoot() ? []
			: by(st.portal) ? [{ text: `${keysOf("interact")}: bank and return`, color: "#9fe7ff" }]
			: by(st.deeper) ? [{ text: `${keysOf("interact")}: choose next floor`, color: "#ff9f5a" }] : []);

		// DEV ONLY: step the real loop without frames (a hidden tab gets none).
		if (import.meta.env.DEV) window.__halcyon.advance = (n) => { for (let i = 0; i < n && !ended; i++) tick(); return st.status; };

		let acc = 0, last = performance.now();
		const frame = (now) => {
			acc += Math.min(250, now - last);
			last = now;
			while (acc >= STEP_MS && !ended) { acc -= STEP_MS; tick(); }
			const pf = livePrefs.current;
			const snapshot = riftStatusOf(st, pf.auto), nextStatus = JSON.stringify(snapshot);
			if (statusKey !== nextStatus) { statusKey = nextStatus; setStatus(snapshot); }
			// The loot panel and the bag tooltip: React hears only when what they show changes.
			const near = ended ? [] : inReach();
			const k = near.map((e) => e.key).join(",");
			if (k !== lootKey) { lootKey = k; setLoot(near); }
			px = fit * (pf.wide ? 0.82 : 1);
			let hv = null;
			if (mouse.over && !ended) {
				const wx = (mouse.x - cam.ox) / px, wy = (mouse.y - cam.oy) / px;
				const bag = st.bags.find((b) => (b.x - wx) ** 2 + (b.y - wy) ** 2 < 0.5 * 0.5);
				if (bag) hv = { key: `${bag.enemy}:${bag.drops.join(",")}`, x: mouse.cx, y: mouse.cy, items: bag.drops.map(specOf) };
			}
			const hk = hv ? `${hv.key}@${Math.round(hv.x)},${Math.round(hv.y)}` : "";
			if (hk !== hoverKey) { hoverKey = hk; setHover(hv); }
			alpha = ended ? 1 : acc / STEP_MS;
			const at = (o) => {
				const q = prev.get(o);
				return q ? { x: q[0] + (o.x - q[0]) * alpha, y: q[1] + (o.y - q[1]) * alpha } : o;
			};
			const pp = at(st.p);
			cam = camera(st, cv.width, cv.height, px, pp, true);
			const aiming = mouse.down || pf.auto;
			draw(g, st, { width: cv.width, height: cv.height, px, at,
				aim: mouse.over || aiming ? aimFromCenter() : null, motion, aiming,
				frameTick: ended ? st.tick + Math.max(0, now - endedAt) / STEP_MS : st.tick + alpha,
				notes: ended ? [] : bagHint(), bagBest, calm: pf.calm || reduced.matches, ui: pf.ui, dpr,
				bossName: run.dungeon.boss_name || "The boss" });
			raf = requestAnimationFrame(frame);
		};
		raf = requestAnimationFrame(frame);

		const onKeyDown = (e) => {
			if (e.defaultPrevented || systemChord(e) || e.repeat && !dirOf(e.code)) return;
			const act = actionOf(e.code);
			if (act === "recall" && !e.repeat && !activating(e)) {
				edge.recall = true; e.preventDefault(); return;
			}
			if (editing(e) || activating(e) || e.target?.closest?.(".rl-panel")) return;
			if (dirOf(e.code)) { keys.add(e.code); e.preventDefault(); return; }
			if (act === "ability") { edge.ability = true; e.preventDefault(); }
			else if (act === "interact") edge.interact = true;
			else if (act === "potion") edge.potion = true;
			else if (act === "auto") note(toggleAuto() ? "Auto-fire on" : "Auto-fire off");
			else if (act === "takeAll") lootApi.current?.takeAll();
		};
		const onKeyUp = (e) => keys.delete(e.code);
		const toCanvas = (e) => {
			const r = cv.getBoundingClientRect(), dpr = cv.width / Math.max(1, r.width);
			mouse.x = (e.clientX - r.left) * dpr; mouse.y = (e.clientY - r.top) * dpr;
			mouse.cx = e.clientX; mouse.cy = e.clientY; mouse.over = true;
		};
		const onMove = (e) => toCanvas(e);
		const onLeave = () => { mouse.over = false; };
		const onDown = (e) => { toCanvas(e); if (e.button === 0) mouse.down = true; if (e.button === 2) edge.ability = true; };
		const onUp = (e) => { if (e.button === 0) mouse.down = false; };
		const onBlur = () => { keys.clear(); mouse.down = false; };
		const noMenu = (e) => e.preventDefault();
		window.addEventListener("keydown", onKeyDown);
		window.addEventListener("keyup", onKeyUp);
		window.addEventListener("blur", onBlur);
		window.addEventListener("mouseup", onUp);
		cv.addEventListener("mousemove", onMove);
		cv.addEventListener("mouseleave", onLeave);
		cv.addEventListener("mousedown", onDown);
		cv.addEventListener("contextmenu", noMenu);
		return () => {
			cancelAnimationFrame(raf);
			ro.disconnect();
			window.removeEventListener("keydown", onKeyDown);
			window.removeEventListener("keyup", onKeyUp);
			window.removeEventListener("blur", onBlur);
			window.removeEventListener("mouseup", onUp);
			cv.removeEventListener("mousemove", onMove);
			cv.removeEventListener("mouseleave", onLeave);
			cv.removeEventListener("mousedown", onDown);
			cv.removeEventListener("contextmenu", noMenu);
		};
	}, [run, client, onEnd, markTrip]);

	return (
		<>
			<canvas ref={canvasRef} className="hr-canvas hr-canvas-run" aria-label="The dungeon" />
			<div key={run.dungeon.level} className="hr-rift-arrival" data-calm={prefs.calm} aria-hidden="true" />
			<div className="hr-rift-controls"><RiftStatus status={status} prefs={prefs} />{menuButton}</div>
			{loot.length > 0 && (
				<section className="hr-loot fg-panel fg-lit" aria-label="Loot here">
					<header className="hr-loot-hd">
						<h2 className="fg-label">Loot</h2>
						<button className="btn btn-ghost btn-sm hr-loot-all" onClick={(e) => { lootApi.current?.takeAll(); e.currentTarget.blur(); }}
							title={"Take everything here (" + keysOf("takeAll") + ")"}>Take all</button>
					</header>
					<div className={"hr-loot-grid" + (loot.length === 1 ? " single" : "")}>
						{loot.map((e) => {
							const it = e.item, fam = run.bases[it.base_id]?.slot;
							return <button key={e.key} className={`hr-slot has fam-${fam}` + (it.kind === "unique" ? " unique" : "")}
								style={{ "--hr-tier": itemTierColor(it) }} aria-label={`Take ${nameOf(it)}`}
								onClick={(ev) => { lootApi.current?.take(e); tips.hideTip(); ev.currentTarget.blur(); }}
								onMouseEnter={(ev) => tips.showTip(it, ev.currentTarget)} onMouseLeave={tips.hideTip}>
								<SlotArt item={it} />
							</button>;
						})}
						{loot.length === 1 && <LootSummary run={run} item={loot[0].item} />}
					</div>
					<p className="hr-loot-keys">Click to take · <kbd>{keysOf("interact")}</kbd> the first · <kbd>{keysOf("takeAll")}</kbd> all</p>
				</section>)}
			{hover && (
				<div className="hr-bag-tip fg-panel" role="tooltip" style={{ left: hover.x + 14, top: hover.y + 14 }}>
					<h3 className="fg-label">Loot bag</h3>
					<ul>{hover.items.map((it, i) => <li key={i} className={it.kind === "unique" ? "unique" : ""}>{nameOf(it)}
						{it.slot_count > 0 && <small> · {it.slot_count} slot{it.slot_count > 1 ? "s" : ""}</small>}</li>)}</ul>
				</div>)}
		</>
	);
}
