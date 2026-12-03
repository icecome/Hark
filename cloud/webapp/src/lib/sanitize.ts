import DOMPurify from "dompurify"

/**
 * Sanitises publisher HTML before it reaches the DOM.
 *
 * Feed bodies are written by whoever runs the site, so they are untrusted input. Two things happen
 * here beyond stripping scripts:
 *
 *   Relative links and images resolve against the article URL. A feed that ships `src="/hero.jpg"`
 *   would otherwise render a broken image, because the browser resolves it against this app's
 *   origin instead of the publisher's.
 *   Every link opens in a new tab with `noopener`, so an article cannot navigate the reader away.
 */
export function sanitizeArticle(html: string, baseUrl: string): string {
  if (!html) return ""

  const clean = DOMPurify.sanitize(html, {
    ADD_ATTR: ["target", "rel", "srcset", "loading", "decoding", "referrerpolicy"],
    FORBID_TAGS: ["style", "form", "input", "button", "script", "iframe"],
    FORBID_ATTR: ["onerror", "onload", "onclick"],
  })

  const doc = new DOMParser().parseFromString(`<div id="root">${clean}</div>`, "text/html")
  const root = doc.getElementById("root")
  if (!root) return clean

  let base: URL | null = null
  try {
    base = baseUrl ? new URL(baseUrl) : null
  } catch {
    base = null
  }

  if (base) {
    for (const el of Array.from(root.querySelectorAll<HTMLElement>("img, source"))) {
      const src = el.getAttribute("src")
      if (src) el.setAttribute("src", resolve(src, base))
      const srcset = el.getAttribute("srcset")
      if (srcset) {
        el.setAttribute(
          "srcset",
          srcset
            .split(",")
            .map((part) => {
              const [url, descriptor] = part.trim().split(/\s+/)
              return url ? `${resolve(url, base)}${descriptor ? ` ${descriptor}` : ""}` : part
            })
            .join(", "),
        )
      }
      el.setAttribute("loading", "lazy")
      el.setAttribute("decoding", "async")
      el.setAttribute("referrerpolicy", "no-referrer")
    }

    for (const el of Array.from(root.querySelectorAll<HTMLElement>("a[href]"))) {
      const href = el.getAttribute("href")
      if (href && !href.startsWith("#")) el.setAttribute("href", resolve(href, base))
    }
  }

  for (const el of Array.from(root.querySelectorAll<HTMLElement>("a[href]"))) {
    el.setAttribute("target", "_blank")
    el.setAttribute("rel", "noreferrer noopener")
  }

  return root.innerHTML
}

function resolve(value: string, base: URL): string {
  try {
    return new URL(value, base).toString()
  } catch {
    return value
  }
}
