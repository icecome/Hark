/**
 * Point-checks the three places the icon weight was questioned: the rail's selected row, the red
 * unread marker, and the theme switcher in settings.
 *
 * Why a dedicated script instead of re-running the full-page shot: the question is "does this glyph
 * carry enough weight at the size it ships", and that can only be judged on a crop at 2x. The
 * script crops to each element's own bounding box, so the answer is a picture of the control and
 * nothing else.
 *
 * Usage:
 *   node scripts/icons-verify.mjs --base http://127.0.0.1:5273 --email dev@riven.local --password '...'
 */
import { spawn } from "node:child_process"
import { mkdirSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"

const args = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}

const BASE = arg("--base", "http://127.0.0.1:5273")
const EMAIL = arg("--email", "dev@riven.local")
const PASSWORD = arg("--password", "")
const OUT = resolve(arg("--out", ".iconwork/verify"))
const PORT = 9334
const CHROME =
  process.env.CHROME_PATH ??
  join(
    process.env.LOCALAPPDATA ?? "",
    "ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-win64/chrome-headless-shell.exe",
  )

mkdirSync(OUT, { recursive: true })

const chrome = spawn(
  CHROME,
  [
    "--headless",
    "--disable-gpu",
    "--hide-scrollbars",
    `--remote-debugging-port=${PORT}`,
    "--window-size=1440,900",
    "about:blank",
  ],
  { stdio: "ignore" },
)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function attach() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
      const page = list.find((t) => t.type === "page")
      if (page) return page.webSocketDebuggerUrl
    } catch {
      /* not up yet */
    }
    await sleep(120)
  }
  throw new Error("chrome did not expose a page target")
}

async function main() {
  const ws = new WebSocket(await attach())
  await new Promise((r, j) => {
    ws.onopen = r
    ws.onerror = j
  })

  let id = 0
  const pending = new Map()
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data)
    const waiter = pending.get(msg.id)
    if (!waiter) return
    pending.delete(msg.id)
    msg.error ? waiter.reject(new Error(JSON.stringify(msg.error))) : waiter.resolve(msg.result)
  }
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const msgId = ++id
      pending.set(msgId, { resolve, reject })
      ws.send(JSON.stringify({ id: msgId, method, params }))
    })
  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
    return result.result.value
  }

  await send("Page.enable")
  await send("Network.enable")
  await send("Runtime.enable")
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 900,
    deviceScaleFactor: 2,
    mobile: false,
  })
  await send("Network.clearBrowserCookies")

  const login = await fetch(`${BASE}/better-auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  })
  if (!login.ok) throw new Error(`login failed: ${login.status} ${await login.text()}`)
  for (const raw of login.headers.getSetCookie()) {
    const pair = raw.split(";")[0]
    await send("Network.setCookie", {
      name: pair.slice(0, pair.indexOf("=")),
      value: pair.slice(pair.indexOf("=") + 1),
      domain: "127.0.0.1",
      path: "/",
      httpOnly: true,
    })
  }

  /** Crops to one element's box, padded so the surrounding plate is visible. */
  const crop = async (name, selector, pad = 8, scale = 3) => {
    const box = await evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    })()`)
    if (!box || box.w === 0) {
      console.log(`  ${name}: selector not found (${selector})`)
      return
    }
    const { data } = await send("Page.captureScreenshot", {
      format: "png",
      clip: {
        x: Math.max(0, box.x - pad),
        y: Math.max(0, box.y - pad),
        width: box.w + pad * 2,
        height: box.h + pad * 2,
        scale,
      },
    })
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, "base64"))
    console.log(`  ${name}.png  ${Math.round(box.w)}x${Math.round(box.h)} css px`)
  }

  await send("Page.navigate", { url: `${BASE}/` })
  await sleep(2600)

  // 1. Rail: the current row, plus its neighbours so the contrast is visible.
  // The default view is "全部", which lives in .view-btn rather than .nav-item, so no rail row is
  // current on first paint. Click a subscription row first, otherwise the selected-state crop is
  // empty and looks like a styling failure.
  await evaluate(`(() => {
    // A feed row, not 收藏: the starred list is empty on a fresh instance and an empty list has no
    // unread marker to crop.
    const rows = [...document.querySelectorAll('.nav-item')];
    const row = rows.find((r) => r.textContent.includes('LWN')) || rows[rows.length - 1];
    if (row) row.click();
  })()`)
  await sleep(900)
  await crop("1-rail-selected", '.nav-item[aria-current="true"]', 10)
  await crop("1b-rail-list", ".rail-body", 6)
  await crop("1c-view-row", ".view-row", 8)
  // The rail star at extreme magnification: 16px at 8x is the only way to tell "thin path" from
  // "low contrast against the rail".
  await crop("1d-star-8x", '.nav-item:has(svg) svg', 4, 8)

  // 2. Red unread marker: the first unread entry row, cropped around its gutter.
  await crop("2-unread-marker", ".entry[data-read='false']", 6)
  await crop("2b-toolbar", ".pane-head", 8)
  // The three toolbar glyphs at 8x: this is where "weight 700 contour" and "weight 400 contour"
  // differ, and the crop is the only place that difference can be judged.
  await crop("2c-toolbar-8x", ".pane-head .toolbar, .pane-title-row .icon-btn:not(.rail-toggle)", 4, 8)

  // 3. Settings > appearance > theme switcher.
  await send("Page.navigate", { url: `${BASE}/settings` })
  await sleep(2000)
  await evaluate(`(() => {
    const nav = [...document.querySelectorAll('.settings-nav-item')];
    const target = nav.find((b) => b.textContent && b.textContent.includes('外观'));
    if (target) target.click();
  })()`)
  await sleep(900)
  await crop("3-theme-switcher", ".choice-row", 10)

  ws.close()
  chrome.kill()
}

main().catch((err) => {
  console.error(err)
  chrome.kill()
  process.exit(1)
})
