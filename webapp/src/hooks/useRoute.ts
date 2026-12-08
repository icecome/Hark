import { useCallback, useEffect, useRef, useState } from "react"

import type { Selection } from "../lib/selection"
import { ALL_VIEWS, VIEWS } from "../lib/views"

/**
 * The address bar carries the settings window and the reader's scope.
 *
 * The app has no router: two screens and one parameterised scope, and a routing library for that
 * would be more machinery than the problem needs. What the address bar still has to do is survive a
 * refresh and answer the back button, so both live in `history` rather than in React.
 *
 * `/settings` opens the general pane; `/settings/feeds` and the rest open a named pane. The reader
 * carries the scope it is showing:
 *
 *   /                        every article in the current view
 *   /r/unread                the same, filtered to unread
 *   /r/starred               the saved view
 *   /r/feed/<id>             one subscription
 *   /r/list/<id>             one saved list
 *   /r/folder?name=<x>&view=0  one folder, with the view it was filed under
 *
 * The `/r/` prefix is deliberate. `/feeds`, `/categories`, `/lists` and the rest are live API
 * prefixes on this same origin: the dev server proxies them and the server answers them as JSON.
 * A scope path that started with `/feed` would be proxied in development and answered as an API
 * call in production, so the reader's paths sit under one namespace that no endpoint claims.
 *
 * A folder's name goes in the query string, not in a path segment. Categories are free text and
 * the OPML importer writes nested ones (`Articles/博客`), so a name can contain a slash:
 * `encodeURIComponent` turns it into `%2F`, but the server and any proxy in front of it decode the
 * path before the app sees it, and a decoded slash silently changes which segment is the name.
 * A query value is decoded once, by the app.
 */
export type Route =
  | { kind: "reader"; scope: Selection; view: number }
  | { kind: "settings"; section: string }

/** True for the four view values the client and server both accept. */
function isView(value: number): boolean {
  return value === ALL_VIEWS || VIEWS.some((item) => item.value === value)
}

/**
 * Reads a scope out of an address.
 *
 * Order matters. `/settings` is matched first because a settings entry carries no scope and must
 * never be read as one. Under `/r/`, the three id paths and `starred` are exact shapes, so a typo
 * falls through to the aggregate timeline rather than to the closest match: an address this app
 * cannot resolve should show everything, not something arbitrary.
 *
 * `view` is read from the query for every scope instead of only the folder's, because switching the
 * view row while a feed is open moves the selection to the aggregate timeline and keeps the tab;
 * without the parameter a refresh would drop the reader back to "all views".
 */
function parse(pathname: string, search: string): Route {
  const settings = /^\/settings(?:\/([a-z-]+))?\/?$/.exec(pathname)
  if (settings) return { kind: "settings", section: settings[1] ?? "general" }

  const params = new URLSearchParams(search)
  const rawView = params.get("view")
  const parsedView = rawView === null ? ALL_VIEWS : Number(rawView)
  const view = isView(parsedView) ? parsedView : ALL_VIEWS

  if (/^\/r\/starred\/?$/.test(pathname)) {
    return { kind: "reader", scope: { kind: "starred" }, view }
  }

  if (/^\/r\/unread\/?$/.test(pathname)) {
    return { kind: "reader", scope: { kind: "unread" }, view }
  }

  const feed = /^\/r\/feed\/([^/]+)\/?$/.exec(pathname)
  if (feed) {
    return { kind: "reader", scope: { kind: "feed", feedId: decodeSegment(feed[1] ?? "") }, view }
  }

  const list = /^\/r\/list\/([^/]+)\/?$/.exec(pathname)
  if (list) {
    return { kind: "reader", scope: { kind: "list", listId: decodeSegment(list[1] ?? "") }, view }
  }

  // A folder is a query, so its path is fixed and its name is not part of the match. An address
  // with the path but no name is not a folder: it falls through to the aggregate timeline below
  // rather than to a folder row that matches nothing.
  if (/^\/r\/folder\/?$/.test(pathname)) {
    const name = params.get("name") ?? ""
    if (name) {
      return {
        kind: "reader",
        scope: { kind: "category", name, view },
        view,
      }
    }
  }

  // A site group is a query for the same reason a folder is: the host is not a safe path segment
  // (it carries dots) and the view has to travel with it.
  if (/^\/r\/site\/?$/.test(pathname)) {
    const host = params.get("host") ?? ""
    if (host) {
      return {
        kind: "reader",
        scope: { kind: "site", host, view },
        view,
      }
    }
  }

  return { kind: "reader", scope: { kind: "all" }, view }
}

