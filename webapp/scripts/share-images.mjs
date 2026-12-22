// The picture a pasted link shows: one 1200x630 JPEG per game, and one for the site.
// GENERATED into public/share/ from the emblem and accent the menu uses. Run after adding
// a game or changing either (webapp/test/unit/sharePages.test.mjs fails on a missing one):
//   npm run share-images
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const here = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(here, "public", "share");
mkdirSync(out, { recursive: true });
const vite = await createServer({ root: here, server: { middlewareMode: true }, appType: "custom", logLevel: "error" });
const { GAME_EMBLEM } = await vite.ssrLoadModule("/../shared/emblems.jsx");
const { GAME_CATALOG } = await vite.ssrLoadModule("/../shared/catalog.js");
const font = (f) => `url(data:font/woff2;base64,${readFileSync(path.join(here, "public/fonts", f)).toString("base64")})`;
const svg = (el) => renderToStaticMarkup(createElement("div", { className: "em" }, el));
const card = ({ name, accent, sub, art }) => `<!doctype html><style>
@font-face{font-family:C;src:${font("cinzel.latin.woff2")};font-weight:400 900}
@font-face{font-family:P;src:${font("crimsonpro.latin.woff2")};font-weight:200 900}
*{margin:0;box-sizing:border-box}body{width:1200px;height:630px;overflow:hidden;color:#e8dfce;--a:${accent};
background:radial-gradient(90% 110% at 50% 0,color-mix(in srgb,var(--a) 26%,#15120e) 0,#14110d 62%,#0d0b09 100%);
display:flex;flex-direction:column;align-items:center;justify-content:center;gap:30px;text-align:center;border-bottom:10px solid var(--a)}
.em{display:flex;gap:26px;color:var(--a)}.em svg{width:168px;height:168px}.em.many svg{width:92px;height:92px}
h1{font:700 92px/1.05 C;color:var(--a);letter-spacing:.03em}p{font:400 38px/1.2 P;color:#cfc4ae}</style>
${art}<h1>${name}</h1><p>${sub}</p>`;
const site = GAME_CATALOG.filter((g) => !g.adminOnly).slice(0, 7);
const jobs = [
	["site", card({ name: "Forrest Games", accent: "#d9b45a", sub: "Tabletop games in your browser, with friends or against AI",
		art: `<div class="em many">${site.map((g) => `<span style="color:${g.accent}">${svg(GAME_EMBLEM[g.id])}</span>`).join("")}</div>` })],
	...GAME_CATALOG.map((g) => [g.screen, card({ name: g.name, accent: g.accent, sub: `${g.players} · Forrest Games`, art: svg(GAME_EMBLEM[g.id]) })]),
];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
for (const [file, html] of jobs) {
	await page.setContent(html);
	await page.evaluate(() => document.fonts.ready);
	await page.screenshot({ path: path.join(out, `${file}.jpg`), type: "jpeg", quality: 84 });
}
await browser.close();
await vite.close();
console.log(`${jobs.length} pictures in ${out}`);
