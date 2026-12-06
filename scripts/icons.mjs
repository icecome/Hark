#!/usr/bin/env node
/**
 * Regenerates `webapp/src/components/material-symbols.tsx` from vendored Material Symbols Rounded
 * sources.
 *
 * Usage:
 *   node scripts/icons.mjs fetch   # download the weights into .iconwork/ (needs the npm registry)
 *   node scripts/icons.mjs build   # rewrite material-symbols.tsx from .iconwork/
 *   node scripts/icons.mjs check   # verify the committed file matches the manifest (no writes)
 *
 * --------------------------------------------------------------------------------------------
 * Weight policy: solid first
 * --------------------------------------------------------------------------------------------
 * A weight-300 outline reads as thin at 13-16px, which is the size every control in this app
 * uses. The set therefore ships the weight-400 filled silhouette as the DEFAULT, and keeps the
 * heaviest available outline (weight 500) as the lighter alternative for the few places where a
 * fill would obscure a state, such as the read/unread dot pair.
 *
 * Two states per glyph:
 *
 *   `solid`    weight-400 `-fill` source. Closed, single mass, no inner contour.
 *   `outline`  weight-500 source. Drawn with even-odd so the inner contour stays open.
 *
 * Weight 300 is deliberately not used anywhere: it is the source of the "thin, weightless" reading
 * this set exists to correct.
 */

import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const VENDOR = join(ROOT, ".iconwork")
const OUT = join(ROOT, "webapp", "src", "components", "material-symbols.tsx")

const PKG_VERSION = "0.49.0"
const WEIGHTS = [300, 400, 500, 700]

/**
 * `name`    app-facing export
 * `stem`    Material file stem
 * `solid`   emit a solid state as well as the outline (Material ships a `-fill` variant)
 * `glyph`   false for the state pairs, whose exports are the two paths themselves rather than a
 *           component that switches: `MSCircle` + `MSCircleFill` are used side by side by callers
 *           that choose the state themselves.
 */
const GLYPHS = [
  { name: "MSInbox", stem: "inbox", solid: true },
  { name: "MSCircle", stem: "circle", solid: true },
  { name: "MSCircleFill", stem: "circle", solid: false, fillOnly: true },
  { name: "MSStar", stem: "star", solid: true },
  { name: "MSStarFill", stem: "star", solid: false, fillOnly: true },
  { name: "MSSearch", stem: "search", solid: false },
  { name: "MSAdd", stem: "add", solid: false },
  { name: "MSRefresh", stem: "refresh", solid: false },
  { name: "MSSettings", stem: "settings", solid: true },
  { name: "MSChevronRight", stem: "chevron_right", solid: false },
  { name: "MSChevronLeft", stem: "chevron_left", solid: false },
  { name: "MSArrowBack", stem: "arrow_back", solid: false },
  { name: "MSOpenInNew", stem: "open_in_new", solid: false },
  { name: "MSOpenInBrowser", stem: "open_in_browser", solid: false },
  { name: "MSMenu", stem: "menu", solid: false },
  { name: "MSClose", stem: "close", solid: false },
  { name: "MSLayers", stem: "layers", solid: true },
  { name: "MSCheck", stem: "check", solid: false },
  { name: "MSDelete", stem: "delete", solid: true },
  { name: "MSEdit", stem: "edit", solid: true },
  { name: "MSEditSquare", stem: "edit_square", solid: true },
  { name: "MSUpload", stem: "upload", solid: false },
  { name: "MSDownload", stem: "download", solid: false },
  { name: "MSSubject", stem: "subject", solid: false },
  { name: "MSLightMode", stem: "light_mode", solid: true },
  { name: "MSDarkMode", stem: "dark_mode", solid: true },
  { name: "MSDesktop", stem: "desktop_windows", solid: true },
  { name: "MSLogout", stem: "logout", solid: false },
  { name: "MSRss", stem: "rss_feed", solid: false },
  { name: "MSPerson", stem: "person", solid: true },
  { name: "MSGroup", stem: "group", solid: true },
  { name: "MSShield", stem: "shield", solid: true },
  { name: "MSInfo", stem: "info", solid: true },
  { name: "MSKeyboard", stem: "keyboard", solid: true },
  { name: "MSImage", stem: "image", solid: true },
  { name: "MSVideocam", stem: "videocam", solid: true },
  { name: "MSPlay", stem: "play_arrow", solid: true },
  { name: "MSMic", stem: "mic", solid: true },
  { name: "MSForum", stem: "forum", solid: true },
  { name: "MSLock", stem: "lock", solid: true },
  { name: "MSVisibilityOff", stem: "visibility_off", solid: true },
  { name: "MSCopy", stem: "content_copy", solid: true },
  { name: "MSFolder", stem: "folder", solid: true },
  { name: "MSFolderOpen", stem: "folder_open", solid: true },
  { name: "MSFolderOff", stem: "folder_off", solid: true },
  { name: "MSCreateFolder", stem: "create_new_folder", solid: true },
  { name: "MSUnsubscribe", stem: "unsubscribe", solid: true },
  { name: "MSDoneAll", stem: "done_all", solid: false },
  { name: "MSMarkRead", stem: "mark_email_read", solid: true },
  { name: "MSMarkUnread", stem: "mark_email_unread", solid: true },
  { name: "MSBookmark", stem: "bookmark", solid: true },
  { name: "MSBookmarkFill", stem: "bookmark", solid: false, fillOnly: true },
  { name: "MSLink", stem: "link", solid: false },
  { name: "MSArticle", stem: "article", solid: true },
  { name: "MSPlaylistAdd", stem: "playlist_add", solid: false },
  { name: "MSMoveFile", stem: "drive_file_move", solid: true },
  { name: "MSMore", stem: "more_horiz", solid: false },
  { name: "MSShare", stem: "share", solid: true },
  { name: "MSTitle", stem: "title", solid: false },
  { name: "MSWarning", stem: "warning", solid: true },
]

