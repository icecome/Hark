import { useEffect, useState } from "react"

/** The referrer policies to try, in order. */
const POLICIES = ["no-referrer", "origin"] as const

interface EntryImageProps {
  /** The picture URL from the entry. Empty means the entry has none. */
  src: string
  className: string
  /** Rendered instead of the picture when it is missing or fails to load. */
  fallback: React.ReactNode
  alt?: string
}

/**
 * A picture from a feed, with a fallback for the ways it can fail to appear.
 *
 * An entry with no picture is one case; an entry whose picture is hotlink-protected is the other,
 * and it is the more common one. The two big hosts in this fixture set want opposite headers:
 * bilibili's image CDN answers 403 when the request carries this reader's origin, while sspai's
 * cdnfile host answers 403 when it carries none at all. So the policy is not a constant — the
 * first attempt sends no referer (the more private of the two), and a failure retries with the
 * origin. Only when both fail does the tile show its plate.
 *
 * A broken-image glyph is worse than a plate: it looks like a bug in this app rather than like a
 * publisher refusing the request, and on a wall of twenty crops it is all the eye sees.
 *
 * The attempt counter resets when the URL changes: the list re-renders on every read toggle, and a
 * component that kept its failure across a new `src` would never show the new picture.
 *
 * The two policies are only worth a second request when the first one could have been the reason.
 * A proxy URL (`/api/v1/icon?u=…`) is fetched by this server with the publisher's own Referer, so
 * the browser's policy changes nothing about it — and a retry there costs a second round trip for
 * an answer that is already known. Those get one attempt, which is what keeps a 502'd tile from
 * being requested twice.
 */
export function EntryImage({ src, className, fallback, alt = "" }: EntryImageProps) {
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    setAttempt(0)
  }, [src])

  const proxied = src.startsWith("/api/v1/icon")
  const policy = POLICIES[attempt]

  if (!src || !policy) return <>{fallback}</>

  return (
    <img
      className={className}
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy={policy}
      onError={() => {
        // A proxied address gets one attempt: the server already sent the Referer the CDN wants.
        if (proxied) {
          setAttempt(POLICIES.length)
          return
        }
        setAttempt((current) => current + 1)
      }}
    />
  )
}
