import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import halcyonArtDev from '../halcyon/artDevPlugin.js'
import sharePages from './sharePages.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.join(here, '..')

// The APP id: what a running tab would actually change if it reloaded. The build
// id is the commit, and the price, LoL and anime refresh jobs each commit a data
// file and redeploy, several times a day. That moved the build id with no code
// change, so every open tab was asked to Refresh for a page no reload would alter.
// So the id hashes the INPUTS the bundle is built from (every module's source on
// disk, public/ minus the runtime-fetched public/data/, and the VITE_* settings).
// It cannot hash the output: the output contains this id.
function appIdOf(ctx) {
  const rel = (p) => path.relative(repo, p).split(path.sep).join('/')
  const parts = []
  for (const id of ctx.getModuleIds()) {
    if (id.startsWith('\0')) { parts.push([id, ctx.getModuleInfo(id)?.code ?? '']); continue }
    const [file, query] = id.split('?')
    parts.push([rel(file) + (query ? `?${query}` : ''), existsSync(file) ? readFileSync(file) : ''])
  }
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) { if (rel(p) !== 'webapp/public/data') walk(p) }
      else parts.push([rel(p), readFileSync(p)])
    }
  }
  walk(path.join(here, 'public'))
  parts.push(['index.html', readFileSync(path.join(here, 'index.html'))])
  for (const k of Object.keys(process.env).filter((k) => k.startsWith('VITE_')).sort()) parts.push([`env:${k}`, process.env[k]])
  const h = createHash('sha256')
  for (const [k, v] of parts.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) h.update(k).update('\0').update(v).update('\0')
  return h.digest('hex').slice(0, 16)
}

// Which chunk a module of the FIRST LOAD goes in. Left alone, Rollup puts all of it in
// the entry chunk, and every lazy screen that uses a shared module then imports the
// entry by its hashed name. The entry also names every lazy screen, so editing one game
// renamed the entry and with it every other game's file. Split like this, a lazy screen
// imports only `vendor` and `kit`, and an edit to one game renames that game and the
// entry:
//   vendor: React and the bundler's own helpers; changes when a dependency does
//   kit:    what both the shell and a lazy screen use, plus the shell's own shared/
//   (rest)  the entry: the shell itself
// Only modules the entry loads STATICALLY are assigned; anything reached by a dynamic
// import alone stays in its own lazy chunk, so the first load does not grow.
let firstLoad = null
function stableChunks(id, { getModuleInfo, getModuleIds }) {
  if (/node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id) || id.startsWith('\0')) return 'vendor'
  if (!firstLoad) {
    firstLoad = new Set()
    const queue = [...getModuleIds()].filter((m) => getModuleInfo(m)?.isEntry)
    while (queue.length) {
      const m = queue.pop()
      if (firstLoad.has(m)) continue
      firstLoad.add(m)
      queue.push(...(getModuleInfo(m)?.importedIds ?? []))
    }
  }
  const info = getModuleInfo(id)
  if (!firstLoad.has(id) || info?.isEntry) return undefined
  const usedByLazy = info.importers.some((m) => !firstLoad.has(m))
  return usedByLazy || /[\\/]shared[\\/]/.test(id) ? 'kit' : undefined
}

export default defineConfig({
  // Prod is a GitHub Pages USER site (repo forry4.github.io) served at the domain
  // root https://forry4.github.io/, so the base is '/'. Override with VITE_BASE only
  // if ever served under a sub-path again (e.g. a project-site repo).
  base: process.env.VITE_BASE || '/',
  // The ids of THIS build: the commit (`dev` locally, which switches the update nudge
  // off) and the APP id above. They are read from a page global that index.html sets
  // (`stamp-build-ids` below), NOT compiled into the bundle: compiled in, they changed
  // the entry chunk on every deploy, and through its imports the name of nearly every
  // other chunk, so a returning visitor downloaded the whole site again each time.
  // The service worker and offline downloads still key on the commit: a data-only
  // deploy has to refresh an offline copy of that data.
  define: {
    __BUILD_ID__: 'globalThis.__FG_BUILD__',
    __APP_ID__: 'globalThis.__FG_APP__',
  },
  plugins: [
    react(),
    // Halcyon's art gallery saves a finished picture through the dev server (never a build).
    halcyonArtDev(),
    sharePages(),
    (() => {
      const build = process.env.GITHUB_SHA || 'dev'
      let appId = null
      return {
        // Put the ids in index.html (so every tab knows which build it is running) and
        // in version.json next to it. A running tab fetches that file (cache: no-store)
        // and knows it is stale when the app ids differ: shared/update-nudge.js.
        name: 'stamp-build-ids',
        renderStart() { appId = appIdOf(this) },   // the module graph is complete here
        transformIndexHtml: {
          order: 'post',
          handler(_html, ctx) {
            if (!ctx.bundle) return []             // the dev server: no ids, i.e. "dev"
            return [{
              tag: 'script',
              children: `globalThis.__FG_BUILD__=${JSON.stringify(build)};globalThis.__FG_APP__=${JSON.stringify(appId)}`,
              injectTo: 'head-prepend',
            }]
          },
        },
        generateBundle() {
          this.emitFile({
            type: 'asset',
            fileName: 'version.json',
            source: JSON.stringify({ build, app: appId }),
          })
        },
      }
    })(),
    {
      // Emit the service worker from webapp/sw.js with __BUILD_ID__ stamped into its
      // cache name, so each deploy's `activate` drops the previous deploy's cache.
      // The source deliberately does NOT live in public/ (which is copied verbatim —
      // an unstamped literal "__BUILD_ID__" cache would never rotate). Read at
      // generateBundle time so watch/rebuild picks up edits.
      // It also gets the list of hashed files in this build, so `activate` can carry
      // the ones that did not change over from the previous deploy's cache.
      name: 'emit-service-worker',
      generateBundle(_options, bundle) {
        const assets = Object.keys(bundle).filter((f) => f.startsWith('assets/') && !f.endsWith('.map')).sort()
        const src = readFileSync(path.join(here, 'sw.js'), 'utf8')
        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: src
            .replaceAll('__BUILD_ID__', process.env.GITHUB_SHA || 'dev')
            .replace('/*__ASSETS__*/', assets.map((f) => JSON.stringify(f)).join(',')),
        })
      },
    },
  ],
  resolve: {
    // Source outside webapp/ (games/, shared/, books/, notes/) has no node_modules
    // above it — the ONLY node_modules is webapp's. Vite resolves a bare import from
    // the importing file's directory, so `import "@tiptap/react"` in notes/ fails to
    // resolve at all. `react` never hit this only because plugin-react dedupes it,
    // and dedupe resolves from the project root. Every package imported from outside
    // webapp/ must be listed here (the tiptap set is Notes' editor; @tiptap/pm keeps
    // ProseMirror single-copy, which it must be — two copies break instanceof checks).
    dedupe: [
      '@tiptap/react', '@tiptap/core', '@tiptap/pm', '@tiptap/starter-kit',
      '@tiptap/extension-list', '@tiptap/extensions', '@tiptap/extension-text-align', '@tiptap/extension-highlight',
      'mp4-muxer',   // Boss Rush's replay export (bossrush/replayExport.js)
    ],
  },
  build: {
    // The games' stylesheets are imported with `?inline` and injected by each
    // component's own <style> tag (see any game's .jsx header), so they ship INSIDE the
    // JS. Unminified, that was every comment in every sheet: ~176KB gzipped across the
    // site, 51KB of it in the entry chunk.
    cssMinify: true,
    rollupOptions: { output: { manualChunks: stableChunks } },
  },
})
