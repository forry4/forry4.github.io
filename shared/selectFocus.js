/* A dropdown keeps the browser's focus after it closes, and browsers draw the keyboard
 * ring on it even when it was opened with a mouse or a finger, so a menu you were done
 * with still looked selected (owner, 2026-12-24). A <select> opened by pointer is marked
 * until focus moves to something else, and webapp/index.html draws no ring on a marked
 * one. Reached by keyboard it still shows its ring. */
export function installSelectFocus(doc = document) {
	doc.addEventListener("pointerdown", (e) => {
		const select = e.target.closest?.("select");
		if (select) select.dataset.pointer = "";
	}, true);
	doc.addEventListener("focusout", (e) => {
		// Switching windows also blurs it, but it is still the active element and gets focus back.
		if (e.target.matches?.("select") && doc.activeElement !== e.target) delete e.target.dataset.pointer;
	}, true);
}
