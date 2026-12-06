import { useCallback, useEffect, useRef, useState } from "react"

/** The two columns the reader can drag; the last column takes whatever is left. */
export interface ColumnWidths {
  sidebar: number
  list: number
}

export const COLUMN_DEFAULTS: ColumnWidths = { sidebar: 264, list: 400 }

/** Fixed bounds. A column narrower than its minimum stops being usable; wider stops leaving room
 * for the article. */
const SIDEBAR_MIN = 200
const SIDEBAR_MAX = 360
const LIST_MIN = 300
const LIST_MAX = 560
/** The reading column never gives up more than this, so dragging cannot squeeze it out of view. */
const READER_MIN = 380

const STORAGE_KEY = "hark.columns"

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

/** Fits both columns inside a container, shrinking the list first because the rail is the anchor. */
export function fitColumns(widths: ColumnWidths, containerWidth: number): ColumnWidths {
  const sidebar = clamp(widths.sidebar, SIDEBAR_MIN, SIDEBAR_MAX)
  const budget = containerWidth - READER_MIN - sidebar
  const list = clamp(widths.list, LIST_MIN, Math.min(LIST_MAX, Math.max(LIST_MIN, budget)))

  // On a window too narrow for both minimums, the rail gives the last few pixels back: it is the
  // column a reader can most easily do without, and the article keeps its floor.
  const overflow = sidebar + list + READER_MIN - containerWidth
  if (overflow <= 0) return { sidebar, list }
  return { sidebar: clamp(sidebar - overflow, SIDEBAR_MIN, SIDEBAR_MAX), list }
}

/** Writes the widths into the CSS variables the grid reads, without going through React. */
function paint(container: HTMLElement | null, next: ColumnWidths): void {
  if (!container) return
  container.style.setProperty("--hs-sidebar-w", `${next.sidebar}px`)
  container.style.setProperty("--hs-list-w", `${next.list}px`)

  // The toast stack is a sibling of the shell, not a descendant, so it cannot inherit the two
  // values written above. Mirroring them on the root is what lets the stack sit on the article
  // column's axis: without it the stack keeps reading the defaults from tokens.css and drifts
  // out of alignment the moment a divider is dragged.
  const root = document.documentElement
  root.style.setProperty("--hs-sidebar-w", `${next.sidebar}px`)
  root.style.setProperty("--hs-list-w", `${next.list}px`)
}

function load(): ColumnWidths {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return COLUMN_DEFAULTS
    const parsed = JSON.parse(raw) as Partial<ColumnWidths>
    return {
      sidebar: typeof parsed.sidebar === "number" ? parsed.sidebar : COLUMN_DEFAULTS.sidebar,
      list: typeof parsed.list === "number" ? parsed.list : COLUMN_DEFAULTS.list,
    }
  } catch {
    return COLUMN_DEFAULTS
  }
}

/**
 * Column widths, persisted per device.
 *
 * The drag writes straight to the DOM through the CSS variables the grid reads, and only the final
 * value goes into React state: re-rendering the whole reader on every pointermove is what makes a
 * split view feel heavy.
 */
export function useColumnWidths() {
  const [widths, setWidths] = useState<ColumnWidths>(load)
  const containerRef = useRef<HTMLDivElement | null>(null)
  // The chosen widths are the source of truth. Shrinking a window only changes what is painted;
  // it must never overwrite these, or widening the window could never restore the columns.
  const preferredRef = useRef<ColumnWidths>(widths)
  const liveRef = useRef<ColumnWidths>(widths)

  // A window that shrinks must not leave the article squeezed below its floor.
  useEffect(() => {
    function refit() {
      const container = containerRef.current
      if (!container) return
      const next = fitColumns(preferredRef.current, container.clientWidth)
      liveRef.current = next
      paint(container, next)
    }
    refit()
    window.addEventListener("resize", refit)
    return () => window.removeEventListener("resize", refit)
  }, [])

  /** Commits an uncompressed intent; the visible widths are re-fitted from it. */
  const commit = useCallback((intent: ColumnWidths) => {
    preferredRef.current = intent
    const container = containerRef.current
    const next = container ? fitColumns(intent, container.clientWidth) : intent
    liveRef.current = next
    paint(container, next)
    setWidths(intent)
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(intent))
    } catch {
      // Private mode can refuse writes; the width still holds for this session.
    }
  }, [])

  /**
   * Starts a drag on one of the two dividers.
   *
   * `column` says which side of the divider is being resized; the other keeps its width. The
   * listener lives on the window so the pointer can leave the 5px handle without ending the drag,
   * which is what makes a thin divider usable at all.
   */
  const startDrag = useCallback(
    (column: keyof ColumnWidths, event: React.PointerEvent<HTMLElement>) => {
      const container = containerRef.current
      if (!container) return
      event.preventDefault()

      const containerWidth = container.getBoundingClientRect().width
      const startX = event.clientX
      const start = preferredRef.current
      let intent = start

      const onMove = (move: PointerEvent) => {
        const delta = move.clientX - startX
        intent =
          column === "sidebar"
            ? { ...start, sidebar: start.sidebar + delta }
            : { ...start, list: start.list + delta }
        const next = fitColumns(intent, containerWidth)
        liveRef.current = next
        paint(container, next)
      }

      const onUp = () => {
        window.removeEventListener("pointermove", onMove)
        window.removeEventListener("pointerup", onUp)
        document.body.classList.remove("is-resizing")
        commit(intent)
      }

      document.body.classList.add("is-resizing")
      window.addEventListener("pointermove", onMove)
      window.addEventListener("pointerup", onUp)
    },
    [commit],
  )

  /** Arrow keys nudge the divider; double-click puts both columns back to their defaults. */
  const nudge = useCallback(
    (column: keyof ColumnWidths, delta: number) => {
      commit({ ...preferredRef.current, [column]: preferredRef.current[column] + delta })
    },
    [commit],
  )

  const reset = useCallback(() => commit(COLUMN_DEFAULTS), [commit])

  return { widths, containerRef, startDrag, nudge, reset }
}
