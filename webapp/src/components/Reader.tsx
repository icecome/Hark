import { memo, useMemo } from "react"

import type { EntryDetail } from "../api"
import { absoluteTime, hostOf, relativeTime } from "../lib/format"
import { sanitizeArticle } from "../lib/sanitize"
import { ScrollArea } from "./ScrollArea"
import { IconArrowLeft, IconExternal, IconRss, IconStar, IconText } from "./icons"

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
  onBack: () => void
  onRetry: () => void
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
  onBack,
  onRetry,
}: ReaderProps) {
  const entry = detail?.entry

  // The extraction is the whole article; the feed body is whatever the publisher put in the feed.
  // Preferring the extraction is what makes the reading pane worth opening at all.
  const body = detail ? detail.fullText || detail.content : ""
  const showingExtract = Boolean(detail?.fullText)

  const html = useMemo(() => {
    if (!detail || !body) return ""
    return sanitizeArticle(body, detail.entry.url)
  }, [detail, body])

  return (
    <article className="reader" data-type={font} data-size={size}>
      <div className="reader-head">
        <button className="icon-btn reader-back" onClick={onBack} aria-label="返回文章列表">
          <IconArrowLeft size={17} />
        </button>
        <span className="head-title">{entry?.feedTitle ?? "阅读"}</span>
        {entry && (
          <>
            <button
              className="icon-btn"
              data-on={entry.starred ? "true" : "false"}
              onClick={onStar}
              title={entry.starred ? "取消收藏" : "收藏"}
              aria-label={entry.starred ? "取消收藏" : "收藏"}
            >
              <IconStar size={16} filled={entry.starred} />
            </button>
            <a
              className="icon-btn"
              href={entry.url}
              target="_blank"
              rel="noreferrer noopener"
              title="在原文页面打开"
              aria-label="在原文页面打开"
            >
              <IconExternal size={16} />
            </a>
          </>
        )}
      </div>

      <ScrollArea className="reader-scroll">
        {loading && !detail && <ArticleSkeleton />}

        {/* The failure branch comes first: with an empty detail the reader used to show "pick an
            article", which reads as "your click did nothing" rather than "the load failed". */}
        {!loading && !detail && loadError && (
          <div className="center-state" style={{ height: "100%" }} role="alert">
            <span className="state-mark">
              <IconRss size={20} />
            </span>
            <span className="state-title">文章打开失败</span>
            <span className="state-body">{loadError}</span>
            <button className="btn btn-sm" onClick={onRetry} style={{ marginTop: 12 }}>
              重试
            </button>
          </div>
        )}

        {!loading && !detail && !loadError && (
          <div className="center-state" style={{ height: "100%" }}>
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
              <span className="article-toolbar">
                {!showingExtract && (
                  <button
                    className="btn btn-sm btn-quiet"
                    onClick={onExtract}
                    disabled={extracting}
                    title="提取原文正文，去除导航与广告"
                  >
                    <IconText size={13} />
                    {extracting ? "提取中…" : "提取全文"}
                  </button>
                )}
              </span>
            </div>

            {extractError && (
              <p className="error-text" style={{ marginTop: 12 }}>
                {extractError}
              </p>
            )}

            {html ? (
              <div className="article-body" dangerouslySetInnerHTML={{ __html: html }} />
            ) : (
              <p className="article-body" style={{ color: "var(--hs-ink-3)" }}>
                这篇文章没有正文内容。可以尝试「提取全文」，或直接阅读原文。
              </p>
            )}

            <div className="article-foot">
              <a className="btn" href={entry.url} target="_blank" rel="noreferrer noopener">
                <IconExternal size={14} />
                阅读原文
              </a>
              <button
                className="btn"
                onClick={onStar}
                data-on={entry.starred ? "true" : "false"}
                style={entry.starred ? { color: "var(--hs-ink-1)" } : undefined}
              >
                <IconStar size={14} filled={entry.starred} />
                {entry.starred ? "已收藏" : "收藏"}
              </button>
            </div>
          </div>
        )}
      </ScrollArea>
    </article>
  )
})

function ArticleSkeleton() {
  return (
    <div className="article" style={{ display: "grid", gap: 12 }}>
      <div className="skeleton" style={{ width: "30%", height: 11 }} />
      <div className="skeleton" style={{ width: "88%", height: 30 }} />
      <div className="skeleton" style={{ width: "60%", height: 30 }} />
      <div style={{ height: 12 }} />
      {[92, 100, 96, 84, 98, 72].map((width, index) => (
        <div key={index} className="skeleton" style={{ width: `${width}%`, height: 13 }} />
      ))}
    </div>
  )
}
