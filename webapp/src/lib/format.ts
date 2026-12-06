/** Time and text formatting. Every string the interface shows as a date goes through here. */

/** Formats an ISO timestamp as "3 小时前", falling back to a date once it is old enough. */
export function relativeTime(iso: string): string {
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return ""

  const minutes = Math.round((Date.now() - then) / 60000)
  if (minutes < 1) return "刚刚"
  if (minutes < 60) return `${minutes} 分钟前`

  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} 小时前`

  const days = Math.round(hours / 24)
  if (days < 7) return `${days} 天前`

  return new Date(then).toLocaleDateString("zh-CN", { month: "short", day: "numeric" })
}

/** Formats an ISO timestamp as an exact local date, for the article header's title attribute. */
export function absoluteTime(iso: string): string {
  const then = new Date(iso)
  if (Number.isNaN(then.getTime())) return ""
  return then.toLocaleString("zh-CN", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

/** The host of a URL, without the scheme or a leading www. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, "")
  } catch {
    return ""
  }
}

/** The first character of a title, for a feed avatar fallback. */
export function initialOf(text: string): string {
  const trimmed = text.trim()
  return trimmed ? Array.from(trimmed)[0] ?? "?" : "?"
}

/** The display name of an account: its name, or the local part of its address. */
export function displayName(name: string, email: string): string {
  const trimmed = name.trim()
  if (trimmed) return trimmed
  return email.split("@")[0] || "未命名"
}

/** Strips HTML tags from a feed summary so it can be shown as one line of text. */
const summaryCache = new Map<string, string>()

export function plainText(html: string): string {
  if (!html) return ""
  const cached = summaryCache.get(html)
  if (cached !== undefined) return cached

  const doc = new DOMParser().parseFromString(html, "text/html")
  const text = (doc.body.textContent ?? "").replace(/\s+/g, " ").trim()

  // The list asks for this on every render, and a parser call per row per render was visible as
  // jank when a modal opened over the reader. Summaries repeat across re-renders, so cache them.
  if (summaryCache.size > 500) summaryCache.clear()
  summaryCache.set(html, text)
  return text
}

/**
 * Removes the markers a social source writes into its own text.
 *
 * Weibo appends one "[图片]" per attached picture and one "[Live Photo]" per live photo to the
 * title, and a note about its web player to every video post. None of them is something the author
 * wrote: on a timeline the pictures are already below the text, and the note about the player is
 * about the source's own page.
 *
 * The full-width "【图片】" is left alone — that one is the author's own punctuation, not a marker.
 */
export function stripSourceMarks(text: string): string {
  return text
    .replace(/\[图片\]/g, "")
    .replace(/\[Live Photo\]/gi, "")
    .replace(/视频无法显示，请前往微博视频观看。/g, "")
    .replace(/\s+/g, " ")
    .trim()
}
