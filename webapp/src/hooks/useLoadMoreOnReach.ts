import { useEffect, useRef } from "react"

/**
 * Calls `onReach` when a sentinel scrolls into view.
 *
 * The observer's root is the column's own scroll box, not the viewport: the app is a fixed shell
 * with three scrolling columns, so a viewport-rooted observer would fire immediately for a
 * sentinel that sits far below the fold of its column but inside the window.
 *
 * `enabled` is the guard that matters. It is false while a page is in flight and false on the last
 * page; without it the observer keeps firing for a sentinel that never leaves the viewport, and the
 * list walks through every remaining page in one burst.
 */
export function useLoadMoreOnReach(
  root: React.RefObject<HTMLElement | null>,
  onReach: () => void,
  enabled: boolean,
) {
  const sentinel = useRef<HTMLDivElement | null>(null)
  // Held in a ref so re-rendering with a new callback identity does not rebuild the observer.
  const callback = useRef(onReach)
  callback.current = onReach

  useEffect(() => {
    const node = sentinel.current
    if (!node || !enabled || typeof IntersectionObserver === "undefined") return

    const observer = new IntersectionObserver(
      (records) => {
        if (records.some((record) => record.isIntersecting)) callback.current()
      },
      // A screen's worth of lead time: the next page starts loading while the reader is still
      // scrolling through the last few rows of this one.
      { root: root.current, rootMargin: "0px 0px 600px 0px", threshold: 0 },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [enabled, root])

  return sentinel
}
