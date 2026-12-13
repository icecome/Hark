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
 * of thing that turns smooth scrolling into a stutter.
 */
export function ScrollArea({ className, children, viewRef, resetKey, onContextMenu }: ScrollAreaProps) {
  const outerRef = useRef<HTMLDivElement | null>(null)
  const innerRef = useRef<HTMLDivElement | null>(null)
  const thumbRef = useRef<HTMLDivElement | null>(null)
  const hideTimer = useRef<number | undefined>(undefined)

  const setInner = useCallback(
    (node: HTMLDivElement | null) => {
      innerRef.current = node
      if (viewRef) viewRef.current = node
    },
    [viewRef],
  )

  /** Recomputes the thumb's length and position from the current scroll offset. */
  const sync = useCallback(() => {
    const view = innerRef.current
    const thumb = thumbRef.current
    const outer = outerRef.current
    if (!view || !thumb || !outer) return

    const track = outer.clientHeight - 8
    const content = view.scrollHeight
    const visible = view.clientHeight

    // Published here rather than only in the scroll handler: replacing the children resets the
    // offset without a scroll event, and a header that reads a stale "scrolled" would keep its
    // title up over an article the reader is looking at from the top.
    outer.dataset.scrolled = view.scrollTop > 8 ? "true" : "false"

    if (content <= visible + 1) {
      thumb.dataset.visible = "false"
      return
    }

    thumb.dataset.visible = "true"
    const height = Math.max(32, (visible / content) * track)
    const maxTop = Math.max(0, track - height)
    const ratio = view.scrollTop / (content - visible)
    thumb.style.setProperty("--thumb-h", `${height}px`)
    thumb.style.setProperty("--thumb-y", `translateY(${ratio * maxTop}px)`)
  }, [])

  // Content grows and shrinks without a scroll event — a page of articles arrives, a filter
  // empties the list — so the geometry is re-measured on both boxes.
  useEffect(() => {
    const view = innerRef.current
    const outer = outerRef.current
    if (!view || !outer) return

    sync()
    const observer = new ResizeObserver(sync)
    observer.observe(view)
    observer.observe(outer)
    for (const child of Array.from(view.children)) observer.observe(child)
    return () => observer.disconnect()
  }, [sync])

  // The children themselves are replaced when a page of articles arrives, and a ResizeObserver
  // bound to the old nodes would not see it. Measuring after every render is one layout read on a
  // component that only re-renders when its content actually changed.
  useEffect(() => {
    sync()
  })

  // A new subject starts at the top, and the sync that follows it is what clears the header's
  // scrolled state: the measuring effect above ran before this one, against the old offset.
  useEffect(() => {
    const view = innerRef.current
    if (!view) return
    view.scrollTop = 0
    sync()
  }, [resetKey, sync])

  // A short highlight while scrolling tells the reader where the thumb is without needing hover.
  //
  // The same handler publishes the scroll offset as a boolean on the scroll box, because the header
  // above it is a sibling: the header needs to know whether content is passing under it in order to
  // paint its edge and show its title, and a CSS selector cannot read a sibling's scrollTop. The box
  // states it (in `sync`, so a content swap resets it too) and the header in the parent reads it
  // with :has(). Nothing re-renders — one attribute write per scroll event, the same cost as the
  // thumb's transform.
  const onScroll = useCallback(() => {
    sync()
    const outer = outerRef.current
    if (!outer) return
    outer.dataset.scrolling = "true"
    window.clearTimeout(hideTimer.current)
    hideTimer.current = window.setTimeout(() => {
      outer.dataset.scrolling = "false"
    }, 700)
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
