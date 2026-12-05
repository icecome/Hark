import { useEffect, useMemo, useRef, useState } from "react"

import { type Category, type Feed, feedErrorText, friendlyError, updateSubscription } from "../api"
import { useFocusTrap } from "../hooks/useFocusTrap"
import { VIEWS } from "../lib/views"
import { CategoryPicker } from "./CategoryPicker"
import { FeedAvatar } from "./FeedAvatar"
import { SwitchRow } from "./SwitchRow"
import { ViewIcon } from "./ViewIcons"
import { useToast } from "./Toast"
import { IconX } from "./icons"

interface EditFeedSheetProps {
  feed: Feed
  /** Folders that already exist, offered as suggestions rather than a fixed list. */
  categories: Category[]
  onClose: () => void
  /** Reports the feed id the subscription points at afterwards — a new address changes it. */
  onSaved: (feedId: string) => void
}

/**
 * The one panel that edits a subscription.
 *
 * Everything a subscription owns is here — title, address, folder, view, the two visibility flags —
 * because editing them one at a time in the row's action strip meant five controls competing for
 * 248px, and the two flags had no room at all. Renaming stays a separate one-field action: it is
 * the edit a reader makes most often, and a two-field dialog for it would be a step backwards.
 *
 * The address is the one field that does not belong to the subscription row. Changing it moves the
 * subscription onto the feed the new address resolves to, which is why the save reports a possibly
 * different feed id; see the handler's `repoint` for why the shared feed row is not rewritten.
 */
