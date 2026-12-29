import { useCallback, useEffect, useRef } from "react"

interface ScrollAreaProps {
  className?: string
  children: React.ReactNode
  /** Attached to the scrolling element, for callers that need to read or reset `scrollTop`. */
  viewRef?: React.RefObject<HTMLDivElement | null>
  /**
   * A value that identifies what the box is showing. Changing it scrolls back to the top.
   *
   * The reset lives here rather than in the caller because it has to be followed by `sync`: the
   * box publishes whether it is scrolled for the header above it, and a caller resetting the
   * offset on its own left the header showing the previous article's scroll state.
   */
  resetKey?: string
  /** Fires for a right-click that no child claimed, which is how a column offers its own menu. */
  onContextMenu?: (event: React.MouseEvent) => void
}

interface ScrollMetrics {
  track: number
  content: number
  visible: number
  thumbHeight: number
}

/**
 * A scrolling box with a drawn scrollbar.
 *
 * The native bar is hidden and replaced by a thumb this component positions itself. Two reasons:
 * a native bar cannot be themed consistently across platforms (macOS overlays, Windows reserves
 * 17px, Firefox ignores most of the styling), and reserving that width made the three columns
 * disagree about their inner padding.
 *
 * The thumb is moved by writing `transform` directly rather than through state: a scroll event
 * fires dozens of times per second, and re-rendering a column of articles on each one is the kind
 * of thing that turns smooth scrolling into a stutter. Layout is measured only when the box or its
 * content changes size (`ResizeObserver` and post-render); a scroll event reads the cached geometry
 * and the current `scrollTop` alone, so the hot path never forces a synchronous reflow.
 */
