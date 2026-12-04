import { memo, useCallback, useMemo, useState } from "react"

import type { Category, Feed, ReadingList } from "../api"
import { displayName, hostOf, initialOf } from "../lib/format"
import type { Selection } from "../lib/selection"
import { ALL_VIEWS, VIEWS } from "../lib/views"
import { FeedAvatar } from "./FeedAvatar"
import { ScrollArea } from "./ScrollArea"
import {
  IconChevronRight,
  IconEyeOff,
  IconImage,
  IconLayers,
  IconLock,
  IconMore,
  IconPlus,
  IconRss,
  IconSearch,
  IconSettings,
  IconSocial,
  IconStar,
  IconText,
  IconVideo,
  IconWarning,
  IconX,
} from "./icons"

interface RailProps {
  feeds: Feed[]
  categories: Category[]
  lists: ReadingList[]
  selection: Selection
  userName: string
  userEmail: string
  /** True while the list is filtered to unread; drives the "hide read feeds" preference. */
  unreadOnly: boolean
  /** When true and `unreadOnly` is on, a feed with nothing unread is dropped from the tree. */
  hideReadFeeds: boolean
  /** When true, subscriptions that share a site fold into one expandable row. */
  groupFeedsBySite: boolean
  /** The timeline's view filter, or -1 for every view. */
  view: number
  /** True until the first load settles; the empty state waits for it. */
  loading: boolean
  query: string
  onViewChange: (view: number) => void
  onQueryChange: (value: string) => void
  onSelect: (next: Selection) => void
  onAddFeed: () => void
  onOpenSettings: () => void
  onFeedMenu: (event: React.MouseEvent, feed: Feed) => void
  onCategoryMenu: (event: React.MouseEvent, name: string, view: number) => void
  onListMenu: (event: React.MouseEvent, list: ReadingList) => void
}

/** The identity of a folder row: its label and the view it was filed under. */
function categoryKey(name: string, view: number): string {
  return `${name}\u0000${view}`
}

/** The icon for each view, matching the labels in lib/views.
 *
 * These have to be recognisable at a glance: "social" is a conversation, not a dot. A circle is
 * ambiguous next to the unread dot in the list, which is exactly the confusion this set avoids.
 *
 * A view glyph carries no state and never changes shape. Selection is the accent plate and the
 * accent ink on the button (see `.view-btn[aria-pressed]`), so all four read as one filled set and
 * nothing doubles as both "outline" and "filled" depending on the row. */
const VIEW_ICONS: Record<number, React.ReactNode> = {
  0: <IconText size={24} />,
  1: <IconSocial size={24} />,
  2: <IconImage size={24} />,
  3: <IconVideo size={24} />,
}

/**
 * One row in the subscription tree.
 *
 * A site row exists because the same publisher often ships several feeds — a main feed, a tag feed,
 * a comments feed — and listing all of them flat makes the sidebar unreadable. Folding them behind
 * one host is what the "group by site" preference turns on, and with it on the site row is the top
 * level of the tree: the folders are not drawn at all.
 */
type TreeRow =
  | { kind: "feed"; feed: Feed }
  | { kind: "site"; host: string; feeds: Feed[] }

/** Folds feeds that share a host, keeping the order in which each host first appeared. */
function buildRows(feeds: Feed[]): TreeRow[] {
  const byHost = new Map<string, Feed[]>()
  const order: string[] = []
  for (const feed of feeds) {
    const host = hostOf(feed.siteUrl || feed.url) || feed.title
    const bucket = byHost.get(host)
    if (bucket) {
      bucket.push(feed)
    } else {
      byHost.set(host, [feed])
      order.push(host)
    }
  }

  return order.map((host) => {
    const group = byHost.get(host) ?? []
    // A host with one feed is not a group; folding it would add a click for no gain.
    return group.length > 1
      ? ({ kind: "site", host, feeds: group } as TreeRow)
      : ({ kind: "feed", feed: group[0] } as TreeRow)
  })
}

/**
 * The left column.
 *
 * The order follows Folo: search, then the view row, then the subscriptions, then the star. The
 * view row is a set of large icons rather than a text list because it is a filter on the whole
 * reading session, not a place to navigate to — the eye should find it before it reads it.
 */
