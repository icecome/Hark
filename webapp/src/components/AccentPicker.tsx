import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react"
import { createPortal } from "react-dom"

import {
  PRESETS,
  accentName,
  applyAccent,
  hexToHsl,
  hslToHex,
  nameForHex,
  normalizeHex,
  type AccentChoice,
} from "../lib/accent"
import { IconCheck } from "./icons"
import { useToast } from "./Toast"

const STORAGE_PROBE = "hark.accent-probe"
const clamp = (value: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, value))

function currentTheme(): "light" | "dark" {
  const theme = document.documentElement.dataset.theme
  if (theme === "light" || theme === "dark") return theme
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
}

function storageWorks(): boolean {
  try {
    localStorage.setItem(STORAGE_PROBE, "1")
    localStorage.removeItem(STORAGE_PROBE)
    return true
  } catch {
    return false
  }
}

/** One source of truth for the shared hint node: never advance to a second error message. */
function hexIssue(text: string): string {
  const raw = text.trim()
  if (!raw) return "请输入颜色值，例如 #3366CC"
  const body = raw.replace(/^#/, "")
  if (/[^0-9a-fA-F]/.test(body) || body.includes("#")) return "只能包含 0–9 与 A–F 字符，请检查输入"
  if (body.length === 8) return "暂不支持透明度，请输入 6 位颜色值"
  if (body.length !== 3 && body.length !== 6) return "请输入 3 位或 6 位十六进制颜色，例如 #36C 或 #3366CC"
  return ""
}

function nearestPresetIndex(hex: string): number {
  const h = hexToHsl(hex).h
  return PRESETS.reduce((best, preset, index) => {
    const d = Math.abs(h - preset.hue)
    const distance = Math.min(d, 360 - d)
    return distance < best.distance ? { index, distance } : best
  }, { index: 0, distance: 361 }).index
}

/**
 * The accent row of the appearance pane: five preset radios, one custom button outside the
 * radiogroup, and a portal popover with a hue strip, a 2D saturation/lightness plane and a HEX field.
 * All three controls write the same `draftHex`; HSL round-trips never become a second source.
 */
export function AccentPicker({
  choice,
  onChange,
}: {
  choice: AccentChoice
  onChange: (next: AccentChoice) => void
}) {
  const toast = useToast()
  const committedHex = useMemo(
    () => (choice.kind === "custom" ? choice.hex : paletteFill(choice)),
    [choice],
  )
  const initial = useMemo(() => hexToHsl(committedHex), [committedHex])
  const [focusIndex, setFocusIndex] = useState(choice.kind === "preset" ? choice.index : 0)
  const [expanded, setExpanded] = useState(false)
  const [draftHex, setDraftHex] = useState(committedHex)
  const [hexText, setHexText] = useState(committedHex)
  const [ariaHue, setAriaHue] = useState(Math.round(initial.h))
  const [ariaSV, setAriaSV] = useState({ s: Math.round(initial.s * 100), l: Math.round(initial.l * 100) })
  const [announcement, setAnnouncement] = useState("")
  const [storageError, setStorageError] = useState("")
  const [themeKind, setThemeKind] = useState<"light" | "dark">(currentTheme)

  const customRef = useRef<HTMLButtonElement | null>(null)
  const paneRef = useRef<HTMLDivElement | null>(null)
  const hueTrackRef = useRef<HTMLDivElement | null>(null)
  const hueHandleRef = useRef<HTMLDivElement | null>(null)
  const planeRef = useRef<HTMLDivElement | null>(null)
  const hexInputRef = useRef<HTMLInputElement | null>(null)
  const hueDragging = useRef(false)
  const planeDragging = useRef(false)
  const expandedRef = useRef(false)
  const keyboardTimer = useRef(0)
  const hexTimer = useRef(0)
  const rafRef = useRef(0)

  const dirty = expanded && draftHex.toUpperCase() !== committedHex.toUpperCase()
  const draft = hexToHsl(draftHex)
  const hint = hexIssue(hexText)
  const hexBody = hexText.trim().replace(/^#/, "")
  const hexInvalid = /[^0-9a-fA-F]/.test(hexBody) || hexText.includes("##") || hexBody.length > 6

  // Swatch paints follow the effective theme, including a system flip while the pane is open.
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)")
    const update = () => setThemeKind(currentTheme())
    // The initial value comes from the useState initialiser, so this effect only has to listen:
    // without a dependency array it re-subscribed on every render, which the pane does once per
    // pointer move while the spectrum is being dragged.
    media.addEventListener("change", update)
    return () => media.removeEventListener("change", update)
  }, [])

  useEffect(() => () => {
    window.clearTimeout(keyboardTimer.current)
    window.clearTimeout(hexTimer.current)
    if (rafRef.current) window.cancelAnimationFrame(rafRef.current)
  }, [])

  const closePane = useCallback((restoreFocus = false) => {
    window.clearTimeout(keyboardTimer.current)
    window.clearTimeout(hexTimer.current)
    expandedRef.current = false
    setExpanded(false)
    setDraftHex(committedHex)
    setHexText(committedHex)
    applyAccent(choice, currentTheme())
    if (restoreFocus) customRef.current?.focus({ preventScroll: true })
  }, [choice, committedHex])

  // Anchor the popover to the "+" button: left edges aligned, 8px below, flip up if needed.
  const place = useCallback(() => {
    const pane = paneRef.current
    const trigger = customRef.current
    if (!pane || !trigger) return
    const rect = trigger.getBoundingClientRect()
    if (rect.bottom < 0 || rect.top > window.innerHeight || rect.right < 0 || rect.left > window.innerWidth) {
      closePane()
      return
    }
    const gap = 8
    const height = pane.offsetHeight
    const width = pane.offsetWidth
    const flip = rect.bottom + gap + height > window.innerHeight - 8 && rect.top - gap - height > 8
    const top = flip ? Math.max(8, rect.top - gap - height) : rect.bottom + gap
    const left = clamp(rect.left, 8, Math.max(8, window.innerWidth - width - 8))
    pane.style.setProperty("--spectrum-top", `${Math.round(top)}px`)
    pane.style.setProperty("--spectrum-left", `${Math.round(left)}px`)
  }, [closePane])

  const schedulePlace = useCallback(() => {
    if (rafRef.current) return
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = 0
      place()
    })
  }, [place])

  useLayoutEffect(() => {
    if (expanded) place()
  }, [expanded, place])

  useEffect(() => {
    if (expanded) hueHandleRef.current?.focus({ preventScroll: true })
  }, [expanded])

  useEffect(() => {
    if (!expanded) return
    window.addEventListener("resize", schedulePlace)
    window.addEventListener("scroll", schedulePlace, true)
    paneRef.current?.addEventListener("scroll", schedulePlace)
    return () => {
      window.removeEventListener("resize", schedulePlace)
      window.removeEventListener("scroll", schedulePlace, true)
      paneRef.current?.removeEventListener("scroll", schedulePlace)
    }
  }, [expanded, schedulePlace])

  // An open, uncommitted draft owns the paint; a committed draft falls back to the saved choice.
  // This also covers an OS theme flip while the pane is open.
  useEffect(() => {
    if (dirty) applyAccent({ kind: "custom", hex: draftHex }, themeKind)
    else applyAccent(choice, themeKind)
  }, [choice, themeKind, dirty, draftHex])

  // The popover is nearer than the settings dialog: consume Esc before the dialog's listener.
  // A modal that owns focus (other than our "+" trigger) keeps its own Esc handling.
  useEffect(() => {
    if (!expanded) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')
      const top = dialogs.length ? dialogs[dialogs.length - 1] : null
      const active = document.activeElement
      if (top && active instanceof Node && top.contains(active) && !customRef.current?.contains(active)) return
      event.stopPropagation()
      event.preventDefault()
      closePane(true)
    }
    document.addEventListener("keydown", onKey, true)
    return () => document.removeEventListener("keydown", onKey, true)
  }, [expanded, closePane])

  useEffect(() => {
    if (!expanded) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (paneRef.current?.contains(target) || customRef.current?.contains(target)) return
      closePane()
    }
    document.addEventListener("pointerdown", onPointerDown, true)
    return () => document.removeEventListener("pointerdown", onPointerDown, true)
  }, [expanded, closePane])

  function commit(next: AccentChoice) {
    if (!storageWorks()) setStorageError("浏览器拒绝写入本地存储，本次选择仅在当前页面生效。")
    else setStorageError("")
    onChange(next)
  }

  function commitHex(hex: string) {
    const normalized = normalizeHex(hex) ?? hex
    const { h, s, l } = hexToHsl(normalized)
    setDraftHex(normalized)
    setHexText(normalized)
    setAriaHue(Math.round(h))
    setAriaSV({ s: Math.round(s * 100), l: Math.round(l * 100) })
    setFocusIndex(nearestPresetIndex(normalized))
    commit({ kind: "custom", hex: normalized })
    setAnnouncement(`强调色已应用：${nameForHex(normalized)} ${normalized}`)
  }

  function previewHex(hex: string) {
    setDraftHex(hex)
    applyAccent({ kind: "custom", hex }, currentTheme())
  }

  /** Keys repeat ~30/s; preview every frame but coalesce the synchronous localStorage write. */
  function keyChange(hex: string, aria: { h?: number; s?: number; l?: number }) {
    previewHex(hex)
    if (typeof aria.h === "number") setAriaHue(aria.h)
    if (typeof aria.s === "number" && typeof aria.l === "number") setAriaSV({ s: aria.s, l: aria.l })
    window.clearTimeout(keyboardTimer.current)
    keyboardTimer.current = window.setTimeout(() => commitHex(hex), 200)
  }

  function revertDraft() {
    setDraftHex(committedHex)
    setHexText(committedHex)
    applyAccent(choice, currentTheme())
  }

  function togglePane() {
    if (expanded) {
      closePane()
      return
    }
    expandedRef.current = true
    const { h, s, l } = hexToHsl(committedHex)
    setDraftHex(committedHex)
    setHexText(committedHex)
    setAriaHue(Math.round(h))
    setAriaSV({ s: Math.round(s * 100), l: Math.round(l * 100) })
    setFocusIndex(choice.kind === "custom" ? nearestPresetIndex(committedHex) : choice.index)
    setExpanded(true)
  }

  function selectPreset(index: number) {
    setFocusIndex(index)
    closePane()
    commit({ kind: "preset", index })
    // Preset clicks are silent: the screen already changed under the reader's eyes.
  }

  function restoreDefault() {
    setFocusIndex(0)
    closePane()
    commit({ kind: "preset", index: 0 })
    toast.notify("已恢复默认强调色")
  }

  function hueFromPointer(clientX: number): number {
    const rect = hueTrackRef.current?.getBoundingClientRect()
    if (!rect || rect.width === 0) return draft.h
    return clamp(((clientX - rect.left) / rect.width) * 360, 0, 360)
  }

  function huePointerHex(clientX: number): string {
    return hslToHex(hueFromPointer(clientX), draft.s, draft.l)
  }

  function planePointerHex(clientX: number, clientY: number): string {
    const rect = planeRef.current?.getBoundingClientRect()
    if (!rect || rect.width === 0 || rect.height === 0) return draftHex
    const s = clamp((clientX - rect.left) / rect.width, 0, 1)
    const l = clamp(1 - (clientY - rect.top) / rect.height, 0, 1)
    return hslToHex(draft.h, s, l)
  }

  function onHueKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 1 : 4
    let next: number
    if (event.key === "ArrowRight") next = ariaHue + step
    else if (event.key === "ArrowLeft") next = ariaHue - step
    else if (event.key === "PageUp") next = ariaHue + 30
    else if (event.key === "PageDown") next = ariaHue - 30
    else if (event.key === "Home") next = 0
    else if (event.key === "End") next = 360
    else return
    event.preventDefault()
    const h = Math.round(clamp(next, 0, 360))
    keyChange(hslToHex(h, draft.s, draft.l), { h })
  }

  function onPlaneKey(event: ReactKeyboardEvent<HTMLDivElement>) {
    const step = event.shiftKey ? 1 : 5
    let s = ariaSV.s
    let l = ariaSV.l
    if (event.key === "ArrowRight") s += step
    else if (event.key === "ArrowLeft") s -= step
    else if (event.key === "ArrowUp") l += step
    else if (event.key === "ArrowDown") l -= step
    else if (event.key === "PageUp") l += 20
    else if (event.key === "PageDown") l -= 20
    else if (event.key === "Home") s = 0
    else if (event.key === "End") s = 100
    else return
    event.preventDefault()
    s = Math.round(clamp(s, 0, 100))
    l = Math.round(clamp(l, 0, 100))
    keyChange(hslToHex(draft.h, s / 100, l / 100), { s, l })
  }

  function submitHex() {
    // A blur fired by an outside click follows closePane's discard; never resurrect a draft.
    if (!expandedRef.current) return
    const normalized = normalizeHex(hexText)
    if (!normalized) {
      hexInputRef.current?.focus({ preventScroll: true })
      return
    }
    window.clearTimeout(hexTimer.current)
    hexTimer.current = window.setTimeout(() => commitHex(normalized), 300)
  }

  function onHuePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    hueDragging.current = true
    event.currentTarget.setPointerCapture(event.pointerId)
    previewHex(huePointerHex(event.clientX))
  }

  function onHuePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (hueDragging.current) previewHex(huePointerHex(event.clientX))
  }

  function onHuePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (!hueDragging.current) return
    hueDragging.current = false
    commitHex(huePointerHex(event.clientX))
  }

  return (
    <section className="accent-picker" aria-labelledby="accent-heading">
      <div className="accent-head">
        <div>
          <div className="accent-title" id="accent-heading">强调色</div>
          <div className="accent-sub">选择界面的强调色</div>
        </div>
        <div className="accent-current">
          <span className="accent-dot" aria-hidden="true" />
          <span>{accentName(choice)}</span>
          <button className="accent-reset" type="button" onClick={restoreDefault}>恢复默认</button>
        </div>
      </div>

      <div className="accent-swatches">
        <div role="radiogroup" aria-label="强调色预设">
          {PRESETS.map((preset, index) => {
            const selected = choice.kind === "preset" && choice.index === index
            return (
              <span className="accent-swatch-wrap" key={preset.name} data-selected={selected}>
                <button
                  type="button"
                  className="accent-swatch"
                  role="radio"
                  aria-checked={selected}
                  aria-label={preset.name}
                  tabIndex={focusIndex === index ? 0 : -1}
                  data-preset={preset.id}
                  onClick={() => selectPreset(index)}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
                      event.preventDefault()
                      const next = Math.max(0, Math.min(PRESETS.length - 1, focusIndex + (event.key === "ArrowRight" ? 1 : -1)))
                      setFocusIndex(next)
                      if (expanded) closePane()
                      document.querySelector<HTMLElement>(`#accent-radio-${next}`)?.focus()
                    } else if (event.key === "Home") {
                      event.preventDefault()
                      setFocusIndex(0)
                      if (expanded) closePane()
                      document.querySelector<HTMLElement>("#accent-radio-0")?.focus()
                    } else if (event.key === "End") {
                      event.preventDefault()
                      setFocusIndex(PRESETS.length - 1)
                      if (expanded) closePane()
                      document.querySelector<HTMLElement>(`#accent-radio-${PRESETS.length - 1}`)?.focus()
                    } else if (event.key === " " || event.key === "Enter") {
                      event.preventDefault()
                      selectPreset(index)
                    }
                  }}
                  id={`accent-radio-${index}`}
                >
                  <span className="accent-ring" aria-hidden="true" />
                  <IconCheck className="accent-check" size={16} />
                </button>
              </span>
            )
          })}
        </div>

        <span className="accent-swatch-wrap" data-expanded={expanded}>
          <button
            ref={customRef}
            type="button"
            className="accent-custom"
            aria-label="自定义强调色"
            aria-expanded={expanded}
            aria-controls="hark-accent-spectrum"
            onClick={togglePane}
          >
            <span className="accent-ring" aria-hidden="true" />
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path d="M7 2v10M2 7h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        </span>
      </div>

      {expanded && createPortal(
        <div
          ref={paneRef}
          id="hark-accent-spectrum"
          className="accent-spectrum"
          role="group"
          aria-label="自定义强调色调色盘"
          data-focus-trap-portal
          style={{ "--plane-hue": String(draft.h), "--draft-color": draftHex } as CSSProperties}
        >
          <div
            ref={hueTrackRef}
            className="accent-spectrum-track"
            onPointerDown={onHuePointerDown}
            onPointerMove={onHuePointerMove}
            onPointerUp={onHuePointerUp}
            onPointerCancel={() => {
              if (!hueDragging.current) return
              hueDragging.current = false
              revertDraft()
            }}
          >
            <div
              ref={hueHandleRef}
              role="slider"
              tabIndex={0}
              aria-label="自定义强调色色相"
              aria-valuemin={0}
              aria-valuemax={360}
              aria-valuenow={Math.round(ariaHue)}
              aria-valuetext={`${nameForHex(draftHex)} ${draftHex}，色相 ${Math.round(ariaHue)}°`}
              className="accent-spectrum-handle accent-hue-handle"
              style={{ "--hue-x": `${(draft.h / 360) * 100}%` } as CSSProperties}
              onKeyDown={onHueKey}
            />
          </div>

          <div
            ref={planeRef}
            className="accent-plane"
            onPointerDown={(event) => {
              planeDragging.current = true
              event.currentTarget.setPointerCapture(event.pointerId)
              previewHex(planePointerHex(event.clientX, event.clientY))
            }}
            onPointerMove={(event) => {
              if (planeDragging.current) previewHex(planePointerHex(event.clientX, event.clientY))
            }}
            onPointerUp={(event) => {
              if (!planeDragging.current) return
              planeDragging.current = false
              commitHex(planePointerHex(event.clientX, event.clientY))
            }}
            onPointerCancel={() => {
              if (!planeDragging.current) return
              planeDragging.current = false
              revertDraft()
            }}
          >
            <div
              className="accent-plane-handle"
              role="slider"
              tabIndex={0}
              aria-label="自定义强调色饱和度与明度"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={ariaSV.s}
              aria-valuetext={`饱和度 ${ariaSV.s}%，明度 ${ariaSV.l}%，${draftHex}（${nameForHex(draftHex)}）`}
              style={
                {
                  "--plane-x": `${draft.s * 100}%`,
                  "--plane-y": `${(1 - draft.l) * 100}%`,
                } as CSSProperties
              }
              onKeyDown={onPlaneKey}
            />
          </div>

          <div className="accent-custom-row">
            <span className="accent-preview" aria-hidden="true" />
            <div className="accent-hex-field">
              <label htmlFor="accent-hex-input">HEX</label>
              <div className="accent-hex-input" data-invalid={hexInvalid}>
                <span aria-hidden="true">#</span>
                <input
                  ref={hexInputRef}
                  id="accent-hex-input"
                  value={hexText.replace(/^#/, "")}
                  onChange={(event) => {
                    window.clearTimeout(hexTimer.current)
                    setHexText(event.target.value)
                  }}
                  onBlur={submitHex}
                  onKeyDown={(event) => {
                    if (event.key !== "Enter") return
                    event.preventDefault()
                    submitHex()
                  }}
                  onPaste={(event) => {
                    const pasted = event.clipboardData.getData("text").trim()
                    if (!/^#?[0-9a-fA-F]{8}$/.test(pasted)) return
                    event.preventDefault()
                    setHexText(pasted.startsWith("#") ? pasted : `#${pasted}`)
                  }}
                  aria-describedby="accent-hex-hint"
                  aria-invalid={hexInvalid}
                  inputMode="text"
                  spellCheck={false}
                  autoComplete="off"
                  maxLength={7}
                />
              </div>
            </div>
          </div>
          <p className="accent-hint" id="accent-hex-hint" data-error={Boolean(hint)}>{hint || "支持 #RGB 或 #RRGGBB"}</p>
        </div>,
        document.body,
      )}

      <div className="accent-sr-only" aria-live="polite">{announcement}</div>
      {storageError && <p className="accent-storage-error" role="alert">{storageError}</p>}
    </section>
  )
}

function paletteFill(choice: Extract<AccentChoice, { kind: "preset" }>): string {
  const preset = PRESETS[choice.index] ?? PRESETS[0]!
  return preset.light.fill
}
