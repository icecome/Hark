import { memo, useCallback, useMemo, useState } from "react"

import { type Category, type Feed, feedErrorText, type ReadingList } from "../api"
import { displayName, hostOf, initialOf } from "../lib/format"
import type { Selection } from "../lib/selection"
import { type FeedSort, fieldLabel, sortDescription, sortFeeds, sortRows } from "../lib/sort"
import { ALL_VIEWS, VIEWS, viewLabel } from "../lib/views"
import { FeedAvatar } from "./FeedAvatar"
import { BrandMark } from "./BrandMark"
import { ScrollArea } from "./ScrollArea"
import { ViewIcon } from "./ViewIcons"
import {
  IconArrowLeft,
  IconChevronRight,
  IconEyeOff,
  IconLayers,
  IconLock,
  IconMore,
  IconPlus,
  IconSearch,
  IconSettings,
  IconStar,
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
  /** How the subscription tree is ordered. */
  sort: FeedSort
  /** Opens the ordering menu, anchored to the control that opened it. */
  onSortMenu: (event: React.MouseEvent) => void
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

/**
 * One row in the subscription tree.
 *
 * A site row exists because the same publisher often ships several feeds — a main feed, a tag feed,
 * a comments feed — and listing all of them flat makes the sidebar unreadable. Folding them behind
 * one host is what the "group by site" preference turns on, and it applies to the feeds that have no
 * folder: folders stay the top level of the tree, because they are structure the reader built.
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
  sort,
  onSortMenu,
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
  // Every folder opens folded. What the reader needs first is the shape of their library - which
  // folders exist and how much is left in each - and a folder that starts open buries the next
  // folder's row under its own sources, so the tree's top level cannot be scanned without
  // collapsing eight folders by hand. The record holds the exceptions: a folder the reader opened,
  // and a folder they folded back up that was opened once in this session. Absent means folded.
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [collapsedSites, setCollapsedSites] = useState<Record<string, boolean>>({})

  // The preference only applies while the reader is looking at unread: hiding a feed that still
  // has articles would make the sidebar disagree with the list beside it.
  //
  // A feed that failed is never hidden by it. It has no unread articles precisely because it could
  // not be read, so the filter would drop the one row the reader needs in order to repair it — the
  // row they just imported from a file and cannot find anywhere else.
  //
  // The view tab filters this tree the same way it filters the timeline. The buttons sit above the
  // subscriptions and read as navigation, so a tab that changed only the list beside them left the
  // tree showing every view at once - the reader could not tell which sources the tab contained.
  const visibleFeeds = useMemo(() => {
    const byView = view === ALL_VIEWS ? feeds : feeds.filter((feed) => feed.view === view)
    if (!unreadOnly || !hideReadFeeds) return byView
    return byView.filter((feed) => feed.unread > 0 || Boolean(feed.error))
  }, [feeds, unreadOnly, hideReadFeeds, view])

  // The count in the view header describes the whole tab, not the tree below it: the tree can be
  // narrowed further by "hide read feeds", and a header that changed with that filter would stop
  // answering "how much is left in this view".
  const viewUnread = useMemo(() => {
    const scoped = view === ALL_VIEWS ? feeds : feeds.filter((feed) => feed.view === view)
    return scoped.reduce((sum, feed) => sum + feed.unread, 0)
  }, [feeds, view])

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
    const folderUnread = (key: string) =>
      (grouped.get(key) ?? []).reduce((sum, feed) => sum + feed.unread, 0)

    // The header's ordering applies to folders as well as to feeds: sorting only the leaves would
    // leave the top level in name order and make the choice look broken.
    return sortRows(
      Array.from(rows.values()),
      sort,
      (row) => ({ unread: folderUnread(row.key), name: row.name }),
    )
  }, [categories, grouped, visibleFeeds, view, sort])

  // The field's name, and the direction as an arrow: two facts, one small control.
  const sortLabel = fieldLabel(sort.field)

  const unreadByCategory = (key: string) =>
    (grouped.get(key) ?? []).reduce((sum, feed) => sum + feed.unread, 0)

  const toggleSite = useCallback(
    (host: string) => setCollapsedSites((current) => ({ ...current, [host]: current[host] !== true })),
    [],
  )

  /**
   * The way back out to the whole view, from any empty pixel of the rail.
   *
   * Bound on the column, not on a block at the end of the tree. That block only has height while the
   * library is shorter than the column, so on a long library the only clickable empty space was the
   * one row under the last subscription - which reads as one more row rather than as the column's
   * background. The guard is the event's origin, not the container: every control that owns a click
   * carries `data-rail-hit`, so a press on a row, the view row, the search field or the account
   * button stays with that control and only the space between them reaches here.
   */
  const onRailClick = useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if ((event.target as Element).closest("[data-rail-hit]")) return
      // A drag that selected text and released over empty space is not a click on the background.
      if (window.getSelection()?.toString()) return
      onSelect({ kind: "all" })
    },
    [onSelect],
  )

  // "Group by site" folds the subscriptions that are *not* in a folder. It is not a replacement for
  // folders: a reader who organised part of their tree wants that structure kept, and the sources
  // they never filed are the ones with nothing to group by. So the top level stays the folder list,
  // and only the loose feeds below it fold into site rows.
  //
  // Folding sites *inside* each folder as well would produce "folder > site > feed" — a third level
  // nobody asked for, on the rows the reader had already organised by hand.
  const looseRows = useMemo(() => {
    if (!groupFeedsBySite) return null
    return sortRows(buildRows(loose), sort, (row) =>
      row.kind === "feed"
        ? { unread: row.feed.unread, name: row.feed.title }
        : { unread: row.feeds.reduce((sum, feed) => sum + feed.unread, 0), name: row.host },
    )
  }, [loose, groupFeedsBySite, sort])

  return (
    <div className="rail-shell" onClick={onRailClick}>
      <div className="rail-head">
        <div className="brand">
          <span className="brand-mark" aria-hidden>
            <BrandMark size={20} />
          </span>
          <span className="brand-name">Hark</span>
        </div>
        <button className="icon-btn" data-rail-hit onClick={onAddFeed} title="添加订阅" aria-label="添加订阅">
          <IconPlus size={20} />
        </button>
      </div>

      {/* Search sits above the view row: it filters everything below it, so it reads as the top of
       * the column rather than as one more control in the list header. */}
      <div className="rail-search">
        <span className="rail-search-icon">
          <IconSearch size={14} />
        </span>
        <input
          data-rail-hit
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder="搜索文章"
          aria-label="搜索全部订阅的文章"
        />
        {query && (
          <button className="rail-search-clear" data-rail-hit onClick={() => onQueryChange("")} aria-label="清除搜索">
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
          data-rail-hit
          aria-pressed={view === ALL_VIEWS}
          title="全部视图"
          aria-label="全部视图"
          onClick={() => onViewChange(ALL_VIEWS)}
        >
          <IconLayers size={20} filled={view === ALL_VIEWS} />
          <span className="view-btn-label">全部</span>
        </button>
        {VIEWS.map((item) => (
          <button
            key={item.value}
            className="view-btn"
            data-rail-hit
            aria-pressed={view === item.value}
            title={item.label}
            aria-label={item.label}
            onClick={() => onViewChange(item.value)}
          >
            <ViewIcon value={item.value} size={20} filled={view === item.value} />
            <span className="view-btn-label">{item.label}</span>
          </button>
        ))}
      </div>

      <ScrollArea className="rail-body">
        {/* The star takes the place the aggregate timeline used to occupy. It is the one saved view
         * that is not a subscription, so it belongs above the tree rather than under it. */}
        <div className="nav-group">
          <NavItem
            icon={<IconStar size={16} filled={selection.kind === "starred"} />}
            label="收藏"
            active={selection.kind === "starred"}
            onClick={() => onSelect({ kind: "starred" })}
          />
        </div>

        {/* The view header names what the tree below it contains and how much is left in it. It
         * sits under the star because the star is a saved view and this row describes the scope
         * every row under it is drawn from; the ordering control lives here because it applies to
         * this tree and nowhere else.
         *
         * The title starts on the icon axis, not the text axis: it is the heading of the rows below
         * it, and a heading indented past their icons reads as one of them. */}
        <div className="nav-group">
          <div className="view-head">
            <span className="view-head-title" title={viewLabel(view)}>
              {viewLabel(view)}
            </span>
            <button
              className="view-sort"
              data-rail-hit
              onClick={onSortMenu}
              aria-haspopup="menu"
              aria-label={`排序方式：${sortDescription(sort)}。打开后可选择排序字段与方向`}
              title={`排序方式：${sortDescription(sort)}`}
            >
              <span>{sortLabel}</span>
              <IconArrowLeft size={12} className="view-sort-dir" data-desc={sort.desc ? "true" : "false"} />
            </button>
            {/* The count comes last so it lands on the same right edge as the row counts below:
             * one column of numbers is the whole reason the rail can be scanned. */}
            {viewUnread > 0 && (
              <span className="view-head-count" aria-label={`${viewUnread} 篇未读`}>
                {viewUnread}
              </span>
            )}
          </div>
        </div>

        {lists.length > 0 && (
          <div className="nav-group">
            <div className="nav-label">列表</div>
            {lists.map((list) => (
              <NavItem
                key={list.id}
                icon={
                  <IconLayers
                    size={16}
                    filled={selection.kind === "list" && selection.listId === list.id}
                  />
                }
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
          {/* Folders are always the top level, whether or not site grouping is on. A folder is a
           * structure the reader built by hand; the preference is about the sources they never
           * filed, which otherwise sit in one flat list of unrelated hosts. So the tree keeps its
           * folders and only the loose feeds below them fold into site rows.
           *
           * Every folder opens folded: the top level is the library's shape, and one open folder
           * would push the next folder's row down past its own sources. */}
          {folderRows.map((folder) => {
            const children = grouped.get(folder.key) ?? []
            const open = expanded[folder.key] === true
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
                    data-rail-hit
                    data-open={open ? "true" : "false"}
                    aria-expanded={open}
                    onClick={() => setExpanded((current) => ({ ...current, [folder.key]: !open }))}
                    aria-label={open ? `折叠 ${folder.name}` : `展开 ${folder.name}`}
                  >
                    <IconChevronRight size={12} />
                  </button>
                  <button
                    className="nav-row-label"
                    data-rail-hit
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
                    data-rail-hit
                    aria-label={`${folder.name} 的更多操作`}
                    onClick={(event) => onCategoryMenu(event, folder.name, folder.view)}
                  >
                    <IconMore size={14} />
                  </button>
                </div>
                {open && (
                  <FeedRows
                    rows={sortFeeds(children, sort).map((feed) => ({
                      kind: "feed" as const,
                      feed,
                    }))}
                    selection={selection}
                    view={view}
                    collapsedSites={collapsedSites}
                    onToggleSite={toggleSite}
                    onSelect={onSelect}
                    onFeedMenu={onFeedMenu}
                    sort={sort}
                    child
                  />
                )}
              </div>
            )
          })}

          {/* The unfiled half of the tree. With the preference on, sources that share a site fold
           * behind one host row; with it off they stay flat. */}
          {looseRows !== null ? (
            <FeedRows
              rows={looseRows}
              selection={selection}
              view={view}
              collapsedSites={collapsedSites}
              onToggleSite={toggleSite}
              onSelect={onSelect}
              onFeedMenu={onFeedMenu}
              sort={sort}
            />
          ) : (
            <FeedRows
              rows={sortFeeds(loose, sort).map((feed) => ({ kind: "feed" as const, feed }))}
              selection={selection}
              view={view}
              collapsedSites={collapsedSites}
              onToggleSite={toggleSite}
              onSelect={onSelect}
              onFeedMenu={onFeedMenu}
              sort={sort}
            />
          )}

          {/* An empty library offers the one action that fills it, rather than a sentence telling
           * the reader where a button is. The button here is the same handler the header's plus
           * calls; what changes is that the reader does not have to look for it. */}
          {!loading && feeds.length === 0 && (
            <div className="rail-empty">
              <p className="rail-empty-title">还没有订阅源</p>
              <button className="btn btn-sm" data-rail-hit onClick={onAddFeed}>
                添加订阅
              </button>
            </div>
          )}

          {/* An empty tree is a legitimate state - a view tab with nothing filed under it, or the
           * "hide read feeds" preference with every feed read - and a blank column with no
           * explanation reads as a failed load. It states which of the two it is and offers the way
           * back to the whole timeline, which is the same target the blank space below serves. */}
          {!loading && feeds.length > 0 && visibleFeeds.length === 0 && (
            <div className="rail-empty">
              <p className="rail-empty-title">
                {view === ALL_VIEWS ? "没有符合筛选条件的订阅源" : "该视图下还没有订阅源"}
              </p>
              <button className="btn btn-sm" data-rail-hit onClick={() => onSelect({ kind: "all" })}>
                查看全部视图
              </button>
            </div>
          )}

          {/* The blank space under the tree is the way back out to the whole view.
           *
           * Every row in the tree narrows the list to itself: a folder shows its sources, a source
           * shows its articles. This block is what the reader aims at to undo that narrowing
           * without hunting for the view row at the top of the column. It fills whatever height is
           * left in the rail (`flex: 1`), so "the empty part of the sidebar" is a real target
           * rather than a few pixels that may or may not be under the last row.
           *
           * A button, not a click handler on the container: the target has to be tabbable and
           * named, and a handler on the container cannot tell a gap from a row without inspecting
           * every event's origin - which is how pressing a feed's own avatar once jumped to the
           * whole view instead of opening the feed.
           *
           * It paints nothing and its accessible name is the only thing it states. The view row
           * above already shows the same action with a visible control, so this is a convenience
           * on space that was already there, not a second button competing for the eye. */}
          <button
            className="rail-blank"
            onClick={() => onSelect({ kind: "all" })}
            // Out of the tab order on purpose. Every keyboard user already has the same action in
            // the view row above, with a visible control and a name; a second, invisible stop that
            // does the same thing only costs them two more Tab presses.
            tabIndex={-1}
            aria-label={`查看${viewLabel(view)}的全部时间线`}
            title={`查看${viewLabel(view)}的全部时间线`}
          />
        </div>
      </ScrollArea>

      <div className="rail-foot">
        <button className="account" data-rail-hit onClick={onOpenSettings}>
          <span className="avatar">{initialOf(displayName(userName, userEmail))}</span>
          <span className="account-name">{displayName(userName, userEmail)}</span>
          <IconSettings size={16} />
        </button>
      </div>
    </div>
  )
})

/** Renders a list of tree rows: a plain feed, or a site that folds its feeds behind a caret. */
function FeedRows({
  rows,
  selection,
  view,
  collapsedSites,
  onToggleSite,
  onSelect,
  onFeedMenu,
  sort,
  child,
}: {
  rows: TreeRow[]
  selection: Selection
  /** The active view tab, so a selected site row matches only the tab it was filed under. */
  view: number
  collapsedSites: Record<string, boolean>
  onToggleSite: (host: string) => void
  onSelect: (next: Selection) => void
  onFeedMenu: (event: React.MouseEvent, feed: Feed) => void
  sort: FeedSort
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
              warnTitle={row.feed.error ? feedErrorText(row.feed.error) : undefined}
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
        // The group is selectable, the way a folder row is. Its label used to be a bare span, so a
        // click on it fell through to the rail background and showed every article in the view:
        // the one row stating "these sources belong together" was the one row that could not be
        // opened. The caret still folds and the label still selects, the same split a folder uses.
        const siteActive =
          selection.kind === "site" &&
          selection.host === row.host &&
          (view === ALL_VIEWS || selection.view === view)
        return (
          <div key={`site:${row.host}`}>
            <div
              className={`nav-row${child ? " is-child" : ""}`}
              aria-current={siteActive ? "true" : undefined}
            >
              <button
                className="nav-caret-btn"
                data-rail-hit
                data-open={open ? "true" : "false"}
                onClick={() => onToggleSite(row.host)}
                aria-label={open ? `折叠 ${row.host}` : `展开 ${row.host}`}
              >
                <IconChevronRight size={12} />
              </button>
              <button
                className="nav-row-label"
                data-rail-hit
                title={row.host}
                onClick={() => onSelect({ kind: "site", host: row.host, view })}
              >
                <span className="nav-text">{row.host}</span>
                {unread > 0 && <span className="nav-count">{unread}</span>}
              </button>
            </div>
            {open &&
              sortFeeds(row.feeds, sort).map((feed) => (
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
        data-rail-hit
        aria-current={active ? "true" : undefined}
        onClick={onClick}
        onContextMenu={onContextMenu}
        // The reason wins over the label: a row with a warning dot is the one the reader is
        // hovering to find out what is wrong, and "BlogFinder" does not answer that.
        title={warn && warnTitle ? `${label}
最近一次刷新失败：${warnTitle}` : label}
      >
        <span className="nav-icon">{icon}</span>
        <span className="nav-text">{label}</span>
        {/* The two flags that change what a feed does elsewhere are marked here, at the row, because
         * a menu that only says "取消私密" leaves the reader guessing which feeds are private. */}
        {isPrivate && (
          <span className="nav-flag" title="私密订阅源">
            <IconLock size={11} />
          </span>
        )}
        {isHidden && (
          <span className="nav-flag" title="已从时间线隐藏">
            <IconEyeOff size={11} />
          </span>
        )}
        {warn && <span className="nav-warn" role="img" aria-label={warnTitle || "最近一次刷新失败"}><IconWarning size={14} /></span>}
        {typeof count === "number" && count > 0 && <span className="nav-count">{count}</span>}
      </button>
      {onMore && (
        <button className="row-more" data-rail-hit aria-label={`${label} 的更多操作`} onClick={onMore}>
          <IconMore size={14} />
        </button>
      )}
    </div>
  )
}
