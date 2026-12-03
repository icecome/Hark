#!/usr/bin/env node
/**
 * Makes the renderer's service worker pass API calls straight to the network.
 *
 * The build registers a workbox worker whose route matchers do not exclude the API. A cached
 * `get-session` then outlives its cookie: the reader signs out, the cookie is deleted, the page
 * reloads, and the worker answers from cache with the old signed-in payload. The account cannot be
 * left, which is exactly what happened during development.
 *
 * The worker's own route table is minified and rewriting it would be fragile. Instead a second
 * `fetch` listener is prepended: listeners run in registration order, so it sees the request first
 * and answers API paths with a plain network fetch. Everything else falls through untouched.
 *
 * Re-runnable: an existing guard is replaced, not stacked.
 *
 *   node scripts/sw-passthrough.mjs
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")
const SW_PATH = join(ROOT, "web", "sw.js")
const MARKER = "/* __riven_api_passthrough__ */"

// Kept in step with apiPrefixes in internal/handlers/router.go: the two lists describe the same
// surface from the two sides of the wire.
const API_PATHS = [
  "/api/",
  "/better-auth/",
  "/status/",
  "/subscriptions",
  "/entries",
  "/reads",
  "/collections",
  "/lists",
  "/inboxes",
  "/actions",
  "/settings",
  "/ai/",
  "/sync/",
  "/feeds",
  "/categories",
  "/profiles",
  "/discover",
  "/rsshub",
  "/trending",
  "/messaging",
  "/wallets",
  "/referrals",
  "/mcp/",
  "/probes",
  "/admin/",
  "/upload",
  "/update",
  "/data/",
  "/auth/",
  "/health",
]

if (!existsSync(SW_PATH)) {
  console.error(`No service worker at ${SW_PATH}`)
  process.exit(1)
}

const original = readFileSync(SW_PATH, "utf8")

// Drop a guard written by a previous run, so repeating this is idempotent.
const withoutPrevious = original.startsWith(MARKER)
  ? original.slice(original.indexOf("\n", original.indexOf("});")) + 1)
  : original

const guard = [
  MARKER,
  "// API responses must reach the network. The cached alternative is a session that outlives its",
  "// cookie: the reader signs out, reloads, and the worker hands back the old signed-in answer.",
  `var RIVEN_API = ${JSON.stringify(API_PATHS)};`,
  "self.addEventListener('fetch', function (event) {",
  "  var url = new URL(event.request.url);",
  "  if (url.origin !== self.location.origin) return;",
  "  for (var i = 0; i < RIVEN_API.length; i++) {",
  "    if (url.pathname.indexOf(RIVEN_API[i]) === 0) {",
  "      event.respondWith(fetch(event.request));",
  "      return;",
  "    }",
  "  }",
  "});",
  "",
].join("\n")

const next = guard + withoutPrevious
if (next === original) {
  console.log("sw-passthrough: the worker already passes API calls through")
} else {
  writeFileSync(SW_PATH, next, "utf8")
  console.log("sw-passthrough: API calls now bypass the service worker cache")
}
