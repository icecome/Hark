import { useEffect, useMemo, useRef, useState } from "react"

import {
  type Category,
  type Feed,
  type MemberRole,
  PAGE_SIZES,
  type Preferences,
  type ReadingList,
  type SessionUser,
  createList,
  deleteList,
  exportOPML,
  feedErrorText,
  friendlyError,
  importOPML,
  refreshFeed,
  subscribe,
  unsubscribe,
  updateList,
  updateSubscription,
} from "../api"
import type { Appearance, ReadingFont, ReadingSize, ThemeMode } from "../hooks/useAppearance"
import { useFocusTrap } from "../hooks/useFocusTrap"
import { useContextMenu } from "../hooks/useContextMenu"
import { hostOf, initialOf } from "../lib/format"
import { ALL_VIEWS, VIEWS } from "../lib/views"
import { AccentPicker } from "./AccentPicker"
import { ContextMenu, type MenuEntry } from "./ContextMenu"
import { useDialog } from "./DialogHost"
import { FeedAvatar } from "./FeedAvatar"
import { AccountsPane } from "./AccountsPane"
import { ScrollArea } from "./ScrollArea"
import { SignInPane } from "./SecurityPane"
import { SwitchRow } from "./SwitchRow"
import { useToast } from "./Toast"
import {
  IconDownload,
  IconEditSquare,
  IconInfo,
  IconKeyboard,
  IconLayers,
  IconLock,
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
  | "signin"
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
  { id: "signin", label: "登录", icon: <IconLock size={15} /> },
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
    desc: "侧栏订阅列表的结构，以及每次打开时的默认状态。这些设置保存在账号中，换设备登录后依然生效。",
  },
  appearance: {
    title: "外观",
    desc: "主题、字体与字号。这些选择只保存在当前设备，不会同步到其他设备。",
  },
  feeds: {
    title: "订阅源",
    desc: "全部订阅源排在一张表里，文件夹是其中一列。可以逐行重命名、更换文件夹、调整视图、设为私密；勾选多行后可以批量移动或取消订阅。",
  },
  lists: {
    title: "列表",
    desc: "列表把几个订阅源编成一组。一个订阅源可以同时属于多个列表，这是它与文件夹的区别。",
  },
  opml: {
    title: "导入与导出",
    desc: "OPML 是各类阅读器通用的订阅清单格式，可用于备份，也可用于从其他阅读器迁移。",
  },
  shortcuts: {
    title: "快捷键",
    desc: "在阅读界面直接按这些键。输入框获得焦点时不生效。",
  },
  account: {
    title: "账号",
    desc: "本实例上的全部账号。每个账号有独立的订阅与阅读状态，抓取结果共享：同一个订阅源只抓取一次，所有订阅它的人读同一份内容。",
  },
  signin: {
    title: "登录",
    desc: "当前账号已在哪些设备上登录。撤销后该设备下次请求即返回登录页。",
  },
  about: {
    title: "关于",
    desc: "本实例的版本与运行方式。",
  },
}

interface SettingsPageProps {
  section: SettingsSection
  user: SessionUser
  /** The signed-in account's role. An ordinary account gets its own form, not the table. */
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
  // The account pane is two different pages depending on who is looking: an administrator gets
  // every login on the instance, an ordinary account gets its own form. The heading has to say
  // which one this is, or a member reads "这个实例上的全部账号" above a form holding one.
  const copy =
    section === "account" && role !== "admin"
      ? { title: "账号", desc: "这是当前账号在本实例上的身份。昵称与用户名对其他账号可见，邮箱仅管理员可见。" }
      : SECTION_COPY[section]
  const mainRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useFocusTrap<HTMLDivElement>()

  // A pane is a page of its own: switching sections starts at the top rather than keeping the
  // previous pane's scroll offset.
  useEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0
  }, [section])

  // Below 768px the section rail is one horizontal strip, and the strip starts at 通用. Opening
  // /settings/account on a phone therefore showed a row of sections with the current one off-screen,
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
            <nav aria-label="设置分区">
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
              {section === "account" && <AccountsPane user={user} role={role} />}
              {section === "signin" && <SignInPane onSignedOut={onSignedOut} />}
              {section === "about" && <AboutPane />}
            </div>
          </ScrollArea>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- general

