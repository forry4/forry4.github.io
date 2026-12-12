// Called from input gestures and presentation events. Combat rules never read audio.
let audio = null;
let bus = null, effects, score, wind, surf, timer;
let scene = "town", beat = 0, nextBeat = 0;
let levels = { music: 32, ambience: 38, effects: 85 };
let muted = false;
const last = new Map();

const sounds = {
	boss: [["triangle", 146, 73, .9, .25], ["sine", 220, 110, 1.2, .18, .15]],
	phase: [["triangle", 165, 330, .36, .2], ["sine", 246, 493, .65, .15, .18]],
	cast: [["sine", 367, 740, .22, .1], ["triangle", 555, 1108, .3, .065, .05]],
	shot: [["triangle", 330, 135, 0.045, 0.065]],
	hit: [["sine", 420, 250, 0.08, 0.15]],
	hurt: [["sawtooth", 148, 53, 0.19, 0.11], ["triangle", 85, 47, 0.21, 0.17]],
	gate: [["triangle", 92, 51, 0.24, 0.19], ["sine", 156, 68, 0.15, 0.1]],
	pickup: [["sine", 620, 700, 0.11, 0.12], ["triangle", 930, 930, 0.17, 0.08, 0.06]],
	unique: [["triangle", 523, 523, 0.24, 0.15], ["sine", 784, 784, 0.32, 0.14, 0.08], ["sine", 1047, 1047, 0.33, 0.11, 0.17]],
	recall: [["sine", 420, 980, 0.38, 0.13], ["triangle", 218, 460, 0.45, 0.095, 0.08]],
	clear: [["triangle", 277, 185, 0.35, 0.13], ["sine", 415, 554, 0.4, 0.075, 0.12]],
};

export function primeRiftSound() {
	if (muted) return;
	try {
		if (navigator.audioSession) navigator.audioSession.type = "ambient";
		const Audio = window.AudioContext || window.webkitAudioContext;
		if (!Audio) return;
		if (!audio) {
			audio = new Audio();
			bus = audio.createGain();
			bus.gain.value = 0.52;
			bus.connect(audio.destination);
			effects = audio.createGain(); score = audio.createGain(); wind = audio.createGain();
			for (const lane of [effects, score, wind]) lane.connect(bus);
			// A loop of filtered noise under the score. Slow gain modulation
			// makes the wash breathe without a timer or a per-frame callback.
			const buffer = audio.createBuffer(1, audio.sampleRate * 4, audio.sampleRate);
			const data = buffer.getChannelData(0);
			for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
			const source = audio.createBufferSource(), swell = audio.createGain();
			source.loop = true; source.buffer = buffer;
			surf = audio.createBiquadFilter(); surf.type = "lowpass";
			const wave = audio.createOscillator(), depth = audio.createGain();
			wave.frequency.value = .135; depth.gain.value = .035; swell.gain.value = .068;
			wave.connect(depth).connect(swell.gain); wave.start();
			source.connect(surf).connect(swell).connect(wind); source.start();
			mixRiftSound(levels);
			setRiftScene(scene);
			timer = setInterval(schedule, 120);
		}
		if (audio.state === "suspended") audio.resume().catch(() => {});
	} catch { /* Audio is optional. */ }
}

export function muteRiftSound(value) {
	muted = value;
	if (bus) bus.gain.setTargetAtTime(muted ? 0 : 0.52, audio.currentTime, 0.015);
}

export function playRiftSound(name) {
	if (muted || !bus || audio.state !== "running") return;
	const now = audio.currentTime;
	if (now - (last.get(name) ?? -Infinity) < (name === "shot" ? 0.09 : 0.07)) return;
	last.set(name, now);
	for (const [type, from, to, duration, peak, delay = 0] of sounds[name]) {
		const start = now + delay, end = start + duration;
		const osc = audio.createOscillator(), gain = audio.createGain();
		osc.type = type;
		osc.frequency.setValueAtTime(from, start);
		osc.frequency.exponentialRampToValueAtTime(to, end);
		gain.gain.setValueAtTime(0.0001, start);
		gain.gain.exponentialRampToValueAtTime(peak, start + 0.008);
		gain.gain.exponentialRampToValueAtTime(0.0001, end);
		osc.connect(gain).connect(effects);
		osc.start(start);
		osc.stop(end);
	}
}

