// The Anime Filter's saved-shows sync logic (animefilter/saved.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { setSaved, adopt, settle, batch } from "../../../animefilter/saved.js";

const EMPTY = { saved: {}, pending: {} };

test("a guest's saves are local only", () => {
	let s = setSaved(EMPTY, 5114, true, 10, false);
	assert.deepEqual(s, { saved: { 5114: 10 }, pending: {} });
	assert.deepEqual(setSaved(s, 5114, false, 20, false), EMPTY);
});

test("a member's save is queued until the server has it", () => {
	let s = setSaved(EMPTY, 5114, true, 10, true);
	s = setSaved(s, 21, false, 10, true);
	const sent = { ...s.pending };
	assert.deepEqual(batch(sent), { save: [5114], unsave: [21] });
	s = settle(s, sent, { saved: [[5114, 11], [7, 3]] });
	assert.deepEqual(s, { saved: { 5114: 11, 7: 3 }, pending: {} });
});

test("a change made while a request was out stays queued and shown", () => {
	let s = setSaved(EMPTY, 1, true, 10, true);
	const sent = { ...s.pending };           // request goes out: save 1
	s = setSaved(s, 1, false, 11, true);     // ...the reader unsaves 1 meanwhile
	s = setSaved(s, 2, true, 12, true);      // ...and saves 2
	s = settle(s, sent, { saved: [[1, 10]] });
	assert.deepEqual(s.pending, { 1: false, 2: true });
	assert.deepEqual(s.saved, { 2: 12 });
});

test("a guest's list is queued onto the account", () => {
	const s = adopt({ saved: { 9: 1 }, pending: {} }, { saved: { 5114: 5 } }, 50);
	assert.deepEqual(s, { saved: { 9: 1, 5114: 5 }, pending: { 5114: true } });
});
