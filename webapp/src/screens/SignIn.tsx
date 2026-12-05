import { useState } from "react"

import { ApiError, friendlyError, signIn, type SessionUser } from "../api"
import { BrandMark } from "../components/BrandMark"

/**
 * The sign-in screen.
 *
 * One form, one credential: email and password. The one-time token is not a sign-in method and
 * does not appear here — it is an enrolment credential, exchanged at /setup for the address and
 * password the account will use, and it stops working the moment that account has a password.
 *
 * Keeping the token off this screen is the point, and it means off — not "off, with a link to it
 * underneath". Two credentials whose lifetimes differ force every visitor to work out which one
 * applies to them, and after first boot the answer is always "the password, and that token is
 * gone". A line about first-boot tokens under a password form is exactly that confusion, and on an
 * instance that has been running for months it is simply false.
 *
 * The uninitialised case does not need a link here: the shell asks /api/setup/status on boot and
 * navigates straight to /setup, so a visitor who genuinely needs enrolment never sees this screen.
 * Registration is absent on purpose; accounts come from the administrator.
 */
export function SignIn({ onSignedIn }: { onSignedIn: (user: SessionUser) => void }) {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setError("")
    setBusy(true)
    try {
      onSignedIn(await signIn(email.trim(), password))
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
            <BrandMark size={17} />
          </span>
          <span className="brand-name">Hark</span>
        </div>
        <h1 className="signin-title">登录</h1>
        <p className="signin-desc">用一个账号阅读全部订阅。本实例不开放注册，账号由管理员创建。</p>

        <form onSubmit={submit}>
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

          {error && <p className="error-text">{error}</p>}

          <button className="btn btn-primary" type="submit" disabled={busy}>
            {busy ? "正在登录…" : "登录"}
          </button>
        </form>
      </div>
    </div>
  )
}
