/**
 * Accent theming: seven hand-tuned palettes plus a derivation path for an arbitrary hue.
 *
 * The numbers here are the ones `scripts/verify-accent.mjs` checks; the script is the authority,
 * this module is the runtime copy. A preset is a whole set of roles, never a single hex — swapping
 * only `--rs-brand` would break contrast on surfaces the old value was tuned for.
 *
 * Storage is deliberately in `riven.appearance` (see useAppearance): accent changes how the screen
 * is drawn, not what the account sees, and ErrorBoundary resets that one key.
 */

export type AccentChoice =
  | { kind: "preset"; index: number }
  | { kind: "custom"; hue: number }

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
  name: string
  /** Registration hue, used for the spectrum handle readout only. */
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

function hslToHex(h: number, s: number, l: number): string {
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  const to = (x: number) => Math.round(255 * x).toString(16).padStart(2, "0")
  return `#${to(f(0))}${to(f(8))}${to(f(4))}`
}

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const [r, g, b] = unitRgb(hex)
  const mx = Math.max(r, g, b)
  const mn = Math.min(r, g, b)
  const d = mx - mn
  const l = (mx + mn) / 2
  if (d === 0) return { h: 0, s: 0, l }
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn)
  return { h: hueOf(hex), s, l }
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
  { name: "蓝", hue: 208, inkL: "#005A9E", inkD: "#57AEFF", fillL: "#0075DB", fillD: "#299BFF", swD: "#1492FF", cL: "#EBF5FF", cD: "#1F3951" },
  { name: "青", hue: 190, inkL: "#006F85", inkD: "#00BBE0", fillL: "#008099", fillD: "#29DBFF", swD: "#009DBD", cL: "#EBFCFF", cD: "#1D464E" },
  { name: "绿", hue: 145, inkL: "#15753D", inkD: "#22C365", fillL: "#188646", fillD: "#49DF87", swD: "#1DA556", cL: "#EEFCF4", cD: "#1B462D" },
  { name: "琥珀", hue: 40, inkL: "#8A5C00", inkD: "#E69900", fillL: "#9E6900", fillD: "#FFB829", swD: "#C78500", cL: "#FFF8EB", cD: "#4A3B1C" },
  { name: "红", hue: 0, inkL: "#A80000", inkD: "#FF8585", fillL: "#EB0000", fillD: "#FF2929", swD: "#FF5252", cL: "#FFEBEB", cD: "#511F1F" },
  { name: "紫", hue: 280, inkL: "#68198F", inkD: "#CE93EC", fillL: "#AB45DE", fillD: "#B152E0", swD: "#BE70E6", cL: "#F7EEFC", cD: "#411F51" },
  { name: "灰", hue: 0, inkL: "#545454", inkD: "#ABABAB", fillL: "#757575", fillD: "#949494", swD: "#8F8F8F", cL: "#F5F5F5", cD: "#383838" },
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

/** The seven presets, in the only order they may appear in the picker. */
export const PRESETS: AccentPalette[] = ROWS.map((row) => ({
  name: row.name,
  hue: row.hue,
  light: tokens(row.inkL, row.fillL, row.cL, row.fillL, false),
  dark: tokens(row.inkD, row.fillD, row.cD, row.swD, true),
}))

/** Snap centres come from the *ink* hex, not from the registration hue. Grey has no hue. */
const SNAP_CENTRES = PRESETS.filter((p) => chromaOf(p.light.accent) > 0.02).map((p) => ({
  index: PRESETS.indexOf(p),
  h: hueOf(p.light.accent),
}))

const SNAP_TOLERANCE = 6

/** Pointer commits snap within ±6°; keyboard moves deliberately do not. */
export function snapIndex(hue: number): number | null {
  const h = ((hue % 360) + 360) % 360
  for (const center of SNAP_CENTRES) {
    const d = Math.abs(h - center.h)
    if (Math.min(d, 360 - d) <= SNAP_TOLERANCE + 1e-9) return center.index
  }
  return null
}

/** Palette for one choice. Custom hues derive a full set; snapped pointers store a preset instead. */
export function paletteFor(choice: AccentChoice): AccentPalette {
  if (choice.kind === "preset") {
    return PRESETS[choice.index] ?? PRESETS[0]!
  }

  const h = ((choice.hue % 360) + 360) % 360
  const s = 1
  const inkL = anchor(h, s, 0.33, (x) => minOver(x, LIGHT_PAPERS) >= 4.5 + MARGIN)
  const inkD = anchor(h, s, 0.58, (x) => minOver(x, DARK_PAPERS) >= 4.5 + MARGIN)
  const fillL = anchor(h, s, 0.42, (x) => contrast("#FFFFFF", x) >= 4.5 + MARGIN)
  const fillD = anchor(h, s, 0.58, (x) => contrast("#0A0A0A", x) >= 4.5 + MARGIN)
  const swD = anchor(h, s, 0.6, (x) => minOver(x, DARK_PAPERS) >= 3 + MARGIN && contrast("#0A0A0A", x) >= 4.5 + MARGIN)
  const cL = scan(h, s * 0.3, (x) => contrast(inkL, x) >= 4.5 + MARGIN, "max")
  const cD = scan(h, s * 0.28, (x) => contrast(inkD, x) >= 4.5 + MARGIN, "min")

  const nearest = PRESETS.reduce<{ index: number; distance: number }>((best, preset, index) => {
    const d = Math.abs(h - preset.hue)
    const distance = Math.min(d, 360 - d)
    return distance < best.distance ? { index, distance } : best
  }, { index: 0, distance: 361 })

  const name = nearest.distance <= 30 ? PRESETS[nearest.index]!.name : "自定义"
  return {
    name,
    hue: h,
    light: tokens(inkL, fillL, cL, fillL, false),
    dark: tokens(inkD, fillD, cD, swD, true),
  }
}

/** Human-readable name for the readout row and the slider's aria-valuetext. */
export function accentName(choice: AccentChoice): string {
  const palette = paletteFor(choice)
  return choice.kind === "custom" ? `${palette.name} ${choice.hue.toFixed(1)}°` : palette.name
}

/** Writes one theme's roles as inline custom properties on :root. Inline wins over tokens.css. */
export function applyAccent(choice: AccentChoice, theme: ThemeKind): void {
  const palette = paletteFor(choice)
  const t = theme === "dark" ? palette.dark : palette.light
  const root = document.documentElement
  const values: Record<string, string> = {
    "--rs-accent": t.accent,
    "--rs-accent-fill": t.fill,
    "--rs-accent-fill-hover": t.fillHover,
    "--rs-accent-fill-press": t.fillPress,
    "--rs-on-brand": t.onBrand,
    "--rs-accent-container": t.container,
    "--rs-on-brand-container": t.onContainer,
    "--rs-accent-swatch": t.swatch,
    "--rs-brand-soft": t.soft,
    "--rs-brand-ring": t.ring,
  }
  for (const [name, value] of Object.entries(values)) root.style.setProperty(name, value)
}
