import { useEffect, useState } from "react"

import { friendlyError } from "../api"
import { useFocusTrap } from "../hooks/useFocusTrap"
import { IconX } from "./icons"

/** One dialog request: a rename field, a new-folder name, or a yes/no confirmation. */
export interface PromptState {
  title: string
  /** Rendered with its line breaks preserved, so a consequence can sit on its own line. */
  description?: string
  /** When absent the dialog is a confirmation and only shows `description`. */
  label?: string
  initial?: string
  placeholder?: string
  confirmLabel: string
  danger?: boolean
  /** Resolves to an error message to show inline, or nothing when it succeeded. */
  onSubmit?: (value: string) => Promise<string | void> | string | void
}

/**
 * The one dialog the app shows.
 *
 * Menus act immediately, except for the cases that need a value or a decision: renaming a feed, a
 * folder or a list, naming a new one, and confirming a destructive action. All of them are the
 * same shape, so they share one component rather than several near-identical modals. It is driven
 * by `DialogHost`, never mounted ad hoc.
 */
export function PromptDialog({
  state,
  onClose,
}: {
  state: PromptState
  /** Called with true when the request was submitted, false when it was dismissed. */
  onClose: (submitted: boolean) => void
}) {
  const [value, setValue] = useState(state.initial ?? "")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const panelRef = useFocusTrap<HTMLDivElement>()

  const withField = state.label !== undefined
  const dismiss = () => onClose(false)

  // Escape dismisses, and it stops there. This dialog can be opened from inside the settings
  // window, which closes itself on Escape; without the capture-phase stop the one key press would
  // dismiss the dialog and the window behind it, dropping the reader out of the pane they were in.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return
      event.stopPropagation()
      if (busy) return
      dismiss()
    }
    document.addEventListener("keydown", onKey, true)
    return () => document.removeEventListener("keydown", onKey, true)
  }, [busy, onClose])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    if (withField && !value.trim()) {
      // Name the field the reader is looking at: "请填写内容" above a box labelled 文件夹名称 leaves
      // them to work out which of several inputs the dialog means.
      setError(`请填写${state.label ?? "内容"}`)
      return
    }

    setError("")
    setBusy(true)
    try {
      const failure = await state.onSubmit?.(value.trim())
      if (typeof failure === "string" && failure) {
        setError(failure)
        return
      }
      onClose(true)
    } catch (err) {
      setError(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    // No click-to-dismiss on the scrim. A confirmation that a stray click can answer is a
    // confirmation the reader can dismiss by accident — and this dialog is also the one that
    // carries destructive actions. Closing is the ✕, 取消 or Escape.
    <div className="overlay overlay-center overlay-top">
      <div
        ref={panelRef}
        className="sheet sheet-card"
        role="dialog"
        aria-modal="true"
        aria-label={state.title}
        tabIndex={-1}
      >
        <div className="sheet-head">
          <h2>{state.title}</h2>
          <button className="icon-btn" onClick={dismiss} aria-label="关闭">
            <IconX size={17} />
          </button>
        </div>

        <form className="sheet-body" onSubmit={submit}>
          {state.description && <p className="prose-note prose-note-lines">{state.description}</p>}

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

          <div className="dialog-actions">
            <button className="btn btn-quiet" type="button" onClick={dismiss}>
              取消
            </button>
            <button
              className={`btn${state.danger ? " btn-danger" : " btn-primary"}`}
              type="submit"
              disabled={busy}
            >
              {busy ? "处理中…" : state.confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
