import { useEffect, useId, useMemo, useRef, useState } from "react"

import {
  ApiError,
  type Category,
  type Feed,
  type MemberRole,
  type Preferences,
  type ReadingList,
  type SessionUser,
  createList,
  deleteCategory,
  deleteList,
  exportOPML,
  friendlyError,
  importOPML,
  refreshFeed,
  renameCategory,
  subscribe,
  updateAccount,
  unsubscribe,
  updateList,
  updateSubscription,
} from "../api"
import type { Appearance, ReadingFont, ReadingSize, ThemeMode } from "../hooks/useAppearance"
import { useFocusTrap } from "../hooks/useFocusTrap"
import { displayName, hostOf, initialOf } from "../lib/format"
import { VIEWS } from "../lib/views"
import { AccentPicker } from "./AccentPicker"
import { useDialog } from "./DialogHost"
import { FeedAvatar } from "./FeedAvatar"
import { MembersPane } from "./MembersPane"
import { ScrollArea } from "./ScrollArea"
import { SecurityPane } from "./SecurityPane"
import { SwitchRow } from "./SwitchRow"
import { useToast } from "./Toast"
import {
  IconCheck,
  IconDownload,
  IconEditSquare,
  IconInfo,
  IconKeyboard,
  IconLayers,
  IconLock,
  IconMembers,
  IconMonitor,
  IconMoon,
  IconPen,
  IconRefresh,
  IconRss,
  IconSettings,
  IconSun,
  IconTrash,
  IconUpload,
  IconUser,
  IconEyeOff,
  IconX,
} from "./icons"

/** The sections the left rail offers, in the order a reader is likely to need them. */
export type SettingsSection =
  | "general"
  | "appearance"
  | "feeds"
  | "lists"
  | "opml"
  | "shortcuts"
  | "account"
  | "security"
  | "members"
  | "about"

export const SETTINGS_SECTIONS: {
  id: SettingsSection
  label: string
  icon: React.ReactNode
}[] = [
  { id: "general", label: "通用", icon: <IconSettings size={15} /> },
  { id: "appearance", label: "外观", icon: <IconSun size={15} /> },
  { id: "feeds", label: "订阅源", icon: <IconRss size={15} /> },
  { id: "lists", label: "列表", icon: <IconLayers size={15} /> },
  { id: "opml", label: "导入与导出", icon: <IconDownload size={15} /> },
  { id: "shortcuts", label: "快捷键", icon: <IconKeyboard size={15} /> },
  { id: "account", label: "账号", icon: <IconUser size={15} /> },
  { id: "security", label: "安全", icon: <IconLock size={15} /> },
  { id: "members", label: "账号管理", icon: <IconMembers size={15} /> },
  { id: "about", label: "关于", icon: <IconInfo size={15} /> },
]

/** Turns a URL segment into a section, falling back to 通用 for anything unrecognised. */
export function normalizeSection(raw: string): SettingsSection {
  const found = SETTINGS_SECTIONS.find((item) => item.id === raw)
  return found ? found.id : "general"
}

const SECTION_COPY: Record<SettingsSection, { title: string; desc: string }> = {
  general: {
    title: "通用",
    desc: "影响侧栏与时间线行为的偏好。这些设置保存在账号里，换设备登录后依然生效。",
  },
  appearance: {
    title: "外观",
    desc: "主题、字体和字号。这些选择只保存在这台设备上，不会同步到其他设备。",
  },
  feeds: {
    title: "订阅源",
    desc: "按文件夹分组管理订阅。可以重命名、换文件夹、调整视图，或设为私密、从时间线隐藏。",
  },
  lists: {
    title: "列表",
    desc: "列表把几个源临时编成一组。一个源可以出现在多个列表里，这是它和文件夹的区别。",
  },
  opml: {
    title: "导入与导出",
    desc: "OPML 是各个阅读器都认的订阅清单格式，既能做备份，也能用来从别的阅读器迁移。",
  },
  shortcuts: {
    title: "快捷键",
    desc: "在阅读界面直接按这些键。输入框获得焦点时不会触发。",
  },
  account: {
    title: "账号",
    desc: "这是你在这个实例上的身份。名称与用户名对其他账号可见，邮箱只有管理员能看到。",
  },
  security: {
    title: "安全",
    desc: "改密码会让其他设备上的登录同时失效。下面列出当前有效的登录，可以逐个撤销。",
  },
  members: {
    title: "账号管理",
    desc: "这个实例上的全部账号。每个账号有自己独立的订阅与阅读状态，共享的是同一份抓取结果：同一个源只抓一次，所有订阅它的人都读这一份。",
  },
  about: {
    title: "关于",
    desc: "这个实例的版本与运行方式。",
  },
}

interface SettingsPageProps {
  section: SettingsSection
  user: SessionUser
  /** The signed-in account's role. Only an administrator sees the member pane. */
  role: MemberRole | ""
  feeds: Feed[]
  /** Folders as the server reports them, name and view together. */
  categories: Category[]
  lists: ReadingList[]
  appearance: Appearance
  preferences: Preferences
  onSection: (next: SettingsSection) => void
  onAppearance: (next: Partial<Appearance>) => void
  onPreferences: (next: Partial<Preferences>) => void
  onClose: () => void
  onSignedOut: () => void
  /** Called after any change that alters the sidebar, so the rail refetches. */
  onChanged: () => void
  /** Opens the full subscription editor, which the reader can also reach from the rail's menu. */
  onEditFeed: (feed: Feed) => void
}

/**
 * The settings window.
 *
 * A large centred modal over a dimmed reader, which is the shape Folo and Outlook both use: wide
 * enough for a section rail beside a pane, but still visibly a layer on top of the reading screen,
 * so it reads as "change something, then go back" rather than a separate destination. The reader
 * stays mounted underneath, so closing returns to the same article and the same scroll position.
 */
