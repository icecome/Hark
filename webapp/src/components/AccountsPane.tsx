import { useCallback, useEffect, useId, useMemo, useState } from "react"

import {
  ApiError,
  type Member,
  type MemberPatch,
  type MemberRole,
  type SessionUser,
  createMember,
  deleteMember,
  friendlyError,
  listMembers,
  updateAccount,
  updateMember,
} from "../api"
import { initialOf, relativeTime } from "../lib/format"
import { ContextMenu, type MenuEntry } from "./ContextMenu"
import { useContextMenu } from "../hooks/useContextMenu"
import { useDialog } from "./DialogHost"
import { useToast } from "./Toast"
import { IconArrowLeft, IconMore, IconPlus } from "./icons"

/**
 * The account pane: one table of every login on this instance, and a form that replaces it.
 *
 * This is one person's server. A second account exists so that one login is the administrator and
 * the others are not — Tiny Tiny RSS's model, not a hosted service's. So there is no invitation, no
 * token to carry and no "pending" row: the administrator types the password, and the account works
 * from that moment.
 *
 * Creating and editing both happen in the same place the list is, rather than in a modal over it.
 * A form for an account is six fields and a decision about its role; putting that in a dialog would
 * cover the list it is about while making it narrower than the table it has to line up with. The
 * pane swaps to the form and comes back with a back arrow.
 *
 * An ordinary account never sees the table: the list is other people's addresses. It gets the same
 * form, limited to itself.
 */
