/**
 * The view tabs a subscription can be filed under, matching the numbers the server stores.
 *
 * Four, not five. The set is Folo's own: Articles / SocialMedia / Pictures / Videos. There is no
 * podcast tab in Folo, so a fifth value here would be a tab the rail cannot render, a `<select>`
 * option nothing can produce, and — worst — a place a subscription could be filed where no
 * navigation surface reaches it.
 */
export const VIEWS: { value: number; label: string }[] = [
  { value: 0, label: "文章" },
  { value: 1, label: "社交" },
  { value: 2, label: "图片" },
  { value: 3, label: "视频" },
]

/** Every view, for the timeline filter that shows them all at once. */
export const ALL_VIEWS = -1

/**
 * How the middle column draws a list of articles.
 *
 * The view tab is a data filter; this is the presentation it asks for. They are separate types
 * because a subscription carries its own view: reading one video feed must draw video tiles even
 * when the rail's tab says "all views".
 *
 *   rows    the scan list: one article per row, headline plus summary plus thumbnail
 *   social  the timeline: one post per card, author line, body text, picture grid
 *   wall    the picture view: a grid of square crops, no text outside the caption band
 *   video   the video view: 16:9 covers with a play affordance
 */
export type EntryLayout = "rows" | "social" | "wall" | "video"

/** The layout one view tab asks for. */
export function layoutOf(view: number): EntryLayout {
  switch (view) {
    case 1:
      return "social"
    case 2:
      return "wall"
    case 3:
      return "video"
    default:
      return "rows"
  }
}

/** The name of the view the reader is looking at, used by the sidebar's view header row. */
export function viewLabel(value: number): string {
  if (value === ALL_VIEWS) return "全部视图"
  return VIEWS.find((item) => item.value === value)?.label ?? "全部视图"
}
