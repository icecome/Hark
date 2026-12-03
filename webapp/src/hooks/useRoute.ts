import { useCallback, useEffect, useState } from "react"

/**
 * The settings route, kept in the address bar.
 *
 * The app has no router: there is one screen plus this one, and a routing library for two paths
 * would be more machinery than the problem needs. What the address bar still has to do is survive
 * a refresh and answer the back button, so the open state lives in `history` rather than in React.
 *
 * `/settings` opens the general pane; `/settings/feeds` and the rest open a named pane. Anything
 * else is the reader.
 */
export type Route = { kind: "reader" } | { kind: "settings"; section: string }

function parse(pathname: string): Route {
  const match = /^\/settings(?:\/([a-z-]+))?\/?$/.exec(pathname)
  if (!match) return { kind: "reader" }
  return { kind: "settings", section: match[1] ?? "general" }
}

/** Marks history entries this app pushed for the settings window. */
const SETTINGS_STATE = { rivenSettings: true }

export function useRoute(): {
  route: Route
  /** Navigates without a full page load. */
  navigate: (path: string, options?: { replace?: boolean }) => void
  /** True when the settings window was opened from inside the app, so back closes it. */
  canGoBackToReader: () => boolean
} {
  const [route, setRoute] = useState<Route>(() => parse(window.location.pathname))

  useEffect(() => {
    const onPop = () => setRoute(parse(window.location.pathname))
    window.addEventListener("popstate", onPop)
    return () => window.removeEventListener("popstate", onPop)
  }, [])

  const navigate = useCallback((path: string, options?: { replace?: boolean }) => {
    if (path === window.location.pathname) return
    const state = parse(path).kind === "settings" ? SETTINGS_STATE : null
    if (options?.replace) window.history.replaceState(state, "", path)
    else window.history.pushState(state, "", path)
    setRoute(parse(path))
  }, [])

  // A reload on /settings has no entry of ours behind it, so closing has to replace instead of
  // going back — otherwise Escape would leave the app.
  const canGoBackToReader = useCallback(
    () => Boolean((window.history.state as { rivenSettings?: boolean } | null)?.rivenSettings),
    [],
  )

  return { route, navigate, canGoBackToReader }
}