export function AccountsPane({ user, role }: { user: SessionUser; role: MemberRole | "" }) {
  const isAdmin = role === "admin"

  const [members, setMembers] = useState<Member[]>([])
  const [loading, setLoading] = useState(isAdmin)
  const [error, setError] = useState("")
  const { menu, close: closeMenu, open: openMenuAt } = useContextMenu()

  /** Which view the pane is showing. `null` means the list (or, for a member, their own form). */
  const [editing, setEditing] = useState<Member | "new" | null>(null)

  const load = useCallback(async () => {
    if (!isAdmin) return
    try {
      setMembers(await listMembers())
      setError("")
    } catch (err) {
      setError(err instanceof ApiError ? friendlyError(err) : "账号列表加载失败，请稍后重试")
    } finally {
      setLoading(false)
    }
  }, [isAdmin])

  useEffect(() => {
    void load()
  }, [load])

  const admins = useMemo(() => members.filter((m) => m.role === "admin").length, [members])

  const dialog = useDialog()
  const toast = useToast()

  async function setDisabled(member: Member, disabled: boolean) {
    const ok = await dialog.confirm({
      title: disabled ? `停用 ${member.name}？` : `启用 ${member.name}？`,
      description: disabled
        ? "该账号会立即退出登录。订阅与阅读记录会保留，重新启用后恢复。"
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
      toast.fail(err instanceof ApiError ? friendlyError(err) : "保存失败，请稍后重试")
    }
  }

  async function remove(member: Member) {
    const ok = await dialog.confirm({
      title: `删除 ${member.name}？`,
      description:
        "将删除该账号的订阅、阅读记录、列表与设置。订阅源本身会保留：可能还有其他账号在订阅。",
      confirmLabel: "删除账号",
      danger: true,
    })
    if (!ok) return
    try {
      const result = await deleteMember(member.id)
      setMembers((current) => current.filter((m) => m.id !== member.id))
      toast.notify(
        result.removedSubscriptions > 0
          ? `账号已删除，同时移除 ${result.removedSubscriptions} 个订阅源`
          : "账号已删除",
      )
    } catch (err) {
      toast.fail(err instanceof ApiError ? friendlyError(err) : "删除失败，请稍后重试")
    }
  }

  function openMenu(event: React.MouseEvent<HTMLButtonElement>, member: Member) {
    const entries: MenuEntry[] = [
      { kind: "item", id: "edit", label: "编辑", onSelect: () => setEditing(member) },
    ]
    // An account cannot turn itself off: the administrator would lose the page they are standing
    // on, and the server refuses it anyway.
    if (!member.isSelf) {
      entries.push({
        kind: "item",
        id: "disabled",
        label: member.disabled ? "启用" : "停用",
        onSelect: () => void setDisabled(member, !member.disabled),
      })
      entries.push({ kind: "separator" })
      entries.push({
        kind: "item",
        id: "delete",
        label: "删除",
        danger: true,
        onSelect: () => void remove(member),
      })
    }
    // `tight`: three short verbs, no icons and no shortcut chips. The default panel is 224px,
    // sized for a menu of sentences with something on the right; this one would be two thirds empty.
    openMenuAt(event, entries, { anchor: event.currentTarget, tight: true })
  }

  // ---------------------------------------------------------------- the form

  if (!isAdmin || editing !== null) {
    const target = editing === "new" ? null : editing ?? selfAsMember(user, role)
    return (
      <AccountForm
        member={target}
        isSelf={target ? target.id === user.id : false}
        canEditRole={isAdmin}
        onCancel={isAdmin ? () => setEditing(null) : undefined}
        onSaved={(saved, created) => {
          if (created) {
            setMembers((current) => [...current, saved])
          } else {
            setMembers((current) => current.map((m) => (m.id === saved.id ? saved : m)))
          }
          setEditing(null)
          // A rename changes the rail, so the shell has to re-read the session; a password change
          // on your own account has already replaced the cookie server-side.
          if (saved.id === user.id) window.location.reload()
        }}
      />
    )
  }

  // ---------------------------------------------------------------- the table

  return (
    <>
      <div className="account-head">
        <div className="row-main">
          <div className="row-title">
            {loading ? "正在加载账号…" : `共 ${members.length} 个账号`}
          </div>
          <div className="row-sub">
            {loading ? " " : `管理员 ${admins} 个 · 普通账号 ${members.length - admins} 个`}
          </div>
        </div>
        <button className="btn btn-primary" onClick={() => setEditing("new")}>
          <IconPlus size={14} />
          创建账号
        </button>
      </div>

      {error && (
        <div className="card" style={{ marginTop: "var(--hs-space-3)" }}>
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
        </div>
      )}

      <div className="card account-table" role="table" aria-label="账号列表">
        <div className="account-row account-row-head" role="row">
          <span role="columnheader">账号</span>
          <span role="columnheader">邮箱</span>
          <span role="columnheader">角色</span>
          <span role="columnheader">状态</span>
          <span role="columnheader">最近登录</span>
          <span role="columnheader" aria-label="操作" />
        </div>

        {members.map((member) => (
          <div
            className="account-row"
            role="row"
            key={member.id}
            data-disabled={member.disabled || undefined}
          >
            <span className="account-cell-name" role="cell">
              <span className="avatar avatar-sm" aria-hidden="true">
                {initialOf(member.name)}
              </span>
              <span className="account-name-text">
                {member.name}
                {member.isSelf && <span className="tag tag-you">你</span>}
              </span>
            </span>
            <span className="account-cell-muted" role="cell">
              {member.email}
            </span>
            <span role="cell">
              <span className={member.role === "admin" ? "tag" : "tag tag-soft"}>
                {member.role === "admin" ? "管理员" : "普通"}
              </span>
            </span>
            <span role="cell">
              {member.disabled ? (
                <span className="tag tag-soft">已停用</span>
              ) : (
                <span className="account-cell-muted">
                  {member.sessionCount === null
                    ? "—"
                    : member.sessionCount > 0
                      ? `${member.sessionCount} 个活跃登录`
                      : "未登录"}
                </span>
              )}
            </span>
            <span className="account-cell-muted" role="cell">
              {member.lastLoginAt ? relativeTime(member.lastLoginAt) : "从未登录"}
            </span>
            <span role="cell" className="account-cell-actions">
              <button
                className="icon-btn"
                aria-label={`${member.name} 的更多操作`}
                aria-haspopup="menu"
                onClick={(event) => openMenu(event, member)}
              >
                <IconMore size={15} />
              </button>
            </span>
          </div>
        ))}
      </div>

      <div className="card" style={{ marginTop: "var(--hs-space-3)" }}>
        <div className="row-between">
          <div className="row-main">
            <div className="row-title">账号数量不影响抓取次数</div>
            <div className="row-sub">
              同一个订阅源只抓取一次，所有订阅它的人读同一份内容。新增账号不会增加抓取次数。
            </div>
          </div>
        </div>
      </div>

      {menu && <ContextMenu {...menu} onClose={closeMenu} />}
    </>
  )
}

/** The signed-in account rendered in the same shape as a listed one. */
function selfAsMember(user: SessionUser, role: MemberRole | ""): Member {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    // The session payload carries the account id under the key the renderer reads.
    accountId: user.handle ?? "",
    role: role === "admin" ? "admin" : "user",
    disabled: false,
    isSelf: true,
    createdAt: "",
    lastLoginAt: "",
    // The form does not show it, and a fabricated zero would read as "no logins".
    sessionCount: null,
  }
}

