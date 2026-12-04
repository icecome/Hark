#!/usr/bin/env node
/**
 * Renders a before/after sheet: the committed weight-400 glyphs against the weight-300 set, at
 * 1:1 CSS pixels on both a light and the app's reading backgrounds.
 *
 * Why a second renderer: the app's surfaces are warm apple greys, not white, and a hairline glyph
 * that reads fine on pure white can disappear on `--hs-surface-3` at 13px. The sheet therefore
 * reproduces those two backgrounds instead of a neutral one.
 *
 * Standalone (no React, no build) so the comparison can be run before the app compiles. It reads
 * the pre-swap file from git, so it only makes sense while the old version is still in history.
 *
 * Usage:
 *   node scripts/icons-compare.mjs [old-ref]     # default ref: HEAD
 */

import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const REF = process.argv[2] ?? "HEAD"
const OUT = resolve(ROOT, ".iconwork/compare.html")
const CURRENT = resolve(ROOT, "webapp/src/components/material-symbols.tsx")

// Tolerates both layouts: the pre-swap file broke the call across three lines, the generated one
// keeps `createGlyph(` on the export line. Both end the call with a closing paren.
const PARSE = /export const (MS\w+) = createGlyph\(\s*"(\w+)",\s*"([^"]+)",?\s*\)/g

function parse(source) {
  return [...source.matchAll(PARSE)].map(([, name, label, d]) => ({ name, label, d }))
}

const before = parse(
  execFileSync("git", ["show", `${REF}:webapp/src/components/material-symbols.tsx`], {
    cwd: ROOT,
    encoding: "utf8",
  }),
)
const after = parse(readFileSync(CURRENT, "utf8"))

if (before.length === 0 || after.length === 0) {
  console.error(`parse failed: ${before.length} old, ${after.length} new`)
  process.exit(1)
}

const byName = new Map(after.map((g) => [g.name, g]))

// Sizes that actually occur: 13-14 in chips and the caret, 15-17 in toolbar and rail, 20 in the
// rail view rows. 28 is only shown so the outline quality is visible when zoomed.
const SIZES = [14, 16, 20, 28]

function glyph(d, size) {
  return `<svg width="${size}" height="${size}" viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`
}

const rows = before
  .map((old) => {
    const next = byName.get(old.name)
    if (!next) return ""
    const cells = SIZES.map(
      (size) =>
        `<td class="before">${glyph(old.d, size)}</td><td class="after">${glyph(next.d, size)}</td>`,
    ).join("")
    return `<tr><th scope="row">${old.label}</th>${cells}</tr>`
  })
  .join("\n")

const sizeHeaders = SIZES.map((s) => `<th colspan="2">${s}px</th>`).join("")

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>图标替换对照 — 400 与 300</title>
<style>
  /* The app's own surface tones, so the judgement matches what ships. */
  :root { color-scheme: light; --ink:#1d1d1f; --dim:#6e6e73; --line:rgb(0 0 0 / .08);
          --white:#fff; --surface-2:#f7f7f8; --surface-3:#efeff1; }
  body { margin:0; padding:28px 30px 40px; background:var(--white); color:var(--ink);
         font:400 13px/1.45 -apple-system, "SF Pro Text", "Segoe UI", system-ui, sans-serif; }
  h1 { font-size:17px; font-weight:590; margin:0 0 6px; letter-spacing:-.01em; }
  p { color:var(--dim); margin:0 0 18px; font-size:12px; max-width:760px; }
  table { border-collapse:separate; border-spacing:0; }
  th, td { padding:5px 10px; vertical-align:middle; text-align:center; }
  thead th { font-size:10px; letter-spacing:.05em; text-transform:uppercase; color:var(--dim); font-weight:560; }
  th[scope="row"] { text-align:right; font-weight:400; font-size:11px; color:var(--dim); min-width:120px;
                    border-right:1px solid var(--line); }
  td.before { background:var(--surface-3); color:#8a8a8e; }
  td.after  { background:var(--surface-2); color:#0071e3; }
  tbody tr:nth-child(even) td.before { background:#e8e8ea; }
  tbody tr:nth-child(even) td.after  { background:#f0f0f2; }
</style>
</head>
<body>
<h1>图标替换对照</h1>
<p>每一栏两个尺寸并排：左为替换前（Material Symbols Rounded weight 400，内建实心轮廓与较粗笔画），右为替换后（weight 300，细笔画）。表格底色取自应用自身的 surface-2 / surface-3，便于判断细笔画在灰底上是否还看得清。</p>
<table>
<thead>
<tr><th></th>${sizeHeaders}</tr>
<tr><th></th>${SIZES.map(() => '<th>前</th><th>后</th>').join("")}</tr>
</thead>
<tbody>
${rows}
</tbody>
</table>
</body>
</html>
`

writeFileSync(OUT, html, "utf8")
const changed = before.filter((g) => byName.get(g.name)?.d !== g.d).length
console.log(`wrote ${OUT} (${before.length} glyphs, ${changed} paths changed)`)
