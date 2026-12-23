#!/usr/bin/env node
/**
 * Screenshots a page through the Chrome DevTools Protocol.
 *
 * Why CDP instead of `--screenshot`: the plain CLI fires before an SPA finishes its own fetches, so
 * a shot of a dialog that opens after a click is either blank or a skeleton. Here the page is driven
 * step by step — sign in, click the control, wait for the panel — and only then captured.
 *
 * usage:
 *   node scripts/cdp-shot.mjs --url URL --out FILE [--w 1600] [--h 1000] [--wait 800]
 *                             [--cookie "name=value"] [--click SELECTOR ...] [--eval "js"] [--full]
 *
 * Environment:
 *   CHROME_PATH  default: the Edge install
 */
import { spawn } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const DEFAULT_CHROME = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
const CHROME = process.env.CHROME_PATH || DEFAULT_CHROME
const PORT = 9333

function parseArgs(argv) {
  const out = { click: [], w: 1600, h: 1000, wait: 800 }
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i].replace(/^--/, "")
    if (key === "full") {
      out.full = true
      continue
    }
    if (key === "click") {
      out.click.push(argv[++i])
      continue
    }
    out[key] = argv[++i]
  }
  out.w = Number(out.w)
  out.h = Number(out.h)
  out.wait = Number(out.wait)
  return out
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function httpJson(path) {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`)
  return res.json()
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  if (!args.url || !args.out) {
    console.error("usage: cdp-shot.mjs --url URL --out FILE")
    process.exit(1)
  }

  const profile = mkdtempSync(join(tmpdir(), "cdp-shot-"))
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
      `--window-size=${args.w},${args.h}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  )

  let target
  for (let i = 0; i < 60; i++) {
    try {
      const list = await httpJson("/json/list")
      target = list.find((item) => item.type === "page")
      if (target) break
    } catch {
      // The port is not open yet; the browser is still starting.
    }
    await sleep(250)
  }
  if (!target) throw new Error("the browser never exposed a page target")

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

  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text)
    return result.result.value
  }

  await send("Page.enable")
  await send("Runtime.enable")
  await send("Network.enable")
  await send("Emulation.setDeviceMetricsOverride", {
    width: args.w,
    height: args.h,
    deviceScaleFactor: 1,
    mobile: false,
  })

  // --init runs before the page's own scripts: localStorage has to be written there, because the
  // appearance hook reads it during the first render and never again.
  if (args.init) {
    await send("Page.addScriptToEvaluateOnNewDocument", { source: args.init })
  }

  // The cookie goes in before the first navigation: the shell asks for the session on mount, so a
  // cookie set afterwards would land after the sign-in screen had already rendered. `design-fixtures`
  // prints every cookie the sign-in set, joined with "; ", so each pair is set on its own.
  if (args.cookie) {
    for (const pair of args.cookie.split(";")) {
      const trimmed = pair.trim()
      if (!trimmed) continue
      const index = trimmed.indexOf("=")
      if (index < 1) throw new Error(`--cookie expects name=value, got "${trimmed}"`)
      await send("Network.setCookie", {
        name: trimmed.slice(0, index),
        value: trimmed.slice(index + 1),
        url: new URL(args.url).origin,
        httpOnly: true,
      })
    }
  }

  await send("Page.navigate", { url: args.url })
  await sleep(args.wait)

  for (const selector of args.click) {
    const clicked = await evaluate(`(() => {
      const node = document.querySelector(${JSON.stringify(selector)})
      if (!node) return false
      node.click()
      return true
    })()`)
    if (!clicked) throw new Error(`no element matched ${selector}`)
    await sleep(args.wait)
  }

  if (args.eval) {
    const value = await evaluate(args.eval)
    if (value !== undefined) console.log(JSON.stringify(value, null, 2))
    await sleep(args.wait)
  }

  const shotParams = {
    format: "png",
    captureBeyondViewport: Boolean(args.full),
  }
  // --clip "x,y,w,h" crops to a region and scales it up, which is how a 12px type detail gets
  // checked without a separate image tool.
  if (args.clip) {
    const [x, y, width, height] = args.clip.split(",").map(Number)
    shotParams.clip = { x, y, width, height, scale: Number(args.scale || 2) }
  }
  const shot = await send("Page.captureScreenshot", shotParams)
  writeFileSync(args.out, Buffer.from(shot.data, "base64"))

  ws.close()
  child.kill()
  await sleep(300)
  rmSync(profile, { recursive: true, force: true })
  console.log(`saved ${args.out}`)
}

main().catch((err) => {
  console.error(err.message)
  process.exit(1)
})
