import { useEffect, useState } from "react"

import { friendlyError, subscribe } from "../api"
import { useFocusTrap } from "../hooks/useFocusTrap"
import { VIEWS } from "../lib/views"
import { CategoryPicker, FOLDER_HINT, FOLDER_PLACEHOLDER } from "./CategoryPicker"
import { useToast } from "./Toast"
import { ViewIcon } from "./ViewIcons"
import { IconPlus, IconRss, IconX } from "./icons"

interface AddFeedSheetProps {
  /** The folders that already exist, offered as suggestions rather than a fixed list. */
  categories: string[]
  /** The view the reader files new subscriptions under by default. */
  defaultView: number
  onClose: () => void
  onAdded: () => void
}

/**
 * The add-subscription sheet.
 *
 * Subscribing is a network round trip on the server — it resolves the URL, proves it is a feed and
 * imports the back catalogue — so the button reports what it is doing rather than freezing.
 *
 * The view is asked for here, not only in the editor: a subscription filed under the wrong tab is
 * invisible in every timeline but that tab, and the reader who just typed the address is the one
 * person who knows which tab it belongs to. Leaving it to a second dialog meant the new row landed
 * under 文章 by default and the reader had to hunt for it.
 */
export function AddFeedSheet({ categories, defaultView, onClose, onAdded }: AddFeedSheetProps) {
  const toast = useToast()
  const [url, setUrl] = useState("")
  const [title, setTitle] = useState("")
  const [category, setCategory] = useState("")
  const [view, setView] = useState(defaultView)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const panelRef = useFocusTrap<HTMLDivElement>()

  // With the scrim no longer dismissing on click, Escape is the keyboard way out — the same key the
  // other dialogs take. It is ignored mid-request: the subscription is already on the wire and
  // closing would leave the reader unsure whether it landed.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [busy, onClose])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    const trimmed = url.trim()
    if (!trimmed) return

    setError("")
    setBusy(true)
    try {
      const outcome = await subscribe({
        url: trimmed,
        title: title.trim() || undefined,
        category: category.trim() || undefined,
        view,
      })
      // Re-adding a feed already followed is harmless and the server answers 200, but saying
      // "已订阅" would be a lie about what just happened.
      toast.notify(outcome.existing ? "该订阅源已在订阅列表中" : "订阅成功")
      onAdded()
      onClose()
    } catch (err) {
      setError(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    // No click-to-dismiss on the scrim: a half-filled subscription form is the one place a stray
    // click costs the reader the address they just pasted. Closing is the ✕, 取消 or Escape.
    <div className="overlay">
      <div
        ref={panelRef}
        className="sheet"
        style={{ width: "min(480px, 100%)" }}
        role="dialog"
        aria-modal="true"
        aria-label="添加订阅"
        tabIndex={-1}
      >
        <div className="sheet-head">
          <h2>添加订阅</h2>
          <button className="icon-btn" onClick={onClose} aria-label="关闭">
            <IconX size={17} />
          </button>
        </div>

        <form className="add-feed-body" onSubmit={submit}>
          {/* The fields scroll; the action bar does not. Same shape as the edit dialog: a phone shows
           * the form taller than the window, and a save button that has to be scrolled for is one
           * readers miss. */}
          <div className="add-feed-fields">
            <div
              className="card"
              style={{ padding: "var(--hs-space-2)", display: "flex", gap: "var(--hs-space-2)", alignItems: "flex-start" }}
            >
              <span className="state-mark" style={{ width: 32, height: 32, flexShrink: 0 }}>
                <IconRss size={17} />
              </span>
              <p style={{ margin: 0, fontSize: "var(--hs-text-12)", color: "var(--hs-ink-3)", lineHeight: 1.5 }}>
                粘贴站点的 RSS 或 Atom 地址。网站首页不会自动发现订阅源，需要填写订阅地址本身。
                支持 <code>rsshub://</code> 开头的路径。
              </p>
            </div>

            <div className="field">
              <label htmlFor="feed-url">订阅地址</label>
              <input
                id="feed-url"
                className="input"
                autoFocus
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://example.com/feed.xml"
                spellCheck={false}
              />
            </div>

            <div className="field">
              <label htmlFor="feed-title">显示名称（可选）</label>
              <p className="hint" id="feed-title-hint">留空则使用订阅源自带的标题。</p>
              <input
                id="feed-title"
                className="input"
                aria-describedby="feed-title-hint"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>

            <div className="field">
              <label htmlFor="feed-category">文件夹（可选）</label>
              <p className="hint">{FOLDER_HINT}</p>
              <CategoryPicker
                id="feed-category"
                value={category}
                options={categories}
                placeholder={FOLDER_PLACEHOLDER}
                disabled={busy}
                onChange={setCategory}
              />
            </div>

            <div className="field">
              <label id="feed-view-label">视图</label>
              <p className="hint">默认归入「文章」。</p>
              <div className="card view-choice" role="group" aria-labelledby="feed-view-label">
                {VIEWS.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    className="view-choice-btn"
                    aria-pressed={view === item.value}
                    disabled={busy}
                    onClick={() => setView(item.value)}
                  >
                    <ViewIcon value={item.value} size={22} />
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {error && <p className="error-text">{error}</p>}
          </div>

          <div className="dialog-actions add-feed-actions">
            <button className="btn btn-quiet" type="button" onClick={onClose}>
              取消
            </button>
            <button className="btn btn-primary" type="submit" disabled={busy || !url.trim()}>
              <IconPlus size={14} />
              {busy ? "正在获取订阅源…" : "订阅"}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
