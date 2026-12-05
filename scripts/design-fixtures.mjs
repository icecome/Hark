#!/usr/bin/env node
/**
 * Boots a throwaway instance with a fixed set of subscriptions, for visual checks.
 *
 * The design work needs a tree with both shapes in it — folders, and several unfiled sources that
 * share one host — and none of that can be typed into a screenshot by hand. This script stands up a
 * local feed server, enrols an account, files the fixtures, and prints the session cookie so
 * `cdp-shot.mjs` can photograph the result.
 *
 *   node scripts/design-fixtures.mjs          # leaves the instance running, prints COOKIE=...
 *   HARK_ADDR=:8123 node scripts/design-fixtures.mjs
 *
 * It is a development aid: it writes under .testdata/, never into data/.
 */
import { spawn } from "node:child_process"
import { mkdirSync, writeFileSync } from "node:fs"
import { createServer } from "node:http"
import { join } from "node:path"

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")
const BIN = join(ROOT, "dist", process.platform === "win32" ? "hark.exe" : "hark")
const DATA = join(ROOT, ".testdata", "design-fixtures")
const FEED_PORT = Number(process.env.FEED_PORT || 8124)
const PORT = process.env.HARK_ADDR || ":8123"
const BASE = `http://127.0.0.1:${PORT.replace(/^:/, "")}`
const ORIGIN = `http://127.0.0.1:${FEED_PORT}`

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function rss(title, host) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<title>${title}</title>
<link>${host}</link>
<description>${title}</description>
<item><title>${title} 的第一篇</title><link>${host}/1</link>
<guid>${host}/1</guid><pubDate>Thu, 04 Dec 2025 08:00:00 GMT</pubDate>
<description>摘要。</description></item>
<item><title>${title} 的第二篇</title><link>${host}/2</link>
<guid>${host}/2</guid><pubDate>Thu, 04 Dec 2025 07:00:00 GMT</pubDate>
<description>摘要。</description></item>
</channel></rss>`
}

// Two hosts, several feeds each: the site rows only exist when a host carries more than one source,
// and the folders have to hold a different subset or the tree cannot show both shapes at once.
const FEEDS = [
  { path: "/blog.xml", title: "阮一峰的网络日志" },
  { path: "/weekly.xml", title: "科技爱好者周刊" },
  { path: "/notes.xml", title: "少数派笔记" },
  { path: "/picks.xml", title: "少数派精选" },
  { path: "/design.xml", title: "Design Notes" },
  { path: "/pixel.xml", title: "像素手记" },
]

function startFeedServer() {
  const server = createServer((req, res) => {
    const path = (req.url || "").split("?")[0]
    const feed = FEEDS.find((item) => item.path === path)
    if (!feed) {
      res.writeHead(404).end("not found")
      return
    }
    res.writeHead(200, { "content-type": "application/rss+xml; charset=utf-8" })
    res.end(rss(feed.title, `${ORIGIN}${path}`))
  })
  return new Promise((resolve) => server.listen(FEED_PORT, "127.0.0.1", () => resolve(server)))
}

async function http(path, init = {}) {
  const res = await fetch(BASE + path, init)
  const text = await res.text()
  let json
  try {
    json = JSON.parse(text)
  } catch {
    json = undefined
  }
  return { status: res.status, json, headers: res.headers, text }
}

async function waitForServer(deadline = 20000) {
  const start = Date.now()
  while (Date.now() - start < deadline) {
    try {
      const res = await fetch(BASE + "/health")
      if (res.ok) return true
    } catch {
      // not up yet
    }
    await sleep(200)
  }
  return false
}

async function main() {
  const feedServer = await startFeedServer()
  mkdirSync(DATA, { recursive: true })

  const child = spawn(BIN, [], {
    env: {
      ...process.env,
      HARK_ADDR: PORT,
      HARK_DATA_DIR: DATA,
      HARK_THEME_DIR: join(ROOT, "theme"),
      HARK_FETCH_INTERVAL_MINUTES: "600",
      HARK_ALLOW_PRIVATE_FETCH: "true",
    },
    stdio: ["ignore", "pipe", "pipe"],
  })
  let log = ""
  child.stdout.on("data", (d) => (log += d))
  child.stderr.on("data", (d) => (log += d))

  if (!(await waitForServer())) {
    console.log(log)
    throw new Error("the server never came up")
  }

  const token = log.match(/token\s+:\s+([A-Z0-9-]+)/)?.[1]
  let cookie = ""

  if (token) {
    const enrol = await http("/api/setup/enrol", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, email: "demo@localhost", password: "Demo12345!" }),
    })
    if (enrol.status !== 200) throw new Error(`enrol failed: ${enrol.text}`)
  }

  const signIn = await fetch(BASE + "/better-auth/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "demo@localhost", password: "Demo12345!" }),
  })
  if (!signIn.ok) throw new Error(`sign-in failed: ${await signIn.text()}`)
  cookie = (signIn.headers.getSetCookie?.() ?? []).map((line) => line.split(";")[0]).join("; ")

  const auth = { "content-type": "application/json", cookie }
  const existing = await http("/api/v1/feeds", { headers: { cookie } })
  if ((existing.json?.items?.length ?? 0) > 0) {
    console.log("fixtures already present")
  } else {
    for (const feed of FEEDS) {
      const res = await http("/subscriptions", {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ url: `${ORIGIN}${feed.path}`, title: feed.title }),
      })
      if (res.status !== 200) console.log(`subscribe ${feed.title}: ${res.status} ${res.text}`)
    }

    // Two folders, each holding one source, so the tree has a filed half and an unfiled half.
    const list = await http("/api/v1/feeds", { headers: { cookie } })
    const byTitle = new Map((list.json?.items ?? []).map((item) => [item.title, item]))
    for (const [title, category] of [
      ["阮一峰的网络日志", "技术"],
      ["Design Notes", "设计"],
    ]) {
      const feed = byTitle.get(title)
      if (!feed) continue
      await http("/subscriptions", {
        method: "PATCH",
        headers: auth,
        body: JSON.stringify({ feedId: feed.id, category }),
      })
    }
  }

  const final = await http("/api/v1/feeds", { headers: { cookie } })
  writeFileSync(join(DATA, "cookie.txt"), cookie)
  console.log(`BASE=${BASE}`)
  console.log(`COOKIE=${cookie}`)
  console.log(`feeds=${(final.json?.items ?? []).length}`)

  // Leave the instance running: the caller drives the browser against it. It exits when the script
  // is killed, so the feed server is not orphaned.
  process.on("SIGINT", () => {
    child.kill()
    feedServer.close()
    process.exit(0)
  })
}

main().catch((err) => {
  console.error(err.message)
  process.exit(1)
})
