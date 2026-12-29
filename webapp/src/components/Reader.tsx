import { memo, useMemo } from "react"

import type { EntryDetail } from "../api"
import { absoluteTime, hostOf, relativeTime } from "../lib/format"
import { sanitizeArticle } from "../lib/sanitize"
import { ScrollArea } from "./ScrollArea"
import {
  IconArrowLeft,
  IconExternal,
  IconLink,
  IconMarkRead,
  IconMarkUnread,
  IconRss,
  IconShare,
  IconStar,
  IconText,
  IconTitle,
} from "./icons"

interface ReaderProps {
  detail: EntryDetail | null
  loading: boolean
  /** The reading width, font family and size, chosen in settings. */
  font: "serif" | "sans"
  size: "s" | "m" | "l"
  extracting: boolean
  extractError: string
  /** The list load failed; shown instead of "pick an article", which would be a lie. */
  loadError: string
  onStar: () => void
  onExtract: () => void
  onToggleRead: () => void
  onCopyLink: () => void
  onCopyTitle: () => void
  onShare: () => void
  onBack: () => void
  onRetry: () => void
  /**
   * Drawn inside the content column instead of as the third column.
   *
   * In a grid view there is no third column, so the article replaces the grid in place and needs a
   * way back that is always visible — the same button the phone layout uses, shown at every width.
   */
  inPane?: boolean
}

/** The right column: one article, set for reading. */
export const Reader = memo(function Reader({
  detail,
  loading,
  font,
  size,
  extracting,
  extractError,
  loadError,
  onStar,
  onExtract,
  onToggleRead,
  onCopyLink,
  onCopyTitle,
  onShare,
  onBack,
  onRetry,
  inPane = false,
}: ReaderProps) {
  const entry = detail?.entry
  // 换一篇就回到顶部：标题栏的显隐跟着滚动位置走，停在上篇的位置会让新文章一打开就少一截。
  const entryId = entry?.id ?? ""

  // The extraction is the whole article; the feed body is whatever the publisher put in the feed.
  // Preferring the extraction is what makes the reading pane worth opening at all.
  const body = detail ? detail.fullText || detail.content : ""
  const showingExtract = Boolean(detail?.fullText)

  const html = useMemo(() => {
    if (!detail || !body) return ""
    return sanitizeArticle(body, detail.entry.url)
  }, [detail, body])

  return (
    <article className="reader" data-type={font} data-size={size} data-in-pane={inPane ? "true" : "false"}>
      {/* 标题栏常驻，动作全部在这里；标题文字只在正文滚走之后出现——正文顶部本来就有 32px 大标题，
          两者同屏是重复，滚走之后它才成为「我在读哪一篇」的唯一线索。 */}
      <div className="reader-head">
        <button className="icon-btn reader-back" onClick={onBack} aria-label="返回文章列表">
          <IconArrowLeft size={20} />
        </button>
        <span className="head-title" title={entry?.title}>
          {entry?.title ?? ""}
        </span>
        {entry && (
          <div className="reader-tools">
            <div className="tool-group">
              <button
                className="icon-btn"
                aria-pressed={entry.starred}
                onClick={onStar}
                title={entry.starred ? "取消收藏" : "收藏"}
                aria-label={entry.starred ? "取消收藏" : "收藏"}
              >
                <IconStar size={20} filled={entry.starred} />
              </button>
              {/* 提取过就留在原位置灰，不消失：图标组里少一个，后面几个会整体右移一格。 */}
              <button
                className="icon-btn"
                onClick={onExtract}
                disabled={extracting || showingExtract}
                title={showingExtract ? "已提取全文" : extracting ? "提取中…" : "提取全文"}
                aria-label={showingExtract ? "已提取全文" : extracting ? "提取中…" : "提取全文"}
              >
                <IconText size={20} />
              </button>
            </div>
            <div className="tool-group">
              <a
                className="icon-btn"
                href={entry.url}
                target="_blank"
                rel="noreferrer noopener"
                title="阅读原文"
                aria-label="阅读原文"
              >
                <IconExternal size={20} />
              </a>
              <button
                className="icon-btn"
                onClick={onToggleRead}
                title={entry.read ? "标记为未读" : "标记为已读"}
                aria-label={entry.read ? "标记为未读" : "标记为已读"}
              >
                {entry.read ? <IconMarkUnread size={20} /> : <IconMarkRead size={20} />}
              </button>
            </div>
            <div className="tool-group">
              <button className="icon-btn" onClick={onShare} title="分享" aria-label="分享">
                <IconShare size={20} />
              </button>
              <button
                className="icon-btn"
                onClick={onCopyTitle}
                title="复制标题"
                aria-label="复制标题"
              >
                <IconTitle size={20} />
              </button>
              <button
                className="icon-btn"
                onClick={onCopyLink}
                title="复制链接"
                aria-label="复制链接"
              >
                <IconLink size={20} />
              </button>
            </div>
          </div>
        )}
      </div>

      <ScrollArea className="reader-scroll" resetKey={entryId}>
        {loading && !detail && <ArticleSkeleton />}

        {/* The failure branch comes first: with an empty detail the reader used to show "pick an
            article", which reads as "your click did nothing" rather than "the load failed". */}
        {!loading && !detail && loadError && (
          <div className="center-state" role="alert">
            <span className="state-mark">
              <IconRss size={20} />
            </span>
            <span className="state-title">文章打开失败</span>
            <span className="state-body">{loadError}</span>
            <button className="btn btn-sm state-retry" onClick={onRetry}>
              重试
            </button>
          </div>
        )}

        {!loading && !detail && !loadError && (
          <div className="center-state">
            <span className="state-mark">
              <IconRss size={20} />
            </span>
            <span className="state-title">选择一篇文章开始阅读</span>
            <span className="state-body">
              左侧列表中的未读文章带一个圆点标记。已读文章会保留，可随时重新打开。
            </span>
          </div>
        )}

        {detail && entry && (
          <div className="article">
            <div className="article-eyebrow">
              <span>{entry.feedTitle}</span>
              {entry.author && (
                <>
                  <span>·</span>
                  <span>{entry.author}</span>
                </>
              )}
            </div>

            <h1 className="article-title">{entry.title}</h1>

            <div className="article-byline">
              <span title={absoluteTime(entry.publishedAt)}>
                {relativeTime(entry.publishedAt)}
              </span>
              {hostOf(entry.url) && (
                <>
                  <span className="sep">/</span>
                  <span>{hostOf(entry.url)}</span>
                </>
              )}
            </div>

            {extractError && (
              <p className="error-text article-extract-error">
                {extractError}
              </p>
            )}

            {html ? (
              <div className="article-body" dangerouslySetInnerHTML={{ __html: html }} />
            ) : (
              <p className="article-body article-empty">
                这篇文章没有正文内容。可以尝试标题栏的「提取全文」，或直接阅读原文。
              </p>
            )}
          </div>
        )}
      </ScrollArea>
    </article>
  )
})

function ArticleSkeleton() {
  return (
    <div className="article article-skeleton">
      <div className="skeleton article-skeleton-bar-1" />
      <div className="skeleton article-skeleton-bar-2" />
      <div className="skeleton article-skeleton-bar-3" />
      <div className="skeleton-gap" />
      {/* Six bars, in a fixed irregular width pattern, so this is markup rather than data. */}
      {[0, 1, 2, 3, 4, 5].map((index) => (
        <div key={index} className="skeleton article-skeleton-line" />
      ))}
    </div>
  )
}
