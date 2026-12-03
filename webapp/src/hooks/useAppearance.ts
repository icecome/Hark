import { useCallback, useEffect, useState } from "react"

/** The appearance choices this reader offers. */
export type ThemeMode = "system" | "light" | "dark"
export type ReadingFont = "serif" | "sans"
export type ReadingSize = "s" | "m" | "l"

export interface Appearance {
  theme: ThemeMode
  font: ReadingFont
  size: ReadingSize
}

const STORAGE_KEY = "riven.appearance"
const DEFAULTS: Appearance = { theme: "system", font: "serif", size: "m" }

function load(): Appearance {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULTS
    const parsed = JSON.parse(raw) as Partial<Appearance>
    return {
      theme: parsed.theme === "light" || parsed.theme === "dark" ? parsed.theme : "system",
      font: parsed.font === "sans" ? "sans" : "serif",
      size: parsed.size === "s" || parsed.size === "l" ? parsed.size : "m",
    }
  } catch {
    // A corrupt value is not worth a broken start; the defaults are always valid.
    return DEFAULTS
  }
}

/**
 * Appearance state, persisted locally.
 *
 * These are per-device preferences rather than account settings: the server stores reading state,
 * not how this screen is drawn, and syncing them would need a settings table the API does not have.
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
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(appearance))
    } catch {
      // Private mode can refuse writes; the choice still applies for this session.
    }
  }, [appearance])

  const update = useCallback((next: Partial<Appearance>) => {
    setAppearance((current) => ({ ...current, ...next }))
  }, [])

  return [appearance, update]
}
