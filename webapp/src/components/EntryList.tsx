import { memo, useRef } from "react"

import type { Entry } from "../api"
import { plainText, relativeTime, stripSourceMarks } from "../lib/format"
import type { EntryLayout } from "../lib/views"
import { useLoadMoreOnReach } from "../hooks/useLoadMoreOnReach"
import { FeedAvatar } from "./FeedAvatar"
import { EntryImage } from "./EntryImage"
import { ScrollArea } from "./ScrollArea"
import {
  IconCheck,
  IconDot,
  IconImage,
  IconMenu,
  IconMore,
  IconPlay,
  IconRefresh,
  IconRss,
  IconVideo,
} from "./icons"

interface EntryListProps {
  title: string
  subtitle: string
  entries: Entry[]
  loading: boolean
  error: string
  hasMore: boolean
  unreadOnly: boolean
  /** Whether this list presents read state: the unread filter, the mark-all action, and the
   * per-row unread dot. The starred list always shows every saved article and carries no
   * read-state affordances. */
  showReadState?: boolean
  openId: string | null
  /** How this view draws the articles. */
  layout: EntryLayout
  /**
   * Identifies what the list is showing. A new value scrolls it back to the top.
   *
   * The scroll box outlives the subject it is showing: switching from the social timeline to the
   * picture wall keeps the same element, so its offset carried over and the new view opened halfway
   * down a page the reader had never seen. The offset belongs to the previous view's rows.
   */
  resetKey: string
  onToggleUnreadOnly: () => void
  onRefresh: () => void
  /** Reloads the current page after a failure. Same work as onRefresh, different affordance. */
  onRetry: () => void
  onOpen: (entry: Entry) => void
  /** Opens the full-size view at one entry; `picture` picks which of its pictures. */
  onOpenPicture: (entry: Entry, picture: number) => void
  /** Opens the video player at one entry. */
  onPlayVideo: (entry: Entry) => void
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
 * them, drawn as one filled dot that takes the accent plate while the filter is on: a two-state
 * control that says the same thing as a two-button one without spending a row on it, and whose
 * state is the container's job rather than a second glyph.
 *
 * The body is chosen by `layout`. Four views, one data flow: the header, the four states (error,
 * skeleton, empty, loading more) and the pagination are shared, so switching views cannot change
 * what "refresh" or "mark all read" means. Only the shape of one article changes.
 */
export const EntryList = memo(function EntryList({
  title,
  subtitle,
  entries,
  loading,
  error,
  hasMore,
  unreadOnly,
  showReadState = true,
  openId,
  layout,
  resetKey,
  onToggleUnreadOnly,
  onRefresh,
  onRetry,
  onOpen,
  onOpenPicture,
  onPlayVideo,
  onMarkAllRead,
  onLoadMore,
  onOpenRail,
  onEntryMenu,
  onAreaMenu,
}: EntryListProps) {
  // The scroll box, handed to the pagination sentinel as its observer root. A viewport-rooted
  // observer would fire for a sentinel that is merely inside the window.
  const scrollRef = useRef<HTMLDivElement | null>(null)

  return (
    <>
      <div className="pane-head">
        <div className="pane-title-row">
          <button className="icon-btn rail-toggle" onClick={onOpenRail} aria-label="打开侧栏订阅列表">
            <IconMenu size={16} />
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
          {showReadState && (
            <>
              <button
                className="icon-btn"
                onClick={onToggleUnreadOnly}
                title={unreadOnly ? "当前只显示未读，点击显示全部文章" : "当前显示全部文章，点击只看未读"}
                aria-label={unreadOnly ? "当前只显示未读，点击显示全部文章" : "当前显示全部文章，点击只看未读"}
                aria-pressed={unreadOnly}
              >
                {/* One glyph in both states. The accent plate the button takes while the filter is on
                  * is what says "on", so the glyph never changes shape and the button never resizes. */}
                <IconDot size={16} />
              </button>
              <button
                className="icon-btn"
                onClick={onMarkAllRead}
                title="将当前列表全部标记为已读"
                aria-label="将当前列表全部标记为已读"
              >
                <IconCheck size={16} />
              </button>
            </>
          )}
        </div>
      </div>

      <ScrollArea
        className={`entry-list layout-${layout}${showReadState ? "" : " no-read-state"}`}
        viewRef={scrollRef}
        resetKey={resetKey}
        onContextMenu={onAreaMenu}
      >
        {error && (
          <div className="center-state center-state-top" role="alert">
            <span className="state-title">列表加载失败</span>
            <span className="state-body">{error}</span>
            <button className="btn btn-sm" onClick={onRetry} style={{ marginTop: "var(--hs-space-2)" }}>
              重试
            </button>
          </div>
        )}

        {loading && entries.length === 0 && <ListSkeleton layout={layout} showReadState={showReadState} />}

        {!loading && !error && entries.length === 0 && (
          <div className="center-state center-state-top center-state-top-lg">
            <span className="state-mark">
              {layout === "wall" ? (
                <IconImage size={20} />
              ) : layout === "video" ? (
                <IconVideo size={20} />
              ) : (
                <IconRss size={20} />
              )}
            </span>
            <span className="state-title">{emptyTitle(layout)}</span>
            <span className="state-body">
              {unreadOnly ? "当前筛选条件下没有未读文章。" : emptyBody(layout)}
            </span>
          </div>
        )}

        <ListBody
          layout={layout}
          entries={entries}
          openId={openId}
          hasMore={hasMore}
          loading={loading}
          scrollRoot={scrollRef}
          onOpen={onOpen}
          onOpenPicture={onOpenPicture}
          onPlayVideo={onPlayVideo}
          onLoadMore={onLoadMore}
          onEntryMenu={onEntryMenu}
          showReadState={showReadState}
        />
      </ScrollArea>
    </>
  )
})

function emptyTitle(layout: EntryLayout): string {
  if (layout === "wall") return "暂无图片"
  if (layout === "video") return "暂无视频"
  if (layout === "social") return "暂无动态"
  return "暂无文章"
}

function emptyBody(layout: EntryLayout): string {
  if (layout === "wall") return "这个视图里的订阅源还没有带图片的文章。"
  if (layout === "video") return "这个视图里的订阅源还没有视频文章。"
  if (layout === "social") return "这个视图里的订阅源还没有动态。"
  return "添加订阅源后，其文章会显示在这里。"
}

/** The four bodies, and the shared pagination tail. */
function ListBody({
  layout,
  entries,
  openId,
  hasMore,
  loading,
  scrollRoot,
  onOpen,
  onOpenPicture,
  onPlayVideo,
  onLoadMore,
  onEntryMenu,
  showReadState,
}: {
  layout: EntryLayout
  entries: Entry[]
  openId: string | null
  hasMore: boolean
  loading: boolean
  scrollRoot: React.RefObject<HTMLDivElement | null>
  onOpen: (entry: Entry) => void
  /** Opens the full-size view at one entry; `picture` picks which of its pictures. */
  onOpenPicture: (entry: Entry, picture: number) => void
  onPlayVideo: (entry: Entry) => void
  onLoadMore: () => void
  onEntryMenu: (event: React.MouseEvent, entry: Entry) => void
  showReadState: boolean
}) {
  if (layout === "social") {
    return (
      <SocialBody {...{ entries, openId, hasMore, loading, scrollRoot, showReadState, onOpen, onOpenPicture, onPlayVideo, onLoadMore, onEntryMenu }} />
    )
  }
  if (layout === "wall") {
    return (
      <WallBody
        {...{
          entries,
          openId,
          hasMore,
          loading,
          scrollRoot,
          showReadState,
          // A wall tile is one picture, so the index the wall would pass is always its own.
          onOpenPicture: (entry: Entry) => onOpenPicture(entry, 0),
          onLoadMore,
          onEntryMenu,
        }}
      />
    )
  }
  if (layout === "video") {
    return (
      <VideoBody {...{ entries, openId, hasMore, loading, scrollRoot, showReadState, onPlayVideo, onLoadMore, onEntryMenu }} />
    )
  }

  return (
    <>
      {entries.map((entry) => (
        <EntryRow
          key={entry.id}
          entry={entry}
          active={entry.id === openId}
          showReadState={showReadState}
          onOpen={onOpen}
          onContextMenu={onEntryMenu}
          onMore={onEntryMenu}
        />
      ))}
      <ListTail hasMore={hasMore} loading={loading} scrollRoot={scrollRoot} onLoadMore={onLoadMore} />
    </>
  )
}

/**
 * The end of every body.
 *
 * Two affordances for one action: the sentinel loads the next page when the reader scrolls near the
 * end, and the button stays for keyboards, for readers who turned on reduced motion, and as the
 * visible statement that there is more. A list that only auto-loads has no way to say "this is not
 * the end" other than by scrolling.
 */
function ListTail({
  hasMore,
  loading,
  scrollRoot,
  onLoadMore,
}: {
  hasMore: boolean
  loading: boolean
  scrollRoot: React.RefObject<HTMLDivElement | null>
  onLoadMore: () => void
}) {
  const sentinel = useLoadMoreOnReach(scrollRoot, onLoadMore, hasMore && !loading)

  if (!hasMore) return null

  return (
    <div className="list-tail">
      <div ref={sentinel} className="list-sentinel" aria-hidden />
      <button className="btn btn-sm" onClick={onLoadMore} disabled={loading}>
        {loading ? "加载中…" : "加载更多"}
      </button>
    </div>
  )
}

/**
 * The social timeline: one post per row, in a single reading-width column.
 *
 * The shape is the one every social client converged on, and it is a column rather than a grid for
 * a reason: a post is text with pictures in it, not a picture with a caption. Packing posts into
 * masonry columns makes the reader compare card heights instead of reading the posts, and a Weibo
 * post is up to nine pictures that only make sense together.
 *
 * A row is the post: author line, body text, then the pictures as one block — one picture at its
 * own ratio, two or four in a 2-up, everything else 3-up. Clicking a picture opens it at full size;
 * clicking the text opens the article.
 *
 * The rows carry no card: a hairline under each one separates them, which is what makes thirty
 * posts read as one thing to scroll rather than thirty objects to compare.
 */
function SocialBody({
  entries,
  openId,
  hasMore,
  loading,
  scrollRoot,
  showReadState,
  onOpen,
  onOpenPicture,
  onPlayVideo,
  onLoadMore,
  onEntryMenu,
}: {
  entries: Entry[]
  openId: string | null
  hasMore: boolean
  loading: boolean
  scrollRoot: React.RefObject<HTMLDivElement | null>
  showReadState: boolean
  onOpen: (entry: Entry) => void
  onOpenPicture: (entry: Entry, picture: number) => void
  onPlayVideo: (entry: Entry) => void
  onLoadMore: () => void
  onEntryMenu: (event: React.MouseEvent, entry: Entry) => void
}) {
  return (
    <>
      <div className="social">
        {entries.map((entry) => (
          <SocialPost
            key={entry.id}
            entry={entry}
            active={entry.id === openId}
            showReadState={showReadState}
            onOpen={onOpen}
            onOpenPicture={onOpenPicture}
            onPlayVideo={onPlayVideo}
            onEntryMenu={onEntryMenu}
          />
        ))}
      </div>
      <ListTail hasMore={hasMore} loading={loading} scrollRoot={scrollRoot} onLoadMore={onLoadMore} />
    </>
  )
}

/** The most pictures one post shows. Weibo allows nine, and a tenth is a picture nobody sees. */
const SOCIAL_MAX_PICTURES = 9

function SocialPost({
  entry,
  active,
  showReadState,
  onOpen,
  onOpenPicture,
  onPlayVideo,
  onEntryMenu,
}: {
  entry: Entry
  active: boolean
  showReadState: boolean
  onOpen: (entry: Entry) => void
  onOpenPicture: (entry: Entry, picture: number) => void
  onPlayVideo: (entry: Entry) => void
  onEntryMenu: (event: React.MouseEvent, entry: Entry) => void
}) {
  // The summary is the post's own text with the markup stripped. The title is the same text plus
  // the source's own markers — one "[图片]" per attached picture, and a note about its web player
  // on every video post — so the summary is the one to read and the marks are dropped from both.
  const text = stripSourceMarks(plainText(entry.summary) || plainText(entry.title) || entry.title)
  const pictures = (entry.images ?? []).slice(0, SOCIAL_MAX_PICTURES)
  const mark = entry.sourceImage || entry.feedImage
  const markTitle = entry.sourceImage ? entry.sourceHost : entry.feedTitle

  return (
    <article
      className="social-post"
      data-read={showReadState ? (entry.read ? "true" : "false") : undefined}
      data-active={active ? "true" : "false"}
      onContextMenu={(event) => onEntryMenu(event, entry)}
    >
      <div className="social-head">
        <FeedAvatar
          src={mark}
          title={markTitle}
          className="social-avatar"
          textClassName="social-avatar-text"
        />
        <span className="social-author">{entry.author || entry.feedTitle}</span>
        {showReadState && !entry.read && <span className="social-dot" aria-hidden />}
        <span className="social-time">{relativeTime(entry.publishedAt)}</span>
        <button
          className="social-more"
          aria-label={`${entry.title} 的更多操作`}
          onClick={(event) => onEntryMenu(event, entry)}
        >
          <IconMore size={14} />
        </button>
      </div>

      {/* The text is the click target for the article, not the whole card: the pictures below are
        * buttons of their own, and a card-sized button would swallow them. */}
      {text && (
        <button className="social-text" onClick={() => onOpen(entry)} aria-current={active ? "true" : undefined}>
          {text}
        </button>
      )}

      {pictures.length > 0 && (
        <div className="social-media" data-count={pictures.length}>
          {pictures.map((src, index) => (
            <button
              key={src}
              className="social-shot"
              onClick={() => onOpenPicture(entry, index)}
              aria-label={`查看大图：${entry.title}`}
            >
              <EntryImage src={src} className="social-shot-image" fallback={<span className="social-shot-empty" />} />
            </button>
          ))}
        </div>
      )}

      {/* The live photo is its own card, not a tenth picture: the still underneath is the frame the
        * clip plays from, so drawing it in the grid would show the same moment twice. Clicking it
        * opens the player, which is the only thing that can run it.
        *
        * Skipped when the server reported no pictures and the frame is the only thing this post
        * has: `entry.image` is then the same still, and the card would be a second copy of the
        * picture the grid above already drew. */}
      {entry.video && (entry.image !== entry.video || (entry.images?.length ?? 0) > 0) && (
        <div className="social-live" data-live={entry.live ? "true" : "false"}>
          <button
            className="social-live-frame"
            onClick={() => onPlayVideo(entry)}
            aria-label={`${entry.live ? "播放实况照片" : "播放视频"}：${entry.title}`}
          >
            <EntryImage
              src={entry.video}
              className="social-live-image"
              alt=""
              fallback={<span className="social-live-empty" />}
            />
            <span className="social-live-play" aria-hidden>
              <IconPlay size={20} />
            </span>
            {entry.live && <span className="social-live-badge">实况</span>}
          </button>
        </div>
      )}
    </article>
  )
}

/**
 * The picture view: a wall of square crops.
 *
 * Nothing but the picture inside the tile. A caption under every crop is what turns a picture wall
 * into a contact sheet, and the reader who wants the words can hover, focus, or open the picture.
 *
 * An entry with no picture is left out rather than given a lettered plate: on a wall, a plate with
 * one character in it is not a placeholder for a picture, it is a hole the eye lands on first. The
 * view is a way to look at the pictures the reader has, so an entry that has none has nothing to
 * show here.
 */
function WallBody({
  entries,
  openId,
  hasMore,
  loading,
  scrollRoot,
  showReadState,
  onOpenPicture,
  onLoadMore,
  onEntryMenu,
}: {
  entries: Entry[]
  openId: string | null
  hasMore: boolean
  loading: boolean
  scrollRoot: React.RefObject<HTMLDivElement | null>
  showReadState: boolean
  onOpenPicture: (entry: Entry) => void
  onLoadMore: () => void
  onEntryMenu: (event: React.MouseEvent, entry: Entry) => void
}) {
  // A post whose only picture is the frame of its live photo still has a picture to show: the
  // server puts that frame in `image` for exactly this reason, and `image` is what the tile draws.
  const pictures = entries.filter((entry) => entry.image)
  return (
    <>
      <div className="wall">
        {pictures.map((entry) => (
          <div
            key={entry.id}
            className="wall-cell"
            data-read={showReadState ? (entry.read ? "true" : "false") : undefined}
            data-active={entry.id === openId ? "true" : "false"}
            onContextMenu={(event) => onEntryMenu(event, entry)}
          >
            <button
              className="wall-tile"
              onClick={() => onOpenPicture(entry)}
              title={entry.title}
              aria-label={`查看大图：${entry.title}`}
            >
              <EntryImage src={entry.image} className="wall-image" fallback={<span className="wall-noimage" />} />
              {showReadState && !entry.read && <span className="wall-dot" aria-hidden />}
              <span className="wall-caption">
                <span className="wall-caption-title">{entry.title}</span>
                <span className="wall-caption-meta">{relativeTime(entry.publishedAt)}</span>
              </span>
            </button>
          </div>
        ))}
      </div>
      <ListTail hasMore={hasMore} loading={loading} scrollRoot={scrollRoot} onLoadMore={onLoadMore} />
    </>
  )
}

/**
 * The video view: 16:9 covers with a play affordance.
 *
 * The tile is a cover, not a player. Starting a video inside a scrolling grid means the reader
 * scrolls past a playing video, loses it, and has to find it again; the layer keeps one video and
 * its controls in one place, and stepping between them is one arrow key.
 */
function VideoBody({
  entries,
  openId,
  hasMore,
  loading,
  scrollRoot,
  showReadState,
  onPlayVideo,
  onLoadMore,
  onEntryMenu,
}: {
  entries: Entry[]
  openId: string | null
  hasMore: boolean
  loading: boolean
  scrollRoot: React.RefObject<HTMLDivElement | null>
  showReadState: boolean
  onPlayVideo: (entry: Entry) => void
  onLoadMore: () => void
  onEntryMenu: (event: React.MouseEvent, entry: Entry) => void
}) {
  return (
    <>
      <div className="video-grid">
        {entries.map((entry) => (
          <div
            key={entry.id}
            className="video-cell"
            data-read={showReadState ? (entry.read ? "true" : "false") : undefined}
            data-active={entry.id === openId ? "true" : "false"}
            onContextMenu={(event) => onEntryMenu(event, entry)}
          >
            <button
              className="video-tile"
              onClick={() => onPlayVideo(entry)}
              aria-label={`播放：${entry.title}`}
            >
              <span className="video-cover">
                <EntryImage
                  src={entry.image}
                  className="video-cover-image"
                  fallback={
                    <span className="video-cover-empty" aria-hidden>
                      <IconVideo size={24} />
                    </span>
                  }
                />
                <span className="video-play" aria-hidden>
                  <IconPlay size={20} />
                </span>
              </span>
              <span className="video-caption">
                <span className="video-title">{entry.title}</span>
                <span className="video-meta">
                  {showReadState && !entry.read && <span className="video-dot" aria-hidden />}
                  <span className="video-feed">{entry.feedTitle}</span>
                  <span className="entry-sep">·</span>
                  <span>{relativeTime(entry.publishedAt)}</span>
                </span>
              </span>
            </button>
          </div>
        ))}
      </div>
      <ListTail hasMore={hasMore} loading={loading} scrollRoot={scrollRoot} onLoadMore={onLoadMore} />
    </>
  )
}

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
  showReadState,
  onOpen,
  onContextMenu,
  onMore,
}: {
  entry: Entry
  active: boolean
  showReadState: boolean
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
      data-read={showReadState ? (entry.read ? "true" : "false") : undefined}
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
        {showReadState && <span className="entry-dot" aria-hidden />}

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
         * broken image on every text-only row. `EntryImage` handles the host that refuses the
         * request, which would otherwise be the same broken box. */}
        {entry.image && <EntryImage src={entry.image} className="entry-thumb" fallback={null} />}
        {!entry.image && entry.video && (
          <EntryImage src={entry.video} className="entry-thumb" fallback={null} />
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
 * Placeholder tiles while the first page loads.
 *
 * The shape is the real row's, not an approximation: the same `--hs-row-h` minimum, the same three
 * grid tracks (dot, mark, text) and the same 16px/auto/fill band rhythm inside the text column. The
 * previous version drew three bare lines at 46px per row, so a five-row skeleton was 262px tall and
 * the list grew to 560px the moment data arrived - the jump the skeleton exists to prevent.
 *
 * The bands carry the real text's line-heights so the shimmer sits where the glyphs will.
 */
function ListSkeleton({ layout, showReadState }: { layout: EntryLayout; showReadState: boolean }) {
  if (layout === "social") {
    // Three posts, each the shape a real one has: an author line, two lines of text, and a picture
    // block whose height depends on how many pictures the post will turn out to have. The middle
    // one gets a single wide picture and the others a 3-up, so the placeholder shows the rhythm
    // rather than three identical cards.
    return (
      <div className="social skeleton-social" aria-hidden>
        {[0, 1, 2].map((index) => (
          <div key={index} className="social-post">
            <div className="social-head">
              <span className="skeleton skeleton-mark" />
              <span className="skeleton" style={{ width: 84, height: 11 }} />
            </div>
            <div className="skeleton" style={{ width: "88%", height: 13, marginBottom: "var(--hs-space-1)" }} />
            <div className="skeleton" style={{ width: "62%", height: 13, marginBottom: "var(--hs-space-1)" }} />
            {index === 1 ? (
              <div className="skeleton skeleton-social-shot" style={{ aspectRatio: "4 / 3" }} />
            ) : (
              <div className="social-media" data-count={3}>
                {[0, 1, 2].map((cell) => (
                  <div key={cell} className="skeleton skeleton-social-shot" style={{ aspectRatio: "1" }} />
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    )
  }

  if (layout === "wall") {
    return (
      <div className="wall skeleton-grid" aria-hidden>
        {Array.from({ length: 12 }, (_, index) => (
          <div key={index} className="skeleton skeleton-tile" />
        ))}
      </div>
    )
  }

  if (layout === "video") {
    return (
      <div className="video-grid skeleton-grid" aria-hidden>
        {Array.from({ length: 4 }, (_, index) => (
          <div key={index} className="skeleton skeleton-video" />
        ))}
      </div>
    )
  }

  return (
    <div style={{ padding: "0 var(--hs-space-1)" }}>
      {[0, 1, 2, 3, 4].map((index) => (
        <div key={index} className="entry" aria-hidden>
          <div className="entry-open entry-open-skeleton">
            {showReadState && <span className="skeleton skeleton-dot" />}
            <span className="skeleton skeleton-mark" />
            <span className="entry-main">
              <span className="skeleton" style={{ width: "38%", height: 10 }} />
              <span className="skeleton" style={{ width: "92%", height: 15 }} />
              <span className="skeleton" style={{ width: "70%", height: 12 }} />
            </span>
          </div>
        </div>
      ))}
    </div>
  )
}
