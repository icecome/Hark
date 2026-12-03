import { useEffect, useState } from "react"

import { ApiError, friendlyError, updateAccount } from "../api"
import { displayName } from "../lib/format"
import type { AccountEntry } from "../lib/accountStore"
import { useToast } from "./Toast"

/**
 * The form for one account: display name, address and password.
 *
 * This is the old `AccountPane`, minus the sign-out button and minus the assumption that the
 * account it edits is the one the page belongs to. Everything here is checked server-side against
 * the current cookie, so a row for another account is read-only until that account is switched to.
 */
export function AccountDetailCard({
  entry,
  editable,
  onChanged,
}: {
  entry: AccountEntry
  /** False for a row that is not the current session: the server would reject the write anyway. */
  editable: boolean
  onChanged: () => void
}) {
  const toast = useToast()
  const [name, setName] = useState(entry.name)
  const [currentPassword, setCurrentPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  // Selecting another row in the list replaces the form's subject, so the fields follow it.
  useEffect(() => {
    setName(entry.name)
    setCurrentPassword("")
    setNewPassword("")
    setError("")
  }, [entry.publicId, entry.name])

  const dirty = name !== entry.name || newPassword.length > 0

  async function save() {
    if (!editable) return
    setError("")
    setBusy(true)
    try {
      await updateAccount({
        name: name.trim() || undefined,
        currentPassword: currentPassword || undefined,
        newPassword: newPassword || undefined,
      })
      setCurrentPassword("")
      setNewPassword("")
      toast.notify("账号已更新")
      onChanged()
    } catch (err) {
      setError(err instanceof ApiError ? friendlyError(err) : "保存失败")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card" style={{ padding: 16, display: "grid", gap: 12 }}>
      <div className="row-between" style={{ padding: 0 }}>
        <div className="row-main">
          <div className="row-title">{displayName(entry.name, entry.email)}</div>
          <div className="row-sub">{entry.email}</div>
        </div>
        {entry.expired && <span className="account-badge" data-kind="expired">会话已过期</span>}
      </div>

      {!editable && (
        <p className="account-hint">
          这是另一个账号的资料。切换到它之后才能在这里修改名称和密码，因为服务端按当前登录校验。
        </p>
      )}

      <div className="field">
        <label htmlFor="account-name">显示名称</label>
        <input
          id="account-name"
          className="input"
          value={name}
          disabled={!editable}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="account-email">邮箱</label>
        <input id="account-email" className="input" type="email" value={entry.email} disabled readOnly />
      </div>
      <div className="field">
        <label htmlFor="account-current">当前密码</label>
        <input
          id="account-current"
          className="input"
          type="password"
          autoComplete="current-password"
          value={currentPassword}
          disabled={!editable}
          onChange={(event) => setCurrentPassword(event.target.value)}
          placeholder="仅修改密码时需要填写"
        />
      </div>
      <div className="field">
        <label htmlFor="account-new">新密码</label>
        <input
          id="account-new"
          className="input"
          type="password"
          autoComplete="new-password"
          value={newPassword}
          disabled={!editable}
          onChange={(event) => setNewPassword(event.target.value)}
          placeholder="留空表示不修改"
        />
      </div>

      {error && <p className="error-text">{error}</p>}

      <div style={{ display: "flex", gap: 8 }}>
        <button
          className="btn btn-primary"
          onClick={() => void save()}
          disabled={!editable || busy || !dirty}
        >
          {busy ? "保存中…" : "保存修改"}
        </button>
      </div>
    </div>
  )
}
