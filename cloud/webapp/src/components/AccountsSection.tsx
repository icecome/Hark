import { useCallback, useEffect, useMemo, useState } from "react"

import {
  ApiError,
  friendlyError,
  getCurrentAccount,
  getMaxAccounts,
  listAccounts,
  reloginAccount,
  removeAccount as removeAccountRemote,
  signOut,
  switchAccount,
  type AccountSummary,
  type SessionUser,
} from "../api"
import {
  type AccountEntry,
  clearAccounts,
  getActiveId,
  markAccountExpired,
  readAccounts,
  removeAccount as removeAccountLocal,
  setActiveId,
  upsertAccount,
} from "../lib/accountStore"
import { displayName } from "../lib/format"
import { AccountDetailCard } from "./AccountDetailCard"
import { AccountRow } from "./AccountRow"
import { AddAccountDialog } from "./AddAccountDialog"
import { IconLogout, IconPlus } from "./icons"
import { useToast } from "./Toast"

/**
 * The 账号 pane: a list of the logins this browser holds, and the form for the selected one.
 *
 * The browser has exactly one session cookie, so "switching" means asking the server to mint a
 * session for another account and replace the cookie. Every account-scoped dataset on the page
 * belongs to the account that was current when it was fetched, which is why a successful switch
 * reloads rather than patching React state: the reader, its feeds, the unread counts and the
 * open article all change owner at once.
 */
