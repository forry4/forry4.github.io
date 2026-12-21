/* Who this device is.
 *
 * ONE localStorage key, `spender_user`, and once the site has loaded it is never
 * empty: a visitor who has not signed in IS a guest, stored in the same key and the
 * same shape as an account —
 *
 *   guest    { id, name, guest: true }
 *   account  { id, name, is_admin, session_token }
 *
 * — so the shell has an identity from its first render and nothing downstream has to
 * handle "nobody". Signing in replaces the guest; signing out (or a session the
 * server says is dead) replaces the account with a fresh guest. The id is the seat id
 * every game uses, which is why a guest keeps theirs across reloads.
 *
 * A guest never reaches the server here: the id and name are made on the device, and
 * a seat is still proved per room by the token that room hands out.
 */
const KEY = "spender_user";
const newId = () => Math.random().toString(36).slice(2, 10);

export const isMember = (user) => !!(user && !user.guest && user.session_token);

export function readIdentity() {
	try {
		const user = JSON.parse(localStorage.getItem(KEY));
		return user && user.id ? user : null;
	} catch { return null; }
}

export function writeIdentity(user) {
	try { localStorage.setItem(KEY, JSON.stringify(user)); } catch {}
	return user;
}

const guestName = () => `Guest${Math.floor(Math.random() * 9000 + 1000)}`;
// A guest's name is always one the site gave them: choosing a name is what an
// account is for.
export const isGuestName = (name) => /^Guest\d{4}$/.test(String(name || ""));

export function newGuest() {
	return { id: newId(), name: guestName(), guest: true };
}

// The identity to start with: the stored one, else a guest made now.
export function loadIdentity() {
	const stored = readIdentity();
	// A guest who picked their own name (the sign-in screen allowed it briefly,
	// 2026-11-13) keeps their id and seats but goes back to a site-given name.
	if (stored?.guest && !isGuestName(stored.name)) return writeIdentity({ ...stored, name: guestName() });
	if (stored) return stored;
	const guest = newGuest();
	// Guests used to keep only an id, under `spender_myId`, and were asked for a name
	// on every visit. Carry that id over so a game such a guest is seated in is still
	// theirs after this build lands.
	try {
		const old = localStorage.getItem("spender_myId");
		if (old) { guest.id = old; localStorage.removeItem("spender_myId"); }
	} catch {}
	return writeIdentity(guest);
}

/* ── A guest's games follow them into the account they sign in to ──
 *
 * Every seat is held under the player's id, so signing up used to lose a guest their
 * games. This device still has each seat's room token, under one of two key shapes:
 *   <game>_token_<ROOM>_<id>      (most games)
 *   <game>_token_<ROOM>           (Black Castle, SecretNames, Pinch, Pip Market)
 * so the tokens go to the server with the new session, and it moves the seats they prove
 * (core/seat_claims.py). `spender_claim_from` remembers the guest until that has worked:
 * a sign-in during an outage tries again on the next visit. */
const CLAIM_KEY = "spender_claim_from";
const TOKEN = /^([a-z]+)_token_([A-Za-z0-9-]+)(?:_(.+))?$/;
const MAX_SEATS = 40;      // the server's own limit

export function guestSeats(guestId, storage = localStorage) {
	const seats = [];
	for (let i = 0; i < storage.length; i++) {
		const key = storage.key(i), m = TOKEN.exec(key);
		const token = m && (!m[3] || m[3] === guestId) && storage.getItem(key);
		if (token) seats.push({ key, game: m[1], room: m[2], token });
	}
	return seats.slice(0, MAX_SEATS);
}

export function rememberClaim(guest) {
	try { if (guest?.guest) localStorage.setItem(CLAIM_KEY, guest.id); } catch {}
}

// Resolves when the seats are the account's (or there was nothing to move). Never rejects.
export async function claimGuestSeats(httpBase, user) {
	try {
		const guestId = localStorage.getItem(CLAIM_KEY);
		if (!guestId || !isMember(user)) return 0;
		const seats = guestId === user.id ? [] : guestSeats(guestId);
		let moved = [];
		if (seats.length) {
			const res = await fetch(`${httpBase}/me/claim-seats`, {
				method: "POST",
				headers: { "Content-Type": "application/json", Authorization: `Bearer ${user.session_token}` },
				body: JSON.stringify({ guest_id: guestId, seats: seats.map(({ game, room, token }) => ({ game, room, token })) }),
			});
			if (res.status >= 500 || res.status === 429) return 0;      // try again next visit
			moved = res.ok ? (await res.json()).moved : [];
			// The room token itself does not change, only whose key it is under.
			for (const s of seats) {
				if (!s.key.endsWith(`_${guestId}`) || !moved.some((x) => x.game === s.game && x.room === s.room.toUpperCase())) continue;
				localStorage.setItem(`${s.game}_token_${s.room}_${user.id}`, s.token);
				localStorage.removeItem(s.key);
			}
		}
		localStorage.removeItem(CLAIM_KEY);
		return moved.length;
	} catch { return 0; }
}

// The guest to become when a login ends. Another tab may have got there first, in
// which case this tab takes the guest it stored rather than making a second one.
export function guestAfterLogin() {
	const stored = readIdentity();
	return stored?.guest ? stored : writeIdentity(newGuest());
}
