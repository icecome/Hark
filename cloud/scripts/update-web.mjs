#!/usr/bin/env node
/**
 * Refreshes web/ from the Folo renderer build.
 *
 * The server directory is self-contained for deployment: it holds the built renderer so the
 * Docker image needs nothing but this directory. Rebuilding the renderer needs the full monorepo
 * (a 400 MB clone and a multi-minute install), so it is a deliberate, separate step rather than
 * something the image build does every time.
 *
 *   node scripts/update-web.mjs
 *   node scripts/update-web.mjs --build    # also run vite build first
 */

import { spawnSync } from "node:child_process"
import { cpSync, existsSync, rmSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")
const REPO = join(ROOT, "..", "repo")
const DESKTOP = join(REPO, "apps", "desktop")
const OUT = join(DESKTOP, "out", "web")
const DEST = join(ROOT, "web")

const build = process.argv.includes("--build")

if (!existsSync(REPO)) {
  console.error(`The Folo checkout is missing: ${REPO}`)
  console.error("web/ is already committed, so deployment does not need this script.")
  process.exit(1)
}

if (build) {
  console.log("Building the renderer (this takes a few minutes)...")
  const res = spawnSync("pnpm", ["exec", "vite", "build"], {
    cwd: DESKTOP,
    stdio: "inherit",
    shell: true,
    env: {
      ...process.env,
      WEB_BUILD: "1",
      // The client's API base is baked in at build time. A relative base means "same origin",
      // which is what a single-container deployment wants.
      // A relative base fails the client's z.string().url() validation at start-up, so a valid
      // placeholder is baked in and brand.mjs rewrites the runtime injection to location.origin.
      VITE_API_URL: "http://localhost",
      VITE_WEB_URL: "http://localhost",
      // Upstream pins a pnpm version that does not exist on the public registry.
      npm_config_manage_package_manager_versions: "false",
    },
  })
  if (res.status !== 0) {
    console.error("The renderer build failed; web/ was left untouched.")
    process.exit(res.status ?? 1)
  }
}

if (!existsSync(OUT)) {
  console.error(`No renderer build at ${OUT}. Run with --build, or build it in the repo first.`)
  process.exit(1)
}

const index = join(OUT, "index.html")
if (!existsSync(index)) {
  console.error(`${index} is missing; the build is incomplete.`)
  process.exit(1)
}

// A sanity check on the baked-in API base: an absolute URL here means the build will call some
// other host, which is almost never what a self-hosted deployment wants.
const html = readFileSync(index, "utf8")
const absolute = html.match(/https?:\/\/(?!www\.w3\.org)[^"'\s]+/g)
if (absolute && absolute.length > 0) {
  console.warn(`warning: index.html references absolute URLs, e.g. ${absolute[0]}`)
  console.warn("         rebuild with VITE_API_URL=/ VITE_WEB_URL=/ if the app calls the wrong host")
}

rmSync(DEST, { recursive: true, force: true })
cpSync(OUT, DEST, { recursive: true })

const entries = readdirSync(DEST)
console.log(`web/ refreshed from ${OUT}`)
console.log(`  ${entries.length} top-level entries, ${readdirSync(join(DEST, "assets")).length} assets`)

// The fresh build carries the upstream product's SEO block; rewrite it for self-hosting. Doing
// this here rather than by hand is what keeps the rewrite after every rebuild.
const brand = spawnSync(process.execPath, [join(ROOT, "scripts", "brand.mjs")], { stdio: "inherit" })
if (brand.status !== 0) {
  console.error("The brand rewrite failed; web/ still has the upstream metadata.")
  process.exit(brand.status ?? 1)
}

// The worker must not answer API calls from cache, or a signed-out session keeps coming back.
const sw = spawnSync(process.execPath, [join(ROOT, "scripts", "sw-passthrough.mjs")], { stdio: "inherit" })
if (sw.status !== 0) {
  console.error("The service worker passthrough failed; sign-out may not stick.")
  process.exit(sw.status ?? 1)
}
