import { createContext, useCallback, useContext, useMemo, useState } from "react"

import { IconCheck, IconX } from "./icons"

/** One transient message. */
interface ToastItem {
  id: number
  text: string
  kind: "info" | "error"
}

interface ToastApi {
  /** Shows a neutral confirmation. */
  notify: (text: string) => void
  /** Shows a failure. Errors are the only messages worth colouring. */
  fail: (text: string) => void
}

const ToastContext = createContext<ToastApi | null>(null)

let nextId = 1

/** Provides the toast stack and the API to push into it. */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])

  const push = useCallback((text: string, kind: ToastItem["kind"]) => {
    const id = nextId++
    setItems((current) => [...current, { id, text, kind }])
    // Toasts are confirmations, not a log: they leave on their own and are never dismissed by hand.
    window.setTimeout(() => {
      setItems((current) => current.filter((item) => item.id !== id))
    }, kind === "error" ? 5200 : 2600)
  }, [])

  const api = useMemo<ToastApi>(
    () => ({
      notify: (text) => push(text, "info"),
      fail: (text) => push(text, "error"),
    }),
    [push],
  )

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toast-stack" aria-live="polite">
        {items.map((item) => (
          <div
            key={item.id}
            className="toast"
            data-kind={item.kind}
            role={item.kind === "error" ? "alert" : undefined}
          >
            {item.kind === "error" ? <IconX size={14} /> : <IconCheck size={14} />}
            <span>{item.text}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

/** Reads the toast API. Throws when used outside the provider, which is a programming error. */
export function useToast(): ToastApi {
  const api = useContext(ToastContext)
  if (!api) throw new Error("useToast must be used inside ToastProvider")
  return api
}
