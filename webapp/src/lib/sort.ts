/**
 * Ordering for the subscription tree.
 *
 * Two axes, not one: what a row is ordered by, and which way. The rail is where a reader looks for
 * what is left to read, so the default is unread count, most first; name order is the escape hatch
 * for a reader who knows what they are looking for, and it starts A to Z.
 */

import type { Feed } from "../api"

export type SortField = "unread" | "name"

/** What the tree is ordered by, and which way. */
export interface FeedSort {
  field: SortField
  desc: boolean
}

/** The fields the rail's view header offers, in the order the menu lists them. */
export const SORT_FIELDS: { value: SortField; label: string }[] = [
  { value: "unread", label: "未读" },
  { value: "name", label: "名称" },
]

/**
 * The direction a field starts in when it is chosen: most unread first, names A to Z.
 *
 * Choosing a field has to land on its natural order. Keeping whatever direction the previous field
 * had would make "sort by name" mean Z to A for every reader who had not touched the direction row,
 * which is the reverse of what the click says.
 */
export function naturalDesc(field: SortField): boolean {
  return field === "unread"
}

export const DEFAULT_FEED_SORT: FeedSort = { field: "unread", desc: naturalDesc("unread") }

/** The two directions, worded in the terms of the field they order. */
export function sortDirections(field: SortField): { desc: boolean; label: string }[] {
  return field === "unread"
    ? [
        { desc: true, label: "降序（多到少）" },
        { desc: false, label: "升序（少到多）" },
      ]
    : [
        { desc: false, label: "升序（A 到 Z）" },
        { desc: true, label: "降序（Z 到 A）" },
      ]
}

/** The field's name, for the button that opens the menu. */
export function fieldLabel(field: SortField): string {
  return SORT_FIELDS.find((item) => item.value === field)?.label ?? "未读"
}

/** One sentence naming the current ordering, used as the button's accessible name and tooltip. */
export function sortDescription(sort: FeedSort): string {
  const direction = sortDirections(sort.field).find((item) => item.desc === sort.desc)
  return `${fieldLabel(sort.field)}，${direction?.label ?? ""}`
}

const STORAGE_KEY = "hark.feedSort"

export function loadFeedSort(): FeedSort {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_FEED_SORT
    // The first build stored the bare field name. Accept it rather than resetting a stored choice.
    if (raw === "name") return { field: "name", desc: naturalDesc("name") }
    if (raw === "unread") return DEFAULT_FEED_SORT
    const parsed = JSON.parse(raw) as Partial<FeedSort>
    const field: SortField = parsed.field === "name" ? "name" : "unread"
    return { field, desc: typeof parsed.desc === "boolean" ? parsed.desc : naturalDesc(field) }
  } catch {
    return DEFAULT_FEED_SORT
  }
}

export function saveFeedSort(sort: FeedSort): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sort))
  } catch {
    // Storage can be blocked; the choice then lasts for this session only.
  }
}

/** What a row is ordered by: its own count, and the label shown when counts tie. */
export interface SortKey {
  unread: number
  name: string
}

/**
 * The one comparator.
 *
 * In unread mode the direction applies to the count and the name is only the tie-break, which stays
 * ascending: two rows with the same count must not swap places between renders. In name mode the
 * direction is the ordering itself.
 */
function compare(a: SortKey, b: SortKey, sort: FeedSort): number {
  const direction = sort.desc ? -1 : 1
  if (sort.field === "unread" && a.unread !== b.unread) {
    return (a.unread - b.unread) * direction
  }
  const byName = a.name.localeCompare(b.name, "zh-CN")
  return sort.field === "name" ? byName * direction : byName
}

/** Orders feeds by the chosen field and direction. */
export function sortFeeds(feeds: Feed[], sort: FeedSort): Feed[] {
  return [...feeds].sort((a, b) =>
    compare({ unread: a.unread, name: a.title }, { unread: b.unread, name: b.title }, sort),
  )
}

/** Orders any row set - folders, site groups - by a key the caller derives. */
export function sortRows<T>(rows: T[], sort: FeedSort, key: (row: T) => SortKey): T[] {
  return [...rows].sort((a, b) => compare(key(a), key(b), sort))
}
