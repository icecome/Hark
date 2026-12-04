import { useCallback, useEffect, useState } from "react"

import { applyAccent, type AccentChoice } from "../lib/accent"

/** The appearance choices this reader offers. */
export type ThemeMode = "system" | "light" | "dark"
export type ReadingFont = "serif" | "sans"
export type ReadingSize = "s" | "m" | "l"

export interface Appearance {
  theme: ThemeMode
  font: ReadingFont
  size: ReadingSize
  accent: AccentChoice
}

const STORAGE_KEY = "riven.appearance"
const DEFAULTS: Appearance = { theme: "system", font: "serif", size: "m", accent: { kind: "preset", index: 0 } }

function load(): Appearance {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULTS
    const parsed = JSON.parse(raw) as Partial<Appearance>
    const stored = parsed.accent
    // Old saves have no accent. Accept only shapes this app can render; a corrupt value falls
    // back to the default instead of breaking the whole settings screen.
    const accent: AccentChoice =
      stored && stored.kind === "preset" && Number.isInteger(stored.index) && stored.index >= 0 && stored.index < 7
        ? { kind: "preset", index: stored.index }
        : stored && stored.kind === "custom" && Number.isFinite(stored.hue)
          ? { kind: "custom", hue: ((stored.hue % 360) + 360) % 360 }
          : DEFAULTS.accent
    return {
      theme: parsed.theme === "light" || parsed.theme === "dark" ? parsed.theme : "system",
      font: parsed.font === "sans" ? "sans" : "serif",
      size: parsed.size === "s" || parsed.size === "l" ? parsed.size : "m",
      accent,
    }
  } catch {
    // A corrupt value is not worth a broken start; the defaults are always valid.
    return DEFAULTS
  }
}

function isDark(theme: ThemeMode): boolean {
  if (theme === "dark") return true
  if (theme === "light") return false
  return window.matchMedia("(prefers-color-scheme: dark)").matches
}

/**
 * Appearance state, persisted locally.
 *
 * These are per-device preferences rather than account settings: the server stores reading state,
 * not how this screen is drawn, and syncing them would need a settings table the API does not have.
 * The accent lives in the same key so ErrorBoundary's reset clears all four choices at once.
 */
export function useAppearance(): [Appearance, (next: Partial<Appearance>) => void] {
  const [appearance, setAppearance] = useState<Appearance>(load)

  useEffect(() => {
    const root = document.documentElement
    if (appearance.theme === "system") {
      delete root.dataset.theme
    } else {
      root.dataset.theme = appearance.theme
    }

    const paint = () => applyAccent(appearance.accent, isDark(appearance.theme) ? "dark" : "light")
    paint()
    // "Follow system" changes the paper under the accent, so the derived roles must be rewritten
    // when the OS flips while the app is open.
    const media = window.matchMedia("(prefers-color-scheme: dark)")
    media.addEventListener("change", paint)
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(appearance))
    } catch {
      // Private mode can refuse writes; the choice still applies for this session.
    }
    return () => media.removeEventListener("change", paint)
  }, [appearance])

  const update = useCallback((next: Partial<Appearance>) => {
    setAppearance((current) => ({ ...current, ...next }))
  }, [])

  return [appearance, update]
}
