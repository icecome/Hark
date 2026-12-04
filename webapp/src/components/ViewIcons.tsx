import { IconImage, IconSocial, IconText, IconVideo } from "./icons"

/**
 * The glyph for one view tab.
 *
 * One table for both places that draw the set — the rail's filter row and the edit sheet's view
 * picker — so the same view can never be a conversation bubble in one and a dot in the other.
 *
 * These have to be recognisable at a glance: "social" is a conversation, not a dot. A circle is
 * ambiguous next to the unread dot in the list, which is exactly the confusion this set avoids.
 *
 * A view glyph carries no state and never changes shape. Selection is the accent plate and the
 * accent ink on the button, so all four read as one filled set and nothing doubles as both
 * "outline" and "filled" depending on the row.
 */
export function ViewIcon({ value, size = 16 }: { value: number; size?: number }) {
  switch (value) {
    case 1:
      return <IconSocial size={size} />
    case 2:
      return <IconImage size={size} />
    case 3:
      return <IconVideo size={size} />
    default:
      return <IconText size={size} />
  }
}
