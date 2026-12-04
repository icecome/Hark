import { useEffect, useLayoutEffect, useRef, useState } from "react"

import {
  PRESETS,
  accentName,
  applyAccent,
  paletteFor,
  snapIndex,
  type AccentChoice,
} from "../lib/accent"
import { IconCheck } from "./icons"
import { useToast } from "./Toast"

const STORAGE_PROBE = "riven.accent-probe"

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

/**
 * The accent row of the appearance pane: seven preset radios, one custom button outside the
 * radiogroup, and a hue spectrum that is only mounted open.
 */
export function AccentPicker({
  choice,
  onChange,
}: {
  choice: AccentChoice
  onChange: (next: AccentChoice) => void
}) {
  const toast = useToast()
  const [focusIndex, setFocusIndex] = useState(choice.kind === "preset" ? choice.index : 0)
  const [expanded, setExpanded] = useState(false)
  const [hue, setHue] = useState(choice.kind === "custom" ? choice.hue : 0)
  /** aria-valuenow follows commits and keys, never individual pointer frames. */
  const [ariaHue, setAriaHue] = useState(choice.kind === "custom" ? choice.hue : 0)
  const [storageError, setStorageError] = useState("")
  const customRef = useRef<HTMLButtonElement | null>(null)
  const sliderRef = useRef<HTMLDivElement | null>(null)
  const trackRef = useRef<HTMLDivElement | null>(null)
  const keyboardTimer = useRef(0)
  const dragging = useRef(false)
  const [themeKind, setThemeKind] = useState<"light" | "dark">(currentTheme)

  // Swatch paints follow the effective theme, including a system flip while the pane is open.
  useEffect(() => {
    setThemeKind(currentTheme())
    const media = window.matchMedia("(prefers-color-scheme: dark)")
    const update = () => setThemeKind(currentTheme())
    media.addEventListener("change", update)
    return () => media.removeEventListener("change", update)
  })

  useLayoutEffect(() => {
    if (expanded) sliderRef.current?.focus({ preventScroll: true })
  }, [expanded])

  useEffect(() => () => window.clearTimeout(keyboardTimer.current), [])

  useEffect(() => {
    if (choice.kind !== "custom") return
    setHue(choice.hue)
    setAriaHue(choice.hue)
  }, [choice])

  // The spectrum is closer to the user than the settings dialog: consume Esc before the dialog's
  // window listener does, and give focus back to the custom button.
  useEffect(() => {
    if (!expanded) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      const modal = document.querySelector('.overlay [role="dialog"][aria-modal="true"]')
      if (modal && event.target instanceof Node && modal.contains(event.target)) return
      event.stopPropagation()
      event.preventDefault()
      setExpanded(false)
      customRef.current?.focus({ preventScroll: true })
    }
    document.addEventListener("keydown", onKey, true)
    return () => document.removeEventListener("keydown", onKey, true)
  }, [expanded])

  function commit(next: AccentChoice) {
    if (!storageWorks()) setStorageError("浏览器拒绝写入本地存储，本次选择只在当前页面有效。")
    else setStorageError("")
    onChange(next)
  }

  function selectPreset(index: number) {
    setFocusIndex(index)
    commit({ kind: "preset", index })
    // Preset clicks are silent: the screen already changed under the reader's eyes.
  }

  function restoreDefault() {
    setFocusIndex(0)
    setExpanded(false)
    commit({ kind: "preset", index: 0 })
    toast.notify("已恢复默认强调色")
  }

  /** Live preview only — no localStorage write until the silence timer or pointerup. */
  function preview(nextHue: number) {
    const value = Math.max(0, Math.min(360, nextHue))
    setHue(value)
    applyAccent({ kind: "custom", hue: value }, currentTheme())
  }

  function commitKeyboard(nextHue: number) {
    const value = Math.max(0, Math.min(360, nextHue))
    preview(value)
    setAriaHue(value)
    window.clearTimeout(keyboardTimer.current)
    // Holding an arrow key fires ~30 times/second; localStorage is synchronous, so coalesce.
    keyboardTimer.current = window.setTimeout(() => commit({ kind: "custom", hue: value }), 200)
  }

  function hueFromPointer(clientX: number): number {
    const rect = trackRef.current?.getBoundingClientRect()
    if (!rect || rect.width === 0) return hue
    const raw = Math.max(0, Math.min(360, ((clientX - rect.left) / rect.width) * 360))
    const preset = snapIndex(raw)
    return preset === null ? raw : paletteFor({ kind: "preset", index: preset }).hue
  }

  return (
    <section className="accent-picker" aria-labelledby="accent-heading">
      <div className="accent-head">
        <div>
          <div className="accent-title" id="accent-heading">强调色</div>
          <div className="accent-sub">选择应用界面的强调色</div>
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
                  style={{ backgroundColor: preset[themeKind].swatch }}
                  onClick={() => selectPreset(index)}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
                      event.preventDefault()
                      const next = Math.max(0, Math.min(PRESETS.length - 1, focusIndex + (event.key === "ArrowRight" ? 1 : -1)))
                      setFocusIndex(next)
                      sliderRef.current?.blur()
                      document.querySelector<HTMLElement>(`#accent-radio-${next}`)?.focus()
                    } else if (event.key === "Home") {
                      event.preventDefault()
                      setFocusIndex(0)
                      document.querySelector<HTMLElement>("#accent-radio-0")?.focus()
                    } else if (event.key === "End") {
                      event.preventDefault()
                      setFocusIndex(PRESETS.length - 1)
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
            aria-controls="riven-accent-spectrum"
            onClick={() => setExpanded((open) => !open)}
          >
            <span className="accent-ring" aria-hidden="true" />
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
              <path d="M7 2v10M2 7h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        </span>
      </div>

      <div className="accent-spectrum" id="riven-accent-spectrum" hidden={!expanded}>
        <div
          ref={trackRef}
          className="accent-spectrum-track"
          onPointerDown={(event) => {
            dragging.current = true
            event.currentTarget.setPointerCapture(event.pointerId)
            preview(hueFromPointer(event.clientX))
          }}
          onPointerMove={(event) => {
            if (dragging.current) preview(hueFromPointer(event.clientX))
          }}
          onPointerUp={(event) => {
            if (!dragging.current) return
            dragging.current = false
            const value = hueFromPointer(event.clientX)
            setAriaHue(value)
            commit({ kind: "custom", hue: value })
          }}
          onPointerCancel={() => {
            if (!dragging.current) return
            dragging.current = false
            commit({ kind: "custom", hue })
          }}
        >
          <div
            ref={sliderRef}
            className="accent-spectrum-handle"
            role="slider"
            tabIndex={0}
            aria-label="自定义强调色色相"
            aria-valuemin={0}
            aria-valuemax={360}
            aria-valuenow={Number(ariaHue.toFixed(1))}
            aria-valuetext={accentName(choice.kind === "custom" ? choice : { kind: "custom", hue: ariaHue })}
            style={{ left: `${(hue / 360) * 100}%` }}
            onKeyDown={(event) => {
              const step = event.shiftKey ? 1 : 4
              if (event.key === "ArrowRight") commitKeyboard(hue + step)
              else if (event.key === "ArrowLeft") commitKeyboard(hue - step)
              else if (event.key === "PageUp") commitKeyboard(hue + 30)
              else if (event.key === "PageDown") commitKeyboard(hue - 30)
              else if (event.key === "Home") commitKeyboard(0)
              else if (event.key === "End") commitKeyboard(360)
              else return
              event.preventDefault()
            }}
          />
        </div>
        <p className="accent-hint">方向键 4°，按住 Shift 为 1°，PageUp/PageDown 为 30°。指针调色会吸附到相近预设。</p>
      </div>

      {storageError && <p className="accent-storage-error" role="alert">{storageError}</p>}
    </section>
  )
}