export function EditFeedSheet({ feed, categories, onClose, onSaved }: EditFeedSheetProps) {
  const toast = useToast()
  const panelRef = useFocusTrap<HTMLDivElement>()
  const titleRef = useRef<HTMLInputElement | null>(null)
  const fieldsRef = useRef<HTMLDivElement | null>(null)

  const [title, setTitle] = useState(feed.title)
  const [url, setUrl] = useState(feed.url)
  const [category, setCategory] = useState(feed.category)
  const [view, setView] = useState(feed.view)
  const [isPrivate, setIsPrivate] = useState(feed.isPrivate)
  const [hideFromTimeline, setHideFromTimeline] = useState(feed.hideFromTimeline)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  // The suggestion list is the folder names themselves: a category is keyed by name *and* view, but
  // two folders with one name are one suggestion to type, and a repeated name in the list would
  // look like a bug.
  const categoryOptions = useMemo(
    () => Array.from(new Set(categories.map((item) => item.name))),
    [categories],
  )

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" && !busy) onClose()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [busy, onClose])

  // The trap focuses the first focusable element, which here is the close button in the header.
  // Typing is what the reader came for, so focus starts in the title field instead, with its text
  // selected so a rename is one keystroke. This runs after the trap's own effect, which is what
  // makes it the later word on where focus lands.
  //
  // `select()` scrolls the field into view and ignores `preventScroll`, which left the scrolling
  // half of the form a few pixels down and cut the top off the identity block. Putting the scroll
  // offset back is cheaper than dropping the selection.
  useEffect(() => {
    const field = titleRef.current
    if (!field) return
    field.focus({ preventScroll: true })
    field.select()
    if (fieldsRef.current) fieldsRef.current.scrollTop = 0
  }, [])

  /** Only what actually changed is sent: an untouched field must not overwrite a concurrent edit. */
  function buildPatch() {
    const patch: Parameters<typeof updateSubscription>[0] = { feedId: feed.id }
    let changed = false

    const nextTitle = title.trim()
    if (nextTitle !== feed.title) {
      patch.title = nextTitle
      changed = true
    }
    const nextURL = url.trim()
    if (nextURL !== feed.url) {
      patch.url = nextURL
      // A source that is already failing is being repaired, not added: the corrected address has
      // to be kept even if it does not answer on this attempt, or the reader loses the edit and
      // the row stays on the broken address.
      if (feed.error) patch.allowUnreachable = true
      changed = true
    }
    const nextCategory = category.trim()
    if (nextCategory !== feed.category) {
      patch.category = nextCategory
      changed = true
    }
    if (view !== feed.view) {
      patch.view = view
      changed = true
    }
    if (isPrivate !== feed.isPrivate) {
      patch.isPrivate = isPrivate
      changed = true
    }
    if (hideFromTimeline !== feed.hideFromTimeline) {
      patch.hideFromTimeline = hideFromTimeline
      changed = true
    }
    return changed ? patch : null
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (busy) return

    const patch = buildPatch()
    if (!patch) {
      onClose()
      return
    }
    if (patch.url !== undefined && !patch.url) {
      setError("请填写订阅地址")
      return
    }

    setError("")
    setBusy(true)
    try {
      // A new address means a server-side fetch, so the button says what it is doing rather than
      // freezing on "更新" for a second and a half.
      const result = await updateSubscription(patch)
      if (result.errorMessage) {
        // The address was kept but still cannot be read. The sheet stays open with the reason, so
        // the next correction starts from the field the reader is already looking at.
        setError(`地址已保存，但暂时无法读取：${feedErrorText(result.errorMessage)}`)
        onSaved(result.feedId)
        return
      }
      toast.notify(patch.url !== undefined ? "已更新订阅地址" : "订阅已更新")
      onSaved(result.feedId)
      onClose()
    } catch (err) {
      setError(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  const changingAddress = url.trim() !== feed.url

  return (
    // No click-to-dismiss on the scrim: this dialog holds unsaved edits, and a stray click on the
    // dimmed area behind it would discard them with no undo. Closing is the ✕, 取消 or Escape.
    <div className="overlay overlay-center overlay-top">
      <div
        ref={panelRef}
        className="sheet sheet-card edit-feed"
        role="dialog"
        aria-modal="true"
        aria-label="编辑订阅"
        tabIndex={-1}
      >
        <div className="sheet-head">
          <h2>编辑订阅</h2>
          <button className="icon-btn" onClick={onClose} aria-label="关闭" disabled={busy}>
            <IconX size={17} />
          </button>
        </div>

        <form className="edit-feed-body" onSubmit={submit}>
          {/* The fields scroll; the actions below do not. A phone shows the form taller than the
           * window, and a save button that has to be scrolled for is a save button readers miss. */}
          <div className="edit-feed-fields" ref={fieldsRef}>
            <div className="edit-identity">
              <FeedAvatar
                src={feed.image}
                title={title || feed.title}
                className="edit-avatar"
                textClassName="edit-avatar-initial"
              />
              <div className="row-main">
                <div className="row-title">{title.trim() || feed.title}</div>
                <div className="row-sub">{feed.url}</div>
                {feed.error && <div className="error-text">{feedErrorText(feed.error)}</div>}
              </div>
            </div>

            <div className="field">
              <label htmlFor="edit-feed-title">标题</label>
              <p className="hint">该订阅源的自定义标题。留空则使用订阅源自带的标题。</p>
              <div className="field-row">
                <input
                  id="edit-feed-title"
                  ref={titleRef}
                  className="input"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder={feed.title}
                  spellCheck={false}
                />
                <button
                  className="btn btn-sm"
                  type="button"
                  onClick={() => setTitle("")}
                  disabled={busy || title === ""}
                  title="清空自定义标题，改用订阅源自带的标题"
                >
                  恢复默认
                </button>
              </div>
            </div>

            <div className="field">
              <label htmlFor="edit-feed-url">订阅地址</label>
              <p className="hint">
                {changingAddress
                  ? "更换地址会把该订阅源指向新的地址；原订阅源下已下载的文章不会随之迁移。"
                  : "支持以 rsshub:// 开头的路径。修改后服务端会先抓取验证，再保存。"}
              </p>
              <input
                id="edit-feed-url"
                className="input"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                placeholder="https://example.com/feed.xml"
                spellCheck={false}
              />
            </div>

            <div className="field">
              <label htmlFor="edit-feed-category">文件夹</label>
              <p className="hint">留空表示不归入文件夹。可以输入新名称，也可以从已有文件夹中选择。</p>
              <CategoryPicker
                id="edit-feed-category"
                value={category}
                options={categoryOptions}
                placeholder="例如：技术、设计"
                disabled={busy}
                onChange={setCategory}
              />
            </div>

            <div className="card edit-flags">
              <SwitchRow
                title="私密订阅源"
                desc="开启后，配合「隐藏私密订阅源」设置可将其从汇总时间线中排除；订阅源本身仍可单独打开。"
                checked={isPrivate}
                onChange={setIsPrivate}
                disabled={busy}
              />
              <SwitchRow
                title="从时间线隐藏"
                desc="开启后，该订阅源的文章不会出现在任何汇总时间线中，单独打开仍可阅读。"
                checked={hideFromTimeline}
                onChange={setHideFromTimeline}
                disabled={busy}
              />
            </div>

            <div className="field">
              <label id="edit-feed-view-label">视图</label>
              <div className="card view-choice" role="group" aria-labelledby="edit-feed-view-label">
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
          </div>

          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}

          <div className="dialog-actions edit-feed-actions">
            <button className="btn btn-quiet" type="button" onClick={onClose} disabled={busy}>
              取消
            </button>
            <button className="btn btn-primary" type="submit" disabled={busy}>
              {busy ? (changingAddress ? "正在验证新地址…" : "保存中…") : "保存"}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
