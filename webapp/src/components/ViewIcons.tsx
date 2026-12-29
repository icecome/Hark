import { IconArticle, IconImage, IconSocial, IconVideo } from "./icons"

/**
 * The glyph for one view tab.
 *
 * One table for both places that draw the set — the rail's filter row and the edit sheet's view
 * picker — so the same view can never be a conversation bubble in one and a document in the other.
 *
 * `filled` follows the button's `aria-pressed` state: the selected view is the Fill glyph and the
 * unselected views are its Line counterpart, from the same Remix Icon base name and 24x24 grid.
 */
export function ViewIcon({
  value,
  size = 16,
  filled = false,
}: {
  value: number
  size?: number
  filled?: boolean
}) {
  switch (value) {
    case 1:
      return <IconSocial size={size} filled={filled} />
    case 2:
      return <IconImage size={size} filled={filled} />
    case 3:
      return <IconVideo size={size} filled={filled} />
    default:
      return <IconArticle size={size} filled={filled} />
  }
}