/**
 * The create/edit form.
 *
 * One component for both, because the fields are the same and the only difference is whether there
 * is anything to prefill. `member === null` means create.
 *
 * The password field is blank on an edit and means "leave it alone". That is why it carries a hint
 * rather than a placeholder with dots: an empty box that must stay empty unless you want to change
 * something is a field people misread as broken.
 */
function AccountForm({
  member,
  isSelf,
  canEditRole,
  onCancel,
  onSaved,
}: {
  member: Member | null
  isSelf: boolean
  canEditRole: boolean
  onCancel?: () => void
  onSaved: (member: Member, created: boolean) => void
}) {
  const toast = useToast()
  const uid = useId()
  const creating = member === null

  const [name, setName] = useState(member?.name ?? "")
  const [email, setEmail] = useState(member?.email ?? "")
  const [password, setPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [currentPassword, setCurrentPassword] = useState("")
  const [role, setRole] = useState<MemberRole>(member?.role ?? "user")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  // Changing your own password needs the one being replaced; an administrator setting somebody
  // else's does not, because they never knew it. The field is shown for the whole of a self edit
  // rather than appearing once a new password is typed: a required input that is invisible until
  // the reader guesses it exists reads as a form that forgot a step.
  const needsCurrent = !creating && isSelf
  const mismatch = confirmPassword.length > 0 && confirmPassword !== password

  const canSubmit =
    email.trim().length > 0 &&
    (creating
      ? password.length >= 8 && confirmPassword === password
      : password.length === 0
        ? confirmPassword.length === 0
        : password.length >= 8 &&
          confirmPassword === password &&
          (!needsCurrent || currentPassword.length > 0))

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy || !canSubmit) return
    setError("")
    setBusy(true)
    try {
      if (creating) {
        const created = await createMember({
          email: email.trim(),
          password,
          name: name.trim() || undefined,
          role,
        })
        toast.notify("账号已创建，可直接登录")
        onSaved(created, true)
        return
      }

      const nextName = name.trim()
      const nextEmail = email.trim()
      const nameChanged = nextName !== "" && nextName !== member.name
      const emailChanged = nextEmail.toLowerCase() !== member.email.toLowerCase()

      if (!nameChanged && !emailChanged && !password) {
        onCancel?.()
        return
      }

      if (isSelf) {
        // A member's own account goes through PATCH /account, which is the self-service route:
        // it owns the current-password check and the session handling, and it is the only account
        // route an ordinary login is allowed to call. /api/v1/members/:id is administrator-only.
        await updateAccount({
          name: nameChanged ? nextName : undefined,
          email: emailChanged ? nextEmail : undefined,
          currentPassword: password ? currentPassword : undefined,
          newPassword: password || undefined,
        })
        toast.notify(password ? "已保存，其他设备上的登录已失效" : "已保存")
        onSaved(
          {
            ...member,
            name: nameChanged ? nextName : member.name,
            email: emailChanged ? nextEmail : member.email,
          },
          false,
        )
        return
      }

      const patch: MemberPatch = {}
      if (nameChanged) patch.name = nextName
      if (emailChanged) patch.email = nextEmail
      if (password) patch.password = password
      if (canEditRole && role !== member.role) patch.role = role

      const saved = await updateMember(member.id, patch)
      toast.notify(password ? "已保存，该账号在其他设备上的登录已失效" : "已保存")
      onSaved(saved, false)
    } catch (err) {
      setError(err instanceof ApiError ? friendlyError(err) : creating ? "创建失败，请稍后重试" : "保存失败，请稍后重试")
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="card account-form" onSubmit={submit}>
      <div className="account-form-head">
        {onCancel && (
          <button className="icon-btn" type="button" onClick={onCancel} aria-label="返回账号列表">
            <IconArrowLeft size={16} />
          </button>
        )}
        <div className="row-main">
          <div className="row-title">{creating ? "创建账号" : `编辑 ${member.name}`}</div>
          <div className="row-sub">
            {creating
              ? "本实例不开放注册。创建后即可登录，无需其他步骤。"
              : isSelf
                ? "修改当前账号的资料。保存后界面会以新资料重新加载。"
                : "保存后立即生效；修改密码会使该账号现有的登录全部失效。"}
          </div>
        </div>
      </div>

      <div className="field-pair">
        <div className="field">
          <label htmlFor={`${uid}-name`}>昵称</label>
          <p className="hint" id={`${uid}-name-hint`}>可留空，默认使用邮箱前缀。</p>
          <input
            id={`${uid}-name`}
            className="input"
            aria-describedby={`${uid}-name-hint`}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor={`${uid}-account-id`}>用户 ID</label>
          <input
            id={`${uid}-account-id`}
            className="input"
            value={creating ? "" : member.accountId}
            placeholder={creating ? "创建后自动生成" : ""}
            readOnly
            autoComplete="off"
          />
        </div>
      </div>

      <div className="field">
        <label htmlFor={`${uid}-email`}>邮箱</label>
        <input
          id={`${uid}-email`}
          className="input"
          type="email"
          value={email}
          autoComplete="off"
          onChange={(event) => setEmail(event.target.value)}
        />
        <span className="row-sub">登录名。本实例未配置邮件服务，保存后立即生效。</span>
      </div>

      {needsCurrent && (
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
          <span className="row-sub">修改自己的密码需要先验证当前密码。</span>
        </div>
      )}

      <div className="field">
        <label htmlFor={`${uid}-password`}>{creating ? "初始密码" : "新密码"}</label>
        <input
          id={`${uid}-password`}
          className="input"
          type="password"
          autoComplete="new-password"
          value={password}
          aria-describedby={`${uid}-password-note`}
          onChange={(event) => setPassword(event.target.value)}
        />
        <span className="row-sub" id={`${uid}-password-note`}>
          {creating
            ? "至少 8 个字符。创建后可随时在此重设，无需账号持有人操作。"
            : isSelf
              ? "留空则保持不变；填写后除当前设备外的登录都会失效。"
              : "留空则保持不变；填写后该账号现有的登录会全部失效。"}
        </span>
      </div>

      <div className="field">
        <label htmlFor={`${uid}-confirm`}>重复密码</label>
        <input
          id={`${uid}-confirm`}
          className="input"
          type="password"
          autoComplete="new-password"
          value={confirmPassword}
          aria-describedby={`${uid}-password-note`}
          onChange={(event) => setConfirmPassword(event.target.value)}
        />
        {mismatch && (
          <span className="error-text" role="alert">
            两次输入的密码不一致。
          </span>
        )}
      </div>

      {canEditRole && (
        <div className="field">
          <label id={`${uid}-role`}>角色</label>
          <div className="choice-row" role="group" aria-labelledby={`${uid}-role`}>
            <button
              type="button"
              aria-pressed={role === "user"}
              disabled={isSelf}
              onClick={() => setRole("user")}
            >
              普通账号
            </button>
            <button
              type="button"
              aria-pressed={role === "admin"}
              disabled={isSelf}
              onClick={() => setRole("admin")}
            >
              管理员
            </button>
          </div>
          <span className="row-sub">
            {isSelf
              ? "不支持修改自己的角色，以免失去管理权限。如需移交，请先修改另一个账号。"
              : "管理员可以管理账号并查看全部订阅源的刷新状态；普通账号只能操作自己的订阅。"}
          </span>
        </div>
      )}

      {error && (
        <p className="error-text" role="alert">
          {error}
        </p>
      )}

      <div className="account-form-actions">
        {onCancel && (
          <button className="btn btn-quiet" type="button" onClick={onCancel}>
            取消
          </button>
        )}
        <button className="btn btn-primary" type="submit" disabled={busy || !canSubmit}>
          {busy ? "保存中…" : creating ? "创建账号" : "保存"}
        </button>
      </div>
    </form>
  )
}

