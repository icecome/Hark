import type { Entry } from "../api"

/**
 * How a video entry can be played.
 *
 * The API hands the client a URL and a lead picture, not a media type: `Entry.Media` stores
 * `{url, type}` pairs on the server but only the resolved picture reaches the list. So the decision
 * is made from the article URL alone, in three arms:
 *
 *   file   the URL is the video itself (`.mp4`, `.webm`, `.m3u8` …) and a `<video>` can play it
 *   embed  a known provider whose player allows being framed, addressed by an id parsed out of the
 *          URL. The id is what gets interpolated, never the raw URL, so nothing from a feed can
 *          reach the iframe's `src` as a query string of its own
 *   page   anything else: no way to play in place, the overlay offers the original page instead
 *
 * `b23.tv` short links are deliberately in the third arm. Resolving them needs a request to
 * bilibili, which the reader's own browser would have to make; a link that sometimes works and
 * sometimes shows an error is worse than one that says where it goes.
 */

export type Playback =
  | { kind: "file"; src: string }
  | { kind: "embed"; src: string; provider: string }
  /**
   * The article carries its own player — a Weibo live photo or a video file the source embedded.
   *
   * `src` is that player's address. A live photo plays from `video.weibo.com/media/play?livephoto=…`,
   * which is an HTML page, so it is shown in a frame the same way a provider embed is.
   */
  | { kind: "media"; src: string; provider: string; live: boolean }
  | { kind: "page" }

/** A path that names a playable file rather than a page. Query and fragment are allowed after it. */
const DIRECT_FILE = /\.(mp4|m4v|webm|ogv|ogg|mov|m3u8)$/i

/** Ids are interpolated into a URL, so they are matched narrowly and never taken as-is. */
const BVID = /^BV[0-9A-Za-z]{10}$/
const AID = /^\d+$/
const YOUTUBE_ID = /^[\w-]{6,20}$/
const VIMEO_ID = /^\d{6,12}$/

export function playbackOf(url: string): Playback {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return { kind: "page" }
  }

  const host = parsed.host.replace(/^www\./, "").toLowerCase()
  const path = parsed.pathname

  if (DIRECT_FILE.test(path)) return { kind: "file", src: parsed.href }

  if (host === "player.bilibili.com") {
    return { kind: "embed", provider: "哔哩哔哩", src: parsed.href }
  }

  if (host === "bilibili.com" || host === "m.bilibili.com") {
    const bvid = path.match(/\/video\/(BV[0-9A-Za-z]+)/)?.[1]
    if (bvid && BVID.test(bvid)) {
      return {
        kind: "embed",
        provider: "哔哩哔哩",
        src: `https://player.bilibili.com/player.html?bvid=${bvid}&autoplay=0&high_quality=1`,
      }
    }
    const aid = path.match(/\/video\/av(\d+)/i)?.[1]
    if (aid && AID.test(aid)) {
      return {
        kind: "embed",
        provider: "哔哩哔哩",
        src: `https://player.bilibili.com/player.html?aid=${aid}&autoplay=0&high_quality=1`,
      }
    }
    return { kind: "page" }
  }

  if (host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be") {
    const id =
      host === "youtu.be"
        ? path.slice(1).split("/")[0]
        : (parsed.searchParams.get("v") ?? path.match(/^\/(?:shorts|embed|live)\/([\w-]+)/)?.[1])
    if (id && YOUTUBE_ID.test(id)) {
      return { kind: "embed", provider: "YouTube", src: `https://www.youtube.com/embed/${id}` }
    }
    return { kind: "page" }
  }

  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const id = path.match(/(\d{6,})/)?.[1]
    if (id && VIMEO_ID.test(id)) {
      return { kind: "embed", provider: "Vimeo", src: `https://player.vimeo.com/video/${id}` }
    }
    return { kind: "page" }
  }

  return { kind: "page" }
}

/**
 * The same decision, but for media the article itself carries.
 *
 * A Weibo live photo is not a page the reader can be sent to: it is a still with a clip behind it,
 * announced by the entry's own `videoKind` / `videoSrc`. That pair wins over the article URL,
 * because the URL is the post and the clip is the thing behind the picture.
 *
 * `videoSrc` is a string a feed author wrote, and it reaches an iframe or a `<video>` unchanged.
 * Every arm therefore goes through `playableAddress` first: a scheme this app does not play (or one
 * it cannot parse) falls back to the article page, which is always a safe destination. The earlier
 * version put the raw string into the frame, so `embed`'s guarantee that no feed-supplied text
 * reaches the frame verbatim held only for that one arm.
 */
export function mediaOf(entry: Pick<Entry, "url" | "videoKind" | "videoSrc" | "live">): Playback {
  const address = playableAddress(entry.videoSrc)
  if (address) {
    if (entry.videoKind === "livephoto" || entry.live) {
      return { kind: "media", src: address, provider: "微博实况", live: true }
    }
    if (DIRECT_FILE.test(new URL(address).pathname)) {
      return { kind: "file", src: address }
    }
    // An address that is neither a file nor a page: the source's own player is the honest answer.
    return { kind: "media", src: address, provider: "源站播放器", live: false }
  }
  return playbackOf(entry.url)
}

/**
 * The absolute http(s) spelling of a media address, or null.
 *
 * Only http and https are playable here. `javascript:`, `data:` and `blob:` would all be handed to
 * an iframe or a media element, so they are refused rather than sanitised. A relative address
 * resolves against this origin, which is what `data-src="/media/a.mp4"` on a mirrored page means.
 */
function playableAddress(raw: string | undefined): string | null {
  if (!raw) return null
  let parsed: URL
  try {
    parsed = new URL(raw, window.location.origin)
  } catch {
    return null
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null
  return parsed.href
}
