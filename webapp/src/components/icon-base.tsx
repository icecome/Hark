/**
 * One Remix Icon glyph: the shared 24x24 grid plus the inner SVG markup extracted from
 * `remixicon` by `scripts/icons.mjs`.
 *
 * Every glyph is drawn on the same 24x24 grid at one optical line weight and filled with
 * `currentColor`. Rendering each glyph directly on that grid keeps naturally small glyphs
 * (plus, chevron, xmark) at their intended size next to wide glyphs (tray, folder) and needs
 * no per-symbol rescaling.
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

/** Builds an icon component from one vendored Remix Icon glyph. */
export function createGlyph(displayName: string, source: GlyphSource) {
  const body = source.body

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
        dangerouslySetInnerHTML={{ __html: body }}
      />
    )
  }

  Icon.displayName = displayName
  return Icon
}
