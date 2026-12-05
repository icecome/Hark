import { memo } from "react"

import type { Entry } from "../api"
import { plainText, relativeTime } from "../lib/format"
import { FeedAvatar } from "./FeedAvatar"
import { ScrollArea } from "./ScrollArea"
import { IconCheck, IconCircle, IconDot, IconMenu, IconMore, IconRefresh, IconRss } from "./icons"

interface EntryListProps {
  title: string
  subtitle: string
  entries: Entry[]
  loading: boolean
  error: string
  hasMore: boolean
  unreadOnly: boolean
  openId: string | null
  onToggleUnreadOnly: () => void
  onRefresh: () => void
  /** Reloads the current page after a failure. Same work as onRefresh, different affordance. */
  onRetry: () => void
  onOpen: (entry: Entry) => void
  onMarkAllRead: () => void
  onLoadMore: () => void
  /** Opens the sidebar drawer. Only reachable below the two-column breakpoint. */
  onOpenRail: () => void
  /** The right-click menu for one row. */
  onEntryMenu: (event: React.MouseEvent, entry: Entry) => void
  /** The right-click menu for the empty space below the rows. */
  onAreaMenu: (event: React.MouseEvent) => void
}

/**
 * The middle column: a filtered, paginated list of articles.
 *
 * The header carries three actions and no segmented control. The unread filter is the first of
 * them, drawn as a filled dot when only unread is showing and a hollow ring when everything is:
 * a two-state icon says the same thing as a two-button control without spending a row on it.
 */
export const EntryList = memo(function EntryList({
  title,
  subtitle,
  entries,
  loading,
  error,
  hasMore,
  unreadOnly,
  openId,
  onToggleUnreadOnly,
  onRefresh,
  onRetry,
  onOpen,
  onMarkAllRead,
  onLoadMore,
  onOpenRail,
  onEntryMenu,
  onAreaMenu,
}: EntryListProps) {
  return (
    <>
      <div className="pane-head">
        <div className="pane-title-row">
          <button className="icon-btn rail-toggle" onClick={onOpenRail} aria-label="打开侧栏订阅列表">
            <IconMenu size={17} />
          </button>
          <h1 className="pane-title">{title}</h1>
          {subtitle && <span className="pane-sub">{subtitle}</span>}

          <button
            className="icon-btn"
            onClick={onRefresh}
            title="刷新所有订阅源，然后重新加载列表"
            aria-label="刷新所有订阅源，然后重新加载列表"
            disabled={loading}
          >
            <IconRefresh size={16} />
          </button>
          <button
            className="icon-btn"
            data-on={unreadOnly ? "true" : "false"}
            onClick={onToggleUnreadOnly}
            title={unreadOnly ? "当前只显示未读，点击显示全部文章" : "当前显示全部文章，点击只看未读"}
            aria-label={unreadOnly ? "当前只显示未读，点击显示全部文章" : "当前显示全部文章，点击只看未读"}
            aria-pressed={unreadOnly}
          >
            {/* Both arms are the same 16px box so the button does not resize when toggled, and
              * both are solid: a filled disc for "filtered to unread", a filled ring for "showing
              * everything". The ring is filled at weight 500 rather than 300 so it holds up next
              * to the two solid glyphs beside it in the toolbar. */}
            {unreadOnly ? <IconDot size={16} /> : <IconCircle size={16} outlined />}
          </button>
          <button
            className="icon-btn"
            onClick={onMarkAllRead}
            title="将当前列表全部标记为已读"
            aria-label="将当前列表全部标记为已读"
          >
            <IconCheck size={16} />
          </button>
        </div>
      </div>

      <ScrollArea className="entry-list" onContextMenu={onAreaMenu}>
        {error && (
          <div className="center-state" style={{ height: "auto", paddingTop: 48 }} role="alert">
            <span className="state-title">列表加载失败</span>
            <span className="state-body">{error}</span>
            <button className="btn btn-sm" onClick={onRetry} style={{ marginTop: 12 }}>
              重试
            </button>
          </div>
        )}

        {loading && entries.length === 0 && <ListSkeleton />}

        {!loading && !error && entries.length === 0 && (
          <div className="center-state" style={{ height: "auto", paddingTop: 64 }}>
            <span className="state-mark">
              <IconRss size={20} />
            </span>
            <span className="state-title">暂无文章</span>
            <span className="state-body">
              {unreadOnly ? "当前筛选条件下没有未读文章。" : "添加订阅源后，其文章会显示在这里。"}
            </span>
          </div>
        )}

        {entries.map((entry) => (
          <EntryRow
            key={entry.id}
            entry={entry}
            active={entry.id === openId}
            onOpen={onOpen}
            onContextMenu={onEntryMenu}
            onMore={onEntryMenu}
          />
        ))}

        {hasMore && (
          <div style={{ display: "flex", justifyContent: "center", padding: "12px 0 4px" }}>
            <button className="btn btn-sm" onClick={onLoadMore} disabled={loading}>
              {loading ? "加载中…" : "加载更多"}
            </button>
          </div>
        )}
      </ScrollArea>
    </>
  )
})

