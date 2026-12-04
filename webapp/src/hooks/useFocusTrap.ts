import { useEffect, useRef } from "react"

/**
 * The handful of elements that can hold focus inside a dialog.
 *
 * `[tabindex="-1"]` is included on purpose: the panel itself carries it so focus can be parked on
 * the dialog when no control is focusable, which is what keeps Escape reachable.
 */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), ' +
  'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** Menus portalled to <body> are still part of the dialog's keyboard island. */
const TRAP_PORTAL = "[data-focus-trap-portal]"

/**
 * Confines Tab to one element and gives focus back when the element goes away.
 *
 * `aria-modal="true"` is a statement, not an implementation: a screen reader hides the rest of the
 * page, but the keyboard still walks straight out of the dialog and lands on the list underneath
 * unless something stops it. This hook supplies that something.
 *
 * The listener lives on document, not on the panel: a popover portalled to <body> does not bubble
 * through the panel, so a panel-only listener would let Tab escape into the settings underneath.
 * A containment guard keeps other dialogs out of this trap.
 *
 *   1. focus moves into the dialog on mount, preferring the element the caller marks `autoFocus`,
 *      then the first focusable child, then the panel itself;
 *   2. Tab off either end wraps around, counting portalled controls as the last items;
 *   3. the element that opened the dialog gets focus back on unmount.
 */
export function useFocusTrap<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T | null>(null)
  const opener = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const panel = ref.current
    if (!panel) return

    // Read once, on mount: by the time the dialog closes the opener may itself have re-rendered.
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null

    const initial =
      panel.querySelector<HTMLElement>("[autofocus]") ??
      panel.querySelector<HTMLElement>(FOCUSABLE) ??
      panel
    initial.focus({ preventScroll: true })

    const portals = () => Array.from(document.querySelectorAll<HTMLElement>(TRAP_PORTAL))
    const owns = (node: Element | null) =>
      !!node && (panel.contains(node) || portals().some((root) => root.contains(node)))

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab" || !owns(document.activeElement)) return
      const roots = portals()
      const items = [
        ...Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)),
        ...roots.flatMap((root) => Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE))),
      ].filter((node) => node.offsetParent !== null || node === document.activeElement)
      const first = items[0]
      const last = items[items.length - 1]
      // An empty dialog still has to keep Tab inside it; the panel itself carries tabindex="-1".
      if (first === undefined || last === undefined) {
        event.preventDefault()
        return
      }
      const active = document.activeElement

      if (event.shiftKey && (active === first || !owns(active))) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && (active === last || !owns(active))) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("keydown", onKeyDown)
      // The opener can be unmounted by the same state change that closed the dialog; checking the
      // node is still in the document keeps the restore from throwing or focusing a detached tree.
      const target = opener.current
      if (target && target.isConnected) target.focus({ preventScroll: true })
    }
  }, [])

  return ref
}
