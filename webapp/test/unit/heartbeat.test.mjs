// shared/heartbeat.js: a socket that died without closing is noticed, and a page that
// was asleep does not mistake its own sleep for a dead server.
import test from "node:test";
import assert from "node:assert/strict";
import { createHeartbeat } from "../../../shared/heartbeat.js";

function rig(t) {
	let now = 0;
	const log = [];
	const beat = createHeartbeat({ every: 6000, patience: 4000, now: () => now,
		send: () => log.push(`ask ${now}`), onDead: () => log.push(`dead ${now}`) });
	t.after(() => beat.stop());
	return { beat, log, pass: (ms, answer = false) => {
		for (const end = now + ms; now < end;) { now += 1000; beat.tick(); if (answer) beat.heard(); }
	}, sleep: (ms) => { now += ms; beat.tick(); } };
}

test("an answered connection is asked every so often and never declared dead", (t) => {
	const { beat, log, pass } = rig(t);
	beat.start(); beat.heard();
	pass(18_000, true);
	assert.deepEqual(log, ["ask 0", "ask 6000", "ask 12000", "ask 18000"]);
});

test("silence past the patience is a dead connection, said once", (t) => {
	const { beat, log, pass } = rig(t);
	beat.start(); beat.heard();
	pass(6000);
	pass(5000);
	assert.deepEqual(log, ["ask 0", "ask 6000", "dead 11000"]);
});

test("a page that slept asks again and gives the server its full time", (t) => {
	const { beat, log, pass, sleep } = rig(t);
	beat.start();
	sleep(60_000);
	assert.deepEqual(log, ["ask 0", "ask 60000"]);
	pass(4000);
	assert.equal(log.length, 2);
	pass(1000);
	assert.equal(log.at(-1), "dead 65000");
});

test("a tab coming back asks at once; a stopped heartbeat does not", (t) => {
	const { beat, log } = rig(t);
	beat.check();
	assert.deepEqual(log, []);
	beat.start(); beat.heard();
	beat.check();
	assert.equal(log.length, 2);
	beat.stop(); beat.check();
	assert.equal(log.length, 2);
});
