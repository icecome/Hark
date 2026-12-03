import type { ReactNode } from "react"

interface GlyphProps {
  size?: number
  className?: string
  "aria-hidden"?: boolean
}

/**
 * Builds an icon component from Material Symbols path data.
 *
 * Material Symbols are drawn on a `0 -960 960 960` grid as filled outlines rather than as strokes.
 * That is what makes the set read as rounded: the corners are curves in the path itself, so they
 * stay soft at 14px where a stroked glyph's mitred joins turn angular.
 *
 * Icons are decorative by default. A control that needs a name gets it from `aria-label` on the
 * button, so the glyph is hidden from assistive technology.
 */
export function createGlyph(displayName: string, ...paths: string[]) {
  function Icon({ size = 16, className }: GlyphProps) {
    const children: ReactNode[] = paths.map((d, index) => <path key={index} d={d} />)

    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox="0 -960 960 960"
        fill="currentColor"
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
