import DOMPurify from "dompurify"

/**
 * Sanitises publisher HTML before it reaches the DOM.
 *
 * Feed bodies are written by whoever runs the site, so they are untrusted input. Two things happen
 * here beyond stripping scripts:
 *
 *   Relative links and images resolve against the article URL. A feed that ships `src="/hero.jpg"`
 *   would otherwise render a broken image, because the browser resolves it against this app's
 *   origin instead of the publisher's.
 *   Every link opens in a new tab with `noopener`, so an article cannot navigate the reader away.
 */
export function sanitizeArticle(html: string, baseUrl: string): string {
  if (!html) return ""

  const clean = DOMPurify.sanitize(html, {
    ADD_ATTR: ["target", "rel", "srcset", "loading", "decoding", "referrerpolicy"],
    FORBID_TAGS: ["style", "form", "input", "button", "script", "iframe"],
    FORBID_ATTR: ["onerror", "onload", "onclick"],
  })

  const doc = new DOMParser().parseFromString(`<div id="root">${clean}</div>`, "text/html")
  const root = doc.getElementById("root")
  if (!root) return clean

  let base: URL | null = null
  try {
    base = baseUrl ? new URL(baseUrl) : null
  } catch {
    base = null
  }

  if (base) {
    for (const el of Array.from(root.querySelectorAll<HTMLElement>("img, source"))) {
      const src = el.getAttribute("src")
      if (src) el.setAttribute("src", resolve(src, base))
      const srcset = el.getAttribute("srcset")
      if (srcset) {
        el.setAttribute(
          "srcset",
          srcset
            .split(",")
            .map((part) => {
              const [url, descriptor] = part.trim().split(/\s+/)
              return url ? `${resolve(url, base)}${descriptor ? ` ${descriptor}` : ""}` : part
            })
            .join(", "),
        )
      }
      el.setAttribute("loading", "lazy")
      el.setAttribute("decoding", "async")
      // Origin-only, not no-referrer. Some CDNs (sspai's cdnfile host among them) answer 403 to an
      // image request that carries no Referer at all, and every extracted image on those sites then
      // renders as a broken placeholder. `origin` sends the scheme and host of this reader without
      // the path, which satisfies the hotlink check while keeping the article URL private.
      el.setAttribute("referrerpolicy", "origin")
    }

    for (const el of Array.from(root.querySelectorAll<HTMLElement>("a[href]"))) {
      const href = el.getAttribute("href")
      if (href && !href.startsWith("#")) el.setAttribute("href", resolve(href, base))
    }
  }

  // A live photo or a video carries its own still. The frame exists to be clicked, and inside an
  // article the <video> does not play — its provider player only runs on the source page — so the
  // still is what represents the post. It is also the one picture a post of nothing but live
  // photos has. The replacement happens *after* the base rewrite above, so the address it copies
  // is already absolute; created elements are never visited by that loop.
  //
  // No poster is not the same as no content. A source's own `<video controls>` usually has no
  // poster and the browser plays it perfectly well; removing it also removed its `<track>` captions,
  // which live inside the element. So a video with a controllable player keeps its place, and only
  // a fragment that cannot play anything is dropped.
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("video"))) {
    const poster = el.getAttribute("poster")
    if (!poster) {
      if (!isPlayableVideo(el)) el.remove()
      else keepVideoPlayer(el, base)
      continue
    }
    const frame = doc.createElement("img")
    frame.setAttribute("src", base ? resolve(poster, base) : poster)
    frame.setAttribute("loading", "lazy")
    frame.setAttribute("decoding", "async")
    frame.setAttribute("referrerpolicy", "origin")
    frame.setAttribute("alt", el.getAttribute("title") ?? "")
    el.replaceWith(frame)
  }

  for (const el of Array.from(root.querySelectorAll<HTMLElement>("a[href]"))) {
    el.setAttribute("target", "_blank")
    el.setAttribute("rel", "noreferrer noopener")
  }

  // Inline icons are removed here for the same reason the server skips them when it picks a lead
  // picture: they are punctuation inside a sentence, and in a reading column a 1rem camera glyph
  // is a 16px speck that looks like a broken image. A picture and a live photo's still stay,
  // because those are the article's content rather than its decoration.
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("img"))) {
    if (isInlineIcon(el)) el.remove()
  }

  return root.innerHTML
}

