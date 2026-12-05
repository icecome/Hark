import { useCallback, useEffect, useState } from "react"

import { PRESETS, applyAccent, legacyHueToHex, normalizeHex, type AccentChoice } from "../lib/accent"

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

const STORAGE_KEY = "hark.appearance"
const DEFAULTS: Appearance = { theme: "system", font: "serif", size: "m", accent: { kind: "preset", index: 0 } }

/**
 * Bumped whenever the meaning of a stored value changes. A record written without it predates the
 * five-preset palette, so only those go through the legacy mapping below.
 */
const SCHEMA_VERSION = 2

/**
 * Only this function reads the old seven-preset indices and the old numeric hue. Everything above
 * it works with `{preset,index}` / `{custom,hex}` only; migration is a boundary, not a shared format.
 *
 * `version` is what makes that boundary work in both directions. Without it the mapping below also
 * applies to values this build wrote, and since a current preset is stored in exactly the same
 * shape as a legacy one (`{kind:"preset",index}`), choosing 紫 came back as 青 on the next load.
 */
function loadAccent(stored: unknown, version: number): AccentChoice {
  if (!stored || typeof stored !== "object") return DEFAULTS.accent
  const value = stored as { kind?: unknown; index?: unknown; hex?: unknown; hue?: unknown }

  if (value.kind === "preset" && Number.isInteger(value.index)) {
    if (version >= SCHEMA_VERSION) {
      const index = value.index as number
      return index >= 0 && index < PRESETS.length ? { kind: "preset", index } : DEFAULTS.accent
    }
    // Old 7 colours map by identity, not by ordinal: 青/琥珀/灰 become custom hexes so they do not
    // jump to another colour, and red/green take the new Phase 1 values.
    const legacy: Record<number, AccentChoice> = {
      0: { kind: "preset", index: 0 }, // 蓝
      1: { kind: "custom", hex: "#008099" }, // 青
      2: { kind: "preset", index: 3 }, // 绿
      3: { kind: "custom", hex: "#9E6900" }, // 琥珀
      4: { kind: "preset", index: 2 }, // 红
      5: { kind: "preset", index: 1 }, // 紫
      6: { kind: "custom", hex: "#757575" }, // 灰
    }
    const migrated = legacy[value.index as number]
    if (migrated) return migrated
    const index = value.index as number
    return index >= 0 && index < PRESETS.length ? { kind: "preset", index } : DEFAULTS.accent
  }

  if (value.kind === "custom" && typeof value.hex === "string") {
    const hex = normalizeHex(value.hex)
    if (hex) return { kind: "custom", hex }
  }

  if (value.kind === "custom" && typeof value.hue === "number" && Number.isFinite(value.hue)) {
    return { kind: "custom", hex: legacyHueToHex(value.hue) }
  }

  return DEFAULTS.accent
}

function load(): Appearance {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULTS
    const parsed = JSON.parse(raw) as Partial<Appearance> & { v?: unknown }
    const version = typeof parsed.v === "number" ? parsed.v : 0
    // A corrupt value falls back to the default instead of breaking the whole settings screen.
    const accent = loadAccent(parsed.accent, version)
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
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...appearance, v: SCHEMA_VERSION }))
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
