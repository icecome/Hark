/** The view tabs a subscription can be filed under, matching the numbers the server stores. */
export const VIEWS: { value: number; label: string }[] = [
  { value: 0, label: "文章" },
  { value: 1, label: "社交" },
  { value: 2, label: "图片" },
  { value: 3, label: "视频" },
  { value: 4, label: "播客" },
]

/** Every view, for the timeline filter that shows them all at once. */
export const ALL_VIEWS = -1
