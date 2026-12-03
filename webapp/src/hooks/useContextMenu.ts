import { useCallback, useState } from "react"

import type { MenuEntry, MenuState } from "../components/ContextMenu"

/**
 * Holds the one open context menu.
 *
 * One menu at a time is the whole model: a second right-click replaces the first, so there is no
 * stack to unwind and no way to leave a stale panel behind.
 */
export function useContextMenu() {
  const [menu, setMenu] = useState<MenuState | null>(null)

  const close = useCallback(() => setMenu(null), [])

  const open = useCallback((event: React.MouseEvent, entries: MenuEntry[]) => {
    event.preventDefault()
    event.stopPropagation()
    setMenu({ x: event.clientX, y: event.clientY, entries })
  }, [])

  return { menu, close, open }
}