/** Exports that are a bare silhouette pair, chosen by the caller rather than by a state flag. */
const PAIRS = new Set(["MSCircle", "MSStar", "MSBookmark"])

/**
 * Weight for the open states.
 *
 * 700 is the heaviest optical weight Material ships for this family. It is needed because a large
 * class of Material glyphs — every single-stroke action symbol: refresh, check, add, close, menu,
 * play, the chevrons, more_horiz, done_all — has a `-fill` file that is byte-identical to the
 * ordinary one. There is no filled variant to switch to; the only way to give those glyphs more
 * presence is to take them at the thickest weight.
 *
 * 500 is the fallback for glyphs that do have a real `-fill` and therefore only need a lighter
 * alternative for the cases where a fill would hide a state (the read/unread ring).
 */
const OUTLINE_WEIGHT = 700
const FALLBACK_WEIGHT = 500

/**
 * True when Material actually draws a filled form: the `-fill` file differs from the plain one.
 * Byte equality means the "filled" file is just a copy of the outline, and using it would silently
 * render the same thin shape while the manifest claims a solid state.
 */
function hasRealFill(stem) {
  const plain = join(VENDOR, "w400", "package", "rounded", `${stem}.svg`)
  const filled = join(VENDOR, "w400", "package", "rounded", `${stem}-fill.svg`)
  if (!existsSync(plain) || !existsSync(filled)) return false
  return readFileSync(plain, "utf8") !== readFileSync(filled, "utf8")
}

function outline(stem) {
  const heavy = join(VENDOR, `w${OUTLINE_WEIGHT}`, "package", "rounded", `${stem}.svg`)
  if (existsSync(heavy)) return readPath(heavy)
  return readPath(join(VENDOR, `w${FALLBACK_WEIGHT}`, "package", "rounded", `${stem}.svg`))
}

function solid(stem) {
  if (!hasRealFill(stem)) {
    throw new Error(
      `no real solid form for ${stem}: its -fill file is identical to the outline, so the entry ` +
        `must set solid:false and rely on the weight-700 contour instead`,
    )
  }
  return readPath(join(VENDOR, "w400", "package", "rounded", `${stem}-fill.svg`))
}

