#!/usr/bin/env node
/**
 * Acceptance run for two fixes:
 *   1. the social / picture / video tabs must not show each other's rows
 *   2. a click on any empty pixel of the rail returns to the whole timeline
 *
 * Drives a headless Edge over the DevTools Protocol. The page is already served by a running
 * instance; this script signs in with a session cookie, throttles the network so the view tabs
 * answer out of order, and records what the list actually drew.
 *
 * usage:
 *   node scripts/verify-rail-and-views.mjs --url http://127.0.0.1:8099 --token HEX
 */
import { spawn } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const CHROME = process.env.CHROME_PATH || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
const PORT = 9334

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function parseArgs(argv) {
  const out = {}
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, "")
    out[key] = argv[i + 1]
    i++
  }
  return out
}

async function httpJson(path) {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`)
  return res.json()
}

const args = parseArgs(process.argv.slice(2))
if (!args.url || !args.token) {
  console.error("usage: verify-rail-and-views.mjs --url URL --token HEX")
  process.exit(1)
}

const results = []
function check(name, ok, detail) {
  results.push({ name, ok, detail })
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${JSON.stringify(detail)}` : ""}`)
}

const profile = mkdtempSync(join(tmpdir(), "verify-rail-"))
const child = spawn(
  CHROME,
  [
    "--headless=new",
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-gpu",
    "--hide-scrollbars",
    "--window-size=1440,900",
    "about:blank",
  ],
  { stdio: "ignore" },
)

let target
for (let i = 0; i < 80; i++) {
  try {
    const list = await httpJson("/json/list")
    target = list.find((item) => item.type === "page")
    if (target) break
  } catch {
    // port not open yet
  }
  await sleep(250)
}
if (!target) throw new Error("browser never exposed a page target")

const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((resolve, reject) => {
  ws.onopen = resolve
  ws.onerror = reject
})

let nextId = 1
const pending = new Map()
ws.onmessage = (event) => {
  const msg = JSON.parse(event.data)
  const waiter = pending.get(msg.id)
  if (!waiter) return
  pending.delete(msg.id)
  if (msg.error) waiter.reject(new Error(msg.error.message))
  else waiter.resolve(msg.result)
}
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })

async function evaluate(expression) {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text)
  return result.result.value
}

async function clickAt(x, y) {
  for (const type of ["mousePressed", "mouseReleased"]) {
    await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 })
  }
}

/** Clicks the nth match of a selector, for lists where each row shares one class. */
async function clickNth(selector, index) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const box = await evaluate(
      "(function(sel,i){var els=document.querySelectorAll(sel);var el=els[i];if(!el)return null;" +
        "var r=el.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height};})(" +
        JSON.stringify(selector) +
        "," +
        index +
        ")",
    )
    if (box && box.w > 0) {
      await clickAt(box.x, box.y)
      return
    }
    await sleep(250)
  }
  throw new Error("no clickable element for " + selector + " #" + index)
}

async function clickSelector(selector) {
  // The shell swaps a skeleton for the rail, so a control can be absent for a moment after a
  // navigation. Retry rather than failing the run on a timing gap.
  for (let attempt = 0; attempt < 20; attempt++) {
    const box = await evaluate(
      "(function(sel){var el=document.querySelector(sel);if(!el)return null;var r=el.getBoundingClientRect();" +
        "return {x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height};})(" +
        JSON.stringify(selector) +
        ")",
    )
    if (box && box.w > 0) {
      await clickAt(box.x, box.y)
      return
    }
    await sleep(250)
  }
  throw new Error("no clickable element for " + selector)
}

/** What the middle column is actually drawing. */
const readList = `(() => {
  const list = document.querySelector('.entry-list')
  const title = document.querySelector('.pane-title')?.textContent?.trim() ?? ''
  if (!list) return { title, layout: 'none' }
  const m = /layout-(\\w+)/.exec(list.className)
  return {
    title,
    layout: m ? m[1] : 'unknown',
    social: list.querySelectorAll('.social-post').length,
    wall: list.querySelectorAll('.wall-image, .wall-noimage').length,
    video: list.querySelectorAll('.video-cell').length,
    rows: list.querySelectorAll('.entry-row').length,
  }
})()`

const SHAPE = { social: "social", wall: "wall", video: "video", rows: "rows" }

/** Which presentation the DOM is currently drawing, by counting what is in it. */
function drawnShape(d) {
  if (d.social > 0) return "social"
  if (d.video > 0) return "video"
  if (d.wall > 0) return "wall"
  if (d.rows > 0) return "rows"
  return "empty"
}

try {
  await send("Page.enable")
  await send("Runtime.enable")
  await send("Network.enable")
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  })
  // Throttling is what makes the race visible: without it the answers arrive in order and the bug
  // hides. This is roughly a 3G profile.
  await send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 900,
    downloadThroughput: (700 * 1024) / 8,
    uploadThroughput: (750 * 1024) / 8,
  })
  await send("Network.setCookie", {
    name: "hark_session",
    value: args.token,
    domain: "127.0.0.1",
    path: "/",
  })

  await send("Page.navigate", { url: args.url })
  // The first paint arrives through the throttle, so the rail is not there until the shell has
  // loaded. Wait for the control rather than for a fixed delay.
  for (let i = 0; i < 40; i++) {
    if (await evaluate("!!document.querySelector('.view-btn')")) break
    await sleep(500)
  }
  await sleep(1200)

  // ---------------------------------------------------------------- 1. view tabs
  const tabs = [
    { label: "社交", shape: "social", sel: '.view-btn[aria-label="社交"]' },
    { label: "图片", shape: "wall", sel: '.view-btn[aria-label="图片"]' },
    { label: "视频", shape: "video", sel: '.view-btn[aria-label="视频"]' },
  ]

  for (const first of tabs) {
    // Start from 全部视图 so the scope reloads on every iteration.
    await clickSelector('.view-btn[aria-label="全部视图"]')
    await sleep(1200)
    // Fire every tab without waiting between them: this is the sequence that mixed them up.
    for (const tab of tabs) {
      await clickSelector(tab.sel)
    }
    await sleep(2500)
    const drawn = await evaluate(readList)
    const shape = drawnShape(drawn)
    check(
      `视图串台: 先${first.label}再依次切换 → 最终应画 video，实为 ${shape}`,
      shape === "video" || shape === "empty",
      drawn,
    )
  }

  // ---------------------------------------------------------------- 2. rail background
  const versionBefore = await evaluate(`document.title`)

  // A feed row deep in the tree, then a click on the gap between two rows.
  const gaps = await evaluate(`(() => {
    const rows = Array.from(document.querySelectorAll('.rail-shell .nav-item'))
    const out = []
    for (let i = 0; i + 1 < rows.length && out.length < 3; i++) {
      const a = rows[i].getBoundingClientRect()
      const b = rows[i + 1].getBoundingClientRect()
      const h = b.top - a.bottom
      if (h >= 6) out.push({ x: a.left + 40, y: a.bottom + h / 2, h })
    }
    return out
  })()`)

  if (gaps.length === 0) {
    check("侧栏行间空白: 可用的行间空隙", false, { reason: "no gap >= 6px found" })
  }
  for (const gap of gaps) {
    await clickNth(".rail-shell .nav-item", 0)
    await sleep(1400)
    const before = await evaluate(readList)
    await clickAt(gap.x, gap.y)
    await sleep(1400)
    const after = await evaluate(readList)
    check(
      `侧栏行间空白 (${gap.h.toFixed(0)}px): 「${before.title}」→ 应回到全部时间线`,
      after.title !== before.title && after.title.includes("全部"),
      { before: before.title, after: after.title },
    )
  }

  // The area under the last row, where the old 24px block lived.
  const bottom = await evaluate(`(() => {
    const view = document.querySelector('.rail-body .scroll-view')
    const r = view.getBoundingClientRect()
    const rows = Array.from(document.querySelectorAll('.rail-shell .nav-item'))
    const last = rows[rows.length - 1].getBoundingClientRect()
    return { x: r.left + 40, y: Math.min(r.bottom - 6, last.bottom + 14), viewBottom: r.bottom, lastBottom: last.bottom }
  })()`)
  await clickNth(".rail-shell .nav-item", 1)
  await sleep(1400)
  const beforeBottom = await evaluate(readList)
  await clickAt(bottom.x, bottom.y)
  await sleep(1400)
  const afterBottom = await evaluate(readList)
  check(
    `侧栏末行下方空白: 「${beforeBottom.title}」→ 应回到全部时间线`,
    afterBottom.title.includes("全部"),
    { before: beforeBottom.title, after: afterBottom.title, geom: bottom },
  )

  // A row keeps its own click.
  const firstRowTitle = await evaluate(`(() => {
    const row = document.querySelector('.rail-shell .nav-item')
    return row ? row.textContent.trim() : ''
  })()`)
  await clickNth(".rail-shell .nav-item", 0)
  await sleep(1400)
  const afterRow = await evaluate(readList)
  check(
    `行内点击不被吞: 点「${firstRowTitle.slice(0, 12)}」应打开该源`,
    afterRow.title !== "全部文章",
    { after: afterRow.title },
  )

  // The view row keeps its own click.
  await clickSelector('.view-btn[aria-label="图片"]')
  await sleep(1600)
  const afterView = await evaluate(readList)
  check(
    "视图行点击不被吞: 点「图片」应停在图片视图",
    afterView.layout === "wall" || afterView.layout === "empty",
    afterView,
  )

  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length}/${results.length} passed`)
  process.exitCode = failed.length ? 1 : 0
} finally {
  try {
    ws.close()
  } catch {
    // already closed
  }
  child.kill()
  await sleep(300)
  rmSync(profile, { recursive: true, force: true })
}