export function ScrollArea({ className, children, viewRef, resetKey, onContextMenu }: ScrollAreaProps) {
  const outerRef = useRef<HTMLDivElement | null>(null)
  const innerRef = useRef<HTMLDivElement | null>(null)
  const thumbRef = useRef<HTMLDivElement | null>(null)
  const hideTimer = useRef<number | undefined>(undefined)
  const metrics = useRef<ScrollMetrics>({ track: 0, content: 0, visible: 0, thumbHeight: 0 })
  const hostRef = useRef<HTMLElement | null>(null)
  const lastScrolled = useRef<boolean | null>(null)
  const lastScrolling = useRef(false)
  const lastThumbHeight = useRef("")
  const lastThumbY = useRef("")
  const frame = useRef<number | undefined>(undefined)

  const setInner = useCallback(
    (node: HTMLDivElement | null) => {
      innerRef.current = node
      if (viewRef) viewRef.current = node
    },
    [viewRef],
  )

  // The header above a column is a sibling, so CSS cannot read the scroll box's offset directly.
  // The column is the attribute carrier instead: `.pane[data-scrolled="true"] .pane-head` and
  // `.reader[data-scrolled="true"] .reader-head` are plain descendant selectors, avoiding a `:has()`
  // invalidation on the whole column every time the scroll state flips. The attribute is written
  // only when the boolean changes, never on every scroll event.
  const publishScrolled = useCallback((scrolled: boolean) => {
    if (lastScrolled.current === scrolled) return
    lastScrolled.current = scrolled
    const outer = outerRef.current
    if (!outer) return
    const host = hostRef.current ?? outer
    host.dataset.scrolled = scrolled ? "true" : "false"
  }, [])

  /** Recomputes the thumb from cached geometry and the current offset. */
  const sync = useCallback(() => {
    const view = innerRef.current
    const thumb = thumbRef.current
    if (!view || !thumb) return

    const { track, content, visible } = metrics.current
    // Read the offset once, before any write can invalidate style or layout.
    const scrollTop = view.scrollTop
    // Published in `sync` rather than only in the scroll handler: replacing the children resets the
    // offset without a scroll event, and a header that reads a stale "scrolled" would keep its
    // title up over an article the reader is looking at from the top.
    publishScrolled(scrollTop > 8)

    if (content <= visible + 1) {
      if (thumb.dataset.visible !== "false") thumb.dataset.visible = "false"
      return
    }

    if (thumb.dataset.visible !== "true") thumb.dataset.visible = "true"
    const height = Math.max(32, (visible / content) * track)
    if (metrics.current.thumbHeight !== height) {
      metrics.current.thumbHeight = height
      const value = `${height}px`
      if (lastThumbHeight.current !== value) {
        lastThumbHeight.current = value
        thumb.style.setProperty("--thumb-h", value)
      }
    }

    const maxTop = Math.max(0, track - height)
    const ratio = scrollTop / (content - visible)
    const y = `translateY(${ratio * maxTop}px)`
    if (lastThumbY.current !== y) {
      lastThumbY.current = y
      thumb.style.setProperty("--thumb-y", y)
    }
  }, [publishScrolled])

  /** Measures the boxes; runs on mount, on content swaps and from ResizeObserver, never per scroll. */
  const measure = useCallback(() => {
    const view = innerRef.current
    const outer = outerRef.current
    if (!view || !outer) return
    metrics.current.track = Math.max(0, outer.clientHeight - 8)
    metrics.current.content = view.scrollHeight
    metrics.current.visible = view.clientHeight
    hostRef.current = outer.closest<HTMLElement>(".pane, .reader")
    sync()
  }, [sync])

  // Content grows and shrinks without a scroll event — a page of articles arrives, a filter
  // empties the list — so the geometry is re-measured on both boxes.
  useEffect(() => {
    const view = innerRef.current
    const outer = outerRef.current
    if (!view || !outer) return

    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(view)
    observer.observe(outer)
    for (const child of Array.from(view.children)) observer.observe(child)
    return () => observer.disconnect()
  }, [measure])

  // The children themselves are replaced when a page of articles arrives, and a ResizeObserver
  // bound to the old nodes would not see it. Measuring after every render is one layout read on a
  // component that only re-renders when its content actually changed.
  useEffect(() => {
    measure()
  })

  // A new subject starts at the top, and the sync that follows it is what clears the header's
  // scrolled state: the measuring effect above ran before this one, against the old offset.
  useEffect(() => {
    const view = innerRef.current
    if (!view) return
    view.scrollTop = 0
    sync()
  }, [resetKey, sync])

  useEffect(
    () => () => {
      if (frame.current !== undefined) window.cancelAnimationFrame(frame.current)
      window.clearTimeout(hideTimer.current)
    },
    [],
  )

  // A short highlight while scrolling tells the reader where the thumb is without needing hover.
  // The work is coalesced into one animation frame: several scroll events can arrive before a
  // paint, and only the last offset in that frame is ever shown.
  const onScroll = useCallback(() => {
    if (frame.current !== undefined) return
    frame.current = window.requestAnimationFrame(() => {
      frame.current = undefined
      sync()
      const outer = outerRef.current
      if (!outer) return
      if (!lastScrolling.current) {
        lastScrolling.current = true
        outer.dataset.scrolling = "true"
      }
      window.clearTimeout(hideTimer.current)
      hideTimer.current = window.setTimeout(() => {
        lastScrolling.current = false
        const current = outerRef.current
        if (current) current.dataset.scrolling = "false"
      }, 700)
    })
  }, [sync])

  const onThumbDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const view = innerRef.current
    const thumb = thumbRef.current
    const outer = outerRef.current
    if (!view || !thumb || !outer) return
    event.preventDefault()
    event.stopPropagation()

    const startY = event.clientY
    const startScroll = view.scrollTop
    const track = outer.clientHeight - 8
    const thumbHeight = thumb.offsetHeight
    const ratio = (view.scrollHeight - view.clientHeight) / Math.max(1, track - thumbHeight)

    const onMove = (move: PointerEvent) => {
      view.scrollTop = startScroll + (move.clientY - startY) * ratio
    }
    const onUp = () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      document.body.classList.remove("is-scroll-dragging")
    }

    document.body.classList.add("is-scroll-dragging")
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
  }, [])

  /** A click on the track pages toward the pointer, which is what a native bar does. */
  const onTrackDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    const view = innerRef.current
    if (!view) return
    const rect = event.currentTarget.getBoundingClientRect()
    const above = event.clientY - rect.top < view.clientHeight / 2
    view.scrollBy({ top: above ? -view.clientHeight : view.clientHeight, behavior: "smooth" })
  }, [])

  return (
    <div className={`scroll-area${className ? ` ${className}` : ""}`} ref={outerRef}>
      <div className="scroll-view" ref={setInner} onScroll={onScroll} onContextMenu={onContextMenu}>
        {children}
      </div>
      <div className="scroll-rail" onPointerDown={onTrackDown}>
        <div className="scroll-thumb" ref={thumbRef} onPointerDown={onThumbDown} />
      </div>
    </div>
  )
}
