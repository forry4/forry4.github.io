import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { installDom } from "./dom-stub.mjs";
import { loadIdentity, readIdentity, writeIdentity, guestAfterLogin, isMember,
	isGuestName, rememberClaim, claimGuestSeats } from "../../../shared/identity.js";
import { latestSession } from "../../../shared/lobbyHistory.js";

const stored = () => JSON.parse(localStorage.getItem("spender_user"));
const account = { id: "u1", name: "Ada", is_admin: false, session_token: "tok" };
beforeEach(() => { installDom(); });

test("a first visit makes a guest and stores it, so a reload is the same guest", () => {
	const first = loadIdentity();
	assert.equal(first.guest, true);
	assert.match(first.name, /^Guest\d{4}$/);
	assert.ok(first.id);
	assert.deepEqual(stored(), first);
	assert.deepEqual(loadIdentity(), first);
	assert.equal(isMember(first), false);
});

test("a stored account is the identity, untouched", () => {
	writeIdentity(account);
	assert.deepEqual(loadIdentity(), account);
	assert.equal(isMember(account), true);
});

test("a guest from before guests were stored keeps the id their seats are under", () => {
	localStorage.setItem("spender_myId", "oldguest1");
	const guest = loadIdentity();
	assert.equal(guest.id, "oldguest1");
	assert.equal(guest.guest, true);
	assert.equal(localStorage.getItem("spender_myId"), null);
});

test("an unreadable stored identity is replaced by a guest rather than thrown on", () => {
	localStorage.setItem("spender_user", "{not json");
	assert.equal(loadIdentity().guest, true);
	assert.equal(stored().guest, true);
});

test("when a login ends the device becomes a NEW guest, never the account's id", () => {
	writeIdentity(account);
	const guest = guestAfterLogin();
	assert.equal(guest.guest, true);
	assert.notEqual(guest.id, account.id);
	assert.deepEqual(stored(), guest);
});

test("...and a tab that finds another tab already signed out takes that tab's guest", () => {
	const other = writeIdentity({ id: "g-other", name: "Guest1234", guest: true });
	assert.deepEqual(guestAfterLogin(), other);
});

test("a guest never keeps a name of their own: a stored one goes back to Guest####, same id", () => {
	writeIdentity({ id: "g-named", name: "Wanderer", guest: true });
	const guest = loadIdentity();
	assert.equal(guest.id, "g-named");
	assert.ok(isGuestName(guest.name), guest.name);
	assert.deepEqual(stored(), guest);
});

test("...while an account keeps the name it signed up with", () => {
	writeIdentity(account);
	assert.deepEqual(loadIdentity(), account);
});

test("a stored guest is not a login: the token in hand is still the one to use", () => {
	writeIdentity({ id: "g1", name: "Guest1234", guest: true });
	assert.equal(latestSession(account), account);
});

test("signing in sends the guest's seats, and only the ones that moved change hands", async () => {
	const guest = { id: "g1abc", name: "Guest1234", guest: true };
	localStorage.setItem("duel_token_ROOM1_g1abc", "t1");
	localStorage.setItem("dm_token_ROOM2_g1abc", "t2");
	localStorage.setItem("pinch_token_ROOM3", "t3");               // this game's keys carry no id
	localStorage.setItem("duel_token_ROOM4_someoneelse", "t4");
	localStorage.setItem("spender_user", JSON.stringify(guest));
	const calls = [];
	globalThis.fetch = async (url, opts) => {
		calls.push([url, opts.headers.Authorization, JSON.parse(opts.body)]);
		return { ok: true, status: 200, json: async () => ({ moved: [{ game: "duel", room: "ROOM1" }, { game: "pinch", room: "ROOM3" }] }) };
	};
	rememberClaim(guest);
	assert.equal(await claimGuestSeats("http://api", account), 2);
	assert.equal(calls[0][0], "http://api/me/claim-seats");
	assert.equal(calls[0][1], "Bearer tok");
	assert.equal(calls[0][2].guest_id, "g1abc");
	assert.deepEqual(calls[0][2].seats.map((s) => `${s.game}/${s.room}/${s.token}`).sort(),
		["dm/ROOM2/t2", "duel/ROOM1/t1", "pinch/ROOM3/t3"]);
	assert.equal(localStorage.getItem("duel_token_ROOM1_u1"), "t1");
	assert.equal(localStorage.getItem("duel_token_ROOM1_g1abc"), null);
	assert.equal(localStorage.getItem("dm_token_ROOM2_g1abc"), "t2");
	assert.equal(await claimGuestSeats("http://api", account), 0);
	assert.equal(calls.length, 1, "a finished claim is not sent again");
});

test("a claim the server could not take is tried again on the next visit", async () => {
	localStorage.setItem("duel_token_ROOM1_g1abc", "t1");
	rememberClaim({ id: "g1abc", guest: true });
	let answer = { ok: false, status: 503 };
	globalThis.fetch = async () => { if (!answer) throw new Error("offline"); return answer; };
	assert.equal(await claimGuestSeats("http://api", account), 0);
	answer = null;
	assert.equal(await claimGuestSeats("http://api", account), 0);
	answer = { ok: true, status: 200, json: async () => ({ moved: [{ game: "duel", room: "ROOM1" }] }) };
	assert.equal(await claimGuestSeats("http://api", account), 1);
});

test("an account signing in again claims nothing", async () => {
	globalThis.fetch = async () => { throw new Error("must not be called"); };
	rememberClaim(account);
	assert.equal(await claimGuestSeats("http://api", account), 0);
});
