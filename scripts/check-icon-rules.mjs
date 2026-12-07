#!/usr/bin/env node
/**
 * Cross-language rule check: the icon markers the server and the client must agree on.
 *
 * Why this exists: whether a picture is a UI glyph or article content is decided twice — once in
 * `internal/handlers/api_v1.go` when the server picks a lead picture, and once in
 * `webapp/src/lib/sanitize.ts` when the reader draws the body. The two languages cannot share a
 * constant, so the lists are kept in sync by hand and drift silently. A marker present on only one
 * side makes a glyph disappear from one surface and survive in the other: a 16px camera icon that
 * reaches the reading column, or a real picture the client deletes after the server listed it.
 *
 * The check reads both sources and compares the marker arrays. It fails on any difference.
 *
 * Usage:
 *   node scripts/check-icon-rules.mjs        # exit 1 when the two lists differ
 */

import fs from "node:fs"
import path from "node:path"

const ROOT = path.resolve(import.meta.dirname, "..")
const GO_FILE = path.join(ROOT, "internal", "handlers", "api_v1.go")
const TS_FILE = path.join(ROOT, "webapp", "src", "lib", "sanitize.ts")

/** Reads the string literals of a Go `var name = []string{…}` declaration. */
function readGoMarkers(source, name) {
  const declaration = new RegExp(`var\\s+${name}\\s*=\\s*\\[\\]string\\{([^}]*)\\}`).exec(source)
  if (!declaration) return null
  return [...declaration[1].matchAll(/"([^"]*)"/g)].map((match) => match[1])
}

/** Reads the string literals of a TS `const name = […]` declaration. */
function readTsMarkers(source, name) {
  const declaration = new RegExp(`const\\s+${name}\\s*(?::[^=]+)?=\\s*\\[([^\\]]*)\\]`).exec(source)
  if (!declaration) return null
  return [...declaration[1].matchAll(/"([^"]*)"/g)].map((match) => match[1])
}

function main() {
  let goSource
  let tsSource
  try {
    goSource = fs.readFileSync(GO_FILE, "utf8")
    tsSource = fs.readFileSync(TS_FILE, "utf8")
  } catch (error) {
    console.error(`FAILED cannot read a source file: ${error.message}`)
    process.exit(1)
  }

  const goMarkers = readGoMarkers(goSource, "iconAssetMarkers")
  const tsMarkers = readTsMarkers(tsSource, "ICON_ASSETS")

  if (goMarkers === null) {
    console.error("FAILED iconAssetMarkers not found in internal/handlers/api_v1.go")
    process.exit(1)
  }
  if (tsMarkers === null) {
    console.error("FAILED ICON_ASSETS not found in webapp/src/lib/sanitize.ts")
    process.exit(1)
  }

  const goSet = new Set(goMarkers)
  const tsSet = new Set(tsMarkers)
  const onlyGo = goMarkers.filter((marker) => !tsSet.has(marker))
  const onlyTs = tsMarkers.filter((marker) => !goSet.has(marker))

  if (onlyGo.length === 0 && onlyTs.length === 0) {
    console.log(`icon rules  ok — ${goMarkers.length} marker(s) identical on both sides`)
    return
  }

  console.error("FAILED the server and the client disagree on what counts as an icon")
  if (onlyGo.length > 0) {
    console.error(`  only in ${path.relative(ROOT, GO_FILE)}: ${onlyGo.join(", ")}`)
  }
  if (onlyTs.length > 0) {
    console.error(`  only in ${path.relative(ROOT, TS_FILE)}: ${onlyTs.join(", ")}`)
  }
  console.error("  a marker on one side only makes a glyph vanish from one surface and survive in the other")
  process.exit(1)
}

main()
