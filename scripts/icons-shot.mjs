/**
 * Screenshots the running app with the icon set in place, signed in.
 *
 * Why a separate script from icons-preview: the sheet judges the glyphs in isolation, but the swap
 * only matters in the shell — rail rows, toolbar, list rows, context menu. This drives the real
 * build served by a running instance and writes one PNG per surface.
 *
 * Uses chrome-headless-shell directly over CDP (no playwright dependency): the harness already has
 * a chromium under ms-playwright, and puppeteer would be a new dependency for one screenshot.
 *
 * Usage:
 *   node scripts/icons-shot.mjs --base http://127.0.0.1:8099 --token <setup token> --out .iconwork/shots
 */
import { execFileSync, spawn } from "node:child_process"
import { mkdirSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"

const args = process.argv.slice(2)
const arg = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}

const BASE = arg("--base", "http://127.0.0.1:8099")
const TOKEN = arg("--token", "")
const COOKIE = arg("--cookie", "")
const EMAIL = arg("--email", "admin@example.com")
const PASSWORD = arg("--password", "")
const OUT = resolve(arg("--out", ".iconwork/shots"))
const CHROME =
  process.env.CHROME_PATH ??
  join(
    process.env.LOCALAPPDATA ?? "",
    "ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-win64/chrome-headless-shell.exe",
  )

mkdirSync(OUT, { recursive: true })

const PORT = 9333
const chrome = spawn(
  CHROME,
  [
    "--headless",
    "--disable-gpu",
    "--hide-scrollbars",
    `--remote-debugging-port=${PORT}`,
    "--window-size=1440,900",
    "--allow-file-access-from-files",
    "about:blank",
  ],
  { stdio: "ignore" },
)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function cdp() {
  for (let i = 0; i < 50; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/version`)
      if (res.ok) return res.json()
    } catch {
      /* not up yet */
    }
    await sleep(120)
  }
  throw new Error("chrome did not expose a CDP endpoint")
}

async function main() {
  await cdp()
  // The browser-level socket only accepts Target/System methods; page domains live on the page
  // target, so attach to it and keep sending on the page session id.
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()
  const page = targets.find((t) => t.type === "page")
  if (!page) throw new Error("no page target")
  const ws = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((r, j) => {
    ws.onopen = r
    ws.onerror = j
  })

  let id = 0
  const pending = new Map()
  ws.onmessage = (event) => {
    const msg = JSON.parse(event.data)
    const waiter = pending.get(msg.id)
    if (waiter) {
      pending.delete(msg.id)
      msg.error ? waiter.reject(new Error(JSON.stringify(msg.error))) : waiter.resolve(msg.result)
    }
  }
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const msgId = ++id
      pending.set(msgId, { resolve, reject })
      ws.send(JSON.stringify({ id: msgId, method, params }))
    })

  await send("Page.enable")
  await send("Network.enable")
  await send("Emulation.setDeviceMetricsOverride", {
    width: 1440,
    height: 900,
    deviceScaleFactor: 2,
    mobile: false,
  })

  // Start from a blank jar so a stale session from a previous run cannot mask a login failure.
  await send("Network.clearBrowserCookies")

  // Either a session cookie captured by a prior login, or a one-time setup token this script may
  // spend. They are mutually exclusive on purpose: the token is single-use, so a caller that wants
  // several runs logs in once with curl and passes the resulting cookie.
  const cookiePairs = COOKIE
    ? COOKIE.split(";")
        .filter(Boolean)
        .map((pair) => [
          pair.slice(0, pair.indexOf("=")).trim(),
          pair.slice(pair.indexOf("=") + 1),
        ])
    : await (async () => {
        // Password sign-in is the only sign-in. A one-time token is an enrolment credential: it is
        // exchanged once at /api/setup/enrol for an address and password, and it never opens a
        // session on its own. So a caller that supplies a token gets enrolled first, then signs in
        // with the password the enrolment set.
        const password = PASSWORD || "ScreenshotPassw0rd!"
        if (!PASSWORD && TOKEN) {
          const enrol = await fetch(BASE + "/api/setup/enrol", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ token: TOKEN, email: EMAIL, password }),
          })
          if (!enrol.ok) throw new Error(`enrolment failed: ${enrol.status} ${await enrol.text()}`)
        }
        const login = await fetch(BASE + "/better-auth/sign-in/email", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: EMAIL, password }),
        })
        if (!login.ok) throw new Error(`login failed: ${login.status} ${await login.text()}`)
        const sets = login.headers.getSetCookie()
        if (sets.length === 0) throw new Error(`login returned no cookie; body: ${await login.text()}`)
        return login.headers
          .getSetCookie()
          .map((c) => c.split(";")[0])
          .map((pair) => [pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1)])
      })()
  for (const [name, value] of cookiePairs) {
    await send("Network.setCookie", { name, value, domain: "127.0.0.1", path: "/", httpOnly: true })
  }

  const shot = async (name) => {
    const { data } = await send("Page.captureScreenshot", { format: "png" })
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(data, "base64"))
    console.log(`  ${name}.png`)
  }

  await send("Page.navigate", { url: `${BASE}/` })
  await sleep(2200)
  await shot("01-shell")

  // Open the rail's context menu on the first feed group to catch the menu glyphs.
  await send("Runtime.evaluate", {
    expression: `(() => {
      const row = document.querySelector('.nav-item');
      if (!row) return 'no nav row';
      const r = row.getBoundingClientRect();
      row.dispatchEvent(new MouseEvent('contextmenu', {bubbles:true, clientX:r.left+40, clientY:r.top+10, button:2}));
      return 'ok';
    })()`,
    returnByValue: true,
  })
  await sleep(400)
  await shot("02-context-menu")

  // Settings, which carries the densest icon rows (nav + theme switcher).
  await send("Page.navigate", { url: `${BASE}/settings` })
  await sleep(1800)
  await shot("03-settings")

  await send("Page.close").catch(() => {})
  ws.close()
  chrome.kill()
}

main().catch((err) => {
  console.error(err)
  chrome.kill()
  process.exit(1)
})
