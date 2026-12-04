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

/** The name of the view the reader is looking at, used by the sidebar's view header row. */
export function viewLabel(value: number): string {
  if (value === ALL_VIEWS) return "全部视图"
  return VIEWS.find((item) => item.value === value)?.label ?? "全部视图"
}
