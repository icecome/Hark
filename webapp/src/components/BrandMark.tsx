/**
 * The Hark mark: a lowercase h whose shoulder is an arc.
 *
 * Drawn inline rather than loaded from `public/hark.svg` so the stroke can be `currentColor`. The
 * sidebar tile paints it with `--hs-on-brand`, which is white on the light theme and near-black on
 * the dark one — the accent fill is bright there, so a hard-coded white stroke would disappear into
 * it. The file in `public/` is the same geometry with white strokes, for use as a favicon and an
 * app icon where the tile is the logo's own colour.
 *
 * The geometry is documented in that file; both must stay in step.
 */
export function BrandMark({ size = 27 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 512 512"
      width={size}
      height={size}
      role="img"
      aria-label="Hark"
      fill="none"
      stroke="currentColor"
      strokeWidth={58}
      strokeLinecap="round"
    >
      <path d="M172 112V400" />
      <path d="M172 244a84 84 0 0 1 168 0v156" />
    </svg>
  )
}
