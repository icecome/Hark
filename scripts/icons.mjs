#!/usr/bin/env node
/**
 * Regenerates `webapp/src/components/remix-icons.tsx` from the vendored Remix Icon sources.
 *
 * Usage:
 *   node scripts/icons.mjs fetch   # download the package into .iconwork/ (needs the npm registry)
 *   node scripts/icons.mjs build   # rewrite remix-icons.tsx from .iconwork/remixicon/package
 *   node scripts/icons.mjs check   # verify the committed file matches the manifest (no writes)
 *
 * --------------------------------------------------------------------------------------------
 * Why Remix Icon
 * --------------------------------------------------------------------------------------------
 * Every glyph is drawn on the same 24x24 grid with a 2px optical line weight, in a filled
 * `currentColor` treatment. Unlike tight-per-glyph bounding boxes, this gives one shared optical
 * canvas out of the box: plus/chevron/xmark and tray/folder keep their intended relative sizes
 * without rescaling. Line and Fill variants share the same silhouette, so a state toggle can switch
 * shape instead of only colour. `remixicon` is vendored at build time under the Remix Icon License
 * v1.0 (see THIRD-PARTY-NOTICES.md — note §3.3 forbids using glyphs as a logo/brand mark, so the
 * product's BrandMark stays custom); the app ships only the selected paths, never a webfont or a
 * runtime package dependency.
 *
 * Manifest entries are `[base, form]` where `base` is the `<base>[-<form>].svg` stem and form is
 *   "pair"  -> both `-line` and `-fill` are exported
 *   "line"  -> only `-line`
 *   "fill"  -> only `-fill`
 *   "plain" -> an unsuffixed glyph (e.g. `text-block.svg`, `align-left.svg`)
 */

import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const VENDOR = join(ROOT, ".iconwork", "remixicon")
const SRC = join(VENDOR, "package", "icons")
const OUT = join(ROOT, "webapp", "src", "components", "remix-icons.tsx")

const PKG_VERSION = "4.9.1"

/** Remix Icon glyphs exported to the app, in the order they appear in the generated module. */
const GLYPHS = [
  ["circle", "pair"],
  ["star", "pair"],
  ["inbox", "pair"],
  ["search", "line"],
  ["add", "line"],
  ["refresh", "line"],
  ["settings-3", "pair"],
  ["arrow-right-s", "line"],
  ["arrow-left-s", "line"],
  ["arrow-left", "line"],
  ["external-link", "line"],
  ["compass-3", "line"],
  ["menu", "line"],
  ["close", "line"],
  ["stack", "pair"],
  ["check", "line"],
  ["checkbox-circle", "pair"],
  ["delete-bin", "line"],
  ["pencil", "line"],
  ["edit-box", "line"],
  ["upload", "line"],
  ["download", "line"],
  ["align-left", "plain"],
  ["file-text", "pair"],
  ["sun", "pair"],
  ["moon", "pair"],
  ["computer", "line"],
  ["logout-box", "line"],
  ["rss", "line"],
  ["user", "pair"],
  ["information", "pair"],
  ["alert", "line"],
  ["keyboard", "pair"],
  ["image", "pair"],
  ["video", "pair"],
  ["chat-3", "pair"],
  ["lock", "pair"],
  ["eye-off", "line"],
  ["file-copy", "line"],
  ["folder", "line"],
  ["folder-open", "line"],
  ["folder-reduce", "line"],
  ["indeterminate-circle", "line"],
  ["mail-open", "line"],
  ["mail", "line"],
  ["link", "plain"],
  ["play-list-add", "line"],
  ["play", "fill"],
  ["folder-transfer", "line"],
  ["more-2", "line"],
  ["share-2", "line"],
  ["arrow-up-down", "pair"],
  ["text-block", "plain"],
]

function camel(base) {
  return base
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("")
}

function findSvg(name) {
  const stack = [SRC]
  while (stack.length > 0) {
    const dir = stack.pop()
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) stack.push(path)
      else if (entry.name === `${name}.svg`) return path
    }
  }
  throw new Error(`missing glyph source: ${name}.svg\nrun \`node scripts/icons.mjs fetch\``)
}

