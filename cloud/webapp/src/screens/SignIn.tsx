import { useState } from "react"

import {
  ApiError,
  friendlyError,
  signIn,
  signInWithToken,
  type SessionUser,
} from "../api"
import { IconRss } from "../components/icons"

type Mode = "password" | "token"

/**
 * The sign-in screen.
 *
 * Two ways in, because a self-hosted instance has two situations: an existing account signs in with
 * a password, and a fresh deployment has no password yet — the first-boot account is entered with
 * the one-time token the terminal printed. Registration is absent on purpose; accounts come from
 * the administrator.
 */
export function SignIn({ onSignedIn }: { onSignedIn: (user: SessionUser) => void }) {
  const [mode, setMode] = useState<Mode>("password")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [token, setToken] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setError("")
    setBusy(true)
    try {
      const user =
        mode === "token" ? await signInWithToken(token.trim()) : await signIn(email.trim(), password)
      onSignedIn(user)
    } catch (err) {
      setError(err instanceof ApiError ? friendlyError(err) : "登录失败，请稍后重试")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="signin">
      <div className="signin-card">
        <div className="signin-brand">
          <span className="brand-mark" aria-hidden>
            <IconRss size={15} />
          </span>
          <span className="brand-name">Riven</span>
        </div>
        <h1 className="signin-title">登录</h1>
        <p className="signin-desc">
          用一个账号读全部订阅。本实例不开放注册，账号由管理员开通。
        </p>

        <form onSubmit={submit}>
          {mode === "password" ? (
            <>
              <div className="field">
                <label htmlFor="signin-email">邮箱</label>
                <input
                  id="signin-email"
                  className="input"
                  type="email"
                  autoComplete="username"
                  autoFocus
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@example.com"
                />
              </div>

              <div className="field">
                <label htmlFor="signin-password">密码</label>
                <input
                  id="signin-password"
                  className="input"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="••••••••"
                />
              </div>
            </>
          ) : (
            <div className="field">
              <label htmlFor="signin-token">初始化令牌</label>
              <input
                id="signin-token"
                className="input"
                autoFocus
                required
                value={token}
                onChange={(event) => setToken(event.target.value)}
                placeholder="首次部署时终端打印的一次性令牌"
                spellCheck={false}
                style={{ fontFamily: "var(--rs-font-mono)", fontSize: 12 }}
              />
            </div>
          )}

          {error && <p className="error-text">{error}</p>}

          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? "正在登录…" : "登录"}
          </button>
        </form>

        <button
          className="btn btn-quiet btn-sm"
          style={{ marginTop: 12, width: "100%" }}
          onClick={() => {
            setMode(mode === "password" ? "token" : "password")
            setError("")
          }}
        >
          {mode === "password" ? "用初始化令牌登录" : "用邮箱和密码登录"}
        </button>
      </div>
    </div>
  )
}
