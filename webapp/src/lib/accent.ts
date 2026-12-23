/**
 * Accent theming: five hand-tuned palettes plus a derivation path for an arbitrary hex.
 *
 * The numbers here are the ones `scripts/verify-accent.mjs` checks; the script is the authority,
 * this module is the runtime copy. A preset is a whole set of roles, never a single hex — swapping
 * only `--hs-brand` would break contrast on surfaces the old value was tuned for.
 *
 * Storage is deliberately in `hark.appearance` (see useAppearance): accent changes how the screen
 * is drawn, not what the account sees, and ErrorBoundary resets that one key.
 */

export type AccentChoice =
  | { kind: "preset"; index: number }
  | { kind: "custom"; hex: string }

export type ThemeKind = "light" | "dark"

export interface AccentTokens {
  /** Ink: unread dots, focus ring, view icons, external links. */
  accent: string
  /** Filled plate: primary button, switch-on track, swatch fill. */
  fill: string
  fillHover: string
  fillPress: string
  onBrand: string
  container: string
  onContainer: string
  /** Swatch fill on dark surfaces — not the same value as dark fill. */
  swatch: string
  /** Alpha plates derived from the fill hue. */
  soft: string
  ring: string
}

export interface AccentPalette {
  /** Stable slug; the swatch colour lives in CSS under this name, so the picker writes no style. */
  id: string
  name: string
  /** Registration hue, used for nearest-name matching only (not a rendered value). */
  hue: number
  light: AccentTokens
  dark: AccentTokens
}

// ---------------------------------------------------------------- colour math

function lin(c: number): number {
  const x = c / 255
  return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4)
}

function luminance(hex: string): number {
  const h = hex.replace("#", "")
  const r = parseInt(h.slice(0, 2), 16)
  const g = parseInt(h.slice(2, 4), 16)
  const b = parseInt(h.slice(4, 6), 16)
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

function contrast(a: string, b: string): number {
  const x = luminance(a)
  const y = luminance(b)
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** A 套 papers, including the two resolved selected-row values (verify-accent.mjs §14.2). */
const LIGHT_PAPERS = ["#FFFFFF", "#F7F7F7", "#F0F0F0", "#F3F3F3", "#E7E7E7", "#EEEEEE"]
const DARK_PAPERS = ["#252525", "#2D2D2D", "#333333", "#1C1C1C", "#3E3E3E", "#363636"]

function minOver(fg: string, papers: string[]): number {
  return Math.min(...papers.map((paper) => contrast(fg, paper)))
}

/** Tuple return keeps noUncheckedIndexedAccess from turning each channel into number|undefined. */
function unitRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "")
  return [
    parseInt(h.slice(0, 2), 16) / 255,
    parseInt(h.slice(2, 4), 16) / 255,
    parseInt(h.slice(4, 6), 16) / 255,
  ]
}

function hueOf(hex: string): number {
  const [r, g, b] = unitRgb(hex)
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  const d = mx - mn
  if (d === 0) return 0
  let h: number
  if (mx === r) h = (g - b) / d + (g < b ? 6 : 0)
  else if (mx === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return h * 60
}

function chromaOf(hex: string): number {
  const [r, g, b] = unitRgb(hex)
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  const l = (mx + mn) / 2
  const d = mx - mn
  if (d === 0) return 0
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn)
  return s * Math.min(l, 1 - l)
}

/** HSL → #RRGGBB. Exported so the picker's two controls share one colour conversion. */
export function hslToHex(h: number, s: number, l: number): string {
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  const to = (x: number) => Math.round(255 * x).toString(16).padStart(2, "0")
  return `#${to(f(0))}${to(f(8))}${to(f(4))}`
}

/** #RRGGBB → HSL. Exported so the picker reads hue/saturation/lightness from the single draft hex. */
export function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const [r, g, b] = unitRgb(hex)
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  const d = mx - mn
  const l = (mx + mn) / 2
  if (d === 0) return { h: 0, s: 0, l }
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn)
  return { h: hueOf(hex), s, l }
}

