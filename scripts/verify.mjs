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
import { mkdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")
// Windows 的 go build 产物带 .exe，Linux 不带。CI 里跑的是 `go build -o dist/hark`，
// 若这里写死 .exe，脚本在 Linux 上会以 ENOENT 直接崩掉，而不是给出检查项失败。
const BIN = process.env.HARK_BIN || join(ROOT, "dist", process.platform === "win32" ? "hark.exe" : "hark")
const PORT = Number(process.env.HARK_TEST_PORT || 8094)
const FEED_PORT = Number(process.env.HARK_FEED_PORT || 4456)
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
    <link>http://127.0.0.1:${FEED_PORT}/site</link>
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
      // The feed's site, for the icon probe. It declares an icon the same way a real site does,
      // so the probe exercises the <link rel="icon"> path rather than the /favicon.ico fallback.
      if (req.url === "/site" || req.url === "/") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
        res.end('<!doctype html><html><head><link rel="icon" href="/icon.png"></head><body></body></html>')
        return
      }
      if (req.url === "/icon.png") {
        res.writeHead(200, { "content-type": "image/png" })
        res.end(Buffer.from("89504e470d0a1a0a", "hex"))
        return
      }
      // A site with no icon at all, so the "missing" verdict has a subject.
      if (req.url === "/noicon") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
        res.end("<!doctype html><html><head><title>plain</title></head><body></body></html>")
        return
      }
      // A site that declares no icon link but does publish a social card. This is the shape
      // blogtalk.org has: the icon link answers 404 and og:image is the only mark it ships.
      if (req.url === "/ogsite") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
        res.end('<!doctype html><html><head><meta property="og:image" content="/card.png"></head><body></body></html>')
        return
      }
      if (req.url === "/card.png") {
        res.writeHead(200, { "content-type": "image/png" })
        res.end(Buffer.from("89504e470d0a1a0a", "hex"))
        return
      }
      // A podcast: the cover lives in itunes:image and the channel ships no <image>. Without
      // reading that element the only icon left is the platform's favicon.
      if (req.url === "/podcast.xml") {
        res.writeHead(200, { "content-type": "application/rss+xml" })
        res.end(`<?xml version="1.0"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"
     xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <atom:link href="http://127.0.0.1:${FEED_PORT}/podcast.xml" rel="self" type="application/rss+xml"/>
    <title>Test Podcast</title>
    <link>http://127.0.0.1:${FEED_PORT}/noicon</link>
    <itunes:image href="http://127.0.0.1:${FEED_PORT}/cover.jpg"/>
    <description>podcast</description>
    <item><title>Episode</title><link>http://127.0.0.1:${FEED_PORT}/article?id=p1</link>
    <guid>pod-1</guid><pubDate>Mon, 24 Nov 2025 07:00:00 +0000</pubDate></item>
  </channel>
</rss>`)
        return
      }
      // A feed whose channel <link> is the feed document itself, which is what BlogsClub publishes.
      // Probing that address returns the feed, not a page, so it must settle as "missing" rather
      // than storing whatever the address answers with.
      if (req.url === "/selffeed.xml") {
        res.writeHead(200, { "content-type": "application/rss+xml" })
        res.end(`<?xml version="1.0"?>
<rss version="2.0"><channel>
  <title>Self Link Blog</title>
  <link>http://127.0.0.1:${FEED_PORT}/selffeed.xml</link>
  <description>self</description>
  <item><title>Self only</title><link>http://127.0.0.1:${FEED_PORT}/article?id=s1</link>
  <guid>self-1</guid><pubDate>Mon, 24 Nov 2025 06:00:00 +0000</pubDate></item>
</channel></rss>`)
        return
      }
      // A feed on the og:image-only site above, so the probe has to fall through to the card.
      if (req.url === "/ogfeed.xml") {
        res.writeHead(200, { "content-type": "application/rss+xml" })
        res.end(`<?xml version="1.0"?>
<rss version="2.0"><channel>
  <title>Card Only Blog</title>
  <link>http://127.0.0.1:${FEED_PORT}/ogsite</link>
  <description>og only</description>
  <item><title>Card only</title><link>http://127.0.0.1:${FEED_PORT}/article?id=o1</link>
  <guid>og-1</guid><pubDate>Mon, 24 Nov 2025 05:00:00 +0000</pubDate></item>
</channel></rss>`)
        return
      }
      if (req.url === "/cover.jpg") {
        res.writeHead(200, { "content-type": "image/jpeg" })
        res.end(Buffer.from("ffd8ffe0", "hex"))
        return
      }
      // An aggregator: the articles point at another host, which is what makes a per-site icon
      // possible. The site link uses `localhost` while the articles use `127.0.0.1`, so the two
      // hosts differ and the row has something to resolve — the probe then targets the address
      // the fixture definitely answers on.
      if (req.url === "/aggfeed.xml") {
        res.writeHead(200, { "content-type": "application/rss+xml" })
        res.end(`<?xml version="1.0"?>
<rss version="2.0"><channel>
  <title>Aggregator</title>
  <link>http://localhost:${FEED_PORT}/site</link>
  <description>aggregated</description>
  <item><title>From elsewhere</title><link>http://127.0.0.1:${FEED_PORT}/site</link>
  <guid>agg-1</guid><pubDate>Mon, 24 Nov 2025 04:00:00 +0000</pubDate></item>
</channel></rss>`)
        return
      }
      if (req.url === "/feed2.xml") {
        res.writeHead(200, { "content-type": "application/rss+xml" })
        res.end(`<?xml version="1.0"?>
<rss version="2.0"><channel>
  <title>No Icon Blog</title>
  <link>http://127.0.0.1:${FEED_PORT}/noicon</link>
  <description>no icon</description>
  <item><title>Only</title><link>http://127.0.0.1:${FEED_PORT}/article?id=n1</link>
  <guid>noicon-1</guid><pubDate>Mon, 24 Nov 2025 09:00:00 +0000</pubDate></item>
</channel></rss>`)
        return
      }
      // A third feed, so the edit-address check has somewhere to move a subscription to.
      if (req.url === "/feed3.xml") {
        res.writeHead(200, { "content-type": "application/rss+xml" })
        res.end(`<?xml version="1.0"?>
<rss version="2.0"><channel>
  <title>Third Blog</title>
  <link>http://127.0.0.1:${FEED_PORT}/noicon</link>
  <description>third</description>
  <item><title>Third only</title><link>http://127.0.0.1:${FEED_PORT}/article?id=t1</link>
  <guid>third-1</guid><pubDate>Mon, 24 Nov 2025 08:00:00 +0000</pubDate></item>
</channel></rss>`)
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
      // The binary compresses build and theme files when the client accepts gzip. Node's fetch
      // then reports `content-encoding: gzip` and hands back the compressed bytes instead of
      // decoding them, so an assertion on the text of tokens.css would read the gzip stream and
      // fail for a reason that has nothing to do with the file. Asking for identity keeps this
      // script reading the file, which is what it exists to check.
      "accept-encoding": "identity",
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
  // headers is exposed for the content-type checks: a page route and the JSON 404 for an
  // unimplemented API can share a status, so the type is the only thing that tells them apart.
  return { status: res.status, text, json, headers: res.headers }
}

