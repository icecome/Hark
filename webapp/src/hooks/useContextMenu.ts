import { useCallback, useState } from "react"

import type { MenuEntry, MenuPlacement, MenuState } from "../components/ContextMenu"

/** Where a menu hangs: at the pointer, or against the control that opened it. */
export interface MenuOptions {
  /** The control the menu belongs to. Passing it places the panel against its edge. */
  anchor?: HTMLElement
  /** Which side of the anchor to open on. Defaults to "below". */
  placement?: MenuPlacement
  /** A menu of one short choice per row: narrower panel, tighter rows. */
  compact?: boolean
  /** A menu of short verbs only: the icon slot collapses and rows lose the shortcut chips. */
  tight?: boolean
}

/**
 * Holds the one open context menu.
 *
 * One menu at a time is the whole model: a second right-click replaces the first, so there is no
 * stack to unwind and no way to leave a stale panel behind.
 */
export function useContextMenu() {
  const [menu, setMenu] = useState<MenuState | null>(null)

  const close = useCallback(() => setMenu(null), [])

  const open = useCallback((event: React.MouseEvent, entries: MenuEntry[], options?: MenuOptions) => {
    event.preventDefault()
    event.stopPropagation()
    const rect = options?.anchor?.getBoundingClientRect()
    setMenu({
      x: event.clientX,
      y: event.clientY,
      entries,
      anchor: rect
        ? { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom }
        : undefined,
      placement: options?.placement,
      compact: options?.compact,
      tight: options?.tight,
    })
  }, [])

  return { menu, close, open }
}
