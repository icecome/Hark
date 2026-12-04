import { useState } from "react"

import { friendlyError, subscribe } from "../api"
import { useFocusTrap } from "../hooks/useFocusTrap"
import { useToast } from "./Toast"
import { IconPlus, IconRss, IconX } from "./icons"

interface AddFeedSheetProps {
  /** The folders that already exist, offered as suggestions rather than a fixed list. */
  categories: string[]
  onClose: () => void
  onAdded: () => void
}

/**
 * The add-subscription sheet.
 *
 * Subscribing is a network round trip on the server — it resolves the URL, proves it is a feed and
 * imports the back catalogue — so the button reports what it is doing rather than freezing.
 */
export function AddFeedSheet({ categories, onClose, onAdded }: AddFeedSheetProps) {
  const toast = useToast()
  const [url, setUrl] = useState("")
  const [title, setTitle] = useState("")
  const [category, setCategory] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const panelRef = useFocusTrap<HTMLDivElement>()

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
      })
      // Re-adding a feed already followed is harmless and the server answers 200, but saying
      // "已订阅" would be a lie about what just happened.
      toast.notify(outcome.existing ? "这个源已经在订阅列表里" : "已订阅")
      onAdded()
      onClose()
    } catch (err) {
      setError(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div
        ref={panelRef}
        className="sheet"
        style={{ width: "min(480px, 100%)" }}
        onClick={(event) => event.stopPropagation()}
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

        <form
          className="sheet-body"
          onSubmit={submit}
          style={{ display: "flex", flexDirection: "column", gap: 16 }}
        >
          <div
            className="card"
            style={{ padding: 16, display: "flex", gap: 12, alignItems: "flex-start" }}
          >
            <span className="state-mark" style={{ width: 34, height: 34, flexShrink: 0 }}>
              <IconRss size={17} />
            </span>
            <p style={{ margin: 0, fontSize: 12, color: "var(--hs-ink-3)", lineHeight: 1.5 }}>
              粘贴站点的 RSS 或 Atom 地址。填网站首页不会自动发现订阅源，需要填源地址本身。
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
            <input
              id="feed-title"
              className="input"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="留空则使用源本身的标题"
            />
          </div>

          <div className="field">
            <label htmlFor="feed-category">文件夹（可选）</label>
            <input
              id="feed-category"
              className="input"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              placeholder="例如：技术、设计"
              list="feed-category-options"
            />
            <datalist id="feed-category-options">
              {categories.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </div>

          {error && <p className="error-text">{error}</p>}

          <div className="dialog-actions" style={{ marginTop: "auto" }}>
            <button className="btn btn-quiet" type="button" onClick={onClose}>
              取消
            </button>
            <button className="btn btn-primary" type="submit" disabled={busy || !url.trim()}>
              <IconPlus size={14} />
              {busy ? "正在抓取…" : "订阅"}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