/** The four view tabs plus the "no filter" row, for the two view preferences. */
const VIEW_CHOICES: { value: number; label: string }[] = [
  { value: ALL_VIEWS, label: "全部" },
  ...VIEWS.map((view) => ({ value: view.value, label: view.label })),
]

/** The view tabs alone. A subscription has to be filed under exactly one of them. */
const FEED_VIEW_CHOICES: { value: number; label: string }[] = VIEWS.map((view) => ({
  value: view.value,
  label: view.label,
}))

/**
 * The general pane: how the sidebar is built, then what the window opens with.
 *
 * Two cards, not one list of eight switches. The first group changes the shape of the tree the
 * reader navigates; the second only decides the starting state of the next visit, and every one of
 * them can be overridden in the header without coming back here. Mixing them made a row like
 * "隐藏已读订阅" (a lasting structural choice) look like the same kind of thing as "默认只看未读"
 * (a starting position), and the reader had no way to tell which of the two a toggle would change.
 */
function GeneralPane({
  preferences,
  onPreferences,
}: {
  preferences: Preferences
  onPreferences: (next: Partial<Preferences>) => void
}) {
  return (
    <>
      <section className="section">
        <h3 className="section-title">侧栏订阅列表</h3>
        <p className="section-desc">这三项决定侧栏显示哪些行，以及行的嵌套方式。</p>
        <div className="card">
          <SwitchRow
            title="隐藏已读订阅源"
            desc="开启「只看未读」时，在侧栏中隐藏没有未读文章的订阅源。"
            checked={preferences.hideReadFeeds}
            onChange={(hideReadFeeds) => onPreferences({ hideReadFeeds })}
          />
          <SwitchRow
            title="隐藏私密订阅源"
            desc="从汇总时间线中排除私密订阅源。订阅源本身仍可从侧栏单独打开。"
            checked={preferences.hidePrivate}
            onChange={(hidePrivate) => onPreferences({ hidePrivate })}
          />
          <SwitchRow
            title="按网站分组订阅源"
            desc="把未归入文件夹的订阅源按站点折叠，同一站点的多个订阅源收在该网站下。已归入文件夹的订阅源仍按文件夹显示。"
            checked={preferences.groupFeedsBySite}
            onChange={(groupFeedsBySite) => onPreferences({ groupFeedsBySite })}
          />
        </div>
      </section>

      <section className="section">
        <h3 className="section-title">默认打开状态</h3>
        <p className="section-desc">
          决定下次打开时列表停在何处。这些只是起点：打开后仍可在列表头切换视图与未读筛选。
        </p>
        <div className="card">
          <div className="row-between row-stack">
            <div className="row-main">
              <div className="row-title">默认视图</div>
              <div className="row-sub">打开时按哪个视图标签筛选。「全部」表示不筛选。</div>
            </div>
            <div className="choice-row">
              <Choice<number>
                value={preferences.defaultView}
                options={VIEW_CHOICES}
                onChange={(defaultView) => onPreferences({ defaultView })}
              />
            </div>
          </div>

          <SwitchRow
            title="默认只看未读"
            desc="打开时列表只显示未读文章。列表头的圆点按钮仍可临时切换。"
            checked={preferences.defaultUnreadOnly}
            onChange={(defaultUnreadOnly) => onPreferences({ defaultUnreadOnly })}
          />

          <div className="row-between row-stack">
            <div className="row-main">
              <div className="row-title">每页文章数</div>
              <div className="row-sub">
                每次加载的文章篇数。数值越大，翻页次数越少，首次加载越慢。
              </div>
            </div>
            <div className="choice-row">
              <Choice<number>
                value={preferences.pageSize}
                options={PAGE_SIZES.map((size) => ({ value: size, label: String(size) }))}
                onChange={(pageSize) => onPreferences({ pageSize })}
              />
            </div>
          </div>
        </div>
      </section>

      <section className="section">
        <h3 className="section-title">阅读与订阅</h3>
        <p className="section-desc">这两项作用于打开文章与添加订阅这两个动作。</p>
        <div className="card">
          <SwitchRow
            title="打开即标记为已读"
            desc="打开一篇文章即标记为已读。关闭后仅在显式操作时改变已读状态。"
            checked={preferences.markReadOnOpen}
            onChange={(markReadOnOpen) => onPreferences({ markReadOnOpen })}
          />

          <div className="row-between row-stack">
            <div className="row-main">
              <div className="row-title">新订阅的默认视图</div>
              <div className="row-sub">添加订阅时预先选中的标签。视图选错的订阅源在其他视图中不会出现。</div>
            </div>
            <div className="choice-row">
              <Choice<number>
                value={preferences.newFeedView}
                options={FEED_VIEW_CHOICES}
                onChange={(newFeedView) => onPreferences({ newFeedView })}
              />
            </div>
          </div>
        </div>
      </section>
    </>
  )
}

