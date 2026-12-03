#!/usr/bin/env node
/**
 * Inspects the running instance with a real browser and prints a measurement report.
 *
 * Written because guessing at the renderer's DOM cost several wrong fixes: every layout rule in
 * theme/ keys off a structure that has to be measured, not assumed. The script logs in, walks the
 * layout, and reports the numbers the styles depend on — box sizes, positions, computed display and
 * any theme markers present.
 *
 * Playwright is only installed in the Folo checkout, so it is resolved from there.
 *
 *   node scripts/inspect.mjs                    # layout report
 *   node scripts/inspect.mjs --route /discover  # a different page
 *   node scripts/inspect.mjs --sel ".some-el"   # detail for one selector
 *
 * Environment:
 *   RIVEN_ORIGIN   default http://127.0.0.1:8088
 *   RIVEN_EMAIL    default demo@localhost
 *   RIVEN_PASSWORD default Demo12345!
 */

import { createRequire } from "node:module"
import { join } from "node:path"

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")
const PLAYWRIGHT_HOME = process.env.PLAYWRIGHT_HOME || join(ROOT, "..", "repo")

const require = createRequire(join(PLAYWRIGHT_HOME, "package.json"))
let chromium
try {
  ;({ chromium } = require("playwright"))
} catch (err) {
  console.error(`playwright is not installed under ${PLAYWRIGHT_HOME}`)
  console.error("Set PLAYWRIGHT_HOME to a checkout that has it: PLAYWRIGHT_HOME=/path/to/repo")
  process.exit(1)
}

const ORIGIN = process.env.RIVEN_ORIGIN || "http://127.0.0.1:8088"
const EMAIL = process.env.RIVEN_EMAIL || "demo@localhost"
const PASSWORD = process.env.RIVEN_PASSWORD || "Demo12345!"

const argv = process.argv.slice(2)
const route = argValue("--route") || "/"
const selector = argValue("--sel")

function argValue(flag) {
  const i = argv.indexOf(flag)
  return i >= 0 ? argv[i + 1] : undefined
}

const browser = await chromium.launch({ channel: "msedge", headless: true })
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } })

// Sign in through the API so the page loads with a session; the login form is not under test.
await page.goto(ORIGIN + "/", { waitUntil: "domcontentloaded" })
await page.evaluate(
  async ({ email, password }) => {
    await fetch("/api/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    })
  },
  { email: EMAIL, password: PASSWORD },
)

await page.goto(ORIGIN + route, { waitUntil: "load" })
// The app mounts after the session check and a first data fetch; 14s covers a cold start.
await page.waitForTimeout(14000)

const report = await page.evaluate((sel) => {
  const describe = (el) => {
    const rect = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    return {
      tag: el.tagName,
      id: el.id || undefined,
      cls: (el.className || "").toString().split(/\s+/).filter(Boolean).slice(0, 4).join(" ") || undefined,
      marker: el.getAttribute("data-rv-col") || (el.hasAttribute("data-rv-shell") ? "shell" : undefined),
      box: `${Math.round(rect.width)}x${Math.round(rect.height)}`,
      at: `${Math.round(rect.left)},${Math.round(rect.top)}`,
      display: cs.display,
      position: cs.position,
      margin: [cs.marginTop, cs.marginBottom].join("/"),
      padding: [cs.paddingTop, cs.paddingBottom].join("/"),
      radius: cs.borderRadius,
      shadow: cs.boxShadow === "none" ? "none" : "yes",
    }
  }

  const out = {
    title: document.title,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    markers: {
      shell: !!document.querySelector("[data-rv-shell]"),
      cols: document.querySelectorAll("[data-rv-col]").length,
    },
    columns: [...document.querySelectorAll("[data-rv-col]")].map(describe),
  }

  if (sel) {
    out.detail = [...document.querySelectorAll(sel)].slice(0, 6).map(describe)
  }

  return out
}, selector)

console.log(JSON.stringify(report, null, 1))

await browser.close()
