import { createContext, useCallback, useContext, useMemo, useState } from "react"

import { PromptDialog, type PromptState } from "./PromptDialog"

/**
 * The one dialog scheduler.
 *
 * Every confirmation and every "type a name" form in this app goes through here. The alternative
 * the browser offers - `window.confirm` and friends - blocks the event loop, cannot be styled,
 * ignores the app's focus trap, and reads as a system prompt rather than as part of the reader.
 *
 * Requests are queued rather than stacked: two dialogs on top of each other would each hold a
 * focus trap, and the second one's Escape would close the first. A request made while another is
 * open therefore waits its turn.
 */
interface DialogApi {
  /** Opens a dialog and resolves true when it was submitted, false when it was dismissed. */
  open: (state: PromptState) => Promise<boolean>
  /** A yes/no confirmation. The destructive variant paints its confirm button red. */
  confirm: (input: {
    title: string
    description: string
    confirmLabel: string
    danger?: boolean
  }) => Promise<boolean>
}

const DialogContext = createContext<DialogApi | null>(null)

interface Queued {
  id: number
  state: PromptState
  settle: (submitted: boolean) => void
}

let nextId = 1

export function DialogProvider({ children }: { children: React.ReactNode }) {
  const [queue, setQueue] = useState<Queued[]>([])

  const open = useCallback(
    (state: PromptState) =>
      new Promise<boolean>((resolve) => {
        setQueue((current) => [...current, { id: nextId++, state, settle: resolve }])
      }),
    [],
  )

  const confirm = useCallback(
    (input: { title: string; description: string; confirmLabel: string; danger?: boolean }) =>
      open({
        title: input.title,
        description: input.description,
        confirmLabel: input.confirmLabel,
        danger: input.danger,
      }),
    [open],
  )

  // The head of the queue is the one on screen. Settling it resolves the caller's promise outside
  // the state updater — a resolve inside one would run twice under StrictMode — and dropping it is
  // what advances to the next request, so the queue and the visible dialog cannot disagree.
  const head = queue[0]
  const settle = useCallback(
    (submitted: boolean) => {
      head?.settle(submitted)
      setQueue((current) => (current[0]?.id === head?.id ? current.slice(1) : current))
    },
    [head],
  )

  const api = useMemo<DialogApi>(() => ({ open, confirm }), [confirm, open])

  return (
    <DialogContext.Provider value={api}>
      {children}
      {head && <PromptDialog key={head.id} state={head.state} onClose={settle} />}
    </DialogContext.Provider>
  )
}

/** Reads the dialog API. Throws outside the provider, which is a wiring mistake. */
export function useDialog(): DialogApi {
  const api = useContext(DialogContext)
  if (!api) throw new Error("useDialog must be used inside DialogProvider")
  return api
}
