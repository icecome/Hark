#!/usr/bin/env node
/**
 * Renders every glyph in `material-symbols.tsx` to a standalone HTML sheet for visual review.
 *
 * Why: swapping an optical weight is a judgement about how the set reads at 12-20px, and that
 * cannot be made from path data. Open the written file in a browser (or screenshot it) and look at
 * the row at each size.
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
const SOURCE = resolve(ROOT, "webapp", "src", "components", "material-symbols.tsx")
const OUT = resolve(ROOT, process.argv[2] ?? ".iconwork/preview.html")

const source = readFileSync(SOURCE, "utf8")

// Matches both emitted shapes: single-path exports, and the two-state exports whose second
// argument is an `{ outline, solid }` object literal.
const SINGLE = /export const (MS\w+) = createGlyph\("(\w+)", "([^"]+)"\)/g
const DUAL = /export const (MS\w+) = createGlyph\("(\w+)", \{\s*outline: "([^"]+)",\s*solid: "([^"]+)",\s*\}\)/g

const glyphs = [
  ...[...source.matchAll(SINGLE)].map(([, name, label, d]) => ({ name, label, d, solid: null })),
  ...[...source.matchAll(DUAL)].map(([, name, label, outline, solid]) => ({
    name,
    label,
    d: outline,
    solid,
  })),
]

if (glyphs.length === 0) {
  console.error(`no glyphs parsed from ${SOURCE}`)
  process.exit(1)
}

const SIZES = [13, 16, 20, 28]

function svg(d, size) {
  return `<svg width="${size}" height="${size}" viewBox="0 -960 960 960" fill="currentColor" fill-rule="evenodd" aria-hidden="true" style="vertical-align:middle;flex-shrink:0"><path d="${d}"/></svg>`
}

const rows = glyphs
  .map(({ name, label, d, solid }) => {
    const cells = SIZES.map(
      (size) => `<td class="cell"><span class="glyph">${svg(d, size)}</span><span class="px">${size}</span></td>`,
    ).join("")
    // The solid state ships beside the outline at the two working sizes, because the whole point
    // of the set is that the pair reads as one shape turning on.
    const stateCells = solid
      ? [16, 20]
          .map(
            (size) =>
              `<td class="cell state"><span class="glyph on">${svg(solid, size)}</span><span class="px">${size}</span></td>`,
          )
          .join("")
      : '<td class="cell"></td><td class="cell"></td>'
    return `<tr><th scope="row"><code>${name}</code><span class="lbl">${label}</span></th>${cells}${stateCells}</tr>`
  })
  .join("\n")

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>Riven icon sheet — Material Symbols Rounded, weight 300</title>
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
  .glyph.on { color:#0071e3; background:rgb(0 113 227 / .1); }
  .px { display:block; color:var(--dim); font-size:10px; margin-top:4px; text-align:center; }
</style>
</head>
<body>
<h1>图标对照表 · Material Symbols Rounded · weight 300</h1>
<p class="note">${glyphs.length} 个 glyph。前四栏是常态（细线条）在 13 / 16 / 20 / 28px 下的样子，后两栏是同一形状的实心态（16 / 20px）。生成自 <code>webapp/src/components/material-symbols.tsx</code>。</p>
<table>
<thead><tr><th>glyph</th><th>13</th><th>16</th><th>20</th><th>28</th><th>16 态</th><th>20 态</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
</body>
</html>
`

writeFileSync(OUT, html, "utf8")
console.log(`wrote ${OUT} (${glyphs.length} glyphs)`)
