#!/usr/bin/env node
/**
 * Regenerates `webapp/src/components/sf-symbols.tsx` from the vendored SF Symbols sources.
 *
 * Usage:
 *   node scripts/icons.mjs fetch   # download the package into .iconwork/ (needs the npm registry)
 *   node scripts/icons.mjs build   # rewrite sf-symbols.tsx from .iconwork/package
 *   node scripts/icons.mjs check   # verify the committed file matches the manifest (no writes)
 *
 * --------------------------------------------------------------------------------------------
 * Why SF Symbols
 * --------------------------------------------------------------------------------------------
 * The interface follows the Apple HIG iconography: one monochrome family with a single optical
 * weight, drawn on each symbol's own bounding box and rendered at `currentColor`. The package
 * (`sf-symbols-lib`, MIT) ships one module per symbol; this script extracts the path markup and
 * the viewBox into a small committed module so the app never depends on a package at runtime.
 *
 * Two normalisations are applied while extracting:
 *   - the invisible bounding-box `<rect opacity="0">` placeholder is dropped; the viewBox already
 *     carries the box, and the rect only adds a dead node per icon
 *   - `fill-opacity="0.85"` is dropped so glyphs render at full opacity, matching how SF Symbols
 *     draw in monochrome
 */

import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const VENDOR = join(ROOT, ".iconwork")
const SRC = join(VENDOR, "package", "dist", "monochrome", "icons")
const OUT = join(ROOT, "webapp", "src", "components", "sf-symbols.tsx")

const PKG_VERSION = "2.0.1"

/** SF Symbols exported to the app, in the order they appear in the generated module. */
const GLYPHS = [
  "SFCircleFill",
  "SFCircle",
  "SFStar",
  "SFStarFill",
  "SFTray",
  "SFMagnifyingglass",
  "SFPlus",
  "SFArrowClockwiseCircle",
  "SFGearshape",
  "SFChevronRight",
  "SFChevronLeft",
  "SFArrowLeft",
  "SFArrowUpRightSquare",
  "SFSafari",
  "SFLine3Horizontal",
  "SFXmark",
  "SFSquare3Layers3d",
  "SFCheckmark",
  "SFCheckmarkCircle",
  "SFTrash",
  "SFPencil",
  "SFSquareAndPencil",
  "SFArrowUpDocument",
  "SFArrowDownDocument",
  "SFTextAlignleft",
  "SFSunMax",
  "SFMoon",
  "SFDesktopcomputer",
  "SFRectanglePortraitAndArrowRight",
  "SFDotRadiowavesLeftAndRight",
  "SFPerson",
  "SFInfoCircle",
  "SFExclamationmarkTriangle",
  "SFKeyboard",
  "SFPhoto",
  "SFVideo",
  "SFBubbleLeftAndBubbleRight",
  "SFLock",
  "SFEyeSlash",
  "SFDocumentOnDocument",
  "SFFolder",
  "SFFolderFill",
  "SFFolderBadgeMinus",
  "SFMinusCircle",
  "SFEnvelopeOpen",
  "SFLink",
  "SFTextBadgePlus",
  "SFPlayFill",
  "SFArrowForwardFolder",
  "SFEllipsis",
  "SFSquareAndArrowUp",
  "SFTextformat",
  "SFEnvelope",
  "SFSquare3Layers3dMiddleFilled",
  "SFArrowUpArrowDownCircle",
  "SFArrowUpArrowDownCircleFill",
  "SFTextDocument",
  "SFTextDocumentFill",
  "SFBubbleLeftAndBubbleRightFill",
  "SFPhotoFill",
  "SFVideoFill",
  "SFGearshapeFill",
  "SFSunMaxFill",
  "SFMoonFill",
  "SFPersonFill",
  "SFInfoCircleFill",
  "SFKeyboardFill",
  "SFLockFill",
  "SFTrayFill",
  "SFCheckmarkCircleFill",
]

/** Reads one symbol module and returns its viewBox and inner SVG markup. */
function readSymbol(name) {
  const file = join(SRC, `${name}.js`)
  if (!existsSync(file)) {
    throw new Error(`missing symbol source: ${file}\nrun \`node scripts/icons.mjs fetch\``)
  }
  const source = readFileSync(file, "utf8")
  const match = /const \w+ = ('(?:[^'\\]|\\.)*'), \w+ = "([^"]+)"/.exec(source)
  if (!match) throw new Error(`unexpected module shape in ${file}`)
  const literal = match[1]
  const viewBox = match[2]
  if (literal.includes("\\") || literal.includes('\\"')) {
    throw new Error(`escaped characters in ${name}: handle them before vendoring`)
  }
  let body = literal.slice(1, -1)
  body = body.replace(/<rect\b[^>]*\/>/g, "")
  body = body.replace(/ fill-opacity="[^"]*"/g, "")
  if (/\bstyle=/.test(body)) throw new Error(`inline style in ${name}`)
  if (body.length < 30) throw new Error(`suspiciously short markup in ${name}`)
  return { viewBox, body }
}

function render() {
  const lines = []
  lines.push("/**")
  lines.push(" * SF Symbols, vendored.")
  lines.push(" *")
  lines.push(" * GENERATED FILE — do not edit by hand. Run `node scripts/icons.mjs build`.")
  lines.push(" *")
  lines.push(" * One monochrome symbol per export, drawn on its own bounding box and filled with")
  lines.push(" * `currentColor`. The box is the symbol's own viewBox, so a wide glyph such as the tray keeps")
  lines.push(" * its proportions instead of being stretched onto a square grid.")
  lines.push(" */")
  lines.push("")
  lines.push('import { createGlyph } from "./icon-base"')
  lines.push("")

  for (const name of GLYPHS) {
    const { viewBox, body } = readSymbol(name)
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
    console.log("sf-symbols-lib: already extracted")
    return
  }
  mkdirSync(VENDOR, { recursive: true })
  const spec = `sf-symbols-lib@${PKG_VERSION}`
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
  execFileSync("tar", ["-xzf", tarball, "-C", VENDOR])
  console.log(`extracted into ${SRC}`)
}

function check() {
  if (render() !== readFileSync(OUT, "utf8")) {
    console.error("sf-symbols.tsx is stale: run `node scripts/icons.mjs build`")
    process.exit(1)
  }
  console.log(`sf-symbols.tsx matches manifest (${GLYPHS.length} glyphs)`)
}

const command = process.argv[2] ?? "build"
if (command === "fetch") fetchSources()
else if (command === "build") {
  writeFileSync(OUT, render(), "utf8")
  console.log(`wrote ${OUT} (${GLYPHS.length} glyphs)`)
} else if (command === "check") check()
else {
  console.error(`unknown command: ${command}\nexpected one of: fetch, build, check`)
  process.exit(2)
}
