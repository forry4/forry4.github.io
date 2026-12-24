import { useCallback, useEffect, useRef, useState } from "react";
import { openSocket } from "./backend.js";
import { checkOnReturn, createHeartbeat } from "./heartbeat.js";
import { readIdentity } from "./identity.js";
import { readRoomToken } from "./roomLifecycle.js";
import { useAutoReconnect } from "./useAutoReconnect.js";

/* The browser half of a game connection, once. core/seats.py is the server half.
 *
 * `useGameSocket` is the socket: open it, say who you are, hear messages, close it. It
 * replaced a copy in every game, and it owns the rules the copies kept losing:
 *   - a socket that `connect()` has replaced is dead to us. Its late `onclose` must not
 *     mark the live one disconnected, and its late messages must not reach the board;
 *   - leaving the page closes the socket;
 *   - a connection that died without closing is noticed (heartbeat.js) and treated as closed.
 *     It starts once the server says it answers (`beat` on its welcome, core/seats.py).
 * `useSeatSocket` adds the seat: the room token, and which of create / join / reconnect to
 * open with. Retrying a dropped socket is `useAutoReconnect`, wired by the game or by
 * `useSeatSocket`.
 */
const BEAT_EVERY_MS = 15_000, BEAT_PATIENCE_MS = 8_000;

export function useGameSocket(onMessage, { onClose, connectedOnMessage = false } = {}) {
	const wsRef = useRef(null);
	const [connected, setConnected] = useState(false);
	const handlers = useRef({});
	handlers.current = { onMessage, onClose };
	const beat = useRef(null);
	beat.current ??= createHeartbeat({
		every: BEAT_EVERY_MS, patience: BEAT_PATIENCE_MS,
		send: () => { if (wsRef.current?.readyState === 1) wsRef.current.send('{"action":"beat"}'); },
		onDead: () => {
			// Its own `onclose` can take many seconds on a dead network, so it is over now.
			const ws = wsRef.current;
			wsRef.current = null;
			try { ws?.close(); } catch {}
			setConnected(false);
			handlers.current.onClose?.();
		},
	});
	useEffect(() => checkOnReturn(beat.current), []);

	// `first` is the opening message, or a function that builds it when the socket opens.
	// `connectedOnMessage` (Orbit, co-op) counts as connected from the server's first
	// answer, so the restored board and the connection arrive in one render.
	const connect = useCallback((url, first) => {
		beat.current.stop();
		try { wsRef.current?.close(); } catch {}
		if (connectedOnMessage) setConnected(false);
		const ws = openSocket(url);
		wsRef.current = ws;
		ws.onopen = () => {
			if (wsRef.current !== ws) return;
			if (!connectedOnMessage) setConnected(true);
			const hello = typeof first === "function" ? first() : first;
			if (!hello) return;
			// Taking a new seat under an account's id needs that account's session.
			const seating = hello.action === "create" || hello.action === "join";
			ws.send(JSON.stringify(seating && !hello.session_token
				? { ...hello, session_token: readIdentity()?.session_token || null } : hello));
		};
		ws.onclose = () => {
			if (wsRef.current !== ws) return;
			beat.current.stop();
			setConnected(false);
			handlers.current.onClose?.();
		};
		ws.onmessage = (event) => {
			if (wsRef.current !== ws) return;
			let message;
			try { message = JSON.parse(event.data); } catch { return; }
			beat.current.heard();
			if (message?.type === "beat") return;
			if (message?.beat === true) beat.current.start();
			try { handlers.current.onMessage(message); }
			catch (err) { console.error("game message failed", err); }
			if (connectedOnMessage && wsRef.current === ws) setConnected(true);
		};
	}, [connectedOnMessage]);

	const send = useCallback((message) => {
		if (wsRef.current?.readyState === 1) wsRef.current.send(JSON.stringify(message));
	}, []);
	const disconnect = useCallback(() => {
		const ws = wsRef.current;
		wsRef.current = null;
		beat.current.stop();
		try { ws?.close(); } catch {}
		setConnected(false);
	}, []);
	const socketReady = useCallback(() => wsRef.current?.readyState ?? 3, []);
	useEffect(() => disconnect, [disconnect]);
	return { connected, connect, send, disconnect, socketReady };
}

/* A seat at one table of a game whose tokens are kept as `<tokenPrefix><ROOM>`.
 * `live` says when a dropped socket should be retried. `initialRoom` (a room in the
 * address) is opened on mount: with the saved token if there is one, else as a join. */
export function useSeatSocket({ url, tokenPrefix, authUser, myId, initialRoom, live, onMessage }) {
	const seat = useRef({ room: initialRoom || "", intent: "reconnect", create: null });
	const who = useRef({});
	who.current = { url, authUser, myId };

	const socket = useGameSocket((message) => {
		const room = message.room;
		if (room) {
			seat.current.intent = "reconnect";
			const token = room.reconnect_tokens?.[myId], rid = room.room_id || seat.current.room;
			if (token && rid) { try { localStorage.setItem(tokenPrefix + rid, token); } catch {} }
		}
		onMessage(message);
	});
	const { connect: open, disconnect, connected, socketReady } = socket;

	const connect = useCallback(() => {
		const { room } = seat.current;
		if (!room) return;
		const { url: base, myId: pid } = who.current;
		open(`${base}/${encodeURIComponent(room)}/${encodeURIComponent(pid)}`, () => {
			const { intent, create } = seat.current;
			const me = who.current.authUser, name = me?.name || "Player";
			if (intent === "create") return { action: "create", name, ...create };
			const token = readRoomToken(tokenPrefix + room);
			return token ? { action: "reconnect", token }
				: { action: "join", name, session_token: me?.session_token || null };
		});
	}, [open, tokenPrefix]);

	// Sit down at a table: `create` holds a new table's options, or nothing to join/resume.
	const takeSeat = useCallback((room, create = null) => {
		disconnect();
		seat.current = { room, intent: create ? "create" : "reconnect", create };
		connect();
	}, [connect, disconnect]);
	const leaveTable = useCallback(() => { seat.current.room = ""; disconnect(); }, [disconnect]);
	const currentRoom = useCallback(() => seat.current.room, []);

	// First, so the retry loop below finds this socket on its way up and opens no second.
	useEffect(() => { connect(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
	useAutoReconnect({ enabled: live, connected, connect, socketReady });
	return { ...socket, takeSeat, leaveTable, currentRoom };
}