export const Rail = memo(function Rail({
  feeds,
  categories,
  lists,
  selection,
  userName,
  userEmail,
  unreadOnly,
  hideReadFeeds,
  groupFeedsBySite,
  view,
  loading,
  query,
  onViewChange,
  onQueryChange,
  onSelect,
  onAddFeed,
  onOpenSettings,
  onFeedMenu,
  onCategoryMenu,
  onListMenu,
}: RailProps) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  const [collapsedSites, setCollapsedSites] = useState<Record<string, boolean>>({})

  // The preference only applies while the reader is looking at unread: hiding a feed that still
  // has articles would make the sidebar disagree with the list beside it.
  //
  // The view tab filters this tree the same way it filters the timeline. The buttons sit above the
  // subscriptions and read as navigation, so a tab that changed only the list beside them left the
  // tree showing every view at once - the reader could not tell which sources the tab contained.
  const visibleFeeds = useMemo(() => {
    const byView = view === ALL_VIEWS ? feeds : feeds.filter((feed) => feed.view === view)
    return unreadOnly && hideReadFeeds ? byView.filter((feed) => feed.unread > 0) : byView
  }, [feeds, unreadOnly, hideReadFeeds, view])

  const { grouped, loose } = useMemo(() => {
    const byCategory = new Map<string, Feed[]>()
    const orphans: Feed[] = []
    for (const feed of visibleFeeds) {
      if (!feed.category) {
        orphans.push(feed)
        continue
      }
      const key = categoryKey(feed.category, feed.view)
      const bucket = byCategory.get(key)
      if (bucket) bucket.push(feed)
      else byCategory.set(key, [feed])
    }
    return { grouped: byCategory, loose: orphans }
  }, [visibleFeeds])

  // A folder that holds nothing is still worth showing when the category list knows about it; the
  // union keeps both sources honest.
  //
  // Rows are keyed by name *and* view. A category is a label on a subscription, so two folders can
  // legitimately share a name under different view tabs; merging them by name put both sets of
  // feeds in one row and hid the view each was filed under.
  const folderRows = useMemo(() => {
    const rows = new Map<string, { key: string; name: string; view: number }>()
    for (const category of categories) {
      // The category list is server-side and spans every view; the tree is showing one tab.
      if (view !== ALL_VIEWS && category.view !== view) continue
      rows.set(categoryKey(category.name, category.view), {
        key: categoryKey(category.name, category.view),
        name: category.name,
        view: category.view,
      })
    }
    for (const feed of visibleFeeds) {
      if (!feed.category) continue
      const key = categoryKey(feed.category, feed.view)
      if (!rows.has(key)) rows.set(key, { key, name: feed.category, view: feed.view })
    }
    return Array.from(rows.values()).sort((a, b) => {
      const byName = a.name.localeCompare(b.name, "zh-CN")
      return byName !== 0 ? byName : a.view - b.view
    })
  }, [categories, visibleFeeds, view])

  const unreadByCategory = (key: string) =>
    (grouped.get(key) ?? []).reduce((sum, feed) => sum + feed.unread, 0)

  const toggleSite = useCallback(
    (host: string) => setCollapsedSites((current) => ({ ...current, [host]: current[host] !== true })),
    [],
  )

  // "Group by site" is a different top level, not a second level. Folo's version of this preference
  // drops the folders entirely: the first thing in the tree is the site, and the feeds sit under it.
  // Folding sites *inside* each folder produced "folder > site > feed" - a third level nobody asked
  // for, and the folder names it kept were the ones the preference was meant to replace.
  const siteRows = useMemo(
    () => (groupFeedsBySite ? buildRows(visibleFeeds) : null),
    [visibleFeeds, groupFeedsBySite],
  )

  return (
    <>
      <div className="rail-head">
        <div className="brand">
          <span className="brand-mark" aria-hidden>
            <IconRss size={15} />
          </span>
          <span className="brand-name">Hark</span>
        </div>
        <button className="icon-btn" onClick={onAddFeed} title="添加订阅" aria-label="添加订阅">
          <IconPlus size={17} />
        </button>
      </div>

      {/* Search sits above the view row: it filters everything below it, so it reads as the top of
       * the column rather than as one more control in the list header. */}
      <div className="rail-search">
        <span className="rail-search-icon">
          <IconSearch size={14} />
        </span>
        <input
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder="搜索文章"
          aria-label="搜索全部订阅的文章"
        />
        {query && (
          <button className="rail-search-clear" onClick={() => onQueryChange("")} aria-label="清除搜索">
            <IconX size={12} />
          </button>
        )}
      </div>

      {/* The view row is the session's scope switcher, and it is the only one: four glyphs sit flat
       * on the rail with no pill or tray behind them, so it reads as navigation rather than as a
       * toolbar. Selection is carried by the accent ink alone — no plate, no weight change.
       *
       * The captions stay in the DOM and are hidden by CSS at the desktop width. A 264px rail
       * cannot give five captions even spacing, and layers / text / chat / image / play are the
       * five most distinguishable shapes in the set.
       *
       * `role="group"` with `aria-pressed`, not `tablist`: these buttons narrow the tree below them
       * and the one list beside them rather than switch between panels, so there is no tabpanel to
       * point at and no tab keyboard model to honour. `aria-pressed` is the same idiom the unread
       * filter uses in the list header, which is the other multi-choice filter in the window. */}
      <div className="view-row" role="group" aria-label="视图筛选">
        <button
          className="view-btn"
          aria-pressed={view === ALL_VIEWS}
          title="全部视图"
          aria-label="全部视图"
          onClick={() => onViewChange(ALL_VIEWS)}
        >
          <IconLayers size={24} />
          <span className="view-btn-label">全部</span>
        </button>
        {VIEWS.map((item) => (
          <button
            key={item.value}
            className="view-btn"
            aria-pressed={view === item.value}
            title={item.label}
            aria-label={item.label}
            onClick={() => onViewChange(item.value)}
          >
            {VIEW_ICONS[item.value] ?? <IconText size={24} />}
            <span className="view-btn-label">{item.label}</span>
          </button>
        ))}
      </div>

      <ScrollArea className="rail-body">
        {/* The star takes the place the aggregate timeline used to occupy. It is the one saved view
         * that is not a subscription, so it belongs above the tree rather than under it. */}
        <div className="nav-group">
          <NavItem
            icon={<IconStar size={16} />}
            label="收藏"
            active={selection.kind === "starred"}
            onClick={() => onSelect({ kind: "starred" })}
          />
        </div>

        {lists.length > 0 && (
          <div className="nav-group">
            <div className="nav-label">列表</div>
            {lists.map((list) => (
              <NavItem
                key={list.id}
                icon={<IconLayers size={15} />}
                label={list.title}
                count={list.feedIds.reduce(
                  (sum, id) => sum + (feeds.find((feed) => feed.id === id)?.unread ?? 0),
                  0,
                )}
                active={selection.kind === "list" && selection.listId === list.id}
                onClick={() => onSelect({ kind: "list", listId: list.id })}
                onContextMenu={(event) => onListMenu(event, list)}
                onMore={(event) => onListMenu(event, list)}
              />
            ))}
          </div>
        )}

        {/* No section caption. It labelled a group that is already separated from the saved views
         * above it by 12px of empty space and is the last thing in the column - so it named the
         * obvious, cost a ~40px band, and could not be put on any existing axis: as a caption it
         * had to sit either on the icon axis (too far left, it looked like a row) or on the text
         * axis (too far right, it looked indented under the rows it introduces). Removing it is
         * smaller than reconciling it. The add button that lived on it moves to the group's first
         * row as a hover affordance, which is where every other add action in this app lives. */}
        <div className="nav-group nav-group-feeds">
          {/* Two shapes for the same tree, chosen by the preference rather than nested: with site
           * grouping on, the site is the top level and folders are not drawn at all; with it off,
           * folders are the top level and sites are not folded. */}
          {siteRows !== null ? (
            <FeedRows
              rows={siteRows}
              selection={selection}
              collapsedSites={collapsedSites}
              onToggleSite={toggleSite}
              onSelect={onSelect}
              onFeedMenu={onFeedMenu}
            />
          ) : (
            <>
              {folderRows.map((folder) => {
                const children = grouped.get(folder.key) ?? []
                const open = collapsed[folder.key] !== true
                const active =
                  selection.kind === "category" &&
                  selection.name === folder.name &&
                  selection.view === folder.view
                return (
                  <div key={folder.key}>
                    {/* Two controls, not one nested inside the other: the caret folds the folder and
                     * the label selects it, and a button cannot legally contain a button. */}
                    <div className="nav-row" aria-current={active ? "true" : undefined}>
                      <button
                        className="nav-caret-btn"
                        data-open={open ? "true" : "false"}
                        onClick={() =>
                          setCollapsed((current) => ({ ...current, [folder.key]: open }))
                        }
                        aria-label={open ? `折叠 ${folder.name}` : `展开 ${folder.name}`}
                      >
                        <IconChevronRight size={12} />
                      </button>
                      <button
                        className="nav-row-label"
                        onClick={() =>
                          onSelect({ kind: "category", name: folder.name, view: folder.view })
                        }
                        onContextMenu={(event) => onCategoryMenu(event, folder.name, folder.view)}
                        title={folder.name}
                      >
                        <span className="nav-text">{folder.name}</span>
                        {unreadByCategory(folder.key) > 0 && (
                          <span className="nav-count">{unreadByCategory(folder.key)}</span>
                        )}
                      </button>
                      <button
                        className="row-more"
                        aria-label={`${folder.name} 的更多操作`}
                        onClick={(event) => onCategoryMenu(event, folder.name, folder.view)}
                      >
                        <IconMore size={14} />
                      </button>
                    </div>
                    {open && (
                      <FeedRows
                        rows={children.map((feed) => ({ kind: "feed" as const, feed }))}
                        selection={selection}
                        collapsedSites={collapsedSites}
                        onToggleSite={toggleSite}
                        onSelect={onSelect}
                        onFeedMenu={onFeedMenu}
                        child
                      />
                    )}
                  </div>
                )
              })}

              <FeedRows
                rows={loose.map((feed) => ({ kind: "feed" as const, feed }))}
                selection={selection}
                collapsedSites={collapsedSites}
                onToggleSite={toggleSite}
                onSelect={onSelect}
                onFeedMenu={onFeedMenu}
              />
            </>
          )}

          {!loading && feeds.length === 0 && (
            <p className="hint" style={{ padding: "8px 8px 0" }}>
              还没有订阅源。用右上角的加号添加，或在设置里导入 OPML。
            </p>
          )}

          {/* An empty tree is a legitimate state - a view tab with nothing filed under it, or the
           * "hide read feeds" preference with every feed read - and a blank column with no
           * explanation reads as a failed load. */}
          {!loading && feeds.length > 0 && visibleFeeds.length === 0 && (
            <p className="hint" style={{ padding: "8px 8px 0" }}>
              {view === ALL_VIEWS ? "没有符合当前筛选的订阅源。" : "该视图下还没有订阅源。"}
            </p>
          )}
        </div>
      </ScrollArea>

      <div className="rail-foot">
        <button className="account" onClick={onOpenSettings}>
          <span className="avatar">{initialOf(displayName(userName, userEmail))}</span>
          <span className="account-name">{displayName(userName, userEmail)}</span>
          <IconSettings size={15} />
        </button>
      </div>
    </>
  )
})