// ---------------------------------------------------------------- shortcuts

const SHORTCUTS: { keys: string; action: string }[] = [
  { keys: "J", action: "下一篇" },
  { keys: "K", action: "上一篇" },
  { keys: "S", action: "收藏 / 取消收藏" },
  { keys: "R", action: "标记为已读 / 未读" },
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
          <div className="row-sub">自托管的 RSS 阅读器，前端与后端位于同一仓库</div>
        </div>
      </div>
      <div className="row-between">
        <div className="row-main">
          <div className="row-title">数据存储</div>
          <div className="row-sub">全部数据保存在单个 SQLite 文件中，位于容器的 /data 卷</div>
        </div>
      </div>
      <div className="row-between">
        <div className="row-main">
          <div className="row-title">订阅抓取</div>
          <div className="row-sub">按订阅源定时抓取，内容未变化时跳过解析</div>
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
          <div className="row-sub">选择「自动」时跟随系统的深浅色切换</div>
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
          <div className="row-sub">衬线体接近纸质刊物，无衬线体接近系统界面</div>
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
          <div className="row-sub">仅影响阅读区，不影响列表</div>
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

/**
 * A segmented control over a small fixed set.
 *
 * The value type is widened to `string | number` because the general pane offers numeric choices
 * (a view tab, a page length) beside the appearance pane's string ones. `key` and `aria-pressed`
 * both stringify, so one implementation covers the two without a wrapper type per caller.
 */
function Choice<T extends string | number>({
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

/** A folder's identity: the label alone can exist under two view tabs. */
function folderKey(name: string, view: number): string {
  // A separator that cannot occur in a folder label, so "ab" + 1 never collides with "a" + "b1".
  return `${name}\u0001${view}`
}

/**
 * How many batch writes are in flight at once.
 *
 * Serial was correct but slow enough to look broken at 85 rows; unbounded parallel hits the SQLite
 * writer with 85 overlapping transactions, which turns the queue into lock contention. Four keeps
 * the bar moving without making the database the bottleneck.
 */
const BATCH_CONCURRENCY = 4

/**
 * The subscription pane: every subscription in one table, with its folder as a column.
 *
 * Folders used to be sections, which made the pane answer "what is in folder X" before "what am I
 * subscribed to": a reader with a dozen folders scrolled past the same folder caption and its two
 * controls to reach a feed they could already name. A folder is a property of one subscription, so
 * it is a column here, and the whole list is ordered by name. Folder-level operations stay on the
 * rail's category menu, where a folder is a navigation object rather than a field of a row.
 *
 * The table also carries the batch operations. Re-filing eighty subscriptions one row at a time is
 * the reason this pane exists, so a checkbox column and one bar replace the per-row menus that
 * Folo's own subscription list offers.
 */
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
  const menu = useContextMenu()
  const [renamingFeed, setRenamingFeed] = useState<string | null>(null)
  const [draftTitle, setDraftTitle] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [batch, setBatch] = useState<{ done: number; total: number } | null>(null)

  // Name order, not the server's created_at: the table is scanned by name, and the subscription
  // order only says when the reader happened to add the feed.
  const rows = useMemo(
    () => [...feeds].sort((a, b) => a.title.localeCompare(b.title, "zh-CN")),
    [feeds],
  )

  // Derived from the rows rather than stored directly: an unsubscribed or refetched feed drops out
  // of `feeds`, and a selection that still counted it would offer actions on nothing.
  const selectedIds = useMemo(
    () => rows.filter((feed) => selected.has(feed.id)).map((feed) => feed.id),
    [rows, selected],
  )
  const allSelected = rows.length > 0 && selectedIds.length === rows.length

  function toggleRow(id: string) {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function saveTitle(feed: Feed) {
    const title = draftTitle.trim()
    setRenamingFeed(null)
    if (!title || title === feed.title) return
    setBusy(feed.id)
    try {
      await updateSubscription({ feedId: feed.id, title })
      toast.notify("已重命名订阅源")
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
      toast.notify(category ? `已移到文件夹「${category}」` : "已移出文件夹")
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
      description: `确定取消订阅「${feed.title}」？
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
      toast.notify(added > 0 ? `已刷新，新增 ${added} 篇` : "已刷新，没有新文章")
      onChanged()
    } catch (err) {
      toast.fail(friendlyError(err))
    } finally {
      setBusy(null)
    }
  }

  /**
   * Runs one write per selected subscription and reports how many failed.
   *
   * A failed row does not stop the queue: half a re-filing is still better than none, and the count
   * in the toast is what tells the reader to look again. The selection is cleared by the caller once
   * the run finishes, because the rows it named may no longer exist.
   */
  async function runBatch(task: (feedId: string) => Promise<void>): Promise<number> {
    const queue = [...selectedIds]
    const total = queue.length
    let done = 0
    let failed = 0
    setBatch({ done, total })

    const workers = Array.from({ length: Math.min(BATCH_CONCURRENCY, total) }, async () => {
      for (;;) {
        const id = queue.shift()
        if (!id) return
        try {
          await task(id)
        } catch {
          failed += 1
        }
        done += 1
        setBatch({ done, total })
      }
    })
    await Promise.all(workers)

    setBatch(null)
    setSelected(new Set())
    onChanged()
    return failed
  }

  async function moveSelectedToView(view: number) {
    const label = VIEWS.find((item) => item.value === view)?.label ?? "所选视图"
    const count = selectedIds.length
    const failed = await runBatch(async (feedId) => {
      await updateSubscription({ feedId, view })
    })
    if (failed > 0) toast.fail(`${failed} 个订阅源未能移到「${label}」`)
    else toast.notify(`已将 ${count} 个订阅源移到「${label}」`)
  }

  async function moveSelectedToFolder(category: string) {
    const count = selectedIds.length
    const failed = await runBatch(async (feedId) => {
      await updateSubscription({ feedId, category })
    })
    // One sentence per outcome, not one sentence with a slot: "移到未归入文件夹" is not Chinese.
    if (failed > 0) {
      toast.fail(category ? `${failed} 个订阅源未能移到文件夹「${category}」` : `${failed} 个订阅源未能移出文件夹`)
      return
    }
    toast.notify(category ? `已将 ${count} 个订阅源移到文件夹「${category}」` : `已将 ${count} 个订阅源移出文件夹`)
  }

  async function removeSelected() {
    const count = selectedIds.length
    const confirmed = await dialog.confirm({
      title: "取消订阅",
      description: `确定取消订阅选中的 ${count} 个订阅源？
已下载的文章会保留，重新订阅后仍然可见。`,
      confirmLabel: `取消订阅（${count}）`,
      danger: true,
    })
    if (!confirmed) return
    const failed = await runBatch(async (feedId) => {
      await unsubscribe(feedId)
    })
    if (failed > 0) toast.fail(`${failed} 个订阅源未能取消订阅，请查看列表中的失败标记`)
    else toast.notify(`已取消订阅 ${count} 个订阅源`)
  }

  /** The view tabs, as a menu hung off the bar's button. */
  function openViewMenu(event: React.MouseEvent<HTMLButtonElement>) {
    const entries: MenuEntry[] = VIEWS.map((view) => ({
      kind: "item",
      id: `view-${view.value}`,
      label: view.label,
      onSelect: () => void moveSelectedToView(view.value),
    }))
    menu.open(event, entries, { anchor: event.currentTarget, compact: true })
  }

  /**
   * The folders, as a menu. Names are deduplicated because a folder is keyed by name *and* view,
   * and the batch write names a folder by its label alone — the server files the subscription under
   * the folder that label resolves to.
   */
  function openFolderMenu(event: React.MouseEvent<HTMLButtonElement>) {
    const names = Array.from(new Set(categories.map((category) => category.name))).sort((a, b) =>
      a.localeCompare(b, "zh-CN"),
    )
    const entries: MenuEntry[] = [
      { kind: "item", id: "folder-none", label: "移出文件夹", onSelect: () => void moveSelectedToFolder("") },
    ]
    if (names.length > 0) entries.push({ kind: "separator" })
    for (const name of names) {
      entries.push({
        kind: "item",
        id: `folder-${name}`,
        label: name,
        onSelect: () => void moveSelectedToFolder(name),
      })
    }
    menu.open(event, entries, { anchor: event.currentTarget, compact: true })
  }

  if (feeds.length === 0) {
    return (
      <div className="card">
        <div className="feed-row">
          <span className="hint">还没有订阅源。返回阅读界面，用右上角的加号添加。</span>
        </div>
      </div>
    )
  }

  return (
    <>
      <div className="card feed-table" role="table" aria-label="订阅源列表">
        <div className="feed-table-row feed-table-head" role="row">
          <span className="feed-cell-check" role="columnheader">
            <input
              type="checkbox"
              className="feed-check"
              aria-label="全选订阅源"
              checked={allSelected}
              // Indeterminate is a property, not an attribute: it cannot be written in JSX, and
              // without it a half-ticked table shows an empty box that claims nothing is selected.
              ref={(node) => {
                if (node) node.indeterminate = selectedIds.length > 0 && !allSelected
              }}
              onChange={(event) =>
                setSelected(
                  event.target.checked ? new Set(rows.map((feed) => feed.id)) : new Set<string>(),
                )
              }
            />
          </span>
          <span role="columnheader">订阅源</span>
          <span role="columnheader">文件夹</span>
          <span role="columnheader">视图</span>
          <span role="columnheader">可见性</span>
          <span role="columnheader" aria-label="操作" />
        </div>

        {rows.map((feed) => (
          <div
            key={feed.id}
            className="feed-table-row"
            role="row"
            data-busy={busy === feed.id || undefined}
            data-selected={selected.has(feed.id) || undefined}
          >
            <span className="feed-cell-check" role="cell">
              <input
                type="checkbox"
                className="feed-check"
                aria-label={`选择订阅源 ${feed.title}`}
                checked={selected.has(feed.id)}
                disabled={batch !== null}
                onChange={() => toggleRow(feed.id)}
              />
            </span>

            <span className="feed-cell-name" role="cell">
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
                  aria-label="订阅源名称"
                />
              ) : (
                <span className="feed-name-text">
                  <span className="row-title">{feed.title}</span>
                  <span className="row-sub">
                    {hostOf(feed.siteUrl || feed.url) || feed.url}
                    {/* Telling "no icon" apart from "not looked yet" is the point of the status:
                        only the first is settled. */}
                    {!feed.image && feed.iconStatus === "missing" ? " · 未找到图标" : ""}
                  </span>
                  {feed.error && (
                    <span className="error-text feed-error" title={feedErrorText(feed.error)}>
                      {feedErrorText(feed.error)}
                    </span>
                  )}
                </span>
              )}
            </span>

            <span role="cell">
              <select
                className="select select-cell"
                value={feed.category}
                disabled={busy === feed.id}
                onChange={(event) => void refile(feed, event.target.value)}
                aria-label="所属文件夹"
              >
                <option value="">未归入文件夹</option>
                {categories.map((category) => (
                  <option key={folderKey(category.name, category.view)} value={category.name}>
                    {category.name}
                  </option>
                ))}
              </select>
            </span>

            <span role="cell">
              <select
                className="select select-cell"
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
            </span>

            <span className="feed-cell-state" role="cell">
              <button
                className="icon-btn"
                data-on={feed.isPrivate ? "true" : "false"}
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
                title={feed.hideFromTimeline ? "恢复到时间线" : "从时间线隐藏"}
                aria-label={feed.hideFromTimeline ? "恢复到时间线" : "从时间线隐藏"}
                aria-pressed={feed.hideFromTimeline}
                disabled={busy === feed.id}
                onClick={() => void toggleHidden(feed)}
              >
                <IconEyeOff size={14} />
              </button>
            </span>

            <span className="feed-cell-actions" role="cell">
              <button
                className="icon-btn"
                title={feed.error ? "上次刷新失败，点击重试" : "立即刷新"}
                aria-label="立即刷新"
                disabled={busy === feed.id}
                onClick={() => void poll(feed)}
              >
                <IconRefresh size={14} />
              </button>
              <button
                className="icon-btn"
                title="重命名订阅源"
                aria-label="重命名订阅源"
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
            </span>
          </div>
        ))}
      </div>

      {/* Sticky rather than fixed: the pane scrolls inside the settings window, so the bar has to
          belong to that scroll box. It floats over the last rows while the list is long and sits
          just under the table when it is short. */}
      {selectedIds.length > 0 && (
        <div className="feed-batch" role="region" aria-label="批量操作">
          <span className="feed-batch-count">
            {batch ? `处理中 ${batch.done}/${batch.total}` : `已选中 ${selectedIds.length} 项`}
          </span>
          <button
            className="btn btn-quiet btn-sm"
            onClick={() => setSelected(new Set())}
            disabled={batch !== null}
          >
            清空选择
          </button>
          <button
            className="btn btn-quiet btn-sm"
            aria-haspopup="menu"
            disabled={batch !== null}
            onClick={openViewMenu}
          >
            移到视图
          </button>
          <button
            className="btn btn-quiet btn-sm"
            aria-haspopup="menu"
            disabled={batch !== null}
            onClick={openFolderMenu}
          >
            移到文件夹
          </button>
          <button
            className="btn btn-danger btn-sm"
            disabled={batch !== null}
            onClick={() => void removeSelected()}
          >
            取消订阅
          </button>
        </div>
      )}

      {menu.menu && <ContextMenu {...menu.menu} onClose={menu.close} />}
    </>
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
      toast.fail("请填写列表名称")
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
      description: `确定删除列表「${list.title}」？
其中的订阅源不受影响。`,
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
            <div className="row-sub">{list.feedIds.length} 个订阅源</div>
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
            <div className="row-sub">先命名列表，再选择要加入的订阅源</div>
          </div>
          <button className="btn btn-sm" onClick={startCreate}>
            新建列表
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
        setResult(`文件中读取到 ${outcome.found} 条订阅记录，没有可导入的订阅源`)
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
                  message: feedErrorText(result.errorMessage),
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
      const parts = [`已导入 ${added} 个订阅源`]
      if (already > 0) parts.push(`${already} 个已订阅`)
      if (kept.length > 0) parts.push(`${kept.length} 个暂时无法读取`)
      if (failed.length > 0) parts.push(`${failed.length} 个写入失败`)
      if (skipped > 0) parts.push(`${skipped} 条记录缺少地址，已跳过`)
      if (cancelRef.current) parts.push("（已取消）")
      setResult(parts.join("，"))
      setFailures(failed)
      setUnreadable(kept)
      if (failed.length > 0) setShowFailures(true)

      if (added > 0) toast.notify(`已导入 ${added} 个订阅源`)
      if (kept.length > 0) toast.notify(`${kept.length} 个订阅源暂时无法读取，已保留，可修改地址后重试`)
      if (failed.length > 0) toast.fail(`${failed.length} 个订阅源写入失败，详见下方清单`)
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
          message: feedErrorText(result.errorMessage),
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
          <div className="row-sub">文件夹会保留为 OPML 中的分组</div>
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
            {busy === "import" ? "正在读取文件…" : "选择文件"}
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
              {showFailures ? "收起失败清单" : `查看 ${failures.length} 个失败订阅源`}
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
            <div className="row-title">{unreadable.length} 个订阅源暂时无法读取</div>
            <div className="row-sub">
              已写入订阅列表。修改地址后可逐个重试；不修改也可以，系统会自动重试。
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