/**
 * File-name fragments that mark an image as a UI asset rather than a picture.
 *
 * The server holds the same list as `iconAssetMarkers` in `internal/handlers/api_v1.go`. The two
 * must hold the same strings: the server decides what reaches the list and the picture wall, this
 * decides what reaches the reading column, and a marker present on one side only makes a glyph
 * vanish from one surface and survive in the other.
 */
const ICON_ASSETS = ["interface_icon", "_icon.", "icon_", "timeline_card"]

/**
 * Whether an image in the body is a UI glyph.
 *
 * Every rule the server applies when it picks a picture is repeated here, because the two decide
 * the same question about the same bytes and disagreeing rules show up as a picture that appears in
 * the list and vanishes from the article, or a 16px camera glyph that survives into the body. The
 * server reads `internal/handlers/api_v1.go` `isDecorativeGlyph`; the two must change together.
 *
 *   class      `url-icon` / `icon-link`: Weibo's inline card and its link icon
 *   path       a CDN file name that states it is an icon
 *   emote      a short bracketed alt on a `/emote/` path: Bilibili's chat face
 *
 * The size is not consulted. The server only treats a small size as a glyph when an icon class or
 * an icon path also marks it, and replicating a size test in the browser would drop real figures —
 * an article's own chart can be 16px wide.
 */
function isInlineIcon(el: HTMLElement): boolean {
  if (hasClass(el, "url-icon") || hasClass(el, "icon-link")) return true
  const src = (el.getAttribute("src") ?? "").toLowerCase()
  const file = src.slice(src.lastIndexOf("/") + 1)
  if (ICON_ASSETS.some((marker) => file.includes(marker))) return true
  return isBracketedAlt(el.getAttribute("alt") ?? "") && src.includes("/emote/")
}

/**
 * Matches the short "[大笑]" form a chat emote carries.
 *
 * The inner text is a name, not a sentence: eight runes covers every emote while a bracketed
 * caption like "[图片][图片]" stays longer and is not matched. The bound is the server's, and it
 * matters here too — without it a real picture that happens to carry a bracketed caption would be
 * deleted from the body while the server kept it in the list.
 */
function isBracketedAlt(alt: string): boolean {
  const trimmed = alt.trim()
  if (trimmed.length < 3) return false
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return false
  return Array.from(trimmed.slice(1, -1)).length <= 8
}

/** Whether the class attribute names `name` as a whole word, not as a substring. */
function hasClass(el: HTMLElement, name: string): boolean {
  return (el.getAttribute("class") ?? "").toLowerCase().split(/\s+/).includes(name)
}

/**
 * Whether a poster-less `<video>` is something a browser can actually play.
 *
 * An address of its own, or a `<source>` child that names one. A `<video>` with neither is a
 * placeholder some editors leave behind: it draws a control bar over nothing, and keeping it only
 * adds a dead rectangle to the column.
 */
function isPlayableVideo(el: HTMLElement): boolean {
  if ((el.getAttribute("src") ?? "").trim() !== "") return true
  return el.querySelector("source[src]") !== null
}

/**
 * Turns a playable `<video>` into a working player.
 *
 * `controls` is added because a feed's markup usually omits it — without it the element renders as
 * a still frame with no way to start, which reads as a broken picture. The addresses are made
 * absolute the same way images are, since the reader's own origin is not the publisher's.
 */
function keepVideoPlayer(el: HTMLElement, base: URL | null): void {
  el.setAttribute("controls", "")
  el.setAttribute("preload", "metadata")
  const src = el.getAttribute("src")
  if (src) el.setAttribute("src", base ? resolve(src, base) : src)
  for (const source of Array.from(el.querySelectorAll("source[src]"))) {
    const value = source.getAttribute("src")
    if (value) source.setAttribute("src", base ? resolve(value, base) : value)
  }
}

function resolve(value: string, base: URL): string {
  // The body's pictures arrive as `/api/v1/icon?u=…`: the server already rewrote the hosts that
  // refuse a foreign Referer. Resolving that against the publisher would turn it into
  // `https://weibo.com/api/v1/icon?u=…`, a 404 on the publisher's own site.
  //
  // Only that one prefix is passed through. A bare `/api/` test handed every other API path the
  // same treatment, so a feed could write `<img src="/api/v1/entries">` and have the reader's own
  // browser issue a same-origin request to an endpoint that needs a session — a blind probe of
  // what this instance exposes. Everything else resolves against the article, as it always did.
  if (value.startsWith("/api/v1/icon?")) return value
  try {
    return new URL(value, base).toString()
  } catch {
    return value
  }
}
