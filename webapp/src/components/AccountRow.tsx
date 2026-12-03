import { useEffect, useRef, useState } from "react"

import type { AccountSummary } from "../api"
import type { AccountEntry } from "../lib/accountStore"
import { displayName, initialOf } from "../lib/format"
import { IconMore } from "./icons"

/**
 * One row of the switcher.
 *
 * The row shows what the server answered for this session when it has answered, and falls back to
 * what the browser remembered when it has not. The remembered copy is what keeps the row readable
 * while the list request is in flight, or after the browser was reopened offline.
 */
export function AccountRow({
  entry,
  summary,
  isActive,
  switching,
  onSwitch,
  onRelogin,
  onRemove,
  canRemove,
}: {
  entry: AccountEntry
  summary?: AccountSummary
  isActive: boolean
  switching: boolean
  onSwitch: () => void
  onRelogin: () => void
  onRemove: () => void
  canRemove: boolean
}) {
  const name = summary?.name || entry.name
  // The address is local only: the list endpoint stopped answering it so a public id alone cannot
  // be turned into someone's email. The browser remembers what it saw when the login was added.
  const email = entry.email
  const expired = summary?.expired ?? entry.expired

  // The menu is a plain popover: one more dependency for a two-item menu is not worth it, and the
  // reader only ever opens one at a time.
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!menuOpen) return
    const close = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false)
    }
    document.addEventListener("mousedown", close)
    return () => document.removeEventListener("mousedown", close)
  }, [menuOpen])

  const rowDisabled = switching || expired

  return (
    <div
      className="account-row"
      data-active={isActive}
      data-expired={expired}
      role="radio"
      aria-checked={isActive}
      tabIndex={0}
      onClick={() => {
        if (rowDisabled) return
        onSwitch()
      }}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return
        event.preventDefault()
        if (rowDisabled) return
        onSwitch()
      }}
    >
      <span className="account-avatar" aria-hidden="true">
        {initialOf(name || email)}
      </span>

      <div className="account-row-main">
        <div className="account-row-title">
          <span className="account-row-name">{displayName(name, email)}</span>
          {isActive && <span className="account-badge" data-kind="current">当前</span>}
          {expired && <span className="account-badge" data-kind="expired">会话已过期</span>}
        </div>
        <div className="account-row-sub">{email}</div>
      </div>

      {switching && <span className="account-row-busy">切换中…</span>}

      <div className="account-row-actions" onClick={(event) => event.stopPropagation()}>
        {expired && (
          <button className="btn btn-quiet btn-sm" onClick={onRelogin}>
            重新登录
          </button>
        )}

        <div className="account-row-menu" ref={menuRef}>
          <button
            className="icon-btn"
            aria-label="更多操作"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <IconMore size={16} />
          </button>
          {menuOpen && (
            <div className="account-menu" role="menu">
              <button
                className="account-menu-item"
                role="menuitem"
                disabled={!canRemove}
                title={canRemove ? undefined : "至少要保留一个账号"}
                onClick={() => {
                  setMenuOpen(false)
                  onRemove()
                }}
              >
                从列表移除
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
