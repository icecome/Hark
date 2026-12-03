import { useState } from "react"

import { addAccount, friendlyError } from "../api"
import { useFocusTrap } from "../hooks/useFocusTrap"
import { IconX } from "./icons"

/**
 * Adds another account by address and password.
 *
 * Separate from `PromptDialog` because it is two fields plus a checkbox, and folding a "value" into
 * a shape built for one line of text would make both harder to read.
 *
 * The dialog never switches on its own. `switchAfterAdd` exists for the reader who came here to
 * change accounts, but the default keeps the one being read: a second login is usually a spare,
 * not a replacement.
 */
export function AddAccountDialog({
  onClose,
  onAdded,
}: {
  onClose: () => void
  /** Called with the new session's public id, and whether it is now the current one. */
  onAdded: (publicId: string, switched: boolean, email: string) => void
}) {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [switchAfterAdd, setSwitchAfterAdd] = useState(false)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const panelRef = useFocusTrap<HTMLDivElement>()

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return
    if (!email.trim() || !password) {
      setError("请填写邮箱和密码")
      return
    }

    setError("")
    setBusy(true)
    try {
      const result = await addAccount({
        email: email.trim(),
        password,
        switchAfterAdd,
      })
      onAdded(result.publicId, switchAfterAdd, email.trim())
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
        aria-label="添加账号"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="sheet-head">
          <h2>添加账号</h2>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <IconX size={17} />
          </button>
        </div>

        <form className="sheet-body" onSubmit={submit}>
          <p className="prose-note">
            添加后这个账号会保存在当前浏览器里，随时可以切换过去。账号本身和数据不受影响。
          </p>

          <div className="field">
            <label htmlFor="add-account-email">邮箱</label>
            <input
              id="add-account-email"
              className="input"
              type="email"
              autoFocus
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              spellCheck={false}
            />
          </div>

          <div className="field">
            <label htmlFor="add-account-password">密码</label>
            <input
              id="add-account-password"
              className="input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>

          <label className="account-checkbox">
            <input
              type="checkbox"
              checked={switchAfterAdd}
              onChange={(event) => setSwitchAfterAdd(event.target.checked)}
            />
            添加后切换到该账号
          </label>

          {error && <p className="error-text">{error}</p>}

          <div className="prompt-actions">
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? "添加中…" : "添加"}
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
