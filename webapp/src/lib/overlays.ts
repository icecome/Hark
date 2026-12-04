/**
 * The one floating layer for menus portalled out of clipped cards.
 *
 * Created lazily because SSR/test environments have no document until mount, and kept as a single
 * node so the focus trap can find every portalled control with one selector.
 */
export const POPOVER_ROOT_ID = "riven-popover-root"

export function getPopoverRoot(): HTMLElement {
  const existing = document.getElementById(POPOVER_ROOT_ID)
  if (existing) return existing
  const root = document.createElement("div")
  root.id = POPOVER_ROOT_ID
  root.dataset.focusTrapPortal = "true"
  document.body.appendChild(root)
  return root
}