/** Decodes one path segment; a malformed escape leaves the segment as it was written. */
function decodeSegment(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

/**
 * The address for one scope and one view. The inverse of `parse`, and they must change together.
 *
 * `replace` is used by every caller: the scope is a detail of the screen the reader is already on,
 * not a place they navigated to. Pushing an entry per clicked subscription would make the browser's
 * back button walk back through the sidebar one row at a time instead of leaving the reader.
 */
export function scopePath(scope: Selection, view: number): string {
  const only = view === ALL_VIEWS ? "" : `?view=${view}`
  switch (scope.kind) {
    case "feed":
      return `/r/feed/${encodeURIComponent(scope.feedId)}${only}`
    case "list":
      return `/r/list/${encodeURIComponent(scope.listId)}${only}`
    case "category":
      // The folder's own view is its identity; the query carries it and nothing else.
      return `/r/folder?name=${encodeURIComponent(scope.name)}&view=${scope.view}`
    case "site":
      // Same shape as a folder: the host and its view are the identity, and a refresh has to land
      // back on the group rather than on the whole timeline.
      return `/r/site?host=${encodeURIComponent(scope.host)}&view=${scope.view}`
    case "starred":
      return `/r/starred${only}`
    case "unread":
      return `/r/unread${only}`
    case "all":
      return `/${only}`
  }
}

/** The full address of a scope, which is what `navigate` compares against. */
export function currentAddress(): string {
  return window.location.pathname + window.location.search
}

/** Marks history entries this app pushed for the settings window. */
const SETTINGS_STATE = { harkSettings: true }

/**
 * What the last history traversal resolved to, or null.
 *
 * The app has two consumers of the same event: the router, which re-renders the address, and the
 * reader, which has to move the selection to it. Reading it through a one-shot hand-off keeps the
 * reader from reacting to `navigate`'s own route updates - those describe where the reader just
 * went, and applying them back to the selection they just made was a loop that snapped every
 * clicked folder back to the aggregate timeline.
 *
 * The hand-off lives in a ref per hook instance, not in a module variable. A module variable is
 * shared by every mounted router: two readers on one page (a hot reload, a future side-by-side
 * view) would overwrite each other's value, and whichever called `takeHistoryScope` first would
 * consume the other's traversal.
 */

export function useRoute(): {
  route: Route
  /** Navigates without a full page load. */
  navigate: (path: string, options?: { replace?: boolean }) => void
  /** True when the settings window was opened from inside the app, so back closes it. */
  canGoBackToReader: () => boolean
  /**
   * Returns the scope a back/forward press resolved to, once.
   *
   * Null on every call that is not the first after a traversal, which is what makes it a hand-off
   * rather than a feed: the reader applies it to its own state and the next caller gets nothing.
   */
  takeHistoryScope: () => Extract<Route, { kind: "reader" }> | null
} {
  const [route, setRoute] = useState<Route>(() =>
    parse(window.location.pathname, window.location.search),
  )
  /** The scope the last popstate resolved to. Written by the listener below, read once. */
  const pending = useRef<Route | null>(null)

  useEffect(() => {
    const onPop = () => {
      const next = parse(window.location.pathname, window.location.search)
      pending.current = next
      setRoute(next)
    }
    window.addEventListener("popstate", onPop)
    return () => window.removeEventListener("popstate", onPop)
  }, [])

  const takeHistoryScope = useCallback((): Extract<Route, { kind: "reader" }> | null => {
    const next = pending.current
    pending.current = null
    return next && next.kind === "reader" ? next : null
  }, [])

  const navigate = useCallback((path: string, options?: { replace?: boolean }) => {
    // Compared as a whole address, not as a pathname: switching the view row changes only the
    // query, and a pathname comparison would treat `/r/feed/x?view=1` as the address it is already
    // on and never write the new tab.
    if (path === currentAddress()) return
    // Parsed through URL rather than by splitting on "?": a folder name is encoded into the query
    // and a name may legitimately contain a "?" of its own once the reader has typed one.
    const url = new URL(path, window.location.origin)
    const parsed = parse(url.pathname, url.search)
    const state = parsed.kind === "settings" ? SETTINGS_STATE : null
    if (options?.replace) window.history.replaceState(state, "", path)
    else window.history.pushState(state, "", path)
    setRoute(parsed)
  }, [])

  // A reload on /settings has no entry of ours behind it, so closing has to replace instead of
  // going back — otherwise Escape would leave the app.
  const canGoBackToReader = useCallback(
    () => Boolean((window.history.state as { harkSettings?: boolean } | null)?.harkSettings),
    [],
  )

  return { route, navigate, canGoBackToReader, takeHistoryScope }
}