/** Accepts #RGB / #RRGGBB, with or without the leading #; rejects alpha and colour names. */
export function normalizeHex(input: string): string | null {
  const body = input.trim().replace(/^#/, "")
  if (!/^(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(body)) return null
  const full = body.length === 3 ? body.split("").map((c) => c + c).join("") : body
  return `#${full.toUpperCase()}`
}

/** Fixed step in HSL lightness, as the spec requires (not a perceptual "darken a bit"). */
function shiftLightness(hex: string, delta: number): string {
  const { h, s, l } = hexToHsl(hex)
  return hslToHex(h, s, Math.max(0, Math.min(1, l + delta)))
}

function rgbAlpha(hex: string, alpha: number): string {
  const h = hex.replace("#", "")
  const r = parseInt(h.slice(0, 2), 16)
  const g = parseInt(h.slice(2, 4), 16)
  const b = parseInt(h.slice(4, 6), 16)
  return `rgb(${r} ${g} ${b} / ${alpha})`
}

/** Same "anchor, then nudge" rule as verify-accent.mjs — an extremum is not a preset. */
function anchor(h: number, s: number, at: number, ok: (hex: string) => boolean): string {
  const first = hslToHex(h, s, at)
  if (ok(first)) return first
  for (let d = 0.002; d <= 0.4; d += 0.002) {
    const lo = hslToHex(h, s, Math.max(0, at - d))
    if (ok(lo)) return lo
    const hi = hslToHex(h, s, Math.min(1, at + d))
    if (ok(hi)) return hi
  }
  return first
}

function scan(h: number, s: number, ok: (hex: string) => boolean, dir: "min" | "max", hi = 0.98): string {
  let found = ""
  for (let i = 0; i <= 1000; i++) {
    const hex = hslToHex(h, s, (i / 1000) * hi)
    if (ok(hex)) {
      if (dir === "min") return hex
      found = hex
    }
  }
  return found || hslToHex(h, s, hi)
}

// ---------------------------------------------------------------- presets

const MARGIN = 0.05

interface PresetRow {
  /** Stable slug the picker uses to select the swatch colour in CSS. */
  id: string
  name: string
  hue: number
  inkL: string
  inkD: string
  fillL: string
  fillD: string
  swD: string
  cL: string
  cD: string
}

const ROWS: PresetRow[] = [
  { id: "blue", name: "蓝", hue: 208, inkL: "#005A9E", inkD: "#57AEFF", fillL: "#0075DB", fillD: "#299BFF", swD: "#1492FF", cL: "#EBF5FF", cD: "#1F3951" },
  { id: "violet", name: "紫", hue: 280, inkL: "#68198F", inkD: "#CE93EC", fillL: "#AB45DE", fillD: "#B152E0", swD: "#BE70E6", cL: "#F7EEFC", cD: "#411F51" },
  { id: "red", name: "红", hue: 4, inkL: "#912018", inkD: "#ec918a", fillL: "#b8281e", fillD: "#e15147", swD: "#e66e65", cL: "#FDECEA", cD: "#4E1F1A" },
  { id: "green", name: "绿", hue: 150, inkL: "#2c6d4d", inkD: "#67c194", fillL: "#36835c", fillD: "#67c194", swD: "#6ec499", cL: "#E9F6EE", cD: "#173B2A" },
  { id: "amber", name: "橙", hue: 24, inkL: "#9e450a", inkD: "#f4904e", fillL: "#c2550c", fillD: "#f28136", swD: "#f3873f", cL: "#FFF1E6", cD: "#4A2C13" },
]

function tokens(ink: string, fill: string, container: string, swatch: string, dark: boolean): AccentTokens {
  // Dark fills get lighter on hover/press, light fills darker; both keep the same 8/16 step.
  const step = dark ? 0.08 : -0.08
  return {
    accent: ink,
    fill,
    fillHover: shiftLightness(fill, step),
    fillPress: shiftLightness(fill, step * 2),
    onBrand: dark ? "#0A0A0A" : "#FFFFFF",
    container,
    onContainer: ink,
    swatch,
    soft: rgbAlpha(fill, dark ? 0.16 : 0.1),
    ring: rgbAlpha(fill, dark ? 0.4 : 0.32),
  }
}

/** The five presets, in the only order they may appear in the picker. */
export const PRESETS: AccentPalette[] = ROWS.map((row) => ({
  id: row.id,
  name: row.name,
  hue: row.hue,
  light: tokens(row.inkL, row.fillL, row.cL, row.fillL, false),
  dark: tokens(row.inkD, row.fillD, row.cD, row.swD, true),
}))

/** Colour name for a hex. Grey has no hue: without this guard #757575 would be called 红. */
export function nameForHex(hex: string): string {
  if (chromaOf(hex) < 0.02) return "自定义"
  const h = hexToHsl(hex).h
  const nearest = PRESETS.reduce<{ index: number; distance: number }>((best, preset, index) => {
    const d = Math.abs(h - preset.hue)
    const distance = Math.min(d, 360 - d)
    return distance < best.distance ? { index, distance } : best
  }, { index: 0, distance: 361 })
  return nearest.distance <= 30 ? PRESETS[nearest.index]!.name : "自定义"
}

/** Palette for one choice. A custom hex derives a whole set from its own hue and saturation. */
// Derived palettes are cached per hex. `anchor` and `scan` sample up to a thousand lightness
// steps each and the picker asks for a palette on every pointer move while the spectrum is being
// dragged, so the same hex was recomputed dozens of times per second. The cache is unbounded in
// principle and bounded in practice: it only grows with distinct hexes the reader has painted.
const derivedCache = new Map<string, AccentPalette>()

export function paletteFor(choice: AccentChoice): AccentPalette {
  if (choice.kind === "preset") {
    return PRESETS[choice.index] ?? PRESETS[0]!
  }

  const cached = derivedCache.get(choice.hex)
  if (cached) return cached

  const { h, s } = hexToHsl(choice.hex)
  const inkL = anchor(h, s, 0.33, (x) => minOver(x, LIGHT_PAPERS) >= 4.5 + MARGIN)
  const inkD = anchor(h, s, 0.58, (x) => minOver(x, DARK_PAPERS) >= 4.5 + MARGIN)
  const fillL = anchor(h, s, 0.42, (x) => contrast("#FFFFFF", x) >= 4.5 + MARGIN)
  const fillD = anchor(h, s, 0.58, (x) => contrast("#0A0A0A", x) >= 4.5 + MARGIN)
  const swD = anchor(h, s, 0.6, (x) => minOver(x, DARK_PAPERS) >= 3 + MARGIN && contrast("#0A0A0A", x) >= 4.5 + MARGIN)
  const cL = scan(h, s * 0.3, (x) => contrast(inkL, x) >= 4.5 + MARGIN, "max")
  const cD = scan(h, s * 0.28, (x) => contrast(inkD, x) >= 4.5 + MARGIN, "min")

  const palette: AccentPalette = {
    // A derived palette has no swatch in the picker, so it has no slug: the swatch colours are
    // declared per preset in CSS and there is nothing to select for an arbitrary hex.
    id: "",
    name: nameForHex(choice.hex),
    hue: h,
    light: tokens(inkL, fillL, cL, fillL, false),
    dark: tokens(inkD, fillD, cD, swD, true),
  }
  derivedCache.set(choice.hex, palette)
  return palette
}

/** Human-readable name for the readout row and the sliders' aria-valuetext. */
export function accentName(choice: AccentChoice): string {
  const palette = paletteFor(choice)
  return choice.kind === "custom" ? `${palette.name} ${choice.hex.toUpperCase()}` : palette.name
}

/**
 * Old saves stored a hue instead of a hex. Reuse the original s=1 algorithm and keep its light
 * fill as the migration hex, so an old custom colour keeps its identity under the new rules.
 */
export function legacyHueToHex(hue: number): string {
  const h = ((hue % 360) + 360) % 360
  const fill = anchor(h, 1, 0.42, (x) => contrast("#FFFFFF", x) >= 4.5 + MARGIN)
  return normalizeHex(fill) ?? "#0075DB"
}

/** Writes one theme's roles as inline custom properties on :root. Inline wins over tokens.css. */
export function applyAccent(choice: AccentChoice, theme: ThemeKind): void {
  const palette = paletteFor(choice)
  const t = theme === "dark" ? palette.dark : palette.light
  const root = document.documentElement
  const values: Record<string, string> = {
    "--hs-accent": t.accent,
    "--hs-accent-fill": t.fill,
    "--hs-accent-fill-hover": t.fillHover,
    "--hs-accent-fill-press": t.fillPress,
    "--hs-on-brand": t.onBrand,
    "--hs-accent-container": t.container,
    "--hs-on-brand-container": t.onContainer,
    "--hs-accent-swatch": t.swatch,
    "--hs-brand-soft": t.soft,
    "--hs-brand-ring": t.ring,
  }
  for (const [name, value] of Object.entries(values)) root.style.setProperty(name, value)
}
