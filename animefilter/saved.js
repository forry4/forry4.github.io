// Saved shows for the Anime Filter page. Kept apart from the JSX so `npm run test:unit`
// can run it. Steam Filter's saved.js is the model, less "not interested".
//
// The device keeps a copy per identity: `{ saved: {showId: at}, pending: {showId: bool} }`.
// For a guest that copy IS the list. For a signed-in reader the server
// (/animefilter/saved) is, and `pending` holds the saves/unsaves not yet acknowledged —
// made offline, or mid-request — so nothing a reader does is lost to a dropped connection.

export const savedKey = (who) => `anime_filter_saved_v1.${who}`;
const EMPTY = { saved: {}, pending: {} };

export function readSaved(who) {
	try {
		const v = JSON.parse(localStorage.getItem(savedKey(who)) || "null");
		if (!v || typeof v !== "object") return EMPTY;
		const obj = (o) => (o && typeof o === "object" && !Array.isArray(o) ? o : {});
		const pending = {};
		for (const [id, on] of Object.entries(obj(v.pending))) if (typeof on === "boolean") pending[id] = on;
		return { saved: obj(v.saved), pending };
	} catch { return EMPTY; }
}

export function writeSaved(who, store) {
	try { localStorage.setItem(savedKey(who), JSON.stringify(store)); } catch { /* storage unavailable */ }
}

export function clearSaved(who) {
	try { localStorage.removeItem(savedKey(who)); } catch { /* storage unavailable */ }
}

// Save a show (`on`) or take it off. A member's change is also queued.
export function setSaved(store, id, on, now, member) {
	const saved = { ...store.saved };
	delete saved[id];
	if (on) saved[id] = now;
	return { saved, pending: member ? { ...store.pending, [id]: on } : store.pending };
}

// A guest's list handed to the account the first time it is signed in: every save is
// queued, on top of whatever the account already holds.
export function adopt(store, guest, now) {
	let s = store;
	for (const [id, at] of Object.entries(guest.saved || {})) s = setSaved(s, id, true, at || now, true);
	return s;
}

// The server answered with its whole list (`{saved: [[showId, at], ...]}`) after `sent`
// was applied. A queued change is done once sent — unless the reader changed that show
// again while the request was out, in which case it stays queued. The list shown is the
// server's with whatever is still queued laid over it.
export function settle(store, sent, reply) {
	const pending = {};
	for (const [id, on] of Object.entries(store.pending)) if (sent[id] !== on) pending[id] = on;
	const saved = {};
	for (const [id, at] of reply.saved || []) saved[id] = at;
	for (const [id, on] of Object.entries(pending)) {
		if (on) saved[id] = store.saved[id] || saved[id] || 0;
		else delete saved[id];
	}
	return { saved, pending };
}

// What to send for the queued changes.
export function batch(pending) {
	const out = { save: [], unsave: [] };
	for (const [id, on] of Object.entries(pending)) (on ? out.save : out.unsave).push(Number(id));
	return out;
}