// Root notes and a scale for each eight-bar phrase. The score runs on the
// audio clock so canvas frame rate and combat never change its tempo.
const themes = {
	town:     { step: .39, roots: [50, 45, 47, 43, 50, 42, 43, 45], notes: [62, 66, 69, 71, 74, 78], cutoff: 720 },
	shallows: { step: .32, roots: [48, 43, 45, 41, 48, 43, 41, 43], notes: [60, 64, 67, 69, 72, 76], cutoff: 1050 },
	fracture: { step: .35, roots: [45, 40, 41, 38, 45, 43, 38, 40], notes: [57, 60, 64, 67, 69, 72], cutoff: 260 },
	ashen:    { step: .29, roots: [38, 38, 39, 36, 38, 33, 34, 36], notes: [50, 53, 57, 58, 62, 65], cutoff: 365 },
	boss:     { step: .22, roots: [40, 40, 41, 43, 40, 36, 38, 35], notes: [52, 55, 59, 60, 64, 67], cutoff: 190 },
};
const melody = [2, -1, 3, 4, -1, 2, 1, -1, 0, -1, -1, 2, 3, -1, 1, -1,
	2, 4, -1, 5, 4, -1, 3, 2, 1, -1, 2, -1, 0, -1, -1, -1];

function note(midi, time, length, volume, type = "sine") {
	const tone = audio.createOscillator(), envelope = audio.createGain();
	tone.type = type;
	tone.frequency.value = 440 * 2 ** ((midi - 69) / 12);
	envelope.gain.setValueAtTime(0, time);
	envelope.gain.linearRampToValueAtTime(volume, time + .034);
	envelope.gain.exponentialRampToValueAtTime(.0001, time + length);
	tone.connect(envelope).connect(score);
	tone.start(time); tone.stop(time + length);
}

function schedule() {
	if (muted || !levels.music || audio?.state !== "running" || document.hidden) return;
	const { step, roots, notes } = themes[scene];
	nextBeat = Math.max(nextBeat, audio.currentTime + .015);
	while (nextBeat < audio.currentTime + .32) {
		const root = roots[Math.floor(beat / 8) % roots.length], index = melody[beat % melody.length];
		if (beat % 8 === 0) {
			note(root, nextBeat, step * 10, .105, "triangle");
			note(root + 7, nextBeat + .11, step * 8, .06);
		}
		if (scene === "boss" && beat % 2 === 0) note(root - 12, nextBeat, .28, .15);
		if (index >= 0 && (beat < 48 || beat % 2 === 0)) {
			note(notes[index], nextBeat, 1.55, .085);
			note(notes[index] + 12, nextBeat + .015, .52, .023, "triangle");
		}
		beat = (beat + 1) % 64; nextBeat += step;
	}
}

export function setRiftScene(name) {
	scene = themes[name] ? name : "town";
	if (!audio) return;
	surf.frequency.setTargetAtTime(themes[scene].cutoff, audio.currentTime, .45);
	beat = 0; nextBeat = audio.currentTime + .25;
}

export function mixRiftSound(prefs) {
	levels = { music: prefs.music, effects: prefs.effects, ambience: prefs.ambience };
	if (!audio) return;
	for (const [lane, value] of [[effects, levels.effects], [score, levels.music], [wind, levels.ambience]]) {
		lane.gain.setTargetAtTime(value / 100, audio.currentTime, .04);
	}
}

export function previewTheme() {
	primeRiftSound();
	if (muted || !audio) return;
	for (const [i, n] of [62, 66, 69, 74].entries()) note(n, audio.currentTime + i * .23, 1.15, .16);
}

export function stopRiftSound() {
	clearInterval(timer);
	audio?.close().catch(() => {});
	audio = bus = effects = score = wind = surf = null;
	last.clear();
}
