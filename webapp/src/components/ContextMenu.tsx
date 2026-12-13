import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react"
import { createPortal } from "react-dom"

import { getPopoverRoot } from "../lib/overlays"

import { IconCheck, IconChevronRight } from "./icons"

/** One row in a context menu. */
export type MenuEntry =
  | { kind: "separator" }
  | {
      kind: "item"
      id: string
      label: string
      icon?: React.ReactNode
      /** Rendered as a chip on the right, the way Folo shows `S`, `M`, `Ctrl O`. */
      shortcut?: string
      danger?: boolean
      disabled?: boolean
      /** Shows a tick, for a submenu that chooses one of several values. */
      checked?: boolean
      /** Opens a nested panel instead of running an action. */
      submenu?: MenuEntry[]
      onSelect?: () => void
    }

export type MenuPlacement = "below" | "side"

export interface MenuState {
  x: number
  y: number
  entries: MenuEntry[]
  /**
   * The control the menu belongs to, captured when it opened.
   *
   * A menu that hangs off a button is read as that button's options, so it is placed against the
   * button's edge rather than at the pointer. Without this a click on a small control in the rail
   * dropped a 224px panel over the very rows it was meant to leave visible.
   */
  anchor?: { left: number; right: number; top: number; bottom: number }
  /**
   * Which side of the anchor to open on.
   *
   *   "below"  under the control, right edges aligned. The default, and what a menu bar does.
   *   "side"   to the right of the control, tops aligned. Used inside a narrow column: a panel
   *            under a rail control covers the rows the control is about to reorder, and covering
   *            them makes the choice impossible to judge while it is open.
   */
  placement?: MenuPlacement
  /** A menu of one short choice per row: narrower panel, tighter rows. */
  compact?: boolean
  /**
   * A menu of a few short verbs with no icons, no shortcut chips and no checkmarks.
   *
   * The default panel is 224px because that is what a menu of sentences plus a right-hand chip
   * needs; a three-row menu of two-character verbs in that box is two thirds empty. This variant
   * sizes to its content with a floor that keeps the rows a comfortable target.
   */
  tight?: boolean
}

const MARGIN = 8
const SUBMENU_OFFSET = -6

/**
 * A context menu, positioned at the pointer and clamped to the viewport.
 *
 * Portalled to `document.body` rather than rendered inside the app grid: the shell locks its own
 * overflow, and a menu drawn inside a column would be clipped by the column's scroll area at the
 * bottom of a long list.
 *
 * Submenus are separate panels in the same portal, so the outside-click test only has to look for
 * one class rather than walking a nested tree.
 */
export function ContextMenu({
  x,
  y,
  entries,
  anchor,
  placement,
  compact,
  tight,
  onClose,
}: MenuState & { onClose: () => void }) {
  // A right-click that lands on a new row while a menu is open closes the old one first, then opens
  // the new one; closing here rather than in every caller keeps that behaviour in one place.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null
      if (target?.closest(".ctx-menu")) return
      onClose()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose()
    }
    const onLeaveWindow = () => onClose()
    // A menu is anchored to the pointer, not to the row under it. Once the column scrolls the row
    // has moved away, so the panel would sit over unrelated content; closing is what native menus
    // do. Capture phase, because the scroll happens on an inner column rather than the window.
    const onScroll = () => onClose()

    document.addEventListener("pointerdown", onPointerDown, true)
    document.addEventListener("keydown", onKeyDown)
    document.addEventListener("scroll", onScroll, true)
    window.addEventListener("resize", onLeaveWindow)
    window.addEventListener("blur", onLeaveWindow)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true)
      document.removeEventListener("keydown", onKeyDown)
      document.removeEventListener("scroll", onScroll, true)
      window.removeEventListener("resize", onLeaveWindow)
      window.removeEventListener("blur", onLeaveWindow)
    }
  }, [onClose])

  // Portalled into the trap island, not straight into <body>: a dialog's focus trap only counts
  // controls inside elements marked data-focus-trap-portal, so a menu opened from inside a dialog
  // would otherwise be skipped by Tab.
  return createPortal(
    <MenuPanel
      entries={entries}
      x={x}
      y={y}
      anchor={anchor}
      placement={placement}
      compact={compact}
      tight={tight}
      onClose={onClose}
    />,
    getPopoverRoot(),
  )
}

