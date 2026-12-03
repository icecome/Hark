import { useEffect, useMemo, useRef, useState } from "react"

import {
  ApiError,
  type Feed,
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
  signOut,
  subscribe,
  unsubscribe,
  updateAccount,
  updateList,
  updateSubscription,
} from "../api"
import type { Appearance, ReadingFont, ReadingSize, ThemeMode } from "../hooks/useAppearance"
import { displayName, hostOf, initialOf } from "../lib/format"
import { VIEWS } from "../lib/views"
import { ScrollArea } from "./ScrollArea"
import { useToast } from "./Toast"
import {
  IconCheck,
  IconDownload,
  IconInfo,
  IconKeyboard,
  IconLayers,
  IconLock,
  IconLogout,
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
    desc: "修改显示名称、邮箱与密码，或退出当前登录。",
  },
  about: {
    title: "关于",
    desc: "这个实例的版本与运行方式。",
  },
}

interface SettingsPageProps {
  section: SettingsSection
  user: SessionUser
  feeds: Feed[]
  categories: string[]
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
}: SettingsPageProps) {
  const copy = SECTION_COPY[section]
  const mainRef = useRef<HTMLDivElement | null>(null)

  // A pane is a page of its own: switching sections starts at the top rather than keeping the
  // previous pane's scroll offset.
  useEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0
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
    <div className="settings-scrim" onClick={onClose}>
      <div
        className="settings"
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="settings-head">
          <button className="icon-btn" onClick={onClose} aria-label="关闭设置">
            <IconX size={17} />
          </button>
          <h1>设置</h1>
        </div>

        <div className="settings-body">
          <ScrollArea className="settings-nav">
            <nav aria-label="设置分类">
              {SETTINGS_SECTIONS.map((item) => (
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
                <FeedsPane feeds={feeds} categories={categories} onChanged={onChanged} />
              )}
              {section === "lists" && (
                <ListsPane feeds={feeds} lists={lists} onChanged={onChanged} />
              )}
              {section === "opml" && <OpmlPane onChanged={onChanged} />}
              {section === "shortcuts" && <ShortcutsPane />}
              {section === "account" && <AccountPane user={user} onSignedOut={onSignedOut} />}
              {section === "about" && <AboutPane />}
            </div>
          </ScrollArea>
        </div>
      </div>
    </div>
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
      <ToggleRow
        title="隐藏已读订阅"
        desc="开启「仅未读」时，在订阅列表里隐藏没有未读文章的订阅。"
        checked={preferences.hideReadFeeds}
        onChange={(hideReadFeeds) => onPreferences({ hideReadFeeds })}
      />
      <ToggleRow
        title="隐藏私密订阅"
        desc="把私密订阅从汇总时间线里排除。订阅本身仍然可以从侧栏单独打开。"
        checked={preferences.hidePrivate}
        onChange={(hidePrivate) => onPreferences({ hidePrivate })}
      />
      <ToggleRow
        title="按网站分组订阅源"
        desc="同一站点的多个订阅在侧栏折叠成一条，减少重复。"
        checked={preferences.groupFeedsBySite}
        onChange={(groupFeedsBySite) => onPreferences({ groupFeedsBySite })}
      />
    </div>
  )
}