export function AccountsSection({
  user,
  onSignedOut,
  onChanged,
}: {
  user: SessionUser
  onSignedOut: () => void
  /** Told after a change that the rest of the app may want to reflect, such as a rename. */
  onChanged: () => void
}) {
  const toast = useToast()
  const [entries, setEntries] = useState<AccountEntry[]>(() => readAccounts())
  const [summaries, setSummaries] = useState<Record<string, AccountSummary>>({})
  const [selectedId, setSelectedId] = useState<string>(() => getActiveId())
  const [switchingId, setSwitchingId] = useState("")
  const [adding, setAdding] = useState(false)
  const [reloginFor, setReloginFor] = useState<{ publicId: string; email: string; name: string; userId: string } | null>(null)
  const [error, setError] = useState("")
  // Seeded with the server's default and refreshed whenever the list answers, since the real
  // value is an operator setting.
  const [maxAccounts, setMaxAccounts] = useState(() => getMaxAccounts())

  // The first visit after the switcher shipped has no stored list: seed it from the session the
  // page is already running on, or the list would be empty on an account that is plainly signed in.
  //
  // The id has to come from the server: the session cookie is HttpOnly, so the page cannot name its
  // own login. Seeding an empty id produced a row the server could never resolve, which is what the
  // previous version did.
  useEffect(() => {
    const stored = readAccounts()
    if (stored.length > 0) {
      setEntries(stored)
      return
    }

    let cancelled = false
    getCurrentAccount()
      .then((current) => {
        if (cancelled) return
        if (!current.publicId) {
          setEntries([])
          return
        }
        const seeded: AccountEntry = {
          publicId: current.publicId,
          userId: user.id,
          name: user.name,
          email: user.email,
          lastUsedAt: Date.now(),
          expired: current.expired,
        }
        upsertAccount(seeded)
        setActiveId(current.publicId)
        setEntries(readAccounts())
        setSelectedId(current.publicId)
      })
      .catch(() => {
        // A failed lookup leaves the switcher empty rather than inventing a row.
        if (!cancelled) setEntries([])
      })

    return () => {
      cancelled = true
    }
  }, [user])

  const refresh = useCallback(async () => {
    const list = readAccounts()
    const ids = list.map((entry) => entry.publicId).filter(Boolean)
    if (ids.length === 0) {
      // Nothing named yet, so there is nothing to ask the server about; the seed above stands.
      setEntries(list)
      return
    }
    try {
      const rows = await listAccounts(ids, getActiveId() || ids[0] || "")
      const byId: Record<string, AccountSummary> = {}
      for (const row of rows) {
        byId[row.publicId] = row
        if (row.expired) markAccountExpired(row.publicId, true)
      }
      setSummaries(byId)
      setEntries(readAccounts())
      setMaxAccounts(getMaxAccounts())
    } catch (err) {
      // A failed refresh leaves the remembered rows in place; the switcher still works.
      if (!(err instanceof ApiError && (err.status === 401 || err.status === 403))) {
        setError(err instanceof ApiError ? friendlyError(err) : "读取账号列表失败")
      }
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const activeId = getActiveId() || selectedId
  const selected = useMemo(
    () => entries.find((entry) => entry.publicId === selectedId) ?? entries[0],
    [entries, selectedId],
  )

  /** A store with no ids cannot be reconciled with the server; adopt the live session instead. */
  function adoptLiveSession(publicId: string, current: SessionUser | null) {
    const target = current ?? user
    const entry: AccountEntry = {
      publicId,
      userId: target.id,
      name: target.name,
      email: target.email,
      lastUsedAt: Date.now(),
      expired: false,
    }
    if (publicId) upsertAccount(entry)
    setActiveId(publicId)
    setEntries(readAccounts())
  }

  async function handleSwitch(entry: AccountEntry) {
    if (!entry.publicId || entry.expired || switchingId) return
    setError("")
    setSwitchingId(entry.publicId)
    try {
      const result = await switchAccount(entry.publicId)
      // The server dropped the row it replaced, so the id this browser holds is now stale.
      removeAccountLocal(entry.publicId)
      adoptLiveSession(result.publicId, result.user)
      window.location.reload()
    } catch (err) {
      // Keep the reader on the account they are on: the switch did not happen, and the list must
      // not claim otherwise.
      setSwitchingId("")
      if (err instanceof ApiError && err.status === 401) {
        markAccountExpired(entry.publicId, true)
        setEntries(readAccounts())
        setError(friendlyError(err))
        return
      }
      setError(err instanceof ApiError ? friendlyError(err) : "切换失败")
    }
  }

  async function handleRemove(entry: AccountEntry) {
    const name = displayName(entry.name, entry.email)
    if (!window.confirm(`从列表移除 ${name}？\n\n只移除这个浏览器里的登录状态，账号和数据都不受影响。`)) {
      return
    }
    setError("")
    try {
      await removeAccountRemote(entry.publicId)
    } catch (err) {
      // A server that no longer holds the row is the same outcome as a successful removal.
      if (!(err instanceof ApiError && (err.status === 401 || err.status === 403))) {
        setError(err instanceof ApiError ? friendlyError(err) : "移除失败")
        return
      }
    }

    const remaining = removeAccountLocal(entry.publicId)
    const wasCurrent = entry.publicId === activeId

    if (remaining.length === 0) {
      clearAccounts()
      await signOut().catch(() => undefined)
      onSignedOut()
      return
    }

    if (wasCurrent) {
      // Removing the current account dropped its cookie, so this page is signed out of it. The
      // survivors are still sessions the server holds but the browser no longer presents, which
      // puts the reader on the sign-in screen with the rest of the list intact; signing in as one
      // of them hands its session straight back.
      const next = remaining.find((item) => !item.expired) ?? remaining[0]
      if (next) setActiveId(next.publicId)
      onSignedOut()
      return
    }

    setEntries(readAccounts())
    toast.notify("已从列表移除")
  }

  async function handleRelogin(publicId: string, email: string, password: string) {
    const previous = reloginFor
    const result = await reloginAccount({ publicId, email, password })
    removeAccountLocal(publicId)
    upsertAccount({
      publicId: result.publicId,
      userId: previous?.userId || user.id,
      name: previous?.name || email.split("@")[0] || "",
      email,
      lastUsedAt: Date.now(),
      expired: false,
    })
    setEntries(readAccounts())
    setReloginFor(null)
    void refresh()
    toast.notify("已重新登录，切换过去即可使用")
  }

  function handleAdded(publicId: string, switched: boolean, email: string) {
    if (switched) {
      window.location.reload()
      return
    }
    // The browser remembered the new session; refresh turns its id into a name and address.
    setSelectedId(publicId)
    void refresh()
    toast.notify("已添加账号，切换过去即可使用")
  }

  /**
   * Signing out ends one session on the server. The row that named it is dead the moment the
   * request lands, so it is dropped here instead of being left for the next refresh to mark
   * expired: a reader who signed out should not come back to a "session expired" ghost.
   */
  async function handleSignOut() {
    const activeId = getActiveId()
    await signOut().catch(() => undefined)
    if (activeId) removeAccountLocal(activeId)
    onSignedOut()
  }

  const canRemove = entries.length > 1

  return (
    <div className="accounts-section">
      <div className="card">
        <div className="row-between" style={{ paddingBottom: 8 }}>
          <div className="row-main">
            <div className="row-title">账号列表</div>
            <div className="row-sub">保存在这个浏览器里的登录，随时可以切换。最多 {maxAccounts} 个。</div>
          </div>
          <button
            className="btn btn-quiet btn-sm"
            onClick={() => setAdding(true)}
            disabled={entries.length >= maxAccounts}
            title={entries.length >= maxAccounts ? `最多保存 ${maxAccounts} 个账号` : undefined}
          >
            <IconPlus size={14} />
            添加账号
          </button>
        </div>

        <div className="account-list" role="radiogroup" aria-label="账号列表">
          {entries.map((entry) => (
            <AccountRow
              key={entry.publicId || `seed-${entry.userId}`}
              entry={entry}
              summary={summaries[entry.publicId]}
              isActive={entry.publicId === activeId}
              switching={switchingId === entry.publicId}
              canRemove={canRemove}
              onSwitch={() => void handleSwitch(entry)}
              onRelogin={() =>
                setReloginFor({
                  publicId: entry.publicId,
                  email: entry.email,
                  name: entry.name,
                  userId: entry.userId,
                })
              }
              onRemove={() => void handleRemove(entry)}
            />
          ))}
        </div>

        {error && <p className="error-text" style={{ padding: "0 16px 12px" }}>{error}</p>}
      </div>

      {selected && (
        <AccountDetailCard
          entry={selected}
          editable={selected.publicId === activeId && !selected.expired}
          onChanged={() => {
            void refresh()
            onChanged()
          }}
        />
      )}

      <div className="card">
        <div className="row-between">
          <div className="row-main">
            <div className="row-title">退出当前账号</div>
            <div className="row-sub">
              退出后这个账号仍留在列表里，可以随时重新登录。要彻底移除，请用列表行的「从列表移除」。
            </div>
          </div>
          <button
            className="btn btn-quiet"
            onClick={() => void handleSignOut()}
          >
            <IconLogout size={14} />
            退出登录
          </button>
        </div>
      </div>

      {adding && (
        <AddAccountDialog onClose={() => setAdding(false)} onAdded={handleAdded} />
      )}

      {reloginFor && (
        <ReloginDialog
          entry={reloginFor}
          onClose={() => setReloginFor(null)}
          onSubmit={handleRelogin}
        />
      )}
    </div>
  )
}

/** Re-signs one expired entry in place. */
function ReloginDialog({
  entry,
  onClose,
  onSubmit,
}: {
  entry: { publicId: string; email: string; name: string; userId: string }
  onClose: () => void
  onSubmit: (publicId: string, email: string, password: string) => Promise<void>
}) {
  const [password, setPassword] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  // Seeded with the server's default and refreshed whenever the list answers, since the real
  // value is an operator setting.
  const [maxAccounts, setMaxAccounts] = useState(() => getMaxAccounts())

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy || !password) return
    setError("")
    setBusy(true)
    try {
      await onSubmit(entry.publicId, entry.email, password)
    } catch (err) {
      setError(err instanceof ApiError ? friendlyError(err) : "重新登录失败")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="overlay overlay-center" onClick={onClose}>
      <div
        className="sheet sheet-card"
        role="dialog"
        aria-modal="true"
        aria-label="重新登录"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="sheet-head">
          <h2>重新登录</h2>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            ×
          </button>
        </div>
        <form className="sheet-body" onSubmit={submit}>
          <p style={{ margin: "0 0 16px", fontSize: 13, color: "var(--rs-ink-3)", lineHeight: 1.6 }}>
            {entry.email} 的登录已过期，输入密码可以重新建立这个账号的登录。
          </p>
          <div className="field">
            <label htmlFor="relogin-password">密码</label>
            <input
              id="relogin-password"
              className="input"
              type="password"
              autoFocus
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
          {error && <p className="error-text">{error}</p>}
          <div className="prompt-actions">
            <button className="btn btn-primary" type="submit" disabled={busy || !password}>
              {busy ? "登录中…" : "重新登录"}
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
