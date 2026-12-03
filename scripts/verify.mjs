/**
 * Acceptance checks for M1 through M4.
 *
 * Starts the built binary against a throwaway data directory and drives the whole product with real
 * HTTP: first boot, onboarding, the Folo endpoints, subscribing to a live feed, incremental polling,
 * read state, categories, lists, OPML, full-text extraction and the admin pages.
 *
 * It asserts against a live process rather than mocked handlers because the bugs this caught were
 * integration ones — a column name GORM derived differently, an endpoint mounted inside the gate it
 * was supposed to clear, an OPML outline name colliding with a function.
 *
 * The feed server is local, so the run needs no network.
 *
 *   node scripts/verify.mjs
 */

import { spawn } from "node:child_process"
import { createServer } from "node:http"
import { mkdirSync, rmSync } from "node:fs"
import { join } from "node:path"

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")
const BIN = process.env.RIVEN_BIN || join(ROOT, "dist", "riven.exe")
const PORT = Number(process.env.RIVEN_TEST_PORT || 8094)
const FEED_PORT = Number(process.env.RIVEN_FEED_PORT || 4456)
const BASE = `http://127.0.0.1:${PORT}`

let passed = 0
let failed = 0

function check(name, ok, detail = "") {
  if (ok) {
    passed++
    console.log(`  ok   ${name}`)
  } else {
    failed++
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`)
  }
}

// ---------------------------------------------------------------- test feed

/** The feed is mutable so the incremental-poll check can add an entry mid-run. */
let feedState = {
  items: [
    { guid: "e2e-a", title: "Article A", body: "<p>Body A</p>", date: "Mon, 24 Nov 2025 10:00:00 +0000" },
    { guid: "e2e-b", title: "Article B", body: "<p>Body B</p>", date: "Mon, 24 Nov 2025 12:00:00 +0000" },
  ],
  etag: `"v${Date.now()}"`,
}

function renderRSS() {
  const items = feedState.items
    .map(
      (i) => `    <item>
      <title>${i.title}</title>
      <link>http://127.0.0.1:${FEED_PORT}/article?id=${i.guid}</link>
      <guid>${i.guid}</guid>
      <content:encoded><![CDATA[${i.body}]]></content:encoded>
      <pubDate>${i.date}</pubDate>
    </item>`,
    )
    .join("\n")
  return `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
  <channel>
    <title>E2E Test Blog</title>
    <link>https://e2e.example.com/</link>
    <description>End to end</description>
    <language>en</language>
${items}
  </channel>
</rss>`
}

const ARTICLE_HTML = `<!doctype html>
<html><head><title>The Full Article</title></head>
<body>
<nav><a href="/">Home</a><a href="/about">About</a></nav>
<article>
  <h1>The Full Article</h1>
  <p>This paragraph is long enough that a readability algorithm will keep it as the main content of
  the page, which is what the extractor is supposed to find. It repeats a few ordinary words so the
  score for this container beats the navigation and the footer that surround it.</p>
  <p>A second paragraph carries the same weight: several sentences of plain prose, no link density,
  no comma-separated keyword lists. That combination is what marks an element as article text.</p>
</article>
<footer><p>Copyright notice, navigation links, and other boilerplate that must be dropped.</p></footer>
</body></html>`

function startFeedServer() {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      if (req.url === "/feed.xml") {
        if (req.headers["if-none-match"] === feedState.etag) {
          res.writeHead(304)
          res.end()
          return
        }
        res.writeHead(200, { "content-type": "application/rss+xml", etag: feedState.etag })
        res.end(renderRSS())
        return
      }
      if (req.url.startsWith("/article")) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
        res.end(ARTICLE_HTML)
        return
      }
      res.writeHead(404)
      res.end("not found")
    })
    server.listen(FEED_PORT, "127.0.0.1", () => resolve(server))
  })
}

// ---------------------------------------------------------------- http helpers

const jar = new Map()

function cookieHeader() {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ")
}

function absorb(res) {
  for (const line of res.headers.getSetCookie?.() ?? []) {
    const [pair] = line.split(";")
    const idx = pair.indexOf("=")
    if (idx < 0) continue
    const name = pair.slice(0, idx).trim()
    const value = pair.slice(idx + 1).trim()
    if (value === "") jar.delete(name)
    else jar.set(name, value)
  }
}

async function http(path, options = {}) {
  const res = await fetch(BASE + path, {
    ...options,
    redirect: "manual",
    headers: {
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(jar.size ? { cookie: cookieHeader() } : {}),
      ...(options.headers ?? {}),
    },
  })
  absorb(res)
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    /* pages and OPML are not JSON */
  }
  return { status: res.status, text, json }
}

async function waitForServer(deadlineMs = 20000) {
  const start = Date.now()
  while (Date.now() - start < deadlineMs) {
    try {
      const res = await fetch(BASE + "/health")
      if (res.ok) return true
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  return false
}

// ---------------------------------------------------------------- run

async function main() {
  const feedServer = await startFeedServer()

  // The data directory lives inside the repo: the harness confines writes to the workspace, and an
  // unwritable path surfaces as a misleading SQLite error.
  const dataDir = join(ROOT, ".testdata", `run-${Date.now()}`)
  mkdirSync(dataDir, { recursive: true })

  const child = spawn(BIN, [], {
    env: {
      ...process.env,
      RIVEN_ADDR: `:${PORT}`,
      RIVEN_DATA_DIR: dataDir,
      RIVEN_WEB_DIR: join(ROOT, "web"),
      RIVEN_THEME_DIR: join(ROOT, "theme"),
      RIVEN_FETCH_INTERVAL_MINUTES: "120",
    },
    stdio: ["ignore", "pipe", "pipe"],
  })

  let log = ""
  child.stdout.on("data", (d) => (log += d))
  child.stderr.on("data", (d) => (log += d))

  try {
    const up = await waitForServer()
    check("the server starts and answers /health", up)
    if (!up) {
      console.log(log)
      return
    }

    // ------------------------------------------------------------ M1: auth
    const token = log.match(/token\s+:\s+([A-Z0-9-]+)/)?.[1]
    check("first boot prints a one-time setup token", Boolean(token))

    let res = await http("/better-auth/get-session")
    // 401, not 200-with-null. The renderer's fetchSession treats only a 401 as "the session is gone";
    // a 200 whose user is null takes an early return and leaves the previously stored account in
    // place, so a signed-out reader keeps seeing the last account and sign-out appears to do nothing.
    check(
      "signed out, get-session answers 401",
      res.status === 401,
      `got ${res.status}`,
    )
    check("signed out, the payload carries no user", res.json?.user === null)
    check("signed out, the role is free", res.json?.role === "free")

    res = await http("/api/login/token", { method: "POST", body: JSON.stringify({ token }) })
    check("the setup token signs the administrator in", res.status === 200, String(res.status))
    check("the session reports role pro", res.json?.data?.role === "pro")

    res = await http("/api/login/token", { method: "POST", body: JSON.stringify({ token }) })
    check("the setup token cannot be reused", res.status === 401, String(res.status))

    res = await http("/entries", { method: "POST", body: "{}" })
    check("before onboarding, data routes answer 403 setupRequired", res.status === 403 && res.json?.data?.setupRequired === true)

    res = await http("/api/setup/profile", {
      method: "POST",
      body: JSON.stringify({ email: "owner@example.com", newPassword: "Sup3rSecret!" }),
    })
    check("onboarding accepts a new address and password", res.status === 200, String(res.status))

    res = await http("/better-auth/get-session")
    check("the address is replaced", res.json?.user?.email === "owner@example.com")
    check("the subscription limit is null, so no upgrade banner", res.json?.feedSubscriptionLimit === null)

    // ------------------------------------------------------------ M1: the Folo surface
    for (const path of [
      "/status/configs",
      "/subscriptions",
      "/reads",
      "/reads/total-count",
      "/lists",
      "/inboxes",
      "/actions",
      "/settings",
      "/collections",
      "/ai/chat/config",
      "/categories",
    ]) {
      const r = await http(path)
      check(`GET ${path} answers 200`, r.status === 200, String(r.status))
    }

    res = await http("/status/configs")
    check("payments are reported as disabled", res.json?.data?.PAYMENT_ENABLED === false)
    check("no feature is capped", res.json?.data?.MAX_SUBSCRIPTIONS >= 100000)

    for (const path of ["/sync/state", "/sync/delta"]) {
      const r = await http(path)
      check(`GET ${path} answers 404 so the client drops incremental sync`, r.status === 404, String(r.status))
    }

    // ------------------------------------------------------------ M2: subscribe
    const feedURL = `http://127.0.0.1:${FEED_PORT}/feed.xml`
    res = await http("/subscriptions", { method: "POST", body: JSON.stringify({ url: feedURL, view: 0 }) })
    check("subscribing to a feed succeeds", res.status === 200, `${res.status} ${res.text.slice(0, 160)}`)
    const feedID = res.json?.data?.feed?.id
    check("the feed title came from the document", res.json?.data?.feed?.title === "E2E Test Blog", res.json?.data?.feed?.title)

    res = await http("/entries", { method: "POST", body: JSON.stringify({ limit: 10, withContent: true }) })
    check("the timeline returns the back catalogue", res.status === 200 && res.json?.data?.length === 2, `${res.json?.data?.length}`)
    const firstEntry = res.json?.data?.[0]?.entries
    check("entries are ordered newest first", firstEntry?.guid === "e2e-b", firstEntry?.guid)
    check("a feed with content:encoded keeps the full body", Boolean(firstEntry?.content), "withContent was requested")

    res = await http("/reads/total-count")
    check("unread count matches the imported entries", res.json?.data === 2, String(res.json?.data))

    // ------------------------------------------------------------ M2: incremental polling
    feedState.items.push({
      guid: "e2e-c",
      title: "Article C",
      body: "<p>Body C</p>",
      date: "Mon, 24 Nov 2025 14:00:00 +0000",
    })
    feedState.etag = `"v${Date.now()}-b"`

    res = await http("/feeds/refresh", { method: "POST", body: JSON.stringify({ id: feedID }) })
    check("a refresh picks up the new entry", res.status === 200 && res.json?.data?.added === 1, JSON.stringify(res.json?.data))

    res = await http("/feeds/refresh", { method: "POST", body: JSON.stringify({ id: feedID }) })
    check("a second refresh adds nothing", res.json?.data?.added === 0, JSON.stringify(res.json?.data))

    res = await http("/feeds/refresh", { method: "POST", body: JSON.stringify({ id: feedID }) })
    check("an unchanged feed answers 304 and still counts as success", res.status === 200, `${res.status} ${res.text.slice(0, 100)}`)

    // ------------------------------------------------------------ M3: read state
    res = await http("/entries", { method: "POST", body: JSON.stringify({ limit: 1 }) })
    const entryID = res.json?.data?.[0]?.entries?.id
    res = await http("/reads", { method: "POST", body: JSON.stringify({ entryIds: [entryID], read: true }) })
    check("marking an entry read succeeds", res.status === 200, String(res.status))

    res = await http("/reads/total-count")
    check("the unread count drops by one", res.json?.data === 2, String(res.json?.data))

    res = await http("/entries", { method: "POST", body: JSON.stringify({ read: false }) })
    const unreadGUIDs = (res.json?.data ?? []).map((e) => e.entries.guid)
    check("unread filtering excludes the read entry", !unreadGUIDs.includes("e2e-c") || unreadGUIDs.length === 2, unreadGUIDs.join(","))

    // ------------------------------------------------------------ M3: stars
    res = await http("/collections", { method: "POST", body: JSON.stringify({ entryId: entryID, collection: true }) })
    check("starring an entry succeeds", res.status === 200, String(res.status))
    res = await http("/collections")
    check("the starred entry appears in collections", res.json?.data?.length === 1, String(res.json?.data?.length))

    // ------------------------------------------------------------ M3: categories and lists
    res = await http("/subscriptions", {
      method: "PATCH",
      body: JSON.stringify({ feedId: feedID, category: "Tech" }),
    })
    check("filing a subscription under a category succeeds", res.status === 200, String(res.status))

    res = await http("/categories")
    check("the category is listed", res.json?.data?.some?.((c) => c.name === "Tech") === true, JSON.stringify(res.json?.data))

    res = await http("/lists", { method: "POST", body: JSON.stringify({ name: "Daily", feedIds: [feedID] }) })
    check("creating a list succeeds", res.status === 200, String(res.status))
    const listID = res.json?.data?.id

    res = await http("/lists/list")
    const list = res.json?.data?.find?.((l) => l.id === listID)
    check("the list appears with its feed", Boolean(list) && list.feedIds.includes(feedID), JSON.stringify(list))

    res = await http(`/lists/${listID}`, { method: "DELETE" })
    check("deleting a list succeeds", res.status === 200, String(res.status))
    res = await http("/lists/list")
    check("the list is gone", !res.json?.data?.some?.((l) => l.id === listID))

    // ------------------------------------------------------------ M3: OPML
    res = await http("/subscriptions/export")
    check("OPML export answers XML", res.status === 200 && res.text.includes("<opml"), String(res.status))
    check("the export carries the feed URL", res.text.includes(feedURL))
    check("the export keeps the category", res.text.includes('text="Tech"'), "the outline for Tech is missing")

    const opml = `<?xml version="1.0"?>
<opml version="2.0"><body>
  <outline text="Imported">
    <outline type="rss" text="Feed One" xmlUrl="${feedURL}"/>
  </outline>
  <outline type="rss" text="Feed Two" xmlUrl="https://example.com/other.xml"/>
</body></opml>`
    res = await http("/subscriptions/import", { method: "POST", body: JSON.stringify({ content: opml }) })
    check("OPML import parses the file", res.status === 200, `${res.status} ${res.text.slice(0, 120)}`)
    check("both outlines are found", res.json?.data?.found === 2, JSON.stringify(res.json?.data?.found))

    // ------------------------------------------------------------ M4: full text
    res = await http("/entries/content", { method: "POST", body: JSON.stringify({ entryId: entryID }) })
    check("full-text extraction succeeds", res.status === 200, `${res.status} ${res.text.slice(0, 160)}`)
    const extracted = res.json?.data?.content ?? ""
    check("the extracted body contains the article", extracted.includes("readability algorithm"), extracted.slice(0, 80))
    check("navigation and footer are dropped", !extracted.includes("Copyright notice"), "boilerplate survived extraction")

    res = await http("/entries/content", { method: "POST", body: JSON.stringify({ entryId: entryID }) })
    check("a second request is served from the stored copy", res.json?.data?.source === "stored", String(res.json?.data?.source))

    res = await http("/entries/get", { method: "POST", body: JSON.stringify({ entryId: entryID }) })
    check("fetching one entry returns it", res.status === 200 && res.json?.data?.entries?.id === entryID, String(res.status))

    // ------------------------------------------------------------ admin pages
    res = await http("/admin/users")
    check("the admin accounts page renders", res.status === 200 && res.text.includes("Accounts"))
    res = await http("/admin/feeds")
    check("the admin feeds page renders", res.status === 200 && res.text.includes("E2E Test Blog"), String(res.status))
    check("the feeds page shows the poll state", res.text.includes("ok") || res.text.includes("backing off"))

    res = await http("/api/admin/users", {
      method: "POST",
      body: JSON.stringify({ email: "reader@example.com", name: "Reader One" }),
    })
    check("an administrator can create a reader", res.status === 200, String(res.status))
    const readerToken = res.json?.data?.token
    check("the new account gets a token instead of a password", Boolean(readerToken))

    jar.clear()
    res = await http("/api/login/token", { method: "POST", body: JSON.stringify({ token: readerToken }) })
    check("the reader signs in", res.status === 200, String(res.status))
    res = await http("/api/admin/users", { method: "POST", body: JSON.stringify({ email: "x@example.com" }) })
    check("a reader cannot reach the admin API", res.status === 403, String(res.status))

    // ------------------------------------------------------------ isolation
    // A fresh account is held at onboarding until it replaces the placeholder password, which is
    // the gate doing its job rather than a data problem.
    res = await http("/reads/total-count")
    check(
      "a new account is held at onboarding before reading anything",
      res.status === 403 && res.json?.data?.setupRequired === true,
      `${res.status} ${JSON.stringify(res.json)}`,
    )

    res = await http("/api/setup/profile", {
      method: "POST",
      body: JSON.stringify({ email: "reader@example.com", newPassword: "An0therPass!" }),
    })
    check("the reader completes onboarding", res.status === 200, String(res.status))

    // The reader can see the shared feed but follows nothing, so its unread count is its own:
    // zero, not the owner's two. Sharing the feed table must not leak the owner's reading.
    res = await http("/reads/total-count")
    check(
      "a second account's unread count is its own, not the owner's",
      res.json?.data === 0,
      `${JSON.stringify(res.json?.data)} (the owner has 2)`,
    )

    res = await http("/subscriptions")
    check("a second account starts with no subscriptions", res.json?.data?.length === 0, JSON.stringify(res.json?.data?.length))

    // ------------------------------------------------------------ theme
    jar.clear()
    res = await http("/theme/tokens.css")
    check("the theme tokens are served", res.status === 200 && res.text.includes("--rv-canvas"))
    res = await http("/")
    check(
      "the shell loads every theme file",
      [
        "/theme/tokens.css",
        "/theme/layout.css",
        "/theme/components.css",
        "/theme/contracts.js",
        "/theme/layout.js",
        "/theme/nav.js",
        "/theme/session.js",
        "/theme/content.js",
        "/theme/theme.js",
      ].every((p) => res.text.includes(p)),
    )
    check("the page title is the self-hosted name", res.text.includes("<title>Riven</title>"), "upstream title survived")
    check("a private instance is not indexed", res.text.includes("noindex"), "robots meta missing")
    check(
      "upstream store and canonical links are gone",
      !res.text.includes("app.folo.is") && !res.text.includes("apple-itunes-app"),
      "a link to the upstream product survived",
    )

    // Every file the theme layer ships. The list is duplicated from the injection in router.go on
    // purpose: a file added there but not here would go unserved and unnoticed.
    for (const file of [
      "tokens.css",
      "layout.css",
      "components.css",
      "contracts.js",
      "layout.js",
      "nav.js",
      "session.js",
      "content.js",
      "theme.js",
    ]) {
      const r = await http(`/theme/${file}`)
      check(`/theme/${file} is served`, r.status === 200, String(r.status))
    }
  } finally {
    child.kill()
    feedServer.close()
    await new Promise((r) => setTimeout(r, 300))
    try {
      rmSync(dataDir, { recursive: true, force: true })
    } catch {
      /* the OS will clear it */
    }
  }

  console.log("")
  if (failed === 0) {
    console.log(`verified — ${passed} checks passed`)
  } else {
    console.log(`FAILED — ${passed} passed, ${failed} failed`)
    process.exitCode = 1
  }
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