/**
 * Polls until fn returns a truthy value, or the deadline passes.
 *
 * Icon probing is deliberately off the request path — a subscribe must not wait on a second
 * network round trip — so a read that follows a subscribe can legitimately arrive before the
 * verdict does. This waits for the verdict instead of assuming the timing.
 */
async function waitFor(fn, deadlineMs = 5000) {
  const start = Date.now()
  let last
  while (Date.now() - start < deadlineMs) {
    last = await fn()
    if (last) return last
    await new Promise((r) => setTimeout(r, 100))
  }
  return last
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
      HARK_ADDR: `:${PORT}`,
      HARK_DATA_DIR: dataDir,
      // No HARK_WEB_DIR and no HARK_APP_DIR: this run must pass on a checkout that never built
      // a frontend. The defaults are webapp/dist and web, both relative to the working directory;
      // on a clean checkout neither exists, so the server answers with its explanatory page and
      // the shell check accepts either that or a real build.
      HARK_THEME_DIR: join(ROOT, "theme"),
      HARK_FETCH_INTERVAL_MINUTES: "120",
      // The fixtures listen on 127.0.0.1, which production refuses. This flag is the documented
      // opt-out for exactly that case; the address rule itself is tested in internal/netguard.
      HARK_ALLOW_PRIVATE_FETCH: "true",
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

    // First boot is an enrolment, not a sign-in. The token is an enrolment credential: it cannot
    // open a session on its own, and it is exchanged for the address and password the account uses
    // from then on. The sign-in screen stays a password form.

    // The sign-in screen must not advertise the token path. An uninitialised instance is
    // redirected to /setup on boot, so a token entry on the login card could only ever be shown to
    // people who cannot use it. This is asserted on the source rather than the served page: this
    // run deliberately has no frontend build (see the shell check at the end of the script).
    const signInSource = readFileSync(join(ROOT, "webapp/src/screens/SignIn.tsx"), "utf8")
    check(
      "the sign-in screen carries no token entry and no link to /setup",
      !signInSource.includes("令牌") && !signInSource.includes('href="/setup"'),
      "webapp/src/screens/SignIn.tsx",
    )

    let res = await http("/api/setup/status")
    check(
      "a fresh instance reports that enrolment is required",
      res.json?.data?.enrolRequired === true,
      JSON.stringify(res.json?.data),
    )

    res = await http("/better-auth/get-session")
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

    // The token is not a login: posting it to the sign-in endpoint has to fail, or the enrolment
    // path would be a suggestion rather than a rule.
    res = await http("/api/login/token", { method: "POST", body: JSON.stringify({ token }) })
    check("the enrolment token cannot sign in", res.status === 404, String(res.status))

    // A placeholder address must not survive enrolment, and a rejected password must not burn the
    // token: both checks happen before the token is spent.
    res = await http("/api/setup/enrol", {
      method: "POST",
      body: JSON.stringify({ token, email: "admin@example.com", password: "Sup3rSecret!" }),
    })
    check("enrolment refuses the placeholder address", res.status === 400, String(res.status))
    res = await http("/api/setup/enrol", {
      method: "POST",
      body: JSON.stringify({ token, email: "owner@example.com", password: "short" }),
    })
    check("enrolment refuses a short password", res.status === 400, String(res.status))

    res = await http("/api/setup/enrol", {
      method: "POST",
      body: JSON.stringify({ token, email: "owner@example.com", password: "Sup3rSecret!" }),
    })
    check("enrolment sets the address and password in one step", res.status === 200, String(res.status))
    check("enrolment reports the new address", res.json?.data?.user?.email === "owner@example.com")
    check("the session reports role pro", res.json?.data?.role === "pro")

    res = await http("/api/setup/enrol", {
      method: "POST",
      body: JSON.stringify({ token, email: "second@example.com", password: "Sup3rSecret!" }),
    })
    check("the enrolment token cannot be reused", res.status === 401, String(res.status))

    res = await http("/api/setup/status")
    check("after enrolment the instance no longer asks for it", res.json?.data?.enrolRequired === false)

    // The steady state: one form, one credential. The token must not be a standing way in.
    jar.clear()
    res = await http("/api/login", { method: "POST", body: JSON.stringify({ email: "owner@example.com", password: "Sup3rSecret!" }) })
    check("the enrolled account signs in with its password", res.status === 200, String(res.status))

    res = await http("/api/login/token", { method: "POST", body: JSON.stringify({ token }) })
    check("the spent token is not a sign-in method afterwards", res.status === 404, String(res.status))

    res = await http("/better-auth/get-session")
    check("the address is replaced", res.json?.user?.email === "owner@example.com")
    check("the subscription limit is null, so no upgrade banner", res.json?.feedSubscriptionLimit === null)

    // ------------------------------------------------------------ M1: the Folo surface
    for (const path of [
      "/status/configs",
      "/subscriptions",
      "/reads",
      "/reads/total-count",
      "/lists/list",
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

    // ------------------------------------------------------------ M2: feed icons
    //
    // The fake feed declares no <image>, so the only way this feed can have an icon is the probe
    // reading the site's <link rel="icon">. That is exactly the case the feature exists for.
    const iconURL = `http://127.0.0.1:${FEED_PORT}/icon.png`
    const v1Feed = await waitFor(async () => {
      const r = await http("/api/v1/feeds")
      const f = (r.json?.items ?? []).find((x) => x.id === feedID)
      return f?.iconStatus === "ok" ? f : null
    })
    check("the probe records that it succeeded", v1Feed?.iconStatus === "ok", String(v1Feed?.iconStatus))
    check("a feed with no declared image gets one from its site", v1Feed?.image === iconURL, String(v1Feed?.image))

    // Both API surfaces read the same column, so the compat shape must agree with the v1 one.
    res = await http("/subscriptions")
    const iconFeed = (res.json?.data ?? []).find((f) => (f.feeds ?? f.feed)?.id === feedID)
    const compatImage = (iconFeed?.feeds ?? iconFeed?.feed)?.image
    check("the compatible feed shape carries the same icon URL", compatImage === iconURL, String(compatImage))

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

    // A site that declares nothing and serves no /favicon.ico settles as "missing" rather than
    // staying blank, which is what keeps the backfill from asking again on every start.
    res = await http("/subscriptions", {
      method: "POST",
      body: JSON.stringify({ url: `http://127.0.0.1:${FEED_PORT}/feed2.xml`, view: 0 }),
    })
    check("a second feed with no icon anywhere subscribes", res.status === 200, `${res.status}`)
    const noIconFeedID = res.json?.data?.feed?.id

    const noIconFeed = await waitFor(async () => {
      const r = await http("/api/v1/feeds")
      const f = (r.json?.items ?? []).find((x) => x.id === noIconFeedID)
      return f?.iconStatus === "missing" ? f : null
    })
    check("a site with no icon is recorded as missing", noIconFeed?.iconStatus === "missing", String(noIconFeed?.iconStatus))
    check("a missing icon leaves the image empty", !noIconFeed?.image, String(noIconFeed?.image))

    // ------------------------------------------------------------ M2: og:image and podcast covers
    //
    // Two shapes that used to settle as "missing" even though the site published a usable picture:
    // a site whose only mark is its social card, and a podcast whose cover lives in itunes:image.
    const ogImageURL = `http://127.0.0.1:${FEED_PORT}/card.png`
    res = await http("/subscriptions", {
      method: "POST",
      body: JSON.stringify({ url: `http://127.0.0.1:${FEED_PORT}/ogfeed.xml`, view: 0 }),
    })
    check("a feed on an og:image-only site subscribes", res.status === 200, `${res.status}`)
    const ogFeedID = res.json?.data?.feed?.id

    const ogFeed = await waitFor(async () => {
      const r = await http("/api/v1/feeds")
      const f = (r.json?.items ?? []).find((x) => x.id === ogFeedID)
      return f?.image ? f : null
    })
    check("a site with only a social card supplies the icon", ogFeed?.image === ogImageURL, String(ogFeed?.image))

    const coverURL = `http://127.0.0.1:${FEED_PORT}/cover.jpg`
    res = await http("/subscriptions", {
      method: "POST",
      body: JSON.stringify({ url: `http://127.0.0.1:${FEED_PORT}/podcast.xml`, view: 3 }),
    })
    check("a podcast subscribes", res.status === 200, `${res.status}`)
    const podcastID = res.json?.data?.feed?.id
    const podcast = await waitFor(async () => {
      const r = await http("/api/v1/feeds")
      const f = (r.json?.items ?? []).find((x) => x.id === podcastID)
      return f?.image ? f : null
    })
    check("the podcast cover is read from itunes:image", podcast?.image === coverURL, String(podcast?.image))

    // A feed whose channel <link> is the feed document itself. Probing that address returns the
    // feed bytes, so the probe falls back to the feed's own origin — which is the site actually
    // being followed — and takes that site's mark. This is the BlogsClub shape: before the
    // fallback it settled as "missing" and the row showed only an initial.
    res = await http("/subscriptions", {
      method: "POST",
      body: JSON.stringify({ url: `http://127.0.0.1:${FEED_PORT}/selffeed.xml`, view: 0 }),
    })
    check("a feed whose site link is the feed document subscribes", res.status === 200, `${res.status}`)
    const selfFeedID = res.json?.data?.feed?.id
    const selfFeed = await waitFor(async () => {
      const r = await http("/api/v1/feeds")
      const f = (r.json?.items ?? []).find((x) => x.id === selfFeedID)
      return f?.iconStatus === "ok" ? f : null
    })
    check("a site link pointing at the feed document still gets the site's icon", selfFeed?.image === iconURL, String(selfFeed?.image))

    // ------------------------------------------------------------ M2: per-site icons
    //
    // An aggregator's articles name other sites. The row has to carry the publisher's host so the
    // list can show one mark per site instead of repeating the aggregator down every line.
    res = await http("/subscriptions", {
      method: "POST",
      body: JSON.stringify({ url: `http://127.0.0.1:${FEED_PORT}/aggfeed.xml`, view: 0 }),
    })
    check("an aggregator feed subscribes", res.status === 200, `${res.status}`)
    const aggFeedID = res.json?.data?.feed?.id

    const aggRow = await waitFor(async () => {
      const r = await http(`/api/v1/entries?feedId=${encodeURIComponent(aggFeedID)}&limit=1`)
      const row = r.json?.items?.[0]
      return row?.sourceHost ? row : null
    })
    check("an aggregated article records the site it comes from", aggRow?.sourceHost === `127.0.0.1:${FEED_PORT}`, String(aggRow?.sourceHost))

    // The host is resolved once and cached, so the row eventually carries the site's own icon
    // rather than falling back to the aggregator's.
    const aggIcon = await waitFor(async () => {
      const r = await http(`/api/v1/entries?feedId=${encodeURIComponent(aggFeedID)}&limit=1`)
      const row = r.json?.items?.[0]
      return row?.sourceImage ? row : null
    }, 10000)
    check("the publishing site's icon reaches the row", aggIcon?.sourceImage === iconURL, String(aggIcon?.sourceImage))

    // ------------------------------------------------------------ M2: the icon proxy
    //
    // The endpoint exists only for hotlink-protected hosts. Anything else is refused, which is what
    // keeps it from being a general image proxy for a signed-in account.
    res = await http(`/api/v1/icon?u=${encodeURIComponent("http://127.0.0.1:1/secret")}`)
    check("the icon proxy refuses an address outside its list", res.status === 400, `${res.status}`)
    res = await http(`/api/v1/icon?u=${encodeURIComponent("https://blog.example.com/favicon.png")}`)
    check("the icon proxy refuses an ordinary icon", res.status === 400, `${res.status}`)
    res = await http("/api/v1/icon")
    check("the icon proxy refuses a request with no address", res.status === 400, `${res.status}`)

    // ------------------------------------------------------------ M3: categories and lists
    res = await http("/subscriptions", {
      method: "PATCH",
      body: JSON.stringify({ feedId: feedID, category: "Tech" }),
    })
    check("filing a subscription under a category succeeds", res.status === 200, String(res.status))

    res = await http("/categories")
    check("the category is listed", res.json?.data?.some?.((c) => c.name === "Tech") === true, JSON.stringify(res.json?.data))

    // ------------------------------------------------------------ M3: edit a subscription
    //
    // The address is the interesting field: it is not a column on the subscription, so changing it
    // has to move the row onto another feed instead of rewriting the shared feed row. Both halves
    // of that are asserted — the row moves, and the old feed keeps its entries for whoever else
    // follows it.
    res = await http("/subscriptions", {
      method: "PATCH",
      body: JSON.stringify({ feedId: feedID, title: "Renamed Blog", view: 2 }),
    })
    check("editing a subscription's title and view succeeds", res.status === 200, String(res.status))
    check("the edit reports the feed it left on", res.json?.data?.feedId === feedID, JSON.stringify(res.json?.data))

    res = await http("/api/v1/feeds")
    let editedFeed = (res.json?.items ?? []).find((f) => f.id === feedID)
    check("the new title is the one the sidebar reads", editedFeed?.title === "Renamed Blog", String(editedFeed?.title))
    check("the new view is stored", editedFeed?.view === 2, String(editedFeed?.view))

    // A row carries the icon of the site the article comes from, resolved per host on the server.
    // An ordinary feed leaves it empty — every article is on the subscription's own site — so the
    // client falls back to the subscription's mark.
    res = await http(`/api/v1/entries?feedId=${encodeURIComponent(feedID)}&limit=1`)
    const rowEntry = res.json?.items?.[0]
    check("an entry row carries a source icon field", typeof rowEntry?.sourceImage === "string", JSON.stringify(rowEntry?.sourceImage))
    check("a single-site feed records no source host", rowEntry?.sourceHost === "", JSON.stringify(rowEntry?.sourceHost))

    // The account follows two feeds here (the test blog and the icon-less one), so the count is
    // the baseline a move must not change.
    res = await http("/subscriptions")
    const subscriptionsBeforeMove = res.json?.data?.length

    const thirdURL = `http://127.0.0.1:${FEED_PORT}/feed3.xml`
    res = await http("/subscriptions", {
      method: "PATCH",
      body: JSON.stringify({ feedId: feedID, url: thirdURL }),
    })
    check("changing the subscription address succeeds", res.status === 200, `${res.status} ${res.text.slice(0, 160)}`)
    const movedID = res.json?.data?.feedId
    check("the address change reports the new feed id", Boolean(movedID) && movedID !== feedID, String(movedID))

    res = await http("/api/v1/feeds")
    const movedFeed = (res.json?.items ?? []).find((f) => f.id === movedID)
    check("the subscription now points at the new address", movedFeed?.url === thirdURL, String(movedFeed?.url))
    check("the old feed is no longer in this account's list", !(res.json?.items ?? []).some((f) => f.id === feedID), "the old row is still listed")
    check(
      "the fields that were not sent are kept",
      movedFeed?.title === "Renamed Blog" && movedFeed?.view === 2,
      JSON.stringify({ title: movedFeed?.title, view: movedFeed?.view }),
    )

    // A move transfers the subscription; it does not add a second one alongside it.
    res = await http("/subscriptions")
    check(
      "the move does not add a subscription",
      res.json?.data?.length === subscriptionsBeforeMove,
      `${res.json?.data?.length} vs ${subscriptionsBeforeMove}`,
    )

    // Moving onto a feed the account already follows would violate the (user, feed) unique index.
    res = await http("/subscriptions", {
      method: "PATCH",
      body: JSON.stringify({ feedId: movedID, url: thirdURL }),
    })
    check("re-pointing at the same address is a no-op", res.status === 200 && res.json?.data?.feedId === movedID, String(res.status))

    // Moving onto a feed this account already follows would break the (user, feed) unique index.
    // The handler checks first so the reader gets a sentence instead of a constraint error. Both
    // rows are followed here: the icon-less feed, and the third feed the first one moved onto.
    res = await http("/subscriptions", {
      method: "PATCH",
      body: JSON.stringify({ feedId: noIconFeedID, url: thirdURL }),
    })
    check("moving onto a feed already followed is refused", res.status === 409, `${res.status} ${res.text.slice(0, 120)}`)

    res = await http("/subscriptions", {
      method: "PATCH",
      body: JSON.stringify({ feedId: movedID, url: "not a url" }),
    })
    check("a malformed address is refused", res.status === 400, `${res.status} ${res.text.slice(0, 120)}`)

    res = await http("/api/v1/feeds")
    const afterBadURL = (res.json?.items ?? []).find((f) => f.id === movedID)
    check("a refused address leaves the subscription alone", afterBadURL?.url === thirdURL, String(afterBadURL?.url))

    // Put the account back where the rest of the script expects it.
    res = await http("/subscriptions", {
      method: "PATCH",
      body: JSON.stringify({ feedId: movedID, url: feedURL }),
    })
    check("the address can be changed back", res.status === 200 && res.json?.data?.feedId === feedID, `${res.status} ${res.json?.data?.feedId}`)
    res = await http("/api/v1/feeds")
    editedFeed = (res.json?.items ?? []).find((f) => f.id === feedID)
    check("the restored subscription keeps its edited title", editedFeed?.title === "Renamed Blog", String(editedFeed?.title))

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

    // ------------------------------------------------------------ M3: reading preferences
    //
    // The window's default state is one JSON blob per account, and the two failure modes are both
    // silent: a PATCH that resets the fields it did not send, and a stored value the interface
    // cannot render. Both are asserted here because neither shows up as an error.
    res = await http("/api/v1/preferences")
    const defaults = res.json ?? {}
    check(
      "a fresh account starts unfiltered: every view, both read states, 30 a page",
      defaults.defaultView === -1 &&
        defaults.defaultUnreadOnly === false &&
        defaults.pageSize === 30 &&
        defaults.markReadOnOpen === true,
      JSON.stringify(defaults),
    )

    res = await http("/api/v1/preferences", {
      method: "PATCH",
      body: JSON.stringify({ defaultView: 2, pageSize: 50 }),
    })
    check(
      "the window defaults are stored",
      res.status === 200 && res.json?.defaultView === 2 && res.json?.pageSize === 50,
      String(res.status),
    )

    res = await http("/api/v1/preferences", {
      method: "PATCH",
      body: JSON.stringify({ hidePrivate: true }),
    })
    check(
      "patching one field leaves the others alone",
      res.json?.defaultView === 2 && res.json?.pageSize === 50 && res.json?.hidePrivate === true,
      JSON.stringify(res.json),
    )
    check(
      "a field the patches never mentioned keeps its default rather than its zero value",
      res.json?.markReadOnOpen === true && res.json?.hideReadFeeds === true,
      JSON.stringify(res.json),
    )

    for (const [name, body] of [
      ["a view above the tab set", { defaultView: 4 }],
      ["a new-feed view outside the tabs", { newFeedView: -1 }],
      ["a page size outside the offered set", { pageSize: 5000 }],
    ]) {
      const r = await http("/api/v1/preferences", { method: "PATCH", body: JSON.stringify(body) })
      check(`preferences reject ${name}`, r.status === 400, String(r.status))
    }

    res = await http("/api/v1/preferences")
    check(
      "a rejected patch wrote nothing",
      res.json?.defaultView === 2 && res.json?.pageSize === 50,
      JSON.stringify(res.json),
    )

    // Back to the defaults, so the later checks see the same window this account started with.
    res = await http("/api/v1/preferences", {
      method: "PATCH",
      body: JSON.stringify({ defaultView: -1, defaultUnreadOnly: false, pageSize: 30, hidePrivate: false }),
    })
    check("the window defaults reset for the rest of the run", res.status === 200, String(res.status))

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

    // A Folo export files its feeds under view tabs, not folders. Reading those tabs as folders put
    // every imported feed in a folder called "Articles" while all of them claimed view 0.
    const folo = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Folo</title></head><body>
  <outline text="Articles"><outline text="博客"><outline type="rss" text="Feed One" xmlUrl="${feedURL}"/></outline></outline>
  <outline text="SocialMedia"><outline type="rss" text="Feed Two" xmlUrl="https://example.com/other.xml"/></outline>
</body></opml>`
    res = await http("/subscriptions/import", { method: "POST", body: JSON.stringify({ content: folo }) })
    const foloItems = res.json?.data?.items ?? []
    const article = foloItems.find((item) => item.url === feedURL)
    const social = foloItems.find((item) => item.url === "https://example.com/other.xml")
    check(
      "a Folo export files feeds by view, not by folder",
      article?.view === 0 && article?.category === "博客" && social?.view === 1 && social?.category === "",
      JSON.stringify(foloItems.map((item) => [item.category, item.view])),
    )

    // Any other file keeps its folder names: a reader's own "Articles" folder is not a view tab.
    res = await http("/subscriptions/import", { method: "POST", body: JSON.stringify({ content: opml }) })
    check(
      "an ordinary OPML keeps its folders and carries no view",
      res.json?.data?.items?.every((item) => item.view === undefined),
      JSON.stringify(res.json?.data?.items?.map((item) => item.view)),
    )

    // ------------------------------------------------------------ M3: unreachable sources are kept
    //
    // Whether a source answers today is not a property of the subscription the reader asked for. A
    // moved host, an expired credential or a network this server cannot reach are all repairable,
    // and the row is the only place the address can be corrected from — so an import keeps the
    // entry and records why it failed. Dropping it left the reader with nothing to edit.
    const goneURL = `http://127.0.0.1:${FEED_PORT}/gone.xml`
    res = await http("/subscriptions", {
      method: "POST",
      body: JSON.stringify({ url: goneURL, title: "Gone Blog", category: "Imported", allowUnreachable: true }),
    })
    check("an unreachable source still subscribes when the caller asks for it", res.status === 200, `${res.status} ${res.text.slice(0, 160)}`)
    const goneFeedID = res.json?.data?.feed?.id
    check("the kept subscription comes back with its id", Boolean(goneFeedID), String(goneFeedID))
    check(
      "the reason the source failed is reported with the subscription",
      Boolean(res.json?.data?.errorMessage),
      JSON.stringify(res.json?.data?.errorMessage),
    )

    res = await http("/api/v1/feeds")
    const keptFeed = (res.json?.items ?? []).find((f) => f.id === goneFeedID)
    check("the kept source is in the subscription list", Boolean(keptFeed), JSON.stringify(res.json?.items?.map((f) => f.url)))
    check("the kept source keeps its folder", keptFeed?.category === "Imported", String(keptFeed?.category))
    check("the kept source keeps the title the file gave it", keptFeed?.title === "Gone Blog", String(keptFeed?.title))
    check("the kept source carries the failure for the sidebar", Boolean(keptFeed?.error), String(keptFeed?.error))
    check("the kept source is still addressable, so its URL can be edited", keptFeed?.url === goneURL, String(keptFeed?.url))

    // The same address without the option is refused, which is what the add-feed dialog relies on:
    // the reader typed it a second ago and a retry is one keystroke away.
    const strictURL = `http://127.0.0.1:${FEED_PORT}/gone-strict.xml`
    res = await http("/subscriptions", { method: "POST", body: JSON.stringify({ url: strictURL }) })
    check("a plain subscribe still refuses an unreachable address", res.status === 400, `${res.status} ${res.text.slice(0, 120)}`)
    res = await http("/api/v1/feeds")
    check(
      "a refused subscribe writes no subscription",
      !(res.json?.items ?? []).some((f) => f.url === strictURL),
      JSON.stringify(res.json?.items?.map((f) => f.url)),
    )

    // Correcting the address of a kept source has to keep the correction even when it still fails:
    // otherwise the edit is lost and the row falls back to the address the reader just replaced.
    const goneEditURL = `http://127.0.0.1:${FEED_PORT}/gone-edited.xml`
    res = await http("/subscriptions", {
      method: "PATCH",
      body: JSON.stringify({ feedId: goneFeedID, url: goneEditURL, allowUnreachable: true }),
    })
    check("a corrected address is saved even though it still fails", res.status === 200, `${res.status} ${res.text.slice(0, 160)}`)
    const goneEditedID = res.json?.data?.feedId
    check("the corrected address reports the feed it moved to", Boolean(goneEditedID) && goneEditedID !== goneFeedID, String(goneEditedID))
    check(
      "the corrected address reports why it still fails",
      Boolean(res.json?.data?.errorMessage),
      JSON.stringify(res.json?.data?.errorMessage),
    )
    res = await http("/api/v1/feeds")
    const editedGone = (res.json?.items ?? []).find((f) => f.id === goneEditedID)
    check("the row now holds the corrected address", editedGone?.url === goneEditURL, String(editedGone?.url))
    check("the corrected row is still one subscription", (res.json?.items ?? []).filter((f) => f.url === goneEditURL).length === 1, JSON.stringify(res.json?.items?.map((f) => f.url)))

    // The kept row is an ordinary subscription, so removing it is an ordinary unsubscribe. This is
    // also what leaves the account in the state the sections below count against.
    res = await http(`/subscriptions/${goneEditedID}`, { method: "DELETE" })
    check("the kept source can be unsubscribed like any other", res.status === 200, `${res.status} ${res.text.slice(0, 120)}`)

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
    // The admin pages are server-rendered and in Chinese: they are the only surface with no
    // translation layer of its own, so a stray English label here is a real defect.
    res = await http("/admin/users")
    check("the admin accounts page renders", res.status === 200 && res.text.includes("账号"))
    check("the accounts page is in Chinese", res.text.includes("创建账号") && !res.text.includes("Create account"))
    res = await http("/admin/feeds")
    check("the admin feeds page renders", res.status === 200 && res.text.includes("E2E Test Blog"), String(res.status))
    check("the feeds page shows the poll state", res.text.includes("正常") || res.text.includes("退避中"))

    // Accounts are made with a password. This is a self-hosted instance: an administrator who
    // wants a second login types the password they want it to have, and the account works from that
    // moment. There is no invitation token to carry, and no account that exists but cannot be used.
    res = await http("/api/admin/users", {
      method: "POST",
      body: JSON.stringify({ email: "reader@example.com", name: "Reader One", password: "ReaderPass1!" }),
    })
    check("an administrator can create an account with a password", res.status === 200, String(res.status))
    check("creating an account hands back no token", !res.json?.data?.token)

    res = await http("/api/admin/users", {
      method: "POST",
      body: JSON.stringify({ email: "nopass@example.com", name: "No Password" }),
    })
    check("an account cannot be created without a password", res.status === 400, String(res.status))

    // Two addresses that differ only after the "@" derive the same handle, and the column is
    // unique. The insert used to fail with a constraint error that surfaced as an opaque
    // "Could not create the account"; the handle now gets a counter suffix instead.
    res = await http("/api/admin/users", {
      method: "POST",
      body: JSON.stringify({ email: "reader@another.test", name: "Reader Two", password: "ReaderPass2!" }),
    })
    check(
      "a second address with the same local part is created instead of colliding",
      res.status === 200,
      `${res.status} ${JSON.stringify(res.json)}`,
    )

    // The placeholder address belongs to the first-boot account until enrolment replaces it. A
    // second account on it would collide on the unique index and surface as an opaque 500.
    res = await http("/api/admin/users", {
      method: "POST",
      body: JSON.stringify({ email: "admin@example.com", name: "Placeholder", password: "Whatever123!" }),
    })
    check("the placeholder address cannot be reused for a new account", res.status === 400, String(res.status))

    res = await http("/api/login", {
      method: "POST",
      body: JSON.stringify({ email: "reader@example.com", password: "ReaderPass1!" }),
    })
    check(
      "the account an administrator created signs in with the password it was given",
      res.status === 200,
      String(res.status),
    )
    // That sign-in replaced the cookie with a non-administrator session, so every admin assertion
    // has to come before it. Signing back in keeps the rest of the script on the admin account.
    res = await http("/api/login", {
      method: "POST",
      body: JSON.stringify({ email: "owner@example.com", password: "Sup3rSecret!" }),
    })
    check("the administrator signs back in after the credential round trip", res.status === 200, String(res.status))

    // ------------------------------------------------------------ accounts and sessions
    // The account surface is where an instance can be broken beyond repair, so the guards are
    // checked through HTTP rather than only in the handler tests: a guard that the route table
    // bypasses would still pass a unit test.
    res = await http("/api/v1/members")
    check("an administrator can list accounts", res.status === 200, String(res.status))
    const members = res.json?.items ?? []
    check(
      "the list includes the administrator",
      members.some((m) => m.email === "owner@example.com" && m.role === "admin"),
    )
    check(
      "every listed account carries a live-login count instead of a pending state",
      members.every((m) => m.sessionCount === null || typeof m.sessionCount === "number") &&
        members.every((m) => m.state === undefined),
      JSON.stringify(members.map((m) => [m.email, m.sessionCount])),
    )
    const selfID = members.find((m) => m.email === "owner@example.com")?.id
    check("the caller is marked as self", members.find((m) => m.email === "owner@example.com")?.isSelf === true)

    res = await http("/api/v1/members", {
      method: "POST",
      body: JSON.stringify({ email: "reader@example.com", password: "Whatever123!" }),
    })
    check("an address already in use is refused with a conflict", res.status === 409, String(res.status))

    res = await http("/api/v1/members", {
      method: "POST",
      body: JSON.stringify({ email: "admin@example.com", password: "Whatever123!" }),
    })
    check("the placeholder address cannot be reused here either", res.status === 400, String(res.status))

    res = await http("/api/v1/members", {
      method: "POST",
      body: JSON.stringify({ email: "nopass2@example.com" }),
    })
    check("creating an account without a password is refused", res.status === 400, String(res.status))

    // An account made here is usable immediately, and it can be made an administrator up front.
    res = await http("/api/v1/members", {
      method: "POST",
      body: JSON.stringify({ email: "boss@example.com", password: "BossPass123!", role: "admin" }),
    })
    check(
      "an account can be created as an administrator directly",
      res.status === 200 && res.json?.member?.role === "admin",
      `${res.status} ${JSON.stringify(res.json)}`,
    )
    const bossID = res.json?.member?.id

    // Invariant 1 and 2 on the same account: demoting or deleting yourself is refused.
    res = await http("/api/v1/members/" + selfID, { method: "PATCH", body: JSON.stringify({ role: "user" }) })
    check("an administrator cannot demote themselves", res.status === 400, String(res.status))
    res = await http("/api/v1/members/" + selfID, { method: "DELETE" })
    check("an administrator cannot delete themselves", res.status === 400, String(res.status))

    // A role change on another account goes through and takes effect on its next request, because
    // the role is read from the row rather than carried in the cookie.
    res = await http("/api/v1/members/" + bossID, { method: "PATCH", body: JSON.stringify({ role: "user" }) })
    check("another account can be demoted", res.status === 200 && res.json?.member?.role === "user", String(res.status))
    res = await http("/api/v1/members/" + bossID, { method: "PATCH", body: JSON.stringify({ role: "admin" }) })
    check("and promoted again", res.status === 200 && res.json?.member?.role === "admin", String(res.status))

    // The edit form sends the profile and the password through the same PATCH. The old password
    // stops working, the new one starts, and the address travels with them.
    res = await http("/api/v1/members/" + bossID, {
      method: "PATCH",
      body: JSON.stringify({ name: "Boss Renamed", email: "boss2@example.com", password: "BossPass456!" }),
    })
    check(
      "an administrator can edit another account's profile and password",
      res.status === 200 && res.json?.member?.name === "Boss Renamed",
      `${res.status} ${JSON.stringify(res.json)}`,
    )
    jar.clear()
    res = await http("/api/login", {
      method: "POST",
      body: JSON.stringify({ email: "boss@example.com", password: "BossPass123!" }),
    })
    check("the old password stops working after a reset", res.status === 401, String(res.status))
    res = await http("/api/login", {
      method: "POST",
      body: JSON.stringify({ email: "boss2@example.com", password: "BossPass456!" }),
    })
    check("the new password works, at the new address", res.status === 200, String(res.status))
    jar.clear()
    res = await http("/api/login", {
      method: "POST",
      body: JSON.stringify({ email: "owner@example.com", password: "Sup3rSecret!" }),
    })
    check("the administrator is back on their own login", res.status === 200, String(res.status))

    // Disabling signs the account out on the next request rather than in thirty days.
    res = await http("/api/v1/members/" + bossID, { method: "PATCH", body: JSON.stringify({ disabled: true }) })
    check("an account can be disabled", res.status === 200 && res.json?.member?.disabled === true, String(res.status))
    res = await http("/api/v1/members/" + bossID, { method: "PATCH", body: JSON.stringify({ disabled: false }) })
    check("and enabled again", res.status === 200 && res.json?.member?.disabled === false, String(res.status))

    // Sessions: the list is the caller's own, and an id from somewhere else is not a key.
    res = await http("/api/v1/sessions")
    check("the login list answers", res.status === 200, String(res.status))
    const sessions = res.json?.items ?? []
    check(
      "exactly one login is marked current",
      sessions.filter((s) => s.current).length === 1,
      JSON.stringify(sessions.length),
    )
    check(
      "every login carries an id to revoke it by",
      sessions.every((s) => typeof s.id === "string" && s.id.length > 0),
    )
    res = await http("/api/v1/sessions/000000000000000000", { method: "DELETE" })
    check("an unknown login id answers 404 rather than succeeding", res.status === 404, String(res.status))

    // The account switcher is gone: one browser holds one login, and signing in is what the
    // sign-in screen is for. The routes must be absent, not merely hidden — a leftover endpoint
    // would keep the "add account" idea alive for any client that still calls it.
    for (const path of [
      "/api/v1/accounts/current",
      "/api/v1/accounts/list",
      "/api/v1/accounts/switch",
      "/api/v1/accounts/add",
      "/api/v1/accounts/relogin",
    ]) {
      const r = await http(path, { method: "POST", body: "{}" })
      check(`${path} is not served any more`, r.status === 404, `${r.status}`)
    }

    // A non-administrator is refused the whole surface. The sign-ins above left the jar on the
    // administrator, so this switches to the ordinary account for the last three checks.
    jar.clear()
    res = await http("/api/login", {
      method: "POST",
      body: JSON.stringify({ email: "reader@example.com", password: "ReaderPass1!" }),
    })
    check("a non-administrator can sign in", res.status === 200, String(res.status))
    res = await http("/api/v1/members")
    check("a non-administrator cannot list accounts", res.status === 403, String(res.status))
    res = await http("/api/v1/members", {
      method: "POST",
      body: JSON.stringify({ email: "intruder@example.com", password: "Whatever123!" }),
    })
    check("a non-administrator cannot create an account", res.status === 403, String(res.status))
    res = await http("/api/admin/users", {
      method: "POST",
      body: JSON.stringify({ email: "x@example.com", password: "Whatever123!" }),
    })
    check("a non-administrator cannot reach the admin API", res.status === 403, String(res.status))

    // An ordinary account edits itself through /account, not through the member surface. The
    // distinction is the whole reason the account pane has two paths: /api/v1/members/:id is
    // administrator-only, and a member that saved its own form there used to get a 403 while the
    // form claimed the change would apply. Both halves are pinned here.
    res = await http("/api/v1/members/self", { method: "PATCH", body: JSON.stringify({ name: "Reader Renamed" }) })
    check(
      "a member cannot edit itself through the administrator surface",
      res.status === 403 || res.status === 404,
      String(res.status),
    )
    res = await http("/account", {
      method: "PATCH",
      body: JSON.stringify({ name: "Reader Renamed" }),
    })
    check("a member edits its own profile through /account", res.status === 200, String(res.status))
    res = await http("/account", {
      method: "PATCH",
      body: JSON.stringify({ currentPassword: "WrongPass123!", newPassword: "ReaderPass2!" }),
    })
    check("changing your own password needs the current one", res.status === 401, String(res.status))
    res = await http("/account", {
      method: "PATCH",
      body: JSON.stringify({ currentPassword: "ReaderPass1!", newPassword: "ReaderPass2!" }),
    })
    check("the right current password is accepted", res.status === 200, String(res.status))
    res = await http("/api/login", {
      method: "POST",
      body: JSON.stringify({ email: "reader@example.com", password: "ReaderPass2!" }),
    })
    check("the new password works after a self-service change", res.status === 200, String(res.status))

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

    // ------------------------------------------------------------ theme + shell
    //
    // These assertions deliberately do not read the web shell. That shell is a build artifact of
    // an external renderer: it is not in version control, and a checkout that never ran that
    // build has nothing to read. Asserting on its contents made this script fail on every clean
    // clone for a reason unrelated to the code under test.
    //
    // What can be checked without it is what this repository actually owns: the theme package is
    // served file by file, and a page route answers HTML rather than the JSON 404 the API guard
    // would otherwise produce.
    jar.clear()
    res = await http("/theme/tokens.css")
    check("the theme tokens are served", res.status === 200 && res.text.includes("--hk-canvas"))

    // Every file the theme layer ships. The list is duplicated from the injection in router.go on
    // purpose: a file added there but not here would go unserved and unnoticed.
    const themeFiles = [
      "tokens.css",
      "layout.css",
      "components.css",
      "contracts.js",
      "layout.js",
      "nav.js",
      "session.js",
      "content.js",
      "theme.js",
    ]
    for (const file of themeFiles) {
      const r = await http(`/theme/${file}`)
      check(`/theme/${file} is served`, r.status === 200, String(r.status))
    }

    // A page route must answer HTML. Which HTML depends on whether a frontend was built: the app
    // shell (200) when one was, the explanatory page (503) when none was. Both are correct, and
    // neither may be the JSON 404 the API guard produces.
    res = await http("/")
    const shellType = res.headers.get("content-type") ?? ""
    check(
      "a page route answers HTML, not the JSON 404 for unimplemented APIs",
      shellType.includes("text/html") && !res.json,
      `${res.status} ${shellType}`,
    )
    check(
      "the shell is either the app build or the explanatory page, never a blank body",
      res.text.trim().length > 0,
      `${res.text.length} bytes`,
    )

    // Every response carries the frame and sniffing guards. They are asserted here rather than
    // only in the middleware because a route registered before the middleware would silently
    // miss them, and the failure would be invisible until someone framed the instance.
    check("the instance refuses to be framed", res.headers.get("x-frame-options") === "DENY", String(res.headers.get("x-frame-options")))
    check(
      "the instance sends a content security policy",
      (res.headers.get("content-security-policy") ?? "").includes("frame-ancestors 'none'"),
      String(res.headers.get("content-security-policy")),
    )
    check(
      "the instance tells the browser not to guess content types",
      res.headers.get("x-content-type-options") === "nosniff",
      String(res.headers.get("x-content-type-options")),
    )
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
