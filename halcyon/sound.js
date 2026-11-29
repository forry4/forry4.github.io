// Called from input gestures and presentation events. Combat rules never read audio.
let audio = null;
let bus = null;
let muted = false;
const last = new Map();

const sounds = {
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
		osc.connect(gain).connect(bus);
		osc.start(start);
		osc.stop(end);
	}
}
