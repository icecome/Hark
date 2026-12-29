#!/usr/bin/env node
/**
 * Renders every glyph in `sf-symbols.tsx` to a standalone HTML sheet for visual review.
 *
 * Why: judging the set at 12-20px cannot be made from path data. Open the written file in a
 * browser (or screenshot it) and look at the row at each size.
 *
 * Usage:
 *   node scripts/icons-preview.mjs            # writes .iconwork/preview.html
 *   node scripts/icons-preview.mjs out.html   # writes to a chosen path
 *
 * The sheet shows each glyph at 13 / 16 / 20 / 28px on light and dark surfaces, which are the four
 * sizes and two backgrounds the interface actually uses.
 */

import { readFileSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const SOURCE = resolve(ROOT, "webapp", "src", "components", "sf-symbols.tsx")
const OUT = resolve(ROOT, process.argv[2] ?? ".iconwork/preview.html")

const source = readFileSync(SOURCE, "utf8")

// Each export is `createGlyph("Name", { viewBox: "...", body: '<g>...</g>' })`. The body uses
// single quotes because every path in the vendored set does.
const SYMBOL = /export const (SF\w+) = createGlyph\("(\w+)", \{\s*viewBox: "([^"]+)",\s*body: '([^']+)',\s*\}\)/g

const glyphs = [...source.matchAll(SYMBOL)].map(([, name, label, viewBox, body]) => ({
  name,
  label,
  viewBox,
  body,
}))

if (glyphs.length === 0) {
  console.error(`no glyphs parsed from ${SOURCE}`)
  process.exit(1)
}

const SIZES = [13, 16, 20, 28]

function svg(glyph, size) {
  return `<svg width="${size}" height="${size}" viewBox="${glyph.viewBox}" fill="currentColor" aria-hidden="true" style="vertical-align:middle;flex-shrink:0">${glyph.body}</svg>`
}

const rows = glyphs
  .map((glyph) => {
    const cells = SIZES.map(
      (size) => `<td class="cell"><span class="glyph">${svg(glyph, size)}</span><span class="px">${size}</span></td>`,
    ).join("")
    return `<tr><th scope="row"><code>${glyph.name}</code><span class="lbl">${glyph.viewBox}</span></th>${cells}</tr>`
  })
  .join("\n")

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>Hark icon sheet — SF Symbols, monochrome</title>
<style>
  :root { color-scheme: light dark; --ink:#1d1d1f; --dim:#6e6e73; --line:rgb(0 0 0 / .08); --bg:#fff; --bg2:#f5f5f7; }
  @media (prefers-color-scheme: dark) {
    :root { --ink:#f5f5f7; --dim:#98989d; --line:rgb(255 255 255 / .1); --bg:#1e1e1e; --bg2:#262628; }
  }
  body { margin:0; padding:32px 28px 64px; background:var(--bg); color:var(--ink);
         font:400 13px/1.45 -apple-system, "SF Pro Text", "Segoe UI", system-ui, sans-serif; }
  h1 { font-size:20px; font-weight:590; letter-spacing:-.01em; margin:0 0 4px; }
  p.note { color:var(--dim); margin:0 0 24px; }
  table { border-collapse:collapse; }
  th, td { border-bottom:1px solid var(--line); padding:7px 10px; text-align:left; vertical-align:middle; }
  thead th { font-weight:560; color:var(--dim); font-size:11px; letter-spacing:.04em; text-transform:uppercase; }
  th[scope="row"] { min-width:230px; font-weight:400; }
  th[scope="row"] code { font:400 12px/1 ui-monospace, "SF Mono", Consolas, monospace; }
  th[scope="row"] .lbl { display:block; color:var(--dim); font-size:11px; margin-top:3px; }
  .cell { width:96px; }
  .glyph { display:inline-grid; place-items:center; width:40px; height:40px; border-radius:12px; background:var(--bg2); }
  .px { display:block; color:var(--dim); font-size:10px; margin-top:4px; text-align:center; }
</style>
</head>
<body>
<h1>图标对照表 · SF Symbols · monochrome</h1>
<p class="note">${glyphs.length} 个 symbol。每行是同一 symbol 在 13 / 16 / 20 / 28px 下的样子，下方小字是该 symbol 自带的 viewBox。生成自 <code>webapp/src/components/sf-symbols.tsx</code>。</p>
<table>
<thead><tr><th>symbol</th><th>13</th><th>16</th><th>20</th><th>28</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
</body>
</html>
`

writeFileSync(OUT, html, "utf8")
console.log(`wrote ${OUT} (${glyphs.length} glyphs)`)
