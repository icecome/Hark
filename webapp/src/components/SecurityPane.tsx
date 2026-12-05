import { useCallback, useEffect, useId, useState } from "react"

import {
  ApiError,
  type SessionView,
  friendlyError,
  listSessions,
  revokeOtherSessions,
  revokeSession,
  signOut,
  updateAccount,
} from "../api"
import { relativeTime } from "../lib/format"
import { useDialog } from "./DialogHost"
import { useToast } from "./Toast"
import { IconLogout } from "./icons"

/**
 * The security pane: the credentials of the signed-in account, and where it is signed in.
 *
 * It sits beside the profile pane rather than inside it because the two carry different risk. A
 * name change is an edit; a password change ends every other login, and revoking a device ends one.
 * Putting them in one card, which is what the account page used to do, made the password button and
 * the sign-out button look equally heavy.
 */
export function SecurityPane({ onSignedOut }: { onSignedOut: () => void }) {
  return (
    <>
      <PasswordCard />
      <DeviceCard />
      <SignOutCard onSignedOut={onSignedOut} />
    </>
  )
}

// ---------------------------------------------------------------- password

/** Changing the password, which also signs every other device out. */
function PasswordCard() {
  const toast = useToast()
  const uid = useId()
  const [currentPassword, setCurrentPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirm, setConfirm] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const canSubmit = currentPassword.length > 0 && newPassword.length >= 8 && newPassword === confirm

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy || !canSubmit) return
    setError("")
    setBusy(true)
    try {
      await updateAccount({ currentPassword, newPassword })
      setCurrentPassword("")
      setNewPassword("")
      setConfirm("")
      toast.notify("密码已修改")
    } catch (err) {
      setError(err instanceof ApiError ? friendlyError(err) : "修改密码失败")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card">
      <form className="account-form" onSubmit={submit}>
        <div className="row-main">
          <div className="row-title">修改密码</div>
          <div className="row-sub">改完会用新密码重新登录一次，其他设备上的登录同时失效。</div>
        </div>

        <div className="field">
          <label htmlFor={`${uid}-current`}>当前密码</label>
          <input
            id={`${uid}-current`}
            className="input"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor={`${uid}-new`}>新密码</label>
          <input
            id={`${uid}-new`}
            className="input"
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            placeholder="至少 8 个字符"
          />
        </div>

        <div className="field">
          <label htmlFor={`${uid}-confirm`}>确认新密码</label>
          <input
            id={`${uid}-confirm`}
            className="input"
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
          />
        </div>

        {confirm.length > 0 && newPassword !== confirm && (
          <p className="error-text">两次输入的新密码不一致</p>
        )}
        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}

        <div className="account-form-actions">
          <button className="btn btn-primary" type="submit" disabled={busy || !canSubmit}>
            {busy ? "保存中…" : "修改密码"}
          </button>
        </div>
      </form>
    </div>
  )
}

// ---------------------------------------------------------------- devices

/**
 * The live logins of this account.
 *
 * The instance has always stored them — user agent, address, created and expiry times — but nothing
 * read them back, so a reader who signed in on a phone once could not see that login or end it.
 */