/** Renders a list of tree rows: a plain feed, or a site that folds its feeds behind a caret. */
function FeedRows({
  rows,
  selection,
  collapsedSites,
  onToggleSite,
  onSelect,
  onFeedMenu,
  child,
}: {
  rows: TreeRow[]
  selection: Selection
  collapsedSites: Record<string, boolean>
  onToggleSite: (host: string) => void
  onSelect: (next: Selection) => void
  onFeedMenu: (event: React.MouseEvent, feed: Feed) => void
  child?: boolean
}) {
  return (
    <>
      {rows.map((row) => {
        if (row.kind === "feed") {
          return (
            <NavItem
              key={row.feed.id}
              className={child ? "is-child" : undefined}
              icon={<FeedMark feed={row.feed} />}
              label={row.feed.title}
              count={row.feed.unread}
              warn={Boolean(row.feed.error)}
              warnTitle={row.feed.error}
              isPrivate={row.feed.isPrivate}
              isHidden={row.feed.hideFromTimeline}
              active={selection.kind === "feed" && selection.feedId === row.feed.id}
              onClick={() => onSelect({ kind: "feed", feedId: row.feed.id })}
              onContextMenu={(event) => onFeedMenu(event, row.feed)}
              onMore={(event) => onFeedMenu(event, row.feed)}
            />
          )
        }

        const open = collapsedSites[row.host] !== true
        const unread = row.feeds.reduce((sum, feed) => sum + feed.unread, 0)
        return (
          <div key={`site:${row.host}`}>
            <div className={`nav-row${child ? " is-child" : ""}`}>
              <button
                className="nav-caret-btn"
                data-open={open ? "true" : "false"}
                onClick={() => onToggleSite(row.host)}
                aria-label={open ? `折叠 ${row.host}` : `展开 ${row.host}`}
              >
                <IconChevronRight size={12} />
              </button>
              <span className="nav-row-label" title={row.host}>
                <span className="nav-text">{row.host}</span>
                {unread > 0 && <span className="nav-count">{unread}</span>}
              </span>
            </div>
            {open &&
              row.feeds.map((feed) => (
                <NavItem
                  key={feed.id}
                  className="is-child"
                  icon={<FeedMark feed={feed} />}
                  label={feed.title}
                  count={feed.unread}
                  warn={Boolean(feed.error)}
                  isPrivate={feed.isPrivate}
                  isHidden={feed.hideFromTimeline}
                  active={selection.kind === "feed" && selection.feedId === feed.id}
                  onClick={() => onSelect({ kind: "feed", feedId: feed.id })}
                  onContextMenu={(event) => onFeedMenu(event, feed)}
                  onMore={(event) => onFeedMenu(event, feed)}
                />
              ))}
          </div>
        )
      })}
    </>
  )
}

