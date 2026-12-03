import type { PointerEvent as ReactPointerEvent } from "react"

interface ColumnDividerProps {
  label: string
  /** Which column the divider resizes. */
  column: "sidebar" | "list"
  onDrag: (column: "sidebar" | "list", event: ReactPointerEvent<HTMLElement>) => void
  onNudge: (column: "sidebar" | "list", delta: number) => void
  onReset: () => void
}

/**
 * The draggable hairline between two columns.
 *
 * A 1px line is unhittable, so the handle is 9px wide and transparent with the visible line drawn
 * down its centre; the line thickens on hover, which is the only affordance needed. It is a
 * `separator` with `aria-orientation="vertical"`, and it answers the arrow keys because a drag is
 * the one interaction a keyboard cannot perform.
 */
export function ColumnDivider({ label, column, onDrag, onNudge, onReset }: ColumnDividerProps) {
  return (
    <div
      className="col-divider"
      data-column={column}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      tabIndex={0}
      onPointerDown={(event) => onDrag(column, event)}
      onDoubleClick={onReset}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") {
          event.preventDefault()
          onNudge(column, -16)
        }
        if (event.key === "ArrowRight") {
          event.preventDefault()
          onNudge(column, 16)
        }
        if (event.key === "Home") {
          event.preventDefault()
          onReset()
        }
      }}
    >
      <span className="col-divider-line" aria-hidden />
    </div>
  )
}