export function SettingsPage({
  section,
  user,
  role,
  feeds,
  categories,
  lists,
  appearance,
  preferences,
  onSection,
  onAppearance,
  onPreferences,
  onClose,
  onSignedOut,
  onChanged,
  onEditFeed,
}: SettingsPageProps) {
  const copy = SECTION_COPY[section]
  // The member pane is the one section that is not for everybody. It is filtered out of the rail
  // rather than rendered disabled: an entry that always answers 403 is worse than no entry, and the
  // server refuses the requests either way.
  const visibleSections =
    role === "admin" ? SETTINGS_SECTIONS : SETTINGS_SECTIONS.filter((item) => item.id !== "members")
  const mainRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useFocusTrap<HTMLDivElement>()

  // A pane is a page of its own: switching sections starts at the top rather than keeping the
  // previous pane's scroll offset.
  useEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0
  }, [section])

  // Below 768px the section rail is one horizontal strip, and the strip starts at 通用. Opening
  // /settings/members on a phone therefore showed a row of sections with the current one off-screen,
  // so the only visible state was "none of these are where I am". Bring it into view on arrival.
  useEffect(() => {
    const active = mainRef.current?.ownerDocument.querySelector('.settings-nav-item[aria-current="page"]')
    active?.scrollIntoView({ inline: "center", block: "nearest" })
  }, [section])

  // Escape closes, which is what every modal on a desktop is expected to do.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])

  return (
    // No click-to-dismiss on the scrim: the settings window holds unsaved-looking state (a
    // half-typed rename, a scrolled pane) and a stray click behind it must not drop the reader out
    // of the section they were in. Closing is the ✕ or Escape.
    <div className="settings-scrim">
      <div
        ref={panelRef}
        className="settings"
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="settings-head">
          <h1>设置</h1>
          <button className="icon-btn" onClick={onClose} aria-label="关闭设置">
            <IconX size={17} />
          </button>
        </div>

        <div className="settings-body">
          <ScrollArea className="settings-nav">
            <nav aria-label="设置分类">
              {visibleSections.map((item) => (
                <button
                  key={item.id}
                  className="settings-nav-item"
                  aria-current={item.id === section ? "page" : undefined}
                  onClick={() => onSection(item.id)}
                >
                  {item.icon}
                  {item.label}
                </button>
              ))}
            </nav>
          </ScrollArea>

          <ScrollArea className="settings-main" viewRef={mainRef}>
            {/* Keyed on the section so the pane fades in and the scroll position resets, instead of
             * swapping text in place under the previous pane's scroll offset. */}
            <div className="settings-content" key={section}>
              <h2 className="settings-pane-title">{copy.title}</h2>
              <p className="settings-pane-desc">{copy.desc}</p>

              {section === "general" && (
                <GeneralPane preferences={preferences} onPreferences={onPreferences} />
              )}
              {section === "appearance" && (
                <AppearancePane appearance={appearance} onAppearance={onAppearance} />
              )}
              {section === "feeds" && (
                <FeedsPane
                  feeds={feeds}
                  categories={categories}
                  onChanged={onChanged}
                  onEditFeed={onEditFeed}
                />
              )}
              {section === "lists" && (
                <ListsPane feeds={feeds} lists={lists} onChanged={onChanged} />
              )}
              {section === "opml" && <OpmlPane onChanged={onChanged} />}
              {section === "shortcuts" && <ShortcutsPane />}
              {section === "account" && (
                <ProfilePane user={user} role={role} onOpenMembers={() => onSection("members")} />
              )}
              {section === "security" && <SecurityPane onSignedOut={onSignedOut} />}
              {section === "members" && role === "admin" && <MembersPane self={user} />}
              {section === "about" && <AboutPane />}
            </div>
          </ScrollArea>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- account

/**
 * The profile pane: who is signed in, and how to change what others see.
 *
 * It holds only the parts of the old account page that are edits. The password, the login list and
 * the sign-out button moved to the security pane, because those carry risk while a name change does
 * not: putting them in one card made the password button and the sign-out button look equally heavy.
 */
function ProfilePane({
  user,
  role,
  onOpenMembers,
}: {
  user: SessionUser
  role: MemberRole | ""
  onOpenMembers: () => void
}) {
  const toast = useToast()
  const uid = useId()
  const [name, setName] = useState(user.name)
  const [handle, setHandle] = useState(user.handle ?? "")
  const [email, setEmail] = useState(user.email)
  const [password, setPassword] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const dirty = name !== user.name || handle !== (user.handle ?? "") || email !== user.email
  // An address change is a credential change: the server requires the current password for it, so
  // the field cannot be submitted on its own.
  const emailChanged = email.trim().toLowerCase() !== user.email.toLowerCase()
  const canSubmit = dirty && (!emailChanged || password.length > 0)

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy || !canSubmit) return
    setError("")
    setBusy(true)
    try {
      await updateAccount({
        name: name.trim() !== user.name ? name.trim() : undefined,
        handle: handle.trim() !== (user.handle ?? "") ? handle.trim() : undefined,
        email: emailChanged ? email.trim() : undefined,
        currentPassword: emailChanged ? password : undefined,
      })
      setPassword("")
      toast.notify("已保存")
      // The rail reads the name from the session, so a rename only shows up after a reload.
      window.location.reload()
    } catch (err) {
      setError(err instanceof ApiError ? friendlyError(err) : "保存失败")
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="card">
        <div className="row-between">
          <span className="avatar" aria-hidden="true">
            {initialOf(displayName(user.name, user.email))}
          </span>
          <div className="row-main">
            <div className="row-title">{displayName(user.name, user.email)}</div>
            <div className="row-sub">{user.email}</div>
          </div>
          <span className={role === "admin" ? "tag" : "tag tag-soft"}>
            {role === "admin" ? "管理员" : "普通账号"}
          </span>
        </div>
      </div>

      <form className="card account-form" onSubmit={submit} style={{ marginTop: "var(--hs-space-3)" }}>
        <div className="row-main">
          <div className="row-title">资料</div>
          <div className="row-sub">用户名用于在账号列表里区分同名账号，只能用小写字母、数字与连字符。</div>
        </div>

        <div className="field">
          <label htmlFor={`${uid}-name`}>显示名称</label>
          <input
            id={`${uid}-name`}
            className="input"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor={`${uid}-handle`}>用户名</label>
          <input
            id={`${uid}-handle`}
            className="input"
            value={handle}
            autoComplete="username"
            onChange={(event) => setHandle(event.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor={`${uid}-email`}>邮箱</label>
          <input
            id={`${uid}-email`}
            className="input"
            type="email"
            value={email}
            autoComplete="email"
            onChange={(event) => setEmail(event.target.value)}
          />
          <span className="row-sub">
            实例没有配置邮件服务，改完立即生效；改邮箱要求先输入当前密码。
          </span>
        </div>

        {emailChanged && (
          <div className="field">
            <label htmlFor={`${uid}-password`}>当前密码</label>
            <input
              id={`${uid}-password`}
              className="input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>
        )}

        {error && (
          <p className="error-text" role="alert">
            {error}
          </p>
        )}

        <div className="account-form-actions">
          <button className="btn btn-primary" type="submit" disabled={busy || !canSubmit}>
            {busy ? "保存中…" : "保存"}
          </button>
        </div>
      </form>

      {role === "admin" && (
        <div className="card" style={{ marginTop: "var(--hs-space-3)" }}>
          <div className="row-between">
            <div className="row-main">
              <div className="row-title">移交管理员</div>
              <div className="row-sub">
                在「账号管理」里把另一个账号设为管理员，再让自己降级。实例至少要留一个管理员。
              </div>
            </div>
            <button className="btn btn-quiet" onClick={onOpenMembers}>
              前往账号管理
            </button>
          </div>
        </div>
      )}
    </>
  )
}

// ---------------------------------------------------------------- general

function GeneralPane({
  preferences,
  onPreferences,
}: {
  preferences: Preferences
  onPreferences: (next: Partial<Preferences>) => void
}) {
  return (
    <div className="card">
      <SwitchRow
        title="隐藏已读订阅"
        desc="开启「仅未读」时，在订阅列表里隐藏没有未读文章的订阅。"
        checked={preferences.hideReadFeeds}
        onChange={(hideReadFeeds) => onPreferences({ hideReadFeeds })}
      />
      <SwitchRow
        title="隐藏私密订阅"
        desc="把私密订阅从汇总时间线里排除。订阅本身仍然可以从侧栏单独打开。"
        checked={preferences.hidePrivate}
        onChange={(hidePrivate) => onPreferences({ hidePrivate })}
      />
      <SwitchRow
        title="按网站分组订阅源"
        desc="把没有归入文件夹的订阅按站点折叠，同一站点的多个源收在网站下。有文件夹的订阅仍按文件夹显示。"
        checked={preferences.groupFeedsBySite}
        onChange={(groupFeedsBySite) => onPreferences({ groupFeedsBySite })}
      />
    </div>
  )
}

// ---------------------------------------------------------------- shortcuts

const SHORTCUTS: { keys: string; action: string }[] = [
  { keys: "J", action: "下一篇" },
  { keys: "K", action: "上一篇" },
  { keys: "S", action: "收藏 / 取消收藏" },
  { keys: "R", action: "标为已读 / 未读" },
  { keys: "B", action: "在新标签页打开原文" },
]

function ShortcutsPane() {
  return (
    <div className="card">
      {SHORTCUTS.map((item) => (
        <div key={item.keys} className="row-between">
          <div className="row-main">
            <div className="row-title">{item.action}</div>
          </div>
          <kbd className="kbd">{item.keys}</kbd>
        </div>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- about

function AboutPane() {
  return (
    <div className="card">
      <div className="row-between">
        <div className="row-main">
          <div className="row-title">Hark</div>
          <div className="row-sub">自托管的 RSS 阅读器，前端与后端同一仓库</div>
        </div>
      </div>
      <div className="row-between">
        <div className="row-main">
          <div className="row-title">数据</div>
          <div className="row-sub">SQLite 单文件，位于容器内的 /data 卷</div>
        </div>
      </div>
      <div className="row-between">
        <div className="row-main">
          <div className="row-title">抓取</div>
          <div className="row-sub">按订阅源调度，支持 ETag 与 Last-Modified 条件请求</div>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- appearance

function AppearancePane({
  appearance,
  onAppearance,
}: {
  appearance: Appearance
  onAppearance: (next: Partial<Appearance>) => void
}) {
  return (
    <div className="card">
      <div className="row-between">
        <div className="row-main">
          <div className="row-title">主题</div>
          <div className="row-sub">跟随系统时会随系统的深浅色自动切换</div>
        </div>
        <div className="choice-row">
          <Choice<ThemeMode>
            value={appearance.theme}
            options={[
              { value: "system", label: "自动", icon: <IconMonitor size={13} /> },
              { value: "light", label: "浅色", icon: <IconSun size={13} /> },
              { value: "dark", label: "深色", icon: <IconMoon size={13} /> },
            ]}
            onChange={(theme) => onAppearance({ theme })}
          />
        </div>
      </div>

      <div className="row-between">
        <div className="row-main">
          <div className="row-title">正文字体</div>
          <div className="row-sub">衬线体更像一本刊物，无衬线体更接近系统界面</div>
        </div>
        <div className="choice-row">
          <Choice<ReadingFont>
            value={appearance.font}
            options={[
              { value: "serif", label: "衬线" },
              { value: "sans", label: "无衬线" },
            ]}
            onChange={(font) => onAppearance({ font })}
          />
        </div>
      </div>

      <div className="row-between">
        <div className="row-main">
          <div className="row-title">正文字号</div>
          <div className="row-sub">只影响阅读区，不影响列表</div>
        </div>
        <div className="choice-row">
          <Choice<ReadingSize>
            value={appearance.size}
            options={[
              { value: "s", label: "小" },
              { value: "m", label: "中" },
              { value: "l", label: "大" },
            ]}
            onChange={(size) => onAppearance({ size })}
          />
        </div>
      </div>

      <AccentPicker choice={appearance.accent} onChange={(accent) => onAppearance({ accent })} />
    </div>
  )
}

function Choice<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: { value: T; label: string; icon?: React.ReactNode }[]
  onChange: (next: T) => void
}) {
  // The glyph is the same in every option. The pressed state is the button's own fill and ink
  // (see `.choice-row button[aria-pressed]`), which is what makes the chosen theme obvious without
  // asking the icon to carry a second meaning at 13px.
  return (
    <>
      {options.map((option) => (
        <button
          key={option.value}
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </>
  )
}

// ---------------------------------------------------------------- feeds

/** One folder's worth of subscriptions, with the folder's own rename and delete controls. */
interface FeedGroup {
  /** Empty for the unfiled group. */
  name: string
  /** The view this folder was filed under. Part of its identity, not a decoration. */
  view: number
  feeds: Feed[]
}

/** A folder row's identity: the label alone can exist under two view tabs. */
function folderKey(name: string, view: number): string {
  // A separator that cannot occur in a folder label, so "ab" + 1 never collides with "a" + "b1".
  return `${name}\u0001${view}`
}

function groupFeeds(feeds: Feed[], categories: Category[]): FeedGroup[] {
  const byKey = new Map<string, FeedGroup>()
  const unfiled: Feed[] = []
  for (const feed of feeds) {
    if (!feed.category) {
      unfiled.push(feed)
      continue
    }
    const key = folderKey(feed.category, feed.view)
    const bucket = byKey.get(key)
    if (bucket) bucket.feeds.push(feed)
    else byKey.set(key, { name: feed.category, view: feed.view, feeds: [feed] })
  }

  // A folder with no feeds still exists as a category, so it is shown with a count of zero —
  // otherwise the only way to delete it would be to refile a feed into it first.
  for (const category of categories) {
    const key = folderKey(category.name, category.view)
    if (!byKey.has(key)) byKey.set(key, { name: category.name, view: category.view, feeds: [] })
  }

  const named = Array.from(byKey.values())
  named.sort((a, b) => {
    const byName = a.name.localeCompare(b.name, "zh-CN")
    return byName !== 0 ? byName : a.view - b.view
  })

  if (unfiled.length > 0) named.push({ name: "", view: 0, feeds: unfiled })
  return named
}

function FeedsPane({
  feeds,
  categories,
  onChanged,
  onEditFeed,
}: {
  feeds: Feed[]
  categories: Category[]
  onChanged: () => void
  /** Opens the full editor. The row's own controls cover the one-field edits. */
  onEditFeed: (feed: Feed) => void
}) {
  const toast = useToast()
  const dialog = useDialog()
  const [renamingFeed, setRenamingFeed] = useState<string | null>(null)
  const [draftTitle, setDraftTitle] = useState("")
  const [renamingFolder, setRenamingFolder] = useState<{ name: string; view: number } | null>(null)
  const [draftFolder, setDraftFolder] = useState("")
  const [busy, setBusy] = useState<string | null>(null)

  const groups = useMemo(() => groupFeeds(feeds, categories), [feeds, categories])

  async function saveTitle(feed: Feed) {
    const title = draftTitle.trim()
    setRenamingFeed(null)
    if (!title || title === feed.title) return
    setBusy(feed.id)
    try {
      await updateSubscription({ feedId: feed.id, title })
      toast.notify("已重命名")
      onChanged()
    } catch (err) {
      toast.fail(friendlyError(err))
    } finally {
      setBusy(null)
    }
  }

  async function refile(feed: Feed, category: string) {
    setBusy(feed.id)
    try {
      await updateSubscription({ feedId: feed.id, category })
      toast.notify(category ? `已归档到「${category}」` : "已移出文件夹")
      onChanged()
    } catch (err) {
      toast.fail(friendlyError(err))
    } finally {
      setBusy(null)
    }
  }

  /** Files the subscription under another view tab. */
  async function setView(feed: Feed, view: number) {
    setBusy(feed.id)
    try {
      await updateSubscription({ feedId: feed.id, view })
      toast.notify("已更新视图")
      onChanged()
    } catch (err) {
      toast.fail(friendlyError(err))
    } finally {
      setBusy(null)
    }
  }

  /**
   * Marks the subscription private.
   *
   * Private here means "excluded from the aggregated timeline when the reader asks for that"; the
   * subscription itself stays visible and readable in the sidebar either way.
   */
  async function togglePrivate(feed: Feed) {
    setBusy(feed.id)
    try {
      await updateSubscription({ feedId: feed.id, isPrivate: !feed.isPrivate })
      toast.notify(feed.isPrivate ? "已取消私密" : "已设为私密")
      onChanged()
    } catch (err) {
      toast.fail(friendlyError(err))
    } finally {
      setBusy(null)
    }
  }

  /** Hides the subscription's articles from every aggregate, keeping its own list intact. */
  async function toggleHidden(feed: Feed) {
    setBusy(feed.id)
    try {
      await updateSubscription({ feedId: feed.id, hideFromTimeline: !feed.hideFromTimeline })
      toast.notify(feed.hideFromTimeline ? "已恢复到时间线" : "已从时间线隐藏")
      onChanged()
    } catch (err) {
      toast.fail(friendlyError(err))
    } finally {
      setBusy(null)
    }
  }

  async function remove(feed: Feed) {
    const confirmed = await dialog.confirm({
      title: "取消订阅",
      description: `取消订阅「${feed.title}」？
已下载的文章会保留，重新订阅后仍然可见。`,
      confirmLabel: "取消订阅",
      danger: true,
    })
    if (!confirmed) return
    setBusy(feed.id)
    try {
      await unsubscribe(feed.id)
      toast.notify("已取消订阅")
      onChanged()
    } catch (err) {
      toast.fail(friendlyError(err))
    } finally {
      setBusy(null)
    }
  }

  /** Polls one feed now, which is how a reader recovers a source that failed overnight. */
  async function poll(feed: Feed) {
    setBusy(feed.id)
    try {
      const added = await refreshFeed(feed.id)
      toast.notify(added > 0 ? `已抓取，新增 ${added} 篇` : "已抓取，没有新文章")
      onChanged()
    } catch (err) {
      toast.fail(friendlyError(err))
    } finally {
      setBusy(null)
    }
  }

  async function saveFolder() {
    const from = renamingFolder
    const to = draftFolder.trim()
    setRenamingFolder(null)
    if (!from || !to || to === from.name) return
    try {
      // The view travels with the name: two folders can share a label under different view tabs,
      // and renaming one must not rename the other.
      await renameCategory(from.name, to, from.view)
      toast.notify("文件夹已重命名")
      onChanged()
    } catch (err) {
      toast.fail(friendlyError(err))
    }
  }

  async function removeFolder(name: string, view: number) {
    const confirmed = await dialog.confirm({
      title: "删除文件夹",
      description: `删除文件夹「${name}」？
里面的订阅不会被取消，只是不再归入该文件夹。`,
      confirmLabel: "删除",
      danger: true,
    })
    if (!confirmed) return
    try {
      await deleteCategory(name, view)
      toast.notify("文件夹已删除")
      onChanged()
    } catch (err) {
      toast.fail(friendlyError(err))
    }
  }

  if (feeds.length === 0) {
    return (
      <div className="card">
        <div className="feed-row">
          <span className="hint">还没有订阅源。回到阅读界面，用右上角的加号添加。</span>
        </div>
      </div>
    )
  }

  return (
    <div>
      {groups.map((group) => (
        <section key={group.name ? folderKey(group.name, group.view) : "__unfiled"} className="feed-group">
          <div className="feed-group-head">
            {renamingFolder?.name === group.name && renamingFolder.view === group.view ? (
              <input
                className="input"
                autoFocus
                value={draftFolder}
                onChange={(event) => setDraftFolder(event.target.value)}
                onBlur={() => void saveFolder()}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void saveFolder()
                  if (event.key === "Escape") setRenamingFolder(null)
                }}
                aria-label="文件夹名称"
              />
            ) : (
              <>
                <span className="feed-group-name">{group.name || "未分类"}</span>
                <span className="feed-group-count">{group.feeds.length}</span>
                {group.name && (
                  <div className="feed-actions" style={{ opacity: 1 }}>
                    <button
                      className="icon-btn"
                      title="重命名文件夹"
                      aria-label="重命名文件夹"
                      onClick={() => {
                        setRenamingFolder({ name: group.name, view: group.view })
                        setDraftFolder(group.name)
                      }}
                    >
                      <IconPen size={14} />
                    </button>
                    <button
                      className="icon-btn"
                      title="删除文件夹"
                      aria-label="删除文件夹"
                      onClick={() => void removeFolder(group.name, group.view)}
                    >
                      <IconTrash size={14} />
                    </button>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="card">
            {group.feeds.length === 0 && (
              <div className="feed-row">
                <span className="hint">这个文件夹是空的。</span>
              </div>
            )}

            {group.feeds.map((feed) => (
              <div key={feed.id} className="feed-row">
                <FeedAvatar
                  src={feed.image}
                  title={feed.title}
                  className="feed-avatar"
                  textClassName="feed-initial"
                />

                {renamingFeed === feed.id ? (
                  <input
                    className="input"
                    autoFocus
                    value={draftTitle}
                    onChange={(event) => setDraftTitle(event.target.value)}
                    onBlur={() => void saveTitle(feed)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") void saveTitle(feed)
                      if (event.key === "Escape") setRenamingFeed(null)
                    }}
                    aria-label="订阅名称"
                  />
                ) : (
                  <>
                    <div className="row-main">
                      <div className="row-title">{feed.title}</div>
                      <div className="row-sub">
                        {hostOf(feed.siteUrl || feed.url) || feed.url}
                        {feed.error ? " · 抓取失败" : ""}
                        {/* Telling "no icon" apart from "not looked yet" is the point of the
                            status: only the first is settled. */}
                        {!feed.image && feed.iconStatus === "missing" ? " · 未找到图标" : ""}
                      </div>
                      {feed.error && <div className="error-text">{feed.error}</div>}
                    </div>
                    <div className="feed-actions">
                      <button
                        className="icon-btn"
                        title={feed.error ? "重新抓取（上次失败）" : "立即抓取"}
                        aria-label="立即抓取"
                        disabled={busy === feed.id}
                        onClick={() => void poll(feed)}
                      >
                        <IconRefresh size={14} />
                      </button>
                      <select
                        className="select"
                        style={{ width: 108, height: 26, fontSize: 12 }}
                        value={feed.category}
                        disabled={busy === feed.id}
                        onChange={(event) => void refile(feed, event.target.value)}
                        aria-label="所属文件夹"
                      >
                        <option value="">未分类</option>
                        {categories.map((category) => (
                          <option key={folderKey(category.name, category.view)} value={category.name}>
                            {category.name}
                          </option>
                        ))}
                      </select>
                      <select
                        className="select"
                        style={{ width: 78, height: 26, fontSize: 12 }}
                        value={feed.view}
                        disabled={busy === feed.id}
                        onChange={(event) => void setView(feed, Number(event.target.value))}
                        aria-label="所属视图"
                        title="所属视图"
                      >
                        {VIEWS.map((view) => (
                          <option key={view.value} value={view.value}>
                            {view.label}
                          </option>
                        ))}
                      </select>
                      <button
                        className="icon-btn"
                        data-on={feed.isPrivate ? "true" : "false"}
                        style={feed.isPrivate ? { color: "var(--hs-ink-1)" } : undefined}
                        title={feed.isPrivate ? "取消私密" : "设为私密"}
                        aria-label={feed.isPrivate ? "取消私密" : "设为私密"}
                        aria-pressed={feed.isPrivate}
                        disabled={busy === feed.id}
                        onClick={() => void togglePrivate(feed)}
                      >
                        <IconLock size={14} />
                      </button>
                      <button
                        className="icon-btn"
                        data-on={feed.hideFromTimeline ? "true" : "false"}
                        style={feed.hideFromTimeline ? { color: "var(--hs-ink-1)" } : undefined}
                        title={feed.hideFromTimeline ? "恢复到时间线" : "从时间线隐藏"}
                        aria-label={feed.hideFromTimeline ? "恢复到时间线" : "从时间线隐藏"}
                        aria-pressed={feed.hideFromTimeline}
                        disabled={busy === feed.id}
                        onClick={() => void toggleHidden(feed)}
                      >
                        <IconEyeOff size={14} />
                      </button>
                      <button
                        className="icon-btn"
                        title="重命名"
                        aria-label="重命名"
                        onClick={() => {
                          setRenamingFeed(feed.id)
                          setDraftTitle(feed.title)
                        }}
                      >
                        <IconPen size={14} />
                      </button>
                      <button
                        className="icon-btn"
                        title="编辑订阅"
                        aria-label="编辑订阅"
                        disabled={busy === feed.id}
                        onClick={() => onEditFeed(feed)}
                      >
                        <IconEditSquare size={14} />
                      </button>
                      <button
                        className="icon-btn"
                        title="取消订阅"
                        aria-label="取消订阅"
                        onClick={() => void remove(feed)}
                      >
                        <IconTrash size={14} />
                      </button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------- lists

function ListsPane({
  feeds,
  lists,
  onChanged,
}: {
  feeds: Feed[]
  lists: ReadingList[]
  onChanged: () => void
}) {
  const toast = useToast()
  const dialog = useDialog()
  const [editing, setEditing] = useState<string | null>(null)
  const [draftName, setDraftName] = useState("")
  const [draftMembers, setDraftMembers] = useState<string[]>([])
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)

  function startCreate() {
    setCreating(true)
    setEditing(null)
    setDraftName("")
    setDraftMembers([])
  }

  function startEdit(list: ReadingList) {
    setCreating(false)
    setEditing(list.id)
    setDraftName(list.title)
    setDraftMembers(list.feedIds)
  }

  function reset() {
    setCreating(false)
    setEditing(null)
    setDraftName("")
    setDraftMembers([])
  }

  async function save() {
    const name = draftName.trim()
    if (!name) {
      toast.fail("列表需要一个名称")
      return
    }
    setBusy(true)
    try {
      if (creating) {
        await createList({ name, feedIds: draftMembers })
        toast.notify("列表已创建")
      } else if (editing) {
        await updateList({ id: editing, name, feedIds: draftMembers })
        toast.notify("列表已保存")
      }
      reset()
      onChanged()
    } catch (err) {
      toast.fail(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  async function remove(list: ReadingList) {
    const confirmed = await dialog.confirm({
      title: "删除列表",
      description: `删除列表「${list.title}」？
订阅本身不受影响。`,
      confirmLabel: "删除",
      danger: true,
    })
    if (!confirmed) return
    try {
      await deleteList(list.id)
      toast.notify("列表已删除")
      onChanged()
    } catch (err) {
      toast.fail(friendlyError(err))
    }
  }

  function toggleMember(feedId: string) {
    setDraftMembers((current) =>
      current.includes(feedId) ? current.filter((id) => id !== feedId) : [...current, feedId],
    )
  }

  const open = creating || editing !== null

  return (
    <div className="card">
      {lists.length === 0 && !open && (
        <div className="feed-row">
          <span className="hint">还没有列表。</span>
        </div>
      )}

      {lists.map((list) => (
        <div key={list.id} className="feed-row">
          <span className="feed-initial" aria-hidden>
            {initialOf(list.title)}
          </span>
          <div className="row-main">
            <div className="row-title">{list.title}</div>
            <div className="row-sub">{list.feedIds.length} 个源</div>
          </div>
          <div className="feed-actions">
            <button
              className="icon-btn"
              title="编辑列表"
              aria-label="编辑列表"
              onClick={() => startEdit(list)}
            >
              <IconPen size={14} />
            </button>
            <button
              className="icon-btn"
              title="删除列表"
              aria-label="删除列表"
              onClick={() => void remove(list)}
            >
              <IconTrash size={14} />
            </button>
          </div>
        </div>
      ))}

      {!open && (
        <div className="row-between">
          <div className="row-main">
            <div className="row-title">新建列表</div>
            <div className="row-sub">先起个名字，再挑选要放进去的源</div>
          </div>
          <button className="btn btn-sm" onClick={startCreate}>
            新建
          </button>
        </div>
      )}

      {open && (
        <div style={{ padding: 16, display: "grid", gap: 12 }}>
          <div className="field">
            <label htmlFor="list-name">列表名称</label>
            <input
              id="list-name"
              className="input"
              autoFocus
              value={draftName}
              onChange={(event) => setDraftName(event.target.value)}
              placeholder="例如：每周精读"
            />
          </div>

          <div className="field">
            <label>包含的订阅源（{draftMembers.length}）</label>
            <div
              style={{
                maxHeight: 320,
                overflowY: "auto",
                border: "1px solid var(--hs-line)",
                borderRadius: "var(--hs-radius-sm)",
              }}
            >
              {feeds.length === 0 && (
                <p className="hint" style={{ padding: 10 }}>
                  还没有订阅源可以加入。
                </p>
              )}
              {feeds.map((feed) => (
                <label
                  key={feed.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    padding: "6px 10px",
                    fontSize: 12,
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={draftMembers.includes(feed.id)}
                    onChange={() => toggleMember(feed.id)}
                  />
                  <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>
                    {feed.title}
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div className="dialog-actions">
            <button className="btn btn-quiet btn-sm" onClick={reset}>
              取消
            </button>
            <button className="btn btn-primary btn-sm" onClick={() => void save()} disabled={busy}>
              {busy ? "保存中…" : "保存"}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- OPML

function OpmlPane({ onChanged }: { onChanged: () => void }) {
  const toast = useToast()
  const [busy, setBusy] = useState<"import" | "export" | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [result, setResult] = useState("")
  const [failures, setFailures] = useState<{ title: string; url: string; message: string }[]>([])
  const [showFailures, setShowFailures] = useState(false)
  // Feeds that were imported but could not be read on the first attempt. They are subscriptions
  // like any other — the list below is where their address gets corrected.
  const [unreadable, setUnreadable] = useState<UnreadableFeed[]>([])
  // A cancelled import stops the queue, not the feeds already subscribed.
  const cancelRef = useRef(false)

  /** Stops the running import at the next item. */
  function cancel() {
    cancelRef.current = true
  }

  async function download() {
    setBusy("export")
    try {
      const xml = await exportOPML()
      const url = URL.createObjectURL(new Blob([xml], { type: "text/x-opml" }))
      const anchor = document.createElement("a")
      anchor.href = url
      anchor.download = "hark-subscriptions.opml"
      anchor.click()
      URL.revokeObjectURL(url)
      toast.notify("已导出订阅文件")
    } catch (err) {
      toast.fail(friendlyError(err))
    } finally {
      setBusy(null)
    }
  }

  /**
   * Parses the file, then subscribes each outline.
   *
   * The server's import endpoint only parses and reports; subscribing is a separate call per feed.
   * Doing it here rather than server-side keeps the parse contract simple, and it lets the reader
   * see which feeds failed instead of a single opaque result. The folder each outline came from is
   * applied as its category, so an imported OPML keeps the shape it had in the old reader.
   *
   * Every outline that carries an address is subscribed, and an address that cannot be read right
   * now is kept rather than dropped: a moved host, an expired credential or a network this server
   * cannot reach are all repairable, and the row is the only place the address can be corrected
   * from. What is skipped is decided while parsing — a broken document, or an outline with no
   * address at all — and that decision is the server's, not this loop's.
   *
   * Six requests run at a time. Serial was correct but unusable: 83 feeds took 303 seconds, most
   * of it spent waiting on sources that were never going to answer. The server serialises the
   * writes (SQLite has one writer), so the parallelism is all on the network side, which is where
   * the time actually goes.
   */
  async function upload(file: File) {
    setBusy("import")
    setResult("")
    setFailures([])
    setUnreadable([])
    setShowFailures(false)
    cancelRef.current = false
    try {
      // Read as bytes first: File.text() always decodes as UTF-8, which silently turns a GBK
      // export into replacement characters before the server ever sees it.
      const text = await decodeFile(file)
      const outcome = await importOPML(text)
      const items = outcome.items ?? []
      if (items.length === 0) {
        setResult(`解析到 ${outcome.found} 个条目，没有可导入的订阅源`)
        return
      }

      setProgress({ done: 0, total: items.length })
      let added = 0
      let already = 0
      const failed: { title: string; url: string; message: string }[] = []
      const kept: UnreadableFeed[] = []
      let done = 0

      const queue = [...items]
      const workers = Array.from({ length: Math.min(IMPORT_CONCURRENCY, queue.length) }, async () => {
        for (;;) {
          if (cancelRef.current) return
          const item = queue.shift()
          if (!item) return
          try {
            const result = await subscribe({
              url: item.url,
              title: item.title || undefined,
              category: item.category || undefined,
              view: item.view,
              // The whole point of the import: an unreachable address is still a subscription.
              allowUnreachable: true,
            })
            if (result.existing) {
              already += 1
            } else {
              added += 1
              // Counted only for a new subscription: an existing one is already in the sidebar
              // with its own failure marker, and listing it here would report the same source
              // twice under two different headings.
              if (result.errorMessage) {
                kept.push({
                  feedId: result.feedId,
                  title: item.title || item.url,
                  url: item.url,
                  message: result.errorMessage,
                  draft: item.url,
                  savedURL: item.url,
                  busy: false,
                  error: "",
                })
              }
            }
          } catch (err) {
            failed.push({ title: item.title || item.url, url: item.url, message: friendlyError(err) })
          }
          done += 1
          setProgress({ done, total: items.length })
        }
      })
      await Promise.all(workers)

      const skipped = outcome.skipped.length
      const parts = [`已导入 ${added} 个源`]
      if (already > 0) parts.push(`${already} 个已存在`)
      if (kept.length > 0) parts.push(`${kept.length} 个暂时读不到`)
      if (failed.length > 0) parts.push(`${failed.length} 个没能写入`)
      if (skipped > 0) parts.push(`${skipped} 个条目没有地址，已跳过`)
      if (cancelRef.current) parts.push("（已取消）")
      setResult(parts.join("，"))
      setFailures(failed)
      setUnreadable(kept)
      if (failed.length > 0) setShowFailures(true)

      if (added > 0) toast.notify(`已导入 ${added} 个订阅`)
      if (kept.length > 0) toast.notify(`${kept.length} 个源暂时读不到，已保留，可改地址后重试`)
      if (failed.length > 0) toast.fail(`${failed.length} 个源没能写入，见下方清单`)
      onChanged()
    } catch (err) {
      toast.fail(friendlyError(err))
    } finally {
      setBusy(null)
      setProgress(null)
    }
  }

  /**
   * Retries one kept source: either with the address the reader has edited, or as a poll when the
   * address is unchanged.
   *
   * The distinction matters. Saving the same address again would find the row already in the table
   * and report the failure recorded on it without asking the site anything — the reader would press
   * retry and learn nothing new. An unchanged address therefore goes to the poll endpoint, which
   * does ask. A changed address goes to the edit endpoint, which keeps it even when it still fails,
   * so the row never falls back to an address the reader has already replaced.
   */
  async function retryUnreadable(feed: UnreadableFeed) {
    const next = feed.draft.trim()
    if (!next) {
      updateUnreadable(feed.url, { error: "请填写订阅地址" })
      return
    }
    updateUnreadable(feed.url, { busy: true, error: "" })

    if (next === feed.savedURL) {
      try {
        const added = await refreshFeed(feed.feedId)
        setUnreadable((current) => current.filter((item) => item.url !== feed.url))
        toast.notify(added > 0 ? `「${feed.title}」已能读取，新增 ${added} 篇` : `「${feed.title}」已能读取`)
        onChanged()
      } catch (err) {
        updateUnreadable(feed.url, { busy: false, message: friendlyError(err) })
      }
      return
    }

    try {
      const result = await updateSubscription({
        feedId: feed.feedId,
        url: next,
        allowUnreachable: true,
      })
      if (result.errorMessage) {
        // Still failing. The row keeps the address the server now holds, so the next correction
        // starts from the truth rather than from a stale draft.
        updateUnreadable(feed.url, {
          busy: false,
          message: result.errorMessage,
          savedURL: next,
          feedId: result.feedId || feed.feedId,
        })
        return
      }
      setUnreadable((current) => current.filter((item) => item.url !== feed.url))
      toast.notify(`「${feed.title}」已能读取`)
      onChanged()
    } catch (err) {
      updateUnreadable(feed.url, { busy: false, error: friendlyError(err) })
    }
  }

  /** Patches one entry of the kept list by its address, which is unique within one document. */
  function updateUnreadable(url: string, patch: Partial<UnreadableFeed>) {
    setUnreadable((current) =>
      current.map((item) => (item.url === url ? { ...item, ...patch } : item)),
    )
  }

  return (
    <div className="card">
      <div className="row-between">
        <div className="row-main">
          <div className="row-title">导出订阅</div>
          <div className="row-sub">文件夹会保留为 OPML 里的分组</div>
        </div>
        <button className="btn" onClick={() => void download()} disabled={busy !== null}>
          <IconDownload size={14} />
          {busy === "export" ? "导出中…" : "导出"}
        </button>
      </div>

      <div className="row-between">
        <div className="row-main">
          <div className="row-title">导入订阅</div>
          <div className="row-sub">
            {progress
              ? `正在导入 ${progress.done} / ${progress.total}`
              : result || "选择一个 .opml 或 .xml 文件"}
          </div>
        </div>
        {progress ? (
          <button className="btn btn-sm" onClick={cancel}>
            取消
          </button>
        ) : (
          <label className="btn" style={{ cursor: busy ? "default" : "pointer" }}>
            <IconUpload size={14} />
            {busy === "import" ? "解析中…" : "选择文件"}
            <input
              type="file"
              accept=".opml,.xml,text/xml,application/xml"
              style={{ display: "none" }}
              disabled={busy !== null}
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void upload(file)
                event.target.value = ""
              }}
            />
          </label>
        )}
      </div>

      {/* The list of what did not import. A count alone told the reader nothing they could act
       * on: 52 failures with no names is indistinguishable from 52 different problems. */}
      {failures.length > 0 && (
        <div className="row-between" style={{ alignItems: "flex-start" }}>
          <div className="row-main" style={{ flex: 1 }}>
            <button
              className="btn btn-sm"
              onClick={() => setShowFailures((current) => !current)}
              aria-expanded={showFailures}
            >
              {showFailures ? "收起失败清单" : `查看 ${failures.length} 个失败源`}
            </button>
            {showFailures && (
              <ul className="import-failures">
                {failures.map((item) => (
                  <li key={item.url}>
                    <span className="import-failure-title">{item.title}</span>
                    <span className="hint">{item.message}</span>
                    <code className="import-failure-url">{item.url}</code>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Kept but unreadable. These are ordinary subscriptions that happen to have failed on the
       * first attempt, so the row here is an editor rather than a report: the address is the one
       * thing standing between the reader and a working source, and correcting a single character
       * is usually enough. */}
      {unreadable.length > 0 && (
        <div className="row-between" style={{ alignItems: "flex-start" }}>
          <div className="row-main" style={{ flex: 1 }}>
            <div className="row-title">{unreadable.length} 个源暂时读不到</div>
            <div className="row-sub">
              已写入订阅列表，改完地址可以逐个重试；不改也可以，抓取调度会按退避自动重试。
            </div>
            <ul className="import-failures import-unreadable">
              {unreadable.map((item) => (
                <li key={item.url}>
                  <span className="import-failure-title">{item.title}</span>
                  <span className="hint">{item.message}</span>
                  <div className="field-row">
                    <input
                      className="input"
                      value={item.draft}
                      spellCheck={false}
                      disabled={item.busy}
                      aria-label={`${item.title} 的订阅地址`}
                      onChange={(event) =>
                        updateUnreadable(item.url, { draft: event.target.value })
                      }
                    />
                    <button
                      className="btn btn-sm"
                      disabled={item.busy || !item.draft.trim()}
                      onClick={() => void retryUnreadable(item)}
                    >
                      {item.busy ? "重试中…" : "重试"}
                    </button>
                  </div>
                  {item.error && <div className="error-text">{item.error}</div>}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  )
}

/** One imported source that could not be read on the first attempt. */
interface UnreadableFeed {
  /** The feed id the subscription currently points at; a successful retry can change it. */
  feedId: string
  title: string
  /** The address as imported. Also the key: a document lists each URL once. */
  url: string
  /** What went wrong, as the fetch layer worded it. */
  message: string
  /** The address in the editor, which the reader may have changed. */
  draft: string
  /** The address the server holds. A retry with the same text polls instead of re-saving. */
  savedURL: string
  busy: boolean
  error: string
}

/** How many subscribe calls the import runs at once. */
const IMPORT_CONCURRENCY = 6

/**
 * Reads an OPML file as text, honouring its declared encoding.
 *
 * File.text() decodes as UTF-8 unconditionally. Chinese readers still export GBK, and that turns
 * every title into replacement characters with no error to report — the import then succeeds and
 * stores mojibake. Trying UTF-8 first and falling back keeps the common case exact and the legacy
 * case readable.
 */
async function decodeFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer()
  const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(buffer)
  if (!utf8.includes("\uFFFD")) return utf8
  try {
    return new TextDecoder("gb18030").decode(buffer)
  } catch {
    return utf8
  }
}
