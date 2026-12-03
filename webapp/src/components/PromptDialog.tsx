import { useState } from "react"

import { friendlyError } from "../api"
import { useFocusTrap } from "../hooks/useFocusTrap"
import { IconX } from "./icons"

/** One dialog request: a rename field, a new-folder name, or a yes/no confirmation. */
export interface PromptState {
  title: string
  description?: string
  /** When absent the dialog is a confirmation and only shows `description`. */
  label?: string
  initial?: string
  placeholder?: string
  confirmLabel: string
  danger?: boolean
  /** Resolves to an error message to show inline, or nothing when it succeeded. */
  onSubmit: (value: string) => Promise<string | void> | string | void
}

/**
 * The one dialog the context menus need.
 *
 * Menus act immediately, except for the three cases that need a value or a decision: renaming a
 * feed or a folder, naming a new one, and confirming a destructive action. All three are the same
 * shape, so they share one component rather than three near-identical modals.
 */
export function PromptDialog({ state, onClose }: { state: PromptState; onClose: () => void }) {
  const [value, setValue] = useState(state.initial ?? "")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const panelRef = useFocusTrap<HTMLDivElement>()

  const withField = state.label !== undefined

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    if (withField && !value.trim()) {
      setError("请填写内容")
      return
    }

    setError("")
    setBusy(true)
    try {
      const failure = await state.onSubmit(value.trim())
      if (typeof failure === "string" && failure) {
        setError(failure)
        return
      }
      onClose()
    } catch (err) {
      setError(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="overlay overlay-center" onClick={onClose}>
      <div
        ref={panelRef}
        className="sheet sheet-card"
        role="dialog"
        aria-modal="true"
        aria-label={state.title}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="sheet-head">
          <h2>{state.title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <IconX size={17} />
          </button>
        </div>

        <form className="sheet-body" onSubmit={submit}>
          {state.description && <p className="prose-note">{state.description}</p>}

          {withField && (
            <div className="field">
              <label htmlFor="prompt-value">{state.label}</label>
              <input
                id="prompt-value"
                className="input"
                autoFocus
                value={value}
                onChange={(event) => setValue(event.target.value)}
                placeholder={state.placeholder}
                spellCheck={false}
              />
            </div>
          )}

          {error && <p className="error-text">{error}</p>}

          <div className="prompt-actions">
            <button
              className={`btn${state.danger ? " btn-danger" : " btn-primary"}`}
              type="submit"
              disabled={busy}
            >
              {busy ? "处理中…" : state.confirmLabel}
            </button>
            <button className="btn btn-quiet" type="button" onClick={onClose}>
              取消
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