/** A labelled switch. One control, used by every boolean in settings. */
function ToggleRow({
  title,
  desc,
  checked,
  onChange,
}: {
  title: string
  desc: string
  checked: boolean
  onChange: (next: boolean) => void
}) {
  return (
    <div className="row-between">
      <div className="row-main">
        <div className="row-title">{title}</div>
        <div className="row-sub">{desc}</div>
      </div>
      <button
        className="switch"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        onClick={() => onChange(!checked)}
      >
        <span className="switch-knob" />
      </button>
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
          <div className="row-title">Riven</div>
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
  feeds: Feed[]
}

function groupFeeds(feeds: Feed[], categories: string[]): FeedGroup[] {
  const byName = new Map<string, Feed[]>()
  for (const feed of feeds) {
    const key = feed.category ?? ""
    const bucket = byName.get(key)
    if (bucket) bucket.push(feed)
    else byName.set(key, [feed])
  }

  // A folder with no feeds still exists as a category, so it is shown with a count of zero —
  // otherwise the only way to delete it would be to refile a feed into it first.
  for (const name of categories) {
    if (!byName.has(name)) byName.set(name, [])
  }

  const named: FeedGroup[] = []
  for (const [name, group] of byName) {
    if (name === "") continue
    named.push({ name, feeds: group })
  }
  named.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"))

  const unfiled = byName.get("") ?? []
  if (unfiled.length > 0) named.push({ name: "", feeds: unfiled })
  return named
}

function FeedsPane({
  feeds,
  categories,
  onChanged,
}: {
  feeds: Feed[]
  categories: string[]
  onChanged: () => void
}) {
  const toast = useToast()
  const [renamingFeed, setRenamingFeed] = useState<string | null>(null)
  const [draftTitle, setDraftTitle] = useState("")
  const [renamingFolder, setRenamingFolder] = useState<string | null>(null)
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
    if (!window.confirm(`取消订阅「${feed.title}」？\n已下载的文章会保留，重新订阅后仍然可见。`)) return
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
    if (!from || !to || to === from) return
    try {
      await renameCategory(from, to)
      toast.notify("文件夹已重命名")
      onChanged()
    } catch (err) {
      toast.fail(friendlyError(err))
    }
  }

  async function removeFolder(name: string) {
    if (!window.confirm(`删除文件夹「${name}」？\n里面的订阅不会被取消，只是不再归入该文件夹。`)) return
    try {
      await deleteCategory(name)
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
        <section key={group.name || "__unfiled"} className="feed-group">
          <div className="feed-group-head">
            {renamingFolder === group.name ? (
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
                        setRenamingFolder(group.name)
                        setDraftFolder(group.name)
                      }}
                    >
                      <IconPen size={14} />
                    </button>
                    <button
                      className="icon-btn"
                      title="删除文件夹"
                      aria-label="删除文件夹"
                      onClick={() => void removeFolder(group.name)}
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
                {feed.image ? (
                  <img className="feed-avatar" src={feed.image} alt="" loading="lazy" />
                ) : (
                  <span className="feed-initial" aria-hidden>
                    {initialOf(feed.title)}
                  </span>
                )}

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
                      </div>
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
                        {categories.map((name) => (
                          <option key={name} value={name}>
                            {name}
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
                        style={feed.isPrivate ? { color: "var(--rs-accent)" } : undefined}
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
                        style={feed.hideFromTimeline ? { color: "var(--rs-accent)" } : undefined}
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
    if (!window.confirm(`删除列表「${list.title}」？\n订阅本身不受影响。`)) return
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
                border: "1px solid var(--rs-line)",
                borderRadius: "var(--rs-radius-sm)",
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

          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-primary btn-sm" onClick={() => void save()} disabled={busy}>
              {busy ? "保存中…" : "保存"}
            </button>
            <button className="btn btn-quiet btn-sm" onClick={reset}>
              取消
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

  async function download() {
    setBusy("export")
    try {
      const xml = await exportOPML()
      const url = URL.createObjectURL(new Blob([xml], { type: "text/x-opml" }))
      const anchor = document.createElement("a")
      anchor.href = url
      anchor.download = "riven-subscriptions.opml"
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
   * Parses the file, then subscribes each outline in turn.
   *
   * The server's import endpoint only parses and reports; subscribing is a separate call per feed.
   * Doing it here rather than server-side keeps the parse contract simple, and it lets the reader
   * see which feeds failed instead of a single opaque result. The folder each outline came from is
   * applied as its category, so an imported OPML keeps the shape it had in the old reader.
   */
  async function upload(file: File) {
    setBusy("import")
    setResult("")
    setProgress(null)
    try {
      const text = await file.text()
      const outcome = await importOPML(text)
      const items = outcome.items ?? []
      if (items.length === 0) {
        setResult(`解析到 ${outcome.found} 个条目，没有可导入的订阅源`)
        return
      }

      setProgress({ done: 0, total: items.length })
      let added = 0
      const failed: string[] = []
      for (const [index, item] of items.entries()) {
        try {
          await subscribe({
            url: item.url,
            title: item.title || undefined,
            category: item.category || undefined,
          })
          added += 1
        } catch {
          failed.push(item.url)
        }
        setProgress({ done: index + 1, total: items.length })
      }

      const skipped = outcome.skipped.length
      setResult(
        `已导入 ${added} 个源` +
          (failed.length ? `，${failed.length} 个抓取失败` : "") +
          (skipped ? `，${skipped} 个条目被跳过` : ""),
      )
      if (added > 0) toast.notify(`已导入 ${added} 个订阅`)
      if (failed.length > 0) toast.fail(`${failed.length} 个源无法抓取，已跳过`)
      onChanged()
    } catch (err) {
      toast.fail(friendlyError(err))
    } finally {
      setBusy(null)
      setProgress(null)
    }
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
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- account

function AccountPane({
  user,
  onSignedOut,
}: {
  user: SessionUser
  onSignedOut: () => void
}) {
  const toast = useToast()
  const [name, setName] = useState(user.name)
  const [email, setEmail] = useState(user.email)
  const [currentPassword, setCurrentPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  const dirty = name !== user.name || email !== user.email || newPassword.length > 0

  async function save() {
    setError("")
    setBusy(true)
    try {
      await updateAccount({
        name: name.trim() || undefined,
        email: email.trim() || undefined,
        currentPassword: currentPassword || undefined,
        newPassword: newPassword || undefined,
      })
      setCurrentPassword("")
      setNewPassword("")
      toast.notify("账号已更新")
    } catch (err) {
      setError(err instanceof ApiError ? friendlyError(err) : "保存失败")
    } finally {
      setBusy(false)
    }
  }

  async function leave() {
    try {
      await signOut()
    } catch {
      // A failed sign-out still clears the client; the cookie will expire on its own.
    }
    onSignedOut()
  }

  return (
    <div className="card" style={{ padding: 16, display: "grid", gap: 12 }}>
      <div className="row-between" style={{ padding: 0 }}>
        <div className="row-main">
          <div className="row-title">{displayName(user.name, user.email)}</div>
          <div className="row-sub">{user.email}</div>
        </div>
      </div>

      <div className="field">
        <label htmlFor="account-name">显示名称</label>
        <input
          id="account-name"
          className="input"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="account-email">邮箱</label>
        <input
          id="account-email"
          className="input"
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor="account-current">当前密码</label>
        <input
          id="account-current"
          className="input"
          type="password"
          autoComplete="current-password"
          value={currentPassword}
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
          onChange={(event) => setNewPassword(event.target.value)}
          placeholder="留空表示不修改"
        />
      </div>

      {error && <p className="error-text">{error}</p>}

      <div style={{ display: "flex", gap: 8 }}>
        <button className="btn btn-primary" onClick={() => void save()} disabled={busy || !dirty}>
          <IconCheck size={14} />
          {busy ? "保存中…" : "保存修改"}
        </button>
        <button className="btn btn-quiet" onClick={() => void leave()}>
          <IconLogout size={14} />
          退出登录
        </button>
      </div>
    </div>
  )
}
