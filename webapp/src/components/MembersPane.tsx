import { useCallback, useEffect, useId, useMemo, useState } from "react"

import {
  ApiError,
  type Member,
  type MemberRole,
  type SessionUser,
  createMember,
  deleteMember,
  friendlyError,
  listMembers,
  resetMemberPassword,
  updateMember,
} from "../api"
import { absoluteTime, displayName, initialOf, relativeTime } from "../lib/format"
import { ContextMenu, type MenuEntry, type MenuState } from "./ContextMenu"
import { useDialog } from "./DialogHost"
import { useToast } from "./Toast"
import { IconMore, IconTrash } from "./icons"

/**
 * The account list: every login on this instance, and what an administrator can do to one.
 *
 * The model is Tiny Tiny RSS's, not a hosted service's. This is one person's server; a second account
 * exists so that one login is the administrator and the others are not. So there is no invitation
 * step, no pending state and no token to carry: the administrator types the password, and the account
 * works from that moment.
 *
 * Nothing here decides who may do what. Every request is authorised by the server; this pane hides
 * the entry point for an ordinary account because a button that always fails is worse than no
 * button. The role check that puts the pane on screen at all lives in `SettingsPage`.
 */
export function MembersPane({ self }: { self: SessionUser }) {
  const toast = useToast()
  const dialog = useDialog()
  const uid = useId()

  const [members, setMembers] = useState<Member[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")

  const [email, setEmail] = useState("")
  const [name, setName] = useState("")
  const [password, setPassword] = useState("")
  const [role, setRole] = useState<MemberRole>("user")
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState("")

  const [menu, setMenu] = useState<MenuState | null>(null)

  const load = useCallback(async () => {
    try {
      setMembers(await listMembers())
      setError("")
    } catch (err) {
      setError(err instanceof ApiError ? friendlyError(err) : "账号列表加载失败")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const admins = useMemo(() => members.filter((m) => m.role === "admin").length, [members])
  const canSubmit = email.trim().length > 0 && password.length >= 8

  async function create(event: React.FormEvent) {
    event.preventDefault()
    if (creating || !canSubmit) return
    setCreateError("")
    setCreating(true)
    try {
      const member = await createMember({
        email: email.trim(),
        password,
        name: name.trim() || undefined,
        role,
      })
      setEmail("")
      setName("")
      setPassword("")
      setRole("user")
      setMembers((current) => [...current, member])
      toast.notify("账号已创建，可以直接登录")
    } catch (err) {
      setCreateError(err instanceof ApiError ? friendlyError(err) : "创建失败")
    } finally {
      setCreating(false)
    }
  }

  async function changeRole(member: Member, next: MemberRole) {
    if (member.role === next) return
    try {
      const updated = await updateMember(member.id, { role: next })
      setMembers((current) => current.map((m) => (m.id === updated.id ? updated : m)))
      toast.notify(next === "admin" ? `${updated.name} 已成为管理员` : `${updated.name} 已成为普通账号`)
    } catch (err) {
      toast.fail(err instanceof ApiError ? friendlyError(err) : "角色修改失败")
    }
  }

  async function resetPassword(member: Member) {
    const submitted = await dialog.open({
      title: `重设 ${member.name} 的密码`,
      description: "旧密码立即失效，这个账号现有的登录也会被登出。把新密码告诉对方。",
      label: "新密码",
      placeholder: "至少 8 个字符",
      confirmLabel: "重设密码",
      onSubmit: async (value) => {
        if (value.length < 8) return "密码至少 8 个字符"
        try {
          const updated = await resetMemberPassword(member.id, value)
          setMembers((current) => current.map((m) => (m.id === updated.id ? updated : m)))
          return
        } catch (err) {
          return err instanceof ApiError ? friendlyError(err) : "重设失败"
        }
      },
    })
    if (submitted) toast.notify("密码已重设")
  }

  async function setDisabled(member: Member, disabled: boolean) {
    const ok = await dialog.confirm({
      title: disabled ? `停用 ${member.name}？` : `启用 ${member.name}？`,
      description: disabled
        ? "该账号会被立即登出。订阅与阅读记录保留，重新启用后照旧。"
        : "该账号可以重新登录。",
      confirmLabel: disabled ? "停用" : "启用",
      danger: disabled,
    })
    if (!ok) return
    try {
      const updated = await updateMember(member.id, { disabled })
      setMembers((current) => current.map((m) => (m.id === updated.id ? updated : m)))
      toast.notify(disabled ? "账号已停用" : "账号已启用")
    } catch (err) {
      toast.fail(err instanceof ApiError ? friendlyError(err) : "保存失败")
    }
  }

  async function remove(member: Member) {
    const ok = await dialog.confirm({
      title: `删除 ${member.name}？`,
      description:
        "会删除这个账号的订阅、阅读记录、列表与设置。订阅源本身保留：它可能还有别的账号在读。",
      confirmLabel: "删除账号",
      danger: true,
    })
    if (!ok) return
    try {
      const result = await deleteMember(member.id)
      setMembers((current) => current.filter((m) => m.id !== member.id))
      toast.notify(
        result.removedSubscriptions > 0
          ? `账号已删除，同时移除 ${result.removedSubscriptions} 个订阅`
          : "账号已删除",
      )
    } catch (err) {
      toast.fail(err instanceof ApiError ? friendlyError(err) : "删除失败")
    }
  }

  function openMenu(event: React.MouseEvent<HTMLButtonElement>, member: Member) {
    const box = event.currentTarget.getBoundingClientRect()
    const entries: MenuEntry[] = []

    if (!member.isSelf) {
      entries.push({
        kind: "item",
        id: "role",
        label: member.role === "admin" ? "设为普通账号" : "设为管理员",
        onSelect: () => void changeRole(member, member.role === "admin" ? "user" : "admin"),
      })
    }
    entries.push({
      kind: "item",
      id: "password",
      label: "重设密码",
      onSelect: () => void resetPassword(member),
    })
    if (!member.isSelf) {
      entries.push({
        kind: "item",
        id: "disabled",
        label: member.disabled ? "启用账号" : "停用账号",
        onSelect: () => void setDisabled(member, !member.disabled),
      })
      entries.push({ kind: "separator" })
      entries.push({
        kind: "item",
        id: "delete",
        label: "删除账号",
        danger: true,
        icon: <IconTrash size={14} />,
        onSelect: () => void remove(member),
      })
    }

    setMenu({
      x: box.right,
      y: box.bottom,
      entries,
      anchor: { left: box.left, right: box.right, top: box.top, bottom: box.bottom },
    })
  }

  return (
    <>
      <div className="card">
        <div className="row-between">
          <div className="row-main">
            <div className="row-title">
              {loading ? "正在加载账号…" : `${members.length} 个账号`}
            </div>
            <div className="row-sub">
              {loading ? " " : `${admins} 个管理员 · ${members.length - admins} 个普通账号`}
            </div>
          </div>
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

        {members.map((member) => (
          <AccountRow
            key={member.id}
            member={member}
            onMenu={(event) => openMenu(event, member)}
          />
        ))}
      </div>

      <form className="card account-form" onSubmit={create} style={{ marginTop: "var(--hs-space-3)" }}>
        <div className="row-main">
          <div className="row-title">新建账号</div>
          <div className="row-sub">
            这个实例不开放注册。新账号建好即可登录，不需要再做别的步骤。
          </div>
        </div>

        <div className="field">
          <label htmlFor={`${uid}-email`}>邮箱</label>
          <input
            id={`${uid}-email`}
            className="input"
            type="email"
            autoComplete="off"
            placeholder="reader@example.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor={`${uid}-name`}>显示名称</label>
          <input
            id={`${uid}-name`}
            className="input"
            autoComplete="off"
            placeholder="可留空，回落到邮箱前缀"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor={`${uid}-password`}>初始密码</label>
          <input
            id={`${uid}-password`}
            className="input"
            type="password"
            autoComplete="new-password"
            placeholder="至少 8 个字符"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <span className="row-sub">建好之后可以随时在这里重设，不需要对方配合。</span>
        </div>

        <div className="field">
          <label id={`${uid}-role`}>角色</label>
          <div className="choice-row" role="group" aria-labelledby={`${uid}-role`}>
            <button type="button" aria-pressed={role === "user"} onClick={() => setRole("user")}>
              普通账号
            </button>
            <button type="button" aria-pressed={role === "admin"} onClick={() => setRole("admin")}>
              管理员
            </button>
          </div>
          <span className="row-sub">
            管理员可以管理账号、查看所有源的健康状态；普通账号只能操作自己的订阅。
          </span>
        </div>

        {createError && (
          <p className="error-text" role="alert">
            {createError}
          </p>
        )}

        <div className="account-form-actions">
          <button className="btn btn-primary" type="submit" disabled={creating || !canSubmit}>
            {creating ? "创建中…" : "创建账号"}
          </button>
        </div>
      </form>

      <div className="card" style={{ marginTop: "var(--hs-space-3)" }}>
        <div className="row-between">
          <div className="row-main">
            <div className="row-title">抓取与账号数无关</div>
            <div className="row-sub">
              同一个源只抓一次，所有订阅它的人读这一份。多一个账号不会多一份抓取。
            </div>
          </div>
        </div>
      </div>

      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </>
  )
}

/** One account row. */
function AccountRow({
  member,
  onMenu,
}: {
  member: Member
  onMenu: (event: React.MouseEvent<HTMLButtonElement>) => void
}) {
  const name = displayName(member.name, member.email)

  return (
    <div className="row-between">
      <span className="avatar" aria-hidden="true">
        {initialOf(name)}
      </span>
      <div className="row-main">
        <div className="row-title member-name">
          {name}
          {member.isSelf && <span className="tag tag-you">你</span>}
        </div>
        <div className="row-sub">{memberMeta(member)}</div>
      </div>
      <span className={member.role === "admin" ? "tag" : "tag tag-soft"}>
        {member.role === "admin" ? "管理员" : "普通"}
      </span>
      {member.disabled && <span className="tag tag-soft">已停用</span>}
      <button
        className="icon-btn"
        aria-label={`${name} 的更多操作`}
        aria-haspopup="menu"
        onClick={onMenu}
      >
        <IconMore size={15} />
      </button>
    </div>
  )
}

/**
 * The one line under a name.
 *
 * Ordered by what an administrator is asking: whether anything is still signed in comes first,
 * because that is the question behind "can I turn this off"; then when it last signed in; then when
 * it was created, which only matters for an account nothing has ever used.
 */
function memberMeta(member: Member): string {
  if (member.disabled) return `${member.email} · 已停用`
  if (member.sessionCount > 0) {
    return `${member.email} · ${member.sessionCount} 个登录中`
  }
  if (member.lastLoginAt) {
    return `${member.email} · ${relativeTime(member.lastLoginAt)}登录`
  }
  return `${member.email} · 创建于 ${absoluteTime(member.createdAt)}`
}