function DeviceCard() {
  const toast = useToast()
  const dialog = useDialog()
  const [sessions, setSessions] = useState<SessionView[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      setSessions(await listSessions())
      setError("")
    } catch (err) {
      setError(err instanceof ApiError ? friendlyError(err) : "登录列表加载失败")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function revoke(session: SessionView) {
    try {
      await revokeSession(session.id)
      setSessions((current) => current.filter((item) => item.id !== session.id))
      toast.notify("该设备已登出")
    } catch (err) {
      toast.fail(err instanceof ApiError ? friendlyError(err) : "无法撤销该登录")
    }
  }

  async function revokeOthers() {
    const ok = await dialog.confirm({
      title: "撤销其他设备的登录？",
      description: "这台设备保持登录，其他设备下次请求时回到登录页。",
      confirmLabel: "撤销其他设备",
      danger: true,
    })
    if (!ok) return
    setBusy(true)
    try {
      const result = await revokeOtherSessions()
      toast.notify(result.removed > 0 ? `已撤销 ${result.removed} 个登录` : "没有其他登录")
      await load()
    } catch (err) {
      toast.fail(err instanceof ApiError ? friendlyError(err) : "撤销失败")
    } finally {
      setBusy(false)
    }
  }

  const others = sessions.filter((item) => !item.current).length

  return (
    <div className="card" style={{ marginTop: "var(--hs-space-3)" }}>
      <div className="row-between">
        <div className="row-main">
          <div className="row-title">登录设备</div>
          <div className="row-sub">一个浏览器一条登录。撤销后该设备下次请求即回到登录页。</div>
        </div>
        <button
          className="btn btn-sm btn-quiet"
          onClick={() => void revokeOthers()}
          disabled={busy || others === 0}
        >
          撤销其他设备
        </button>
      </div>

      {error && (
        <div className="row-between">
          <div className="row-main">
            <div className="row-sub" role="alert">
              {error}
            </div>
          </div>
          <button className="btn btn-sm" onClick={() => void load()}>
            重试
          </button>
        </div>
      )}

      {loading && (
        <div className="row-between">
          <div className="row-main">
            <div className="row-sub">正在加载…</div>
          </div>
        </div>
      )}

      {!loading &&
        !error &&
        sessions.map((session) => (
          <div className="row-between" key={session.id || session.createdAt}>
            <div className="row-main">
              <div className="row-title member-name">
                {describeAgent(session.userAgent)}
                {session.current && <span className="tag tag-you">当前设备</span>}
              </div>
              <div className="row-sub">
                {session.ip || "未知地址"} · {relativeTime(session.createdAt)}登录 ·{" "}
                {expiryText(session.expiresAt)}
              </div>
            </div>
            <button
              className="btn btn-sm btn-quiet"
              disabled={session.current || !session.id}
              onClick={() => void revoke(session)}
              title={session.current ? "当前设备不能在这里撤销" : undefined}
            >
              撤销
            </button>
          </div>
        ))}

      {!loading && !error && sessions.length === 0 && (
        <div className="row-between">
          <div className="row-main">
            <div className="row-sub">没有找到有效的登录。</div>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * A readable name for a user agent string.
 *
 * The full string is 120 characters of build numbers; what a reader needs to recognise a device is
 * the browser and the platform, which is what the first two matching tokens give. An unrecognised
 * agent is shown as-is rather than as "unknown device", because the raw string is still the only
 * clue about what it was.
 */
function describeAgent(raw: string): string {
  const agent = raw.trim()
  if (!agent) return "未知设备"

  const browsers: [RegExp, string][] = [
    [/Edg\//, "Edge"],
    [/OPR\/|Opera/, "Opera"],
    [/Firefox\//, "Firefox"],
    [/Chrome\//, "Chrome"],
    [/Safari\//, "Safari"],
  ]
  const platforms: [RegExp, string][] = [
    [/iPhone|iPad|iPod/, "iOS"],
    [/Android/, "Android"],
    [/Windows NT/, "Windows"],
    [/Mac OS X|Macintosh/, "macOS"],
    [/Linux/, "Linux"],
  ]

  const browser = browsers.find(([pattern]) => pattern.test(agent))?.[1]
  const platform = platforms.find(([pattern]) => pattern.test(agent))?.[1]

  if (browser && platform) return `${browser} · ${platform}`
  if (browser) return browser
  if (platform) return platform
  return agent.length > 40 ? `${agent.slice(0, 40)}…` : agent
}

/**
 * "28 天后过期" or "已过期".
 *
 * Written out rather than reusing relativeTime: that helper rounds to "刚刚" under a minute and
 * speaks in the past tense, so rewriting "前" to "后" produced "刚刚过期" for a login that had just
 * been created and was valid for a month.
 */
function expiryText(iso: string): string {
  const at = new Date(iso).getTime()
  if (Number.isNaN(at)) return ""
  const minutes = Math.round((at - Date.now()) / 60000)
  if (minutes <= 0) return "已过期"
  if (minutes < 60) return `${minutes} 分钟后过期`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} 小时后过期`
  return `${Math.round(hours / 24)} 天后过期`
}

// ---------------------------------------------------------------- sign out

/** Signing out of this browser. */
function SignOutCard({ onSignedOut }: { onSignedOut: () => void }) {
  const [signingOut, setSigningOut] = useState(false)

  async function handleSignOut() {
    if (signingOut) return
    setSigningOut(true)
    try {
      await signOut()
    } catch {
      // A server that no longer holds the session is the same outcome as a successful sign-out.
    }
    onSignedOut()
  }

  return (
    <div className="card" style={{ marginTop: "var(--hs-space-3)" }}>
      <div className="row-between">
        <div className="row-main">
          <div className="row-title">退出登录</div>
          <div className="row-sub">退出后回到登录页。你的订阅与阅读状态留在服务端，下次登录还在。</div>
        </div>
        <button className="btn btn-quiet" onClick={() => void handleSignOut()} disabled={signingOut}>
          <IconLogout size={14} />
          退出登录
        </button>
      </div>
    </div>
  )
}
