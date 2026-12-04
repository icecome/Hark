import { useState } from "react"

import { initialOf } from "../lib/format"

interface FeedAvatarProps {
  /** The icon URL, empty when the feed has none. */
  src: string
  /** The label to take the fallback initial from. */
  title: string
  /** Size and shape come from the caller's class; the component only decides image vs initial. */
  className: string
  textClassName: string
}

/**
 * A feed's icon, with the title's initial as the fallback.
 *
 * The fallback exists for two different reasons and both matter: the feed may have no icon at all,
 * and — because the browser loads the icon straight from the publisher — the URL may be valid but
 * the image may no longer be there. Without an onError the second case renders a broken image,
 * which looks like a bug in this app rather than a site that moved.
 *
 * The failed state is per mount, not stored: a reload retries the URL, which is what the reader
 * wants after a site fixes its icon.
 */
export function FeedAvatar({ src, title, className, textClassName }: FeedAvatarProps) {
  const [broken, setBroken] = useState(false)

  if (src && !broken) {
    return <img className={className} src={src} alt="" loading="lazy" onError={() => setBroken(true)} />
  }
  return (
    <span className={`${className} ${textClassName}`} aria-hidden>
      {initialOf(title)}
    </span>
  )
}