function readPath(file) {
  if (!existsSync(file)) {
    throw new Error(`missing glyph source: ${file}\nrun \`node scripts/icons.mjs fetch\``)
  }
  const svg = readFileSync(file, "utf8")
  const paths = [...svg.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1])
  if (paths.length !== 1) throw new Error(`expected one path in ${file}, found ${paths.length}`)
  const [d] = paths
  if (!d || d.length < 30) throw new Error(`suspiciously short path in ${file}`)
  return d
}

function render() {
  const lines = []
  lines.push("/**")
  lines.push(" * Material Symbols Rounded, vendored.")
  lines.push(" *")
  lines.push(" * GENERATED FILE — do not edit by hand. Run `node scripts/icons.mjs build`.")
  lines.push(" *")
  lines.push(" * `solid` is the default state: the weight-400 filled silhouette, a closed mass with no")
  lines.push(" * inner contour. `outline` is the weight-500 contour, used where a fill would hide the")
  lines.push(" * state it is meant to show (the read/unread dot pair) or where the caller asks for it.")
  lines.push(" *")
  lines.push(" * Weight 300 is not used anywhere in this file. A hairline outline was the reason the set")
  lines.push(" * read as thin at the 13-16px sizes every control in this app uses.")
  lines.push(" *")
  lines.push(" * All paths live on Material's `0 -960 960 960` grid. Corners are curves in the path data,")
  lines.push(" * which is why the set stays soft at 13px where a stroked icon's mitred joins go angular.")
  lines.push(" */")
  lines.push("")
  lines.push('import { createGlyph } from "./icon-base"')
  lines.push("")

  for (const g of GLYPHS) {
    const display = g.name.replace(/^MS/, "")
    lines.push(`/** ${g.stem}${g.fillOnly ? "-fill" : ""} */`)
    if (g.fillOnly) {
      lines.push(`export const ${g.name} = createGlyph(${JSON.stringify(display)}, ${JSON.stringify(solid(g.stem))})`)
    } else if (!g.solid || PAIRS.has(g.name)) {
      lines.push(`export const ${g.name} = createGlyph(${JSON.stringify(display)}, ${JSON.stringify(outline(g.stem))})`)
    } else {
      lines.push(`export const ${g.name} = createGlyph(${JSON.stringify(display)}, {`)
      lines.push(`  outline: ${JSON.stringify(outline(g.stem))},`)
      lines.push(`  solid: ${JSON.stringify(solid(g.stem))},`)
      lines.push("})")
    }
    lines.push("")
  }

  return lines.join("\n")
}

function fetchSources() {
  mkdirSync(VENDOR, { recursive: true })
  for (const weight of WEIGHTS) {
    const dir = join(VENDOR, `w${weight}`)
    if (existsSync(join(dir, "package", "rounded"))) {
      console.log(`w${weight}: already extracted`)
      continue
    }
    mkdirSync(dir, { recursive: true })
    const spec = `@material-symbols/svg-${weight}@${PKG_VERSION}`
    console.log(`w${weight}: npm pack ${spec}`)
    const tarball = execFileSync("npm", ["pack", spec, "--silent"], {
      cwd: dir,
      encoding: "utf8",
      shell: process.platform === "win32",
    })
      .trim()
      .split(/\r?\n/)
      .pop()
    if (!tarball) throw new Error(`npm pack produced no filename for ${spec}`)
    execFileSync("tar", ["-xzf", tarball, "-C", dir])
    console.log(`w${weight}: extracted ${readdirSync(join(dir, "package", "rounded")).length} glyphs`)
  }
}

function check() {
  if (render() !== readFileSync(OUT, "utf8")) {
    console.error("material-symbols.tsx is stale: run `node scripts/icons.mjs build`")
    process.exit(1)
  }
  console.log(`material-symbols.tsx matches manifest (${GLYPHS.length} glyphs)`)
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
