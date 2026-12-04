import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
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

export interface MenuState {
  x: number
  y: number
  entries: MenuEntry[]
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
export function ContextMenu({ x, y, entries, onClose }: MenuState & { onClose: () => void }) {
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
    <MenuPanel entries={entries} x={x} y={y} onClose={onClose} />,
    getPopoverRoot(),
  )
}

/** One panel: the root menu, or a submenu anchored to its parent row. */
function MenuPanel({
  entries,
  x,
  y,
  onClose,
  onBack,
}: {
  entries: MenuEntry[]
  x: number
  y: number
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
    const rect = node.getBoundingClientRect()
    const left = Math.max(MARGIN, Math.min(x, window.innerWidth - rect.width - MARGIN))
    const top = Math.max(MARGIN, Math.min(y, window.innerHeight - rect.height - MARGIN))
    setPlaced({ left, top })
    // Focus the panel itself so the arrow keys reach it without the reader having to click first.
    if (!onBack) node.focus({ preventScroll: true })
  }, [x, y, onBack])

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
        className="ctx-menu"
        role="menu"
        tabIndex={-1}
        style={{
          left: placed?.left ?? x,
          top: placed?.top ?? y,
          visibility: placed ? "visible" : "hidden",
        }}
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
              <span className="ctx-icon">{entry.icon ?? <span className="ctx-icon-gap" />}</span>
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