/** One panel: the root menu, or a submenu anchored to its parent row. */
function MenuPanel({
  entries,
  x,
  y,
  anchor,
  placement = "below",
  compact,
  tight,
  onClose,
  onBack,
}: {
  entries: MenuEntry[]
  x: number
  y: number
  anchor?: MenuState["anchor"]
  placement?: MenuPlacement
  compact?: boolean
  tight?: boolean
  onClose: () => void
  onBack?: () => void
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [placed, setPlaced] = useState<{ left: number; top: number } | null>(null)
  const [openSub, setOpenSub] = useState<{ index: number; x: number; y: number } | null>(null)
  const [active, setActive] = useState(-1)

  // Measure, then flip: a menu opened near the right or bottom edge moves inward instead of
  // spilling off-screen. Hidden until measured so the first paint is never in the wrong place.
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    // offsetWidth/offsetHeight, not getBoundingClientRect: the panel is mid-`ctx-in` here, so a
    // bounding rect reports the animated 0.97 scale. Measuring the scaled box put the panel a few
    // pixels inside the edge it was aligned to - the seam the anchored placement exists to avoid.
    const width = node.offsetWidth
    const height = node.offsetHeight

    if (anchor) {
      // "side": to the right of the control, tops aligned. The panel stays out of the column the
      // control lives in, so the rows it is about to reorder stay readable while it is open.
      if (placement === "side" && anchor.right + 6 + width + MARGIN <= window.innerWidth) {
        const top = Math.max(
          MARGIN,
          Math.min(anchor.top - 2, window.innerHeight - height - MARGIN),
        )
        setPlaced({ left: anchor.right + 6, top })
        if (!onBack) node.focus({ preventScroll: true })
        return
      }

      // "below": right edges aligned, 4px under the control, so the panel reads as hanging off the
      // button it came from. It flips above the control when there is no room below.
      const left = Math.max(MARGIN, Math.min(anchor.right - width, window.innerWidth - width - MARGIN))
      const below = anchor.bottom + 4
      const top =
        below + height + MARGIN <= window.innerHeight
          ? below
          : Math.max(MARGIN, anchor.top - height - 4)
      setPlaced({ left, top })
      if (!onBack) node.focus({ preventScroll: true })
      return
    }

    const left = Math.max(MARGIN, Math.min(x, window.innerWidth - width - MARGIN))
    const top = Math.max(MARGIN, Math.min(y, window.innerHeight - height - MARGIN))
    setPlaced({ left, top })
    // Focus the panel itself so the arrow keys reach it without the reader having to click first.
    if (!onBack) node.focus({ preventScroll: true })
  }, [x, y, anchor, placement, onBack])

  const selectable = entries
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => entry.kind === "item" && !entry.disabled && !entry.submenu)

  const run = useCallback(
    (entry: MenuEntry) => {
      if (entry.kind !== "item" || entry.disabled) return
      onClose()
      entry.onSelect?.()
    },
    [onClose],
  )

  const openSubmenu = useCallback((index: number, node: HTMLElement) => {
    const rect = node.getBoundingClientRect()
    setOpenSub({ index, x: rect.right, y: rect.top + SUBMENU_OFFSET })
  }, [])

  // Keyboard: arrows walk the rows, Enter runs, Escape closes the deepest panel first. This is the
  // same set of keys a native menu accepts, so it needs no explanation in the UI.
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.stopPropagation()
      if (onBack) onBack()
      else onClose()
      return
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault()
      if (selectable.length === 0) return
      const current = selectable.findIndex((item) => item.index === active)
      const step = event.key === "ArrowDown" ? 1 : -1
      const next =
        current < 0
          ? step > 0
            ? 0
            : selectable.length - 1
          : (current + step + selectable.length) % selectable.length
      setActive(selectable[next]?.index ?? -1)
      return
    }
    if (event.key === "Enter") {
      const item = entries[active]
      if (!item) return
      event.preventDefault()
      run(item)
    }
  }

  return (
    <>
      <div
        ref={ref}
        className={`ctx-menu${compact ? " ctx-menu-compact" : ""}${tight ? " ctx-menu-tight" : ""}`}
        role="menu"
        tabIndex={-1}
        data-placed={placed ? "true" : "false"}
        // The measured spot reaches the stylesheet as custom properties; `left`, `top` and the
        // visible/hidden state are declared in CSS. A style attribute would be refused by the
        // document policy, and React drops it without a word — the menu would then open pinned to
        // the top-left corner with no hint why.
        style={
          {
            "--ctx-x": `${placed?.left ?? x}px`,
            "--ctx-y": `${placed?.top ?? y}px`,
            "--ctx-visibility": placed ? "visible" : "hidden",
          } as CSSProperties
        }
        onKeyDown={onKeyDown}
        onContextMenu={(event) => event.preventDefault()}
      >
        {entries.map((entry, index) => {
          if (entry.kind === "separator") {
            return <div key={`sep-${index}`} className="ctx-sep" role="separator" />
          }

          return (
            <button
              key={entry.id}
              className="ctx-item"
              role="menuitem"
              data-danger={entry.danger ? "true" : undefined}
              data-checked={entry.checked ? "true" : undefined}
              data-active={active === index ? "true" : undefined}
              disabled={entry.disabled}
              aria-haspopup={entry.submenu ? "menu" : undefined}
              aria-expanded={entry.submenu ? openSub?.index === index : undefined}
              onPointerEnter={(event) => {
                setActive(index)
                if (entry.submenu) openSubmenu(index, event.currentTarget)
                else setOpenSub(null)
              }}
              onClick={(event) => {
                if (entry.submenu) {
                  openSubmenu(index, event.currentTarget)
                  return
                }
                run(entry)
              }}
            >
              {/* In a tight menu the icon slot collapses unless the entry actually has one: the
                * gap exists to keep labels aligned under a column of glyphs, and there are no glyphs
                * here — it only indented every row by 26px. */}
              {(entry.icon || !tight) && (
                <span className="ctx-icon">{entry.icon ?? <span className="ctx-icon-gap" />}</span>
              )}
              <span className="ctx-label">{entry.label}</span>
              {entry.checked && (
                <span className="ctx-check">
                  <IconCheck size={14} />
                </span>
              )}
              {entry.shortcut && <span className="ctx-key">{entry.shortcut}</span>}
              {entry.submenu && (
                <span className="ctx-chevron">
                  <IconChevronRight size={16} />
                </span>
              )}
            </button>
          )
        })}
      </div>

      {openSub && entries[openSub.index]?.kind === "item" && (
        <MenuPanel
          entries={(entries[openSub.index] as Extract<MenuEntry, { kind: "item" }>).submenu ?? []}
          x={openSub.x}
          y={openSub.y}
          onClose={onClose}
          onBack={() => setOpenSub(null)}
        />
      )}
    </>
  )
}