/**
 * One row.
 *
 * The layout is Folo's: a lead dot in the gutter, the site mark in a column of its own, then a
 * text column that starts at a fixed edge, with the article's own picture pinned to the right when
 * it has one.
 *
 * The mark is a sibling of the text rather than an inline part of the source line, which is what
 * keeps a three-line headline from wrapping back under the icon. That indentation is the whole
 * point of the column: without it, long titles look like they belong to the mark below them.
 */
const EntryRow = memo(function EntryRow({
  entry,
  active,
  onOpen,
  onContextMenu,
  onMore,
}: {
  entry: Entry
  active: boolean
  onOpen: (entry: Entry) => void
  onContextMenu: (event: React.MouseEvent, entry: Entry) => void
  onMore?: (event: React.MouseEvent, entry: Entry) => void
}) {
  const summary = plainText(entry.summary)

  // The mark is the publisher's, not always the subscription's. An aggregator carries articles
  // from a hundred sites; showing its own logo down every row would say nothing about any of them.
  // The server resolves one icon per publishing host and caches it, so this is a field lookup
  // rather than a request.
  //
  // The fallback order is: the article's own site icon, then the subscription's icon, then the
  // initial. The title follows whichever icon is actually shown, so the letter that appears when
  // both are missing belongs to the same site the row is about.
  const mark = entry.sourceImage || entry.feedImage
  const markTitle = entry.sourceImage ? entry.sourceHost : entry.feedTitle

  return (
    <div
      className="entry"
      data-read={entry.read ? "true" : "false"}
      data-active={active ? "true" : "false"}
      onContextMenu={(event) => onContextMenu(event, entry)}
    >
      {/* The thumbnail track is declared on the button rather than inferred from the children, so a
        * row without a picture keeps a three-column grid and the text never gives up 86px to an
        * empty column. */}
      <button
        className="entry-open"
        data-has-thumb={entry.image ? "true" : "false"}
        aria-current={active ? "true" : undefined}
        onClick={() => onOpen(entry)}
      >
        <span className="entry-dot" aria-hidden />

        <FeedAvatar
          src={mark}
          title={markTitle}
          className="entry-mark"
          textClassName="entry-mark-text"
        />

        <span className="entry-main">
          <span className="entry-meta">
            <span className="entry-feed">{entry.feedTitle}</span>
            <span className="entry-sep">·</span>
            <span>{relativeTime(entry.publishedAt)}</span>
          </span>
          <span className="entry-title">{entry.title}</span>
          {summary && <span className="entry-summary">{summary}</span>}
        </span>

        {/* Only articles that actually carry a picture get the box; an empty slot would read as a
         * broken image on every text-only row. The referrer policy matches the reader's: a CDN that
         * refuses a request with no Referer would blank every thumbnail too. */}
        {entry.image && (
          <img className="entry-thumb" src={entry.image} alt="" loading="lazy" referrerPolicy="origin" />
        )}
      </button>
      {onMore && (
        <button className="row-more" aria-label={`${entry.title} 的更多操作`} onClick={(event) => onMore(event, entry)}>
          <IconMore size={14} />
        </button>
      )}
    </div>
  )
})

/**
 * Placeholder rows while the first page loads.
 *
 * The shape is the real row's, not an approximation: the same `--hs-row-h` minimum, the same three
 * grid tracks (dot, mark, text) and the same 16px/auto/fill band rhythm inside the text column. The
 * previous version drew three bare lines at 46px per row, so a five-row skeleton was 262px tall and
 * the list grew to 560px the moment data arrived - the jump the skeleton exists to prevent.
 *
 * The bands carry the real text's line-heights so the shimmer sits where the glyphs will.
 */
function ListSkeleton() {
  return (
    <div style={{ padding: "0 6px" }}>
      {[0, 1, 2, 3, 4].map((index) => (
        <div key={index} className="entry" aria-hidden>
          <div className="entry-open entry-open-skeleton">
            <span className="skeleton skeleton-dot" />
            <span className="skeleton skeleton-mark" />
            <span className="entry-main">
              <span className="skeleton" style={{ width: "38%", height: 10 }} />
              <span className="skeleton" style={{ width: "92%", height: 15, marginTop: 2 }} />
              <span className="skeleton" style={{ width: "70%", height: 12, marginTop: 4 }} />
            </span>
          </div>
        </div>
      ))}
    </div>
  )
}