/** A feed's own icon, with the title's initial as the fallback. */
function FeedMark({ feed }: { feed: Feed }) {
  return (
    <FeedAvatar
      src={feed.image}
      title={feed.title}
      className="feed-mark"
      textClassName="feed-mark-text"
    />
  )
}

function NavItem({
  icon,
  label,
  count,
  active,
  warn,
  warnTitle,
  isPrivate,
  isHidden,
  className,
  onClick,
  onContextMenu,
  onMore,
}: {
  icon: React.ReactNode
  label: string
  count?: number
  active: boolean
  warn?: boolean
  /** Why the last fetch failed. Shown on hover so the row explains itself. */
  warnTitle?: string
  isPrivate?: boolean
  isHidden?: boolean
  className?: string
  onClick: () => void
  onContextMenu?: (event: React.MouseEvent) => void
  /** 触屏/键盘用户打开同一套菜单的入口（规范 §8.1）。 */
  onMore?: (event: React.MouseEvent) => void
}) {
  return (
    <div className="nav-row">
      <button
        className={`nav-item${className ? ` ${className}` : ""}`}
        aria-current={active ? "true" : undefined}
        onClick={onClick}
        onContextMenu={onContextMenu}
        // The reason wins over the label: a row with a warning dot is the one the reader is
        // hovering to find out what is wrong, and "BlogFinder" does not answer that.
        title={warn && warnTitle ? `${label}
抓取失败：${warnTitle}` : label}
      >
        <span className="nav-icon">{icon}</span>
        <span className="nav-text">{label}</span>
        {/* The two flags that change what a feed does elsewhere are marked here, at the row, because
         * a menu that only says "取消私密" leaves the reader guessing which feeds are private. */}
        {isPrivate && (
          <span className="nav-flag" title="私密订阅">
            <IconLock size={11} />
          </span>
        )}
        {isHidden && (
          <span className="nav-flag" title="已从时间线隐藏">
            <IconEyeOff size={11} />
          </span>
        )}
        {warn && <span className="nav-warn" role="img" aria-label={warnTitle || "最近的抓取失败了"}><IconWarning size={14} /></span>}
        {typeof count === "number" && count > 0 && <span className="nav-count">{count}</span>}
      </button>
      {onMore && (
        <button className="row-more" aria-label={`${label} 的更多操作`} onClick={onMore}>
          <IconMore size={14} />
        </button>
      )}
    </div>
  )
}
