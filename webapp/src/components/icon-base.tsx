import type { ReactNode } from "react"

/**
 * One glyph shape. Either a single path, or two states of the same silhouette on the same grid:
 *
 *   `solid`    weight-400 filled form. This is the default.
 *   `outline`  weight-500 contour. Used where a fill would hide the state it shows, or when a
 *              caller explicitly asks for the lighter arm.
 *
 * Both are the same drawing at the same grid, so switching never nudges the layout or changes the
 * bounding box. The outline is the heavier of the two available contours, not the thinner: a
 * hairline outline was the reason the set read as weightless at 13-16px.
 */
export interface GlyphShape {
  outline: string
  solid: string
}

export type GlyphSource = string | GlyphShape

export interface GlyphProps {
  size?: number
  className?: string
  /**
   * Draws the outline arm instead of the solid one. Everything defaults to solid: at the sizes this
   * interface uses (13-20px) a contour looks thin next to the text, and the visual weight has to
   * match the label it sits beside.
   *
   * The state of a control (selected row, chosen theme, starred) is carried by the container — the
   * accent plate and the accent ink — not by switching arms, so both states are the same mass.
   */
  outlined?: boolean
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
 * a glyph whose optical size is 16px. Sizes stay on the 4px grid where the container allows it.
 *
 * Icons are decorative. A control that needs a name gets it from `aria-label` on the button, so the
 * glyph is hidden from assistive technology.
 */
export function createGlyph(displayName: string, source: GlyphSource | GlyphShape) {
  function Icon({ size = 16, className, outlined = false }: GlyphProps) {
    let d: string
    if (typeof source === "string") {
      d = source
    } else if ("outline" in source && "solid" in source) {
      d = outlined ? source.outline : source.solid
    } else {
      d = (source as GlyphShape).solid
    }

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