/** Reads one Remix SVG and returns its viewBox and inner markup. */
function readGlyph(base, form) {
  const file = findSvg(form === "plain" ? base : `${base}-${form}`)
  const source = readFileSync(file, "utf8").trim()
  const match = /^<svg\b([^>]*)>([\s\S]*)<\/svg>$/.exec(source)
  if (!match) throw new Error(`unexpected SVG shape in ${file}`)
  const attrs = match[1]
  const viewBox = /viewBox="([^"]+)"/.exec(attrs)?.[1]
  if (viewBox !== "0 0 24 24") throw new Error(`unexpected viewBox in ${file}: ${viewBox}`)
  const body = match[2].replace(/\s*\n\s*/g, "").trim()
  if (/\bstyle=|<style\b/.test(body)) throw new Error(`inline style in ${file}`)
  if (!body.startsWith("<path") || body.length < 30) throw new Error(`suspiciously short markup in ${file}`)
  return { viewBox, body }
}

function exportsFor() {
  const entries = []
  for (const [base, form] of GLYPHS) {
    const forms = form === "pair" ? ["line", "fill"] : [form]
    for (const f of forms) {
      const name = `Ri${camel(base)}${f === "plain" ? "" : f.charAt(0).toUpperCase() + f.slice(1)}`
      entries.push({ name, ...readGlyph(base, f) })
    }
  }
  return entries
}

function render() {
  const entries = exportsFor()
  const lines = []
  lines.push("/**")
  lines.push(" * Remix Icon, vendored.")
  lines.push(" *")
  lines.push(" * GENERATED FILE — do not edit by hand. Run `node scripts/icons.mjs build`.")
  lines.push(" *")
  lines.push(" * One monochrome glyph per export, drawn on Remix's shared 24x24 grid and filled with")
  lines.push(" * `currentColor`. Line and Fill variants share a silhouette so a state toggle can change")
  lines.push(" * shape as well as colour. The markup is extracted from `remixicon` by `scripts/icons.mjs`.")
  lines.push(" */")
  lines.push("")
  lines.push('import { createGlyph } from "./icon-base"')
  lines.push("")

  for (const { name, viewBox, body } of entries) {
    lines.push(`/** ${name} */`)
    lines.push(`export const ${name} = createGlyph(${JSON.stringify(name)}, {`)
    lines.push(`  viewBox: ${JSON.stringify(viewBox)},`)
    lines.push(`  body: '${body}',`)
    lines.push("})")
    lines.push("")
  }

  return lines.join("\n")
}

function fetchSources() {
  if (existsSync(SRC)) {
    console.log("remixicon: already extracted")
    return
  }
  mkdirSync(VENDOR, { recursive: true })
  const spec = `remixicon@${PKG_VERSION}`
  console.log(`npm pack ${spec}`)
  const tarball = execFileSync("npm", ["pack", spec, "--silent"], {
    cwd: VENDOR,
    encoding: "utf8",
    shell: process.platform === "win32",
  })
    .trim()
    .split(/\r?\n/)
    .pop()
  if (!tarball) throw new Error(`npm pack produced no filename for ${spec}`)
  execFileSync("tar", ["-xzf", tarball, "-C", VENDOR], { cwd: VENDOR })
  console.log(`extracted into ${SRC}`)
}

function check() {
  if (render() !== readFileSync(OUT, "utf8")) {
    console.error("remix-icons.tsx is stale: run `node scripts/icons.mjs build`")
    process.exit(1)
  }
  console.log(`remix-icons.tsx matches manifest (${exportsFor().length} glyphs)`)
}

const command = process.argv[2] ?? "build"
if (command === "fetch") fetchSources()
else if (command === "build") {
  writeFileSync(OUT, render(), "utf8")
  console.log(`wrote ${OUT} (${exportsFor().length} glyphs)`)
} else if (command === "check") check()
else {
  console.error(`unknown command: ${command}\nexpected one of: fetch, build, check`)
  process.exit(2)
}
