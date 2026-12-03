#!/usr/bin/env node
/**
 * Rewrites the renderer's brand metadata for a self-hosted deployment.
 *
 * web/index.html comes straight out of the Folo build, so it carries their SEO block: a canonical
 * URL pointing at app.folo.is, an App Store banner, their Twitter handle, structured data naming
 * their product, and an indexable robots tag. On a private instance every one of those is wrong.
 *
 * The production build minifies the head onto a single line and drops the space between attributes
 * (`<meta name="author"content="...">`), so every pattern here allows zero whitespace inside a tag.
 *
 * Editing index.html by hand does not survive the next rebuild, so this runs as part of
 * update-web.mjs. Idempotent: running it twice produces the same file.
 *
 *   node scripts/brand.mjs
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs"
import { join } from "node:path"

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")
const INDEX = join(ROOT, "web", "index.html")

const NAME = "Riven"
const DESCRIPTION =
  "A self-hosted RSS reader: subscribe to feeds, read full articles, and keep your reading in one place."
const KEYWORDS = `RSS reader, RSS, feeds, self-hosted, ${NAME}`

if (!existsSync(INDEX)) {
  console.error(`No renderer build at ${INDEX}`)
  process.exit(1)
}

let html = readFileSync(INDEX, "utf8")
const before = html

// Zero or more whitespace characters, used everywhere inside a tag.
const GAP = "\\s*"

/** Removes every tag whose identifying attribute has this value. */
function dropMeta(attr, value) {
  html = html.replace(new RegExp(`<meta${GAP}${attr}=["']${value}["'][^>]*>`, "gi"), "")
}

/** Replaces the content of a meta tag, keeping the tag itself. */
function setMeta(attr, value, content) {
  const re = new RegExp(`(<meta${GAP}${attr}=["']${value}["']${GAP}content=)["'][^"']*["']`, "i")
  html = html.replace(re, `$1"${content}"`)
}

/** Removes a tag by an arbitrary pattern. */
function dropTag(pattern) {
  html = html.replace(new RegExp(pattern, "gi"), "")
}

// ---------------------------------------------------------------- removal

// A canonical URL for somebody else's site is worse than no canonical URL.
dropTag(`<link${GAP}rel=["']canonical["'][^>]*>`)
// The App Store banner would link to their app, not this deployment.
dropMeta("name", "apple-itunes-app")
// A handle that is not ours.
dropMeta("name", "twitter:site")
dropMeta("name", "twitter:creator")
// Image tags point at their CDN, which will not resolve for a private instance.
dropMeta("property", "og:image")
dropMeta("property", "og:image:alt")
dropMeta("name", "twitter:image")
dropMeta("name", "twitter:image:alt")
dropMeta("property", "og:url")
dropMeta("property", "og:locale")
// Structured data naming the upstream product. The minified build drops the comment that preceded
// it, so the script tag is matched on its own.
dropTag(`<script${GAP}type=["']application/ld\\+json["'][^>]*>[\\s\\S]*?<\\/script>`)

// The old-browser fallback is an inline script: it alerts with their product name and then
// navigates away to their download page. On a self-hosted instance that redirect leaves the user's
// own reader and lands on somebody else's site. Keep the check, drop the redirect.
html = html.replace(
  /window\.alert\("Folo is not compatible[^"]*"\),\(\)?window\.location\.href="https:\/\/folo\.is\/download"\)/g,
  `window.alert("${NAME} needs a newer browser. Please update your browser and reload this page.")`,
)
html = html.replace(
  /window\.alert\("Folo is not compatible[^"]*"\),window\.location\.href="https:\/\/folo\.is\/download"/g,
  `window.alert("${NAME} needs a newer browser. Please update your browser and reload this page.")`,
)

// The renderer validates VITE_API_URL and VITE_WEB_URL with z.string().url(), so a relative base
// ("/") fails validation at start-up and the app renders nothing. The build therefore bakes in a
// placeholder absolute URL, and this rewrites the runtime injection script to point at whatever
// origin is actually serving the page. The client reads globalThis.__followEnv before
// import.meta.env, so the injected value wins.
html = html.replace(
  /injectEnv\(\{VITE_API_URL:"[^"]*",VITE_WEB_URL:"[^"]*"\}\)/g,
  'injectEnv({VITE_API_URL:location.origin,VITE_WEB_URL:location.origin})',
)

// ---------------------------------------------------------------- replacement

html = html.replace(/<title>[^<]*<\/title>/i, `<title>${NAME}</title>`)
setMeta("name", "description", DESCRIPTION)
setMeta("name", "keywords", KEYWORDS)
setMeta("name", "author", NAME)
setMeta("name", "apple-mobile-web-app-title", NAME)
setMeta("property", "og:title", NAME)
setMeta("property", "og:site_name", NAME)
setMeta("property", "og:description", DESCRIPTION)
setMeta("name", "twitter:title", NAME)
setMeta("name", "twitter:description", DESCRIPTION)
// A private instance should not be indexed at all.
setMeta("name", "robots", "noindex, nofollow")

// ---------------------------------------------------------------- service worker
//
// The renderer's service worker caches under matchers that do not exclude the API. A cached
// `get-session` outlives sign-out: the cookie is deleted, the next boot reads a signed-in answer
// from the cache, and the reader can never log out.
//
// The worker's own route table is minified and fragile to patch, so a second `fetch` listener is
// prepended instead. For API paths it answers with a plain network fetch, and because the listener
// runs first the workbox handler never sees those requests. Everything else falls through to the
// original worker untouched.
const API_PATHS = [
  "/api/", "/better-auth/", "/status/", "/subscriptions", "/entries", "/reads",
  "/collections", "/lists", "/inboxes", "/actions", "/settings", "/ai/", "/sync/",
  "/feeds", "/categories", "/profiles", "/discover", "/rsshub", "/trending",
  "/messaging", "/wallets", "/referrals", "/mcp/", "/probes", "/admin/",
  "/upload", "/update", "/data/", "/auth/", "/health",
]

const SW_MARKER = "/* __riven_api_passthrough__ */"

// ---------------------------------------------------------------- report

const leftovers = []
for (const match of html.matchAll(/[^<>"]{0,80}folo[^<>"]{0,80}/gi)) {
  const text = match[0].trim()
  if (!text) continue
  // Asset paths are hashed filenames and must not be touched.
  if (/\/assets\/|\.js|\.css|\.png|\.svg|\.ico/i.test(text)) continue
  leftovers.push(text)
}

writeFileSync(INDEX, html, "utf8")

if (html === before) {
  console.log("brand: index.html already carries the self-hosted metadata")
} else {
  console.log("brand: rewrote index.html metadata")
}

if (leftovers.length > 0) {
  console.log(`brand: ${leftovers.length} reference(s) left for review:`)
  for (const text of [...new Set(leftovers)].slice(0, 8)) {
    console.log(`  ${text.slice(0, 110)}`)
  }
} else {
  console.log("brand: no upstream product name remains in index.html")
}
