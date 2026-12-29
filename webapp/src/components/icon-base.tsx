/**
 * One SF Symbol: the symbol's own viewBox plus the inner SVG markup extracted from
 * `sf-symbols-lib` by `scripts/icons.mjs`.
 *
 * Symbols are monochrome outlines filled with `currentColor`. Each keeps its own bounding box, so
 * a wide glyph (tray, folder) keeps its proportions inside the square box a control reserves for
 * it; the default `preserveAspectRatio` centres it instead of stretching it.
 *
 * The markup is injected with `dangerouslySetInnerHTML` because parsing dozens of path strings
 * into JSX elements at every render would be pointless work for static data generated in-repo.
 */
export interface GlyphShape {
  viewBox: string
  body: string
}

export type GlyphSource = GlyphShape

export interface GlyphProps {
  size?: number
  className?: string
  "aria-hidden"?: boolean
}

/** Builds an icon component from one vendored SF Symbol. */
export function createGlyph(displayName: string, source: GlyphSource) {
  function Icon({ size = 16, className }: GlyphProps) {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox={source.viewBox}
        fill="currentColor"
        className={className}
        aria-hidden="true"
        focusable="false"
        dangerouslySetInnerHTML={{ __html: source.body }}
      />
    )
  }

  Icon.displayName = displayName
  return Icon
}
