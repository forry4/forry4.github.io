// A REAL FILE FOR EVERY PAGE, so a pasted link has a preview. GitHub Pages has no rewrite
// rules: /orbit used to answer 404 with the app inside it, which a browser renders and a
// chat app's preview fetcher may drop. So the build also writes the app as orbit.html
// (Pages serves it at /orbit, with a 200) with that page's own title and picture.
//
// A room URL (/orbit/ABC123) cannot be a file, so an INVITE is /join/orbit?room=ABC123,
// which is one; shared/router.js turns it into the room URL before anything reads it.
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { GAME_CATALOG } from '../shared/catalog.js'
import { PAGE_NAMES, SITE_NAME, SITE_ORIGIN, pageTitle } from '../shared/pageNames.js'

const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

export function withMeta(html, { title, tab, description, image }) {
  const put = (re, text) => {
    if (!re.test(html)) throw new Error(`share pages: index.html has no ${re}`)
    html = html.replace(re, () => text)
  }
  put(/<title>[^<]*<\/title>/, `<title>${esc(tab)}</title>`)
  put(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(description)}" />`)
  put(/<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${esc(title)}" />`)
  put(/<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${esc(description)}" />`)
  put(/<meta property="og:image"[^>]*>/, `<meta property="og:image" content="${SITE_ORIGIN}/share/${image}.jpg" />`)
  return html
}

// [file path without .html, what its preview says]
export function sharePages() {
  const pages = []
  for (const g of GAME_CATALOG) {
    const about = `${g.players}, free in your browser on ${SITE_NAME}.`
    pages.push([g.screen, { title: g.name, tab: pageTitle(g.screen), description: `Play ${g.name}: ${about}`, image: g.screen }])
    pages.push([`join/${g.screen}`, { title: `Join my ${g.name} game`, tab: pageTitle(g.screen), description: `Tap to take a seat. ${about}`, image: g.screen }])
  }
  for (const [mode, name] of Object.entries(PAGE_NAMES)) {
    pages.push([mode, { title: name, tab: pageTitle(mode), description: `${name} on ${SITE_NAME}.`, image: 'site' }])
  }
  return pages
}

export default function sharePagesPlugin() {
  let out
  return {
    name: 'share-pages',
    apply: 'build',
    configResolved(c) { out = path.resolve(c.root, c.build.outDir) },
    closeBundle() {
      const index = path.join(out, 'index.html')
      if (!existsSync(index)) return   // a failed build has already said why
      const html = readFileSync(index, 'utf8')
      for (const [page, meta] of sharePages()) {
        // A page that shares its name with a folder of files (/blackcastle, /werewolf) is
        // redirected to that folder by Pages, so there the file is the folder's index.
        const dir = path.join(out, page)
        const file = existsSync(dir) && statSync(dir).isDirectory() ? path.join(dir, 'index.html') : `${dir}.html`
        mkdirSync(path.dirname(file), { recursive: true })
        writeFileSync(file, withMeta(html, meta))
      }
    },
  }
}
