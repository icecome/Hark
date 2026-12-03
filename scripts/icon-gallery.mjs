#!/usr/bin/env node
/**
 * Builds `webapp/src/__icon-gallery__/` into one static page and, optionally, screenshots it.
 *
 * Usage:
 *   node scripts/icon-gallery.mjs            # writes .iconwork/gallery/index.html
 *   node scripts/icon-gallery.mjs --shot     # also writes .iconwork/gallery/gallery.png
 *
 * Why esbuild directly: the gallery is a second entry over the same React components, and it must
 * not enter the app bundle. Vite is configured around `webapp/index.html`; adding a second HTML
 * entry there would ship the gallery to production. Bundling it separately keeps the app build
 * unaware of it.
 *
 * The screenshot path uses chrome-headless-shell from ms-playwright, which is on every machine that
 * can run the repo's own inspect.mjs, so no new dependency is introduced.
 */
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const WEBAPP = join(ROOT, "webapp")
const OUT = join(ROOT, ".iconwork", "gallery")

mkdirSync(OUT, { recursive: true })

// The platform binary is invoked directly. Going through npx.cmd swallows esbuild's diagnostics:
// a resolution error then surfaces only as an empty exit code 1 with no message.
const ESBUILD = join(
  WEBAPP,
  "node_modules",
  "@esbuild",
  `${process.platform}-${process.arch}`,
  process.platform === "win32" ? "esbuild.exe" : "esbuild",
)
execFileSync(
  ESBUILD,
  [
    join("src", "__icon-gallery__", "main.tsx"),
    "--bundle",
    "--jsx=automatic",
    "--minify",
    "--format=iife",
    `--outfile=${join(OUT, "bundle.js")}`,
  ],
  { cwd: WEBAPP, stdio: "inherit" },
)

// esbuild writes the extracted stylesheet beside the bundle. It is inlined into the HTML because
// the page is opened over file://, where a relative <link> to a second local file is fine but a
// module fetch is not — and one self-contained file is easier to hand to a reviewer.
const css = readFileSync(join(OUT, "bundle.css"), "utf8")

const template = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="light dark">
<title>Riven 图标画廊</title>
<style>${css}</style>
</head>
<body>
<div id="root"></div>
<script src="./bundle.js"></script>
</body>
</html>
`

writeFileSync(join(OUT, "index.html"), template, "utf8")
console.log(`wrote ${join(OUT, "index.html")}`)

if (process.argv.includes("--shot")) {
  const chrome =
    process.env.CHROME_PATH ??
    join(
      process.env.LOCALAPPDATA ?? "",
      "ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-win64/chrome-headless-shell.exe",
    )
  if (!existsSync(chrome)) {
    console.error(`chrome not found at ${chrome}; set CHROME_PATH`)
    process.exit(1)
  }
  const png = join(OUT, "gallery.png")
  execFileSync(
    chrome,
    [
      "--headless",
      "--disable-gpu",
      "--hide-scrollbars",
      "--force-device-scale-factor=2",
      "--window-size=1240,2100",
      `--screenshot=${png}`,
      `file:///${join(OUT, "index.html").replaceAll("\\", "/")}`,
    ],
    { stdio: "inherit" },
  )
  console.log(`wrote ${png}`)
}
