import type { ReactNode } from "react"

/**
 * One glyph shape. Either a single path, or two states of the same silhouette on the same grid:
 *
 *   `solid`    weight-400 filled form. This is what every component renders.
 *   `outline`  weight-500 contour. Kept in the vendored data because two glyphs are exported as a
 *              state pair of two components rather than one component with a switch: `MSStar` +
 *              `MSStarFill` (saved or not) and `MSCircle` + `MSCircleFill` (the read/unread dot).
 *
 * Both arms are the same drawing at the same grid, so a pair never nudges the layout or changes the
 * bounding box when the state flips.
 */
export interface GlyphShape {
  outline: string
  solid: string
}

export type GlyphSource = string | GlyphShape

export interface GlyphProps {
  size?: number
  className?: string
  "aria-hidden"?: boolean
}

/**
 * Builds an icon component from Material Symbols Rounded path data.
 *
 * The glyphs are drawn on a `0 -960 960 960` grid as filled contours, not as strokes, so there is
 * no `stroke-width` to drift between browsers and no line-cap to disagree with the corner curves.
 *
 * `fillRule: "evenodd"` matters for the solid arm too: several Material `-fill` glyphs keep a
 * counter (the hole in a folder, the gap in a bell) by drawing an inner contour. Without even-odd
 * those counters disappear and the glyph becomes a blob; with it, the counters stay open and the
 * glyph keeps its silhouette.
 *
 * Sizing is the icon size, not a scaled bounding box: the path is not scaled, so a 16px box renders
 * a glyph whose optical size is 16px.
 *
 * Icons are decorative. A control that needs a name gets it from `aria-label` on the button, so the
 * glyph is hidden from assistive technology.
 *
 * There is deliberately no `outlined` prop. It used to exist and it lied: on a single-path source it
 * did nothing at all, so the one caller that passed it (`<IconCircle outlined />`) was asking for a
 * change it never got, while the star ignored the state prop it did have. A glyph either renders one
 * arm, or it is exported as a pair of components whose names say which state they draw.
 */
export function createGlyph(displayName: string, source: GlyphSource | GlyphShape) {
  function Icon({ size = 16, className }: GlyphProps) {
    const d = typeof source === "string" ? source : source.solid

    const children: ReactNode = <path d={d} />

    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox="0 -960 960 960"
        fill="currentColor"
        fillRule="evenodd"
        clipRule="evenodd"
        className={className}
        aria-hidden="true"
        focusable="false"
      >
        {children}
      </svg>
    )
  }

  Icon.displayName = displayName
  return Icon
}
