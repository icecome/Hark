import { useCallback, useEffect } from "react"
import { createPortal } from "react-dom"

import type { Entry } from "../api"
import { absoluteTime, hostOf } from "../lib/format"
import { mediaOf } from "../lib/media"
import { useFocusTrap } from "../hooks/useFocusTrap"
import { getPopoverRoot } from "../lib/overlays"
import { EntryImage } from "./EntryImage"
import { IconChevronLeft, IconChevronRight, IconExternal, IconPlay, IconX } from "./icons"

interface VideoPlayerProps {
  /** The video entries the tiles were drawn from, in the order the reader sees them. */
  entries: Entry[]
  index: number
  onIndex: (index: number) => void
  onClose: () => void
}

/**
 * The player a video tile opens.
 *
 * Four arms, decided by `mediaOf`: the media the article carries first, the article URL second.
 *
 *   file   a `<video>` on the entry's own URL. `controls` is the whole interface: the browser's
 *          player is keyboard reachable, has a volume control and a fullscreen button, and every
 *          hand-rolled alternative is worse at all three.
 *   embed  an iframe on the provider's player, addressed by an id parsed out of the URL. The id is
 *          what is interpolated, so no feed-supplied string reaches the frame's src verbatim.
 *   media  the article's own player: a Weibo live photo, or a clip the source embedded. Shown in a
 *          frame with a live-marker badge when the still behind it is a live photo.
 *   page   no in-place player exists; the layer shows the cover, says so, and offers the original
 *          page. Sending the reader to the site is the honest outcome, not a failure state.
 *
 * Stepping to the next video unmounts and remounts the player through `key`, which is what stops
 * the previous video's audio from continuing under the next one's cover.
 */
export function VideoPlayer({ entries, index, onIndex, onClose }: VideoPlayerProps) {
  const entry = entries[index]
  const total = entries.length
  const panelRef = useFocusTrap<HTMLDivElement>()
  const playback = entry ? mediaOf(entry) : { kind: "page" as const }

  const step = useCallback(
    (delta: number) => {
      if (total === 0) return
      onIndex((index + delta + total) % total)
    },
    [index, onIndex, total],
  )

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation()
        onClose()
        return
      }
      // Arrow keys belong to the player while it has focus: a video element uses them to seek, an
      // embedded player to scrub. Stepping is only for presses that landed on the layer itself.
      const target = event.target as HTMLElement | null
      if (target && target.closest(".video-frame")) return

      if (event.key === "ArrowLeft") {
        event.preventDefault()
        step(-1)
      } else if (event.key === "ArrowRight") {
        event.preventDefault()
        step(1)
      }
    }
    document.addEventListener("keydown", onKey, true)
    return () => document.removeEventListener("keydown", onKey, true)
  }, [onClose, step])

  if (!entry) return null

  return createPortal(
    <div className="lightbox video-overlay" role="dialog" aria-modal="true" aria-label={`${entry.title} 的播放器`}>
      <div className="lightbox-scrim" onClick={onClose} />

      <div className="lightbox-panel video-panel" ref={panelRef} tabIndex={-1}>
        <div className="lightbox-bar">
          <span className="lightbox-count" aria-live="polite">
            {index + 1} / {total}
          </span>
          <span className="lightbox-title" title={entry.title}>
            {entry.title}
          </span>
          <a
            className="icon-btn lightbox-action"
            href={entry.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="在源站打开"
            title="在源站打开"
          >
            <IconExternal size={16} />
          </a>
          <button className="icon-btn lightbox-action" onClick={onClose} aria-label="关闭" autoFocus>
            <IconX size={17} />
          </button>
        </div>

        <div className="video-stage">
          {total > 1 && (
            <button className="lightbox-step lightbox-prev" onClick={() => step(-1)} aria-label="上一个视频">
              <IconChevronLeft size={24} />
            </button>
          )}

          <div className="video-frame" key={entry.id}>
            {playback.kind === "file" && (
              <video className="video-element" src={playback.src} poster={entry.imageFull || entry.image} controls playsInline preload="metadata" />
            )}

            {playback.kind === "media" && (
              <>
                <iframe
                  className="video-embed"
                  src={playback.src}
                  title={entry.title}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; picture-in-picture; fullscreen"
                  allowFullScreen
                  referrerPolicy="strict-origin-when-cross-origin"
                  // The address came from a feed. A sandbox keeps whatever runs inside from reaching
                  // this origin's storage or its session: same-origin is what the provider's player
                  // needs to load its own assets, and scripts stop there.
                  sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
                />
                {playback.live && <span className="video-live-badge">实况</span>}
                {/* The provider's player is outside this app, and it can refuse to load: a sandbox
                 *  policy, a region block, a dead clip. The frame then shows nothing and the reader
                 *  has no way to tell an empty clip from a broken one, so the same way out the
                 *  `page` arm offers is stated here too. */}
                <a
                  className="video-stage-link"
                  href={playback.src}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  在源站打开
                </a>
              </>
            )}

            {playback.kind === "embed" && (
              <iframe
                className="video-embed"
                src={playback.src}
                title={entry.title}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; picture-in-picture; fullscreen"
                allowFullScreen
                referrerPolicy="strict-origin-when-cross-origin"
              />
            )}

            {playback.kind === "page" && (
              <div className="video-fallback">
                <EntryImage
                  src={entry.imageFull || entry.image}
                  className="video-fallback-cover"
                  fallback={null}
                />
                {!entry.imageFull && !entry.image && (
                  <span className="video-fallback-mark" aria-hidden>
                    <IconPlay size={28} />
                  </span>
                )}
                <span className="video-fallback-title">这个来源不支持站内播放</span>
                <span className="video-fallback-body">
                  视频托管在 {hostOf(entry.url) || "源站"}，需要在原页面播放。
                </span>
                <a className="btn btn-sm" href={entry.url} target="_blank" rel="noopener noreferrer">
                  打开原页播放
                </a>
              </div>
            )}
          </div>

          {total > 1 && (
            <button className="lightbox-step lightbox-next" onClick={() => step(1)} aria-label="下一个视频">
              <IconChevronRight size={24} />
            </button>
          )}
        </div>

        <div className="lightbox-foot">
          <span className="lightbox-source">{entry.feedTitle}</span>
          <span className="lightbox-sep">·</span>
          <span>{absoluteTime(entry.publishedAt)}</span>
          {(playback.kind === "embed" || playback.kind === "media") && (
            <>
              <span className="lightbox-sep">·</span>
              <span>{playback.provider}</span>
            </>
          )}
        </div>
      </div>
    </div>,
    getPopoverRoot(),
  )
}
