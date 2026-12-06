import { useCallback, useEffect } from "react"
import { createPortal } from "react-dom"

import type { Entry } from "../api"
import { absoluteTime, hostOf, plainText, stripSourceMarks } from "../lib/format"
import { useFocusTrap } from "../hooks/useFocusTrap"
import { getPopoverRoot } from "../lib/overlays"
import { EntryImage } from "./EntryImage"
import { IconChevronLeft, IconChevronRight, IconExternal, IconOpenInBrowser, IconX } from "./icons"

/** One picture in the layer, with the article it belongs to. */
export interface LightboxItem {
  /** The address to load: the publisher's own size, not the tile-sized copy. */
  src: string
  /** The article this picture belongs to, for the toolbar and the footer. */
  entry: Entry
}

export interface LightboxState {
  /** The pictures being stepped through, in the order the reader sees them. */
  items: LightboxItem[]
  index: number
}

interface LightboxProps {
  state: LightboxState
  /** Moves to another picture in the same set. The caller keeps the index, so the grid and the
   * overlay never disagree about which picture is open. */
  onIndex: (index: number) => void
  onClose: () => void
}

/**
 * The full-size view of one picture from the wall.
 *
 * Deliberately not a route and not a dialog from `DialogHost`: it is opened from a grid the reader
 * is scrolling, it must not steal the list's scroll position, and stepping through pictures is the
 * main thing anyone does in it. So it is its own layer over everything (z-index 95, above the
 * context menu at 60 and the accent picker at 90), with its own keyboard model:
 *
 *   Escape        close
 *   ← / →         previous / next picture
 *   Home / End    first / last
 *
 * The scrim is clickable and the picture is not, which is the opposite of the dialogs in this app:
 * those carry destructive actions a stray click must not answer, this one carries nothing but
 * navigation, and a picture is usually opened to be looked at and then dismissed with a click
 * anywhere.
 */
export function Lightbox({ state, onIndex, onClose }: LightboxProps) {
  const { items, index } = state
  const item = items[index]
  const entry = item?.entry
  const total = items.length
  const panelRef = useFocusTrap<HTMLDivElement>()

  const step = useCallback(
    (delta: number) => {
      if (total === 0) return
      // Wrapping rather than stopping at the ends: a wall is a set, not a document, and a dead arrow
      // at the last picture reads as a broken control.
      onIndex((index + delta + total) % total)
    },
    [index, onIndex, total],
  )

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        // Stops here: the settings window below also closes on Escape, and one press must not
        // dismiss two layers.
        event.stopPropagation()
        onClose()
        return
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault()
        step(-1)
        return
      }
      if (event.key === "ArrowRight") {
        event.preventDefault()
        step(1)
        return
      }
      if (event.key === "Home") {
        event.preventDefault()
        onIndex(0)
        return
      }
      if (event.key === "End") {
        event.preventDefault()
        onIndex(total - 1)
      }
    }
    document.addEventListener("keydown", onKey, true)
    return () => document.removeEventListener("keydown", onKey, true)
  }, [onClose, onIndex, step, total])

  if (!entry || !item) return null

  // The bar's caption is the post's text without the source's own markers. The raw title of a
  // Weibo post is its text plus one "[图片]" per picture, and a caption that is mostly markers
  // says nothing about the picture being looked at.
  const caption = stripSourceMarks(plainText(entry.title)) || entry.title

  return createPortal(
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={`${caption} 的大图`}>
      <div className="lightbox-scrim" onClick={onClose} />

      <div className="lightbox-panel" ref={panelRef} tabIndex={-1}>
        <div className="lightbox-bar">
          <span className="lightbox-count" aria-live="polite">
            {index + 1} / {total}
          </span>
          <span className="lightbox-title" title={caption}>
            {caption}
          </span>
          <a
            className="icon-btn lightbox-action"
            href={item.src}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="在新标签页打开原图"
            title="在新标签页打开原图"
          >
            <IconExternal size={16} />
          </a>
          <a
            className="icon-btn lightbox-action"
            href={entry.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="打开原文"
            title="打开原文"
          >
            <IconOpenInBrowser size={16} />
          </a>
          <button className="icon-btn lightbox-action" onClick={onClose} aria-label="关闭" autoFocus>
            <IconX size={17} />
          </button>
        </div>

        <div className="lightbox-stage">
          {total > 1 && (
            <button
              className="lightbox-step lightbox-prev"
              onClick={() => step(-1)}
              aria-label="上一张"
            >
              <IconChevronLeft size={24} />
            </button>
          )}

          {/* The picture is the only thing in the layer, so it gets no frame, no radius and no
           * shadow: a card around a photograph at this size reads as a lightbox demo rather than as
           * the picture itself. */}
          <EntryImage
            key={item.src}
            src={item.src}
            className="lightbox-image"
            alt={caption}
            fallback={<span className="lightbox-missing">这张图片所在的站点拒绝了直接加载</span>}
          />

          {total > 1 && (
            <button
              className="lightbox-step lightbox-next"
              onClick={() => step(1)}
              aria-label="下一张"
            >
              <IconChevronRight size={24} />
            </button>
          )}
        </div>

        <div className="lightbox-foot">
          <span className="lightbox-source">{entry.feedTitle}</span>
          <span className="lightbox-sep">·</span>
          <span>{absoluteTime(entry.publishedAt)}</span>
          {hostOf(entry.url) && (
            <>
              <span className="lightbox-sep">·</span>
              <span>{hostOf(entry.url)}</span>
            </>
          )}
        </div>
      </div>
    </div>,
    getPopoverRoot(),
  )
}
