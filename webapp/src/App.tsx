import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import {
  ApiError,
  type Category,
  DEFAULT_PREFERENCES,
  type Entry,
  type EntryQuery,
  type EntryDetail,
  type Feed,
  type MemberRole,
  type Preferences,
  type ReadingList,
  type SessionUser,
  createList,
  countUnread,
  deleteCategory,
  deleteList,
  fetchFullText,
  friendlyError,
  getEntry,
  getPreferences,
  getSession,
  getSetupStatus,
  listCategories,
  listEntries,
  listFeeds,
  listLists,
  markFeedRead,
  markRead,
  markScopeRead,
  refreshAllFeeds,
  refreshFeed,
  renameCategory,
  search,
  setRead,
  setStar,
  unsubscribe,
  updateList,
  updatePreferences,
  updateSubscription,
} from "./api"
import { AddFeedSheet } from "./components/AddFeedSheet"
import { EditFeedSheet } from "./components/EditFeedSheet"
import { ColumnDivider } from "./components/ColumnDivider"
import { ContextMenu, type MenuEntry } from "./components/ContextMenu"
import { DialogProvider, useDialog } from "./components/DialogHost"
import { EntryList } from "./components/EntryList"
import { Lightbox, type LightboxItem } from "./components/Lightbox"
import { Rail } from "./components/Rail"
import { Reader } from "./components/Reader"
import { SettingsPage, normalizeSection } from "./components/SettingsPage"
import { ToastProvider, useToast } from "./components/Toast"
import { VideoPlayer } from "./components/VideoPlayer"
import {
  IconCopy,
  IconDoneAll,
  IconEditSquare,
  IconEyeOff,
  IconFolder,
  IconFolderOff,
  IconLink,
  IconLayers,
  IconLock,
  IconMarkRead,
  IconMarkUnread,
  IconMoveFile,
  IconOpenInBrowser,
  IconPen,
  IconPlaylistAdd,
  IconRefresh,
  IconStar,
  IconTrash,
  IconUnsubscribe,
} from "./components/icons"
import { useAppearance } from "./hooks/useAppearance"
import { useColumnWidths } from "./hooks/useColumnWidths"
import { useContextMenu } from "./hooks/useContextMenu"
import { currentAddress, scopePath, useRoute } from "./hooks/useRoute"
import { hostOf } from "./lib/format"
import type { Selection } from "./lib/selection"
import { selectionKey } from "./lib/selection"
import {
  type FeedSort,
  type SortField,
  loadFeedSort,
  naturalDesc,
  saveFeedSort,
  SORT_FIELDS,
  sortDirections,
} from "./lib/sort"
import { ALL_VIEWS, VIEWS, layoutOf } from "./lib/views"
import { SignIn } from "./screens/SignIn"

export default function App() {
  return (
    <ToastProvider>
      <DialogProvider>
        <Root />
      </DialogProvider>
    </ToastProvider>
  )
}

function Root() {
  const [user, setUser] = useState<SessionUser | null>(null)
  const [role, setRole] = useState<MemberRole | "">("")
  const [booting, setBooting] = useState(true)

  useEffect(() => {
    // Two questions, one page load. A signed-out visitor on an instance that has never finished
    // enrolment cannot sign in at all, so the form is the wrong answer there: /setup is the only
    // page that can do anything, and sending them to it directly saves a failed submission.
    Promise.all([
      getSession(),
      getSetupStatus().catch(() => ({ enrolRequired: false, role: "" as MemberRole | "" })),
    ])
      .then(([nextUser, setup]) => {
        if (!nextUser && setup.enrolRequired) {
          window.location.assign("/setup")
          return
        }
        setUser(nextUser)
        // The role is not on the session payload: that object's `role` field is the renderer's
        // subscription tier and is always "pro". /api/setup/status reports the account's actual
        // role, and the request is already made on boot, so this costs nothing extra.
        setRole(nextUser ? setup.role : "")
      })
      .catch(() => setUser(null))
      .finally(() => setBooting(false))
  }, [])

  // A fresh sign-in has not been through the boot request, so the role is asked for again rather
  // than assumed: a member would otherwise see the member pane until the next reload.
  const onSignedIn = useCallback((next: SessionUser) => {
    setUser(next)
    getSetupStatus()
      .then((status) => setRole(status.role))
      .catch(() => setRole(""))
  }, [])

  if (booting) {
    return (
      <div className="signin">
        <div className="signin-card signin-skeleton">
          <div className="skeleton signin-skeleton-bar-1" />
          <div className="skeleton signin-skeleton-bar-2" />
          <div className="skeleton signin-skeleton-bar-3" />
          <div className="skeleton signin-skeleton-bar-3" />
        </div>
      </div>
    )
  }

  if (!user) return <SignIn onSignedIn={onSignedIn} />

  return <ReaderShell user={user} role={role} onSignedOut={() => setUser(null)} />
}

// ---------------------------------------------------------------- reader shell

/**
 * The host a feed groups under, or "" when it has none.
 *
 * A site row is built from the same value in the rail, so this has to read the same two fields in
 * the same order: the site address when the feed states one, its feed address otherwise. Reading
 * only `url` here would put a feed under a group the rail never drew.
 */
function feedSiteHost(feed: Feed): string {
  return hostOf(feed.siteUrl || feed.url)
}

/** The feeds a site row stands for: unfiled, that host, that view tab when one is given. */
function siteMembers(feeds: Feed[], host: string, view: number): Feed[] {
  return feeds.filter(
    (feed) =>
      !feed.category &&
      feedSiteHost(feed) === host &&
      (view === ALL_VIEWS || feed.view === view),
  )
}

function ReaderShell({
  user,
  role,
  onSignedOut,
}: {
  user: SessionUser
  role: MemberRole | ""
  onSignedOut: () => void
}) {
  const toast = useToast()
  const dialog = useDialog()
  const [appearance, setAppearance] = useAppearance()

  const [feeds, setFeeds] = useState<Feed[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [lists, setLists] = useState<ReadingList[]>([])
  const [sidebarError, setSidebarError] = useState("")
  // True until the first sidebar load settles. Without it the rail renders "no subscriptions yet"
  // for one frame on every reload, which reads as data loss.
  const [sidebarLoading, setSidebarLoading] = useState(true)

  // The address is read before anything else is decided: a refresh has to land on the scope the
  // reader left, and the view tab is part of that address rather than only of the preferences.
  // The router is therefore mounted above the two pieces of state it seeds.
  const { route, navigate, canGoBackToReader, takeHistoryScope } = useRoute()
  const settingsSection = route.kind === "settings" ? route.section : null

  const [selection, setSelection] = useState<Selection>(() =>
    route.kind === "reader" ? route.scope : { kind: "all" },
  )
  const [entries, setEntries] = useState<Entry[]>([])
  const [cursor, setCursor] = useState("")
  const [loadingEntries, setLoadingEntries] = useState(false)
  const [listError, setListError] = useState("")

  const [query, setQuery] = useState("")
  const [searchResults, setSearchResults] = useState<Entry[] | null>(null)
  const [searching, setSearching] = useState(false)

  // The window's opening state comes from the account's preferences, but only once: `started`
  // records that the first load has been applied, so a preference saved later in the settings
  // window does not yank the reader back to the default view mid-session.
  const started = useRef(false)
  /** The address the settings window was opened from, so closing it returns to that scope. */
  const settingsReturn = useRef("/")
  const [unreadOnly, setUnreadOnly] = useState(false)
  /** The view tab for the aggregate timelines; -1 shows every view. */
  const [activeView, setActiveView] = useState(() =>
    route.kind === "reader" ? route.view : ALL_VIEWS,
  )
  /** Unread articles in the current scope, from the server. Not the count of the loaded page. */
  const [scopeUnread, setScopeUnread] = useState(0)

  const [openId, setOpenId] = useState<string | null>(null)
  // The entry the reader last tried to open, kept so a failed load can be retried in place.
  const [openEntryRef, setOpenEntryRef] = useState<Entry | null>(null)
  const [detail, setDetail] = useState<EntryDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [extracting, setExtracting] = useState(false)
  const [extractError, setExtractError] = useState("")
  // detailError is the load failure; extractError is the full-text failure. They used to share one
  // string, so a failed load rendered inside the article body — which is not there when the load
  // failed.
  const [detailError, setDetailError] = useState("")

  const [showAddFeed, setShowAddFeed] = useState(false)
  // The subscription being edited, or null. Held as the row itself rather than an id so the sheet
  // opens with the values the reader is looking at, without a second round trip.
  const [editingFeed, setEditingFeed] = useState<Feed | null>(null)

  const [preferences, setPreferences] = useState<Preferences>(DEFAULT_PREFERENCES)

  const [railOpen, setRailOpen] = useState(false)
  const [mobileView, setMobileView] = useState<"list" | "reader">("list")

  // The picture wall's full-size layer and the video player. Both are index-based over the list
  // that is on screen, so stepping to the next one in the overlay is the same order the reader
  // sees behind it, and closing either leaves the list exactly where it was scrolled.
  const [pictureIndex, setPictureIndex] = useState<number | null>(null)
  const [videoIndex, setVideoIndex] = useState<number | null>(null)

  const openSettings = useCallback(() => {
    // Remembered before the address changes: closing the window has to put the reader back on the
    // subscription or folder they were reading, not on the aggregate timeline.
    settingsReturn.current = currentAddress()
    navigate("/settings")
  }, [navigate])
  const closeSettings = useCallback(() => {
    // Back when this app pushed the entry, so the browser history stays symmetric. A reload on
    // /settings has no such entry, so the remembered scope is the only way back - and without it
    // closing the window would throw away the scope the reader had open.
    if (canGoBackToReader()) window.history.back()
    else navigate(settingsReturn.current, { replace: true })
  }, [canGoBackToReader, navigate])

  // ---------------------------------------------------------------- sidebar

  const refreshSidebar = useCallback(async () => {
    try {
      const [nextFeeds, nextCategories, nextLists] = await Promise.all([
        listFeeds(),
        listCategories(),
        listLists(),
      ])
      setFeeds(nextFeeds)
      setCategories(nextCategories)
      setLists(nextLists)
      setSidebarError("")
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        // The account is still on the first-boot placeholder; the server will not serve data.
        window.location.assign("/setup/profile")
        return
      }
      setSidebarError(friendlyError(err))
    } finally {
      setSidebarLoading(false)
    }
  }, [])

  useEffect(() => {
    void refreshSidebar()
  }, [refreshSidebar])

  /**
   * The back and forward buttons put the reader where the address says.
   *
   * The router re-parses on `popstate`; this is what turns that answer into the state the screen is
   * drawn from. It is skipped on the first render because the initializers above already read the
   * same address - re-applying it would be a no-op with one exception: a scope the reader is
   * already on would be written back into the address as a `replace`, which is harmless but makes
   * every load look like a navigation in devtools.
   */
  useEffect(() => {
    // Only a real history traversal may overwrite the screen. `navigate` also updates the route,
    // and reacting to that would apply the address the reader just left to the selection they just
    // chose. `takeHistoryScope` hands over the value the popstate handler recorded, once.
    const onPop = () => {
      const next = takeHistoryScope()
      if (!next) return
      setSelection(next.scope)
      // A folder and a site group carry their own tab; every other address states it in the query
      // or leaves it alone.
      const tab =
        next.scope.kind === "category" || next.scope.kind === "site" ? next.scope.view : next.view
      if (tab !== ALL_VIEWS) setActiveView(tab)
    }
    window.addEventListener("popstate", onPop)
    return () => window.removeEventListener("popstate", onPop)
  }, [takeHistoryScope])

  /**
   * Drops a scope the account no longer has.
   *
   * An address outlives the data it points at: a subscription is deleted, a folder renamed, a list
   * removed in another tab, and the bookmark or the refresh still names it. The list would then
   * load nothing and the rail would highlight no row, which reads as a broken instance rather than
   * as a removed subscription. Waiting for the first sidebar load is what keeps this from firing on
   * every cold start: `feeds` is empty until then, and an empty list must not be read as "deleted".
   */
  useEffect(() => {
    if (sidebarLoading) return
    const missing =
      (selection.kind === "feed" && !feeds.some((feed) => feed.id === selection.feedId)) ||
      (selection.kind === "list" && !lists.some((list) => list.id === selection.listId)) ||
      (selection.kind === "category" &&
        !feeds.some((feed) => feed.category === selection.name && feed.view === selection.view)) ||
      // A site group outlives its sources: unfiling or deleting the last one leaves the address
      // naming a group with nothing under it, which would draw an empty list as if it were empty
      // data rather than a removed group.
      (selection.kind === "site" &&
        !feeds.some((feed) => !feed.category && feedSiteHost(feed) === selection.host &&
          (selection.view === ALL_VIEWS || feed.view === selection.view)))
    if (!missing) return
    setSelection({ kind: "all" })
    navigate(scopePath({ kind: "all" }, activeView), { replace: true })
  }, [sidebarLoading, feeds, lists, selection, navigate, activeView])

  // Preferences live on the server so they follow the account; a failure here is not worth a
  // banner, because every field has a working default.
  //
  // The first answer also seeds the window: which view tab is showing and whether the list starts
  // filtered. Only the first — a reader who saves a new default in the settings window is not
  // asking to be teleported out of the list they are reading, so later answers update the stored
  // values without touching the live state.
  useEffect(() => {
    getPreferences()
      .then((next) => {
        setPreferences(next)
        if (started.current) return
        started.current = true
        // The address wins. A URL that names a scope is the reader saying where they were, and a
        // refresh is not an invitation to be moved to the account's default tab. Only an address
        // with no view of its own (`/`, `/r/feed/x`) falls back to the saved default - and a folder
        // address already carries its own tab, so it never consults the default either.
        if (
          route.kind === "reader" &&
          (route.scope.kind === "category" || route.scope.kind === "site")
        ) {
          setActiveView(route.scope.view)
        } else if (route.kind === "reader" && route.view !== ALL_VIEWS) {
          setActiveView(route.view)
        } else {
          setActiveView(next.defaultView)
        }
        setUnreadOnly(next.defaultUnreadOnly)
      })
      .catch(() => setPreferences(DEFAULT_PREFERENCES))
    // Deliberately runs once. The router's first answer already seeded the state above, and later
    // address changes belong to the popstate effect, not to this one.
  }, [])

  const changePreferences = useCallback(
    (next: Partial<Preferences>) => {
      // Apply locally first: a switch that waits for a round trip feels broken.
      setPreferences((current) => ({ ...current, ...next }))
      updatePreferences(next)
        .then(setPreferences)
        .catch((err) => {
          toast.fail(friendlyError(err))
          void getPreferences().then(setPreferences).catch(() => undefined)
        })
    },
    [toast],
  )

  // ---------------------------------------------------------------- list

  /**
   * Which presentation the middle column draws.
   *
   * A view tab filters the aggregate timelines, so there it decides. A single subscription, a
   * folder and a saved list each carry their own view, and reading one video feed must draw video
   * tiles whatever the rail's tab says. Starred articles are the one aggregate that stays a list:
   * they are collected across every view, and a grid of mixed pictures and videos says less about
   * them than a scannable row does.
   *
   * Declared above the query because the request depends on it: the social timeline is the one view
   * that draws every picture of a post, so it is the one view that asks the server for them.
   */
  const layout = useMemo(() => {
    switch (selection.kind) {
      case "all":
      case "unread":
        return layoutOf(activeView)
      case "feed":
        return layoutOf(feeds.find((feed) => feed.id === selection.feedId)?.view ?? ALL_VIEWS)
      case "category":
      case "site":
        return layoutOf(selection.view)
      case "list":
        return layoutOf(lists.find((list) => list.id === selection.listId)?.view ?? ALL_VIEWS)
      case "starred":
        return "rows"
    }
  }, [activeView, feeds, lists, selection])

  /**
   * The query the list sends for the current selection.
   *
   * The object identity is pinned to its content rather than to `feeds`, because `feeds` changes
   * whenever an unread count changes — marking one article read must not refetch the list and close
   * the article that was just opened. Sorting the ids does the same job for a folder or a list: the
   * membership is what matters, not the order the server happened to return.
   */
  const scope: EntryQuery = useMemo(() => {
    // The view tab applies to the aggregate timelines, not to one feed: a feed is already a single
    // choice, and filtering its own list by view would show an empty screen for a mismatch.
    const aggregate = selection.kind === "all" || selection.kind === "unread"
    const view = aggregate && activeView !== ALL_VIEWS ? { view: activeView } : {}
    const images = layout === "social" ? { withImages: true } : {}

    switch (selection.kind) {
      case "feed":
        return { feedId: selection.feedId, ...images }
      case "category":
        // A folder is identified by name and view together: the same label can exist under two
        // view tabs, and matching on the name alone pulls both folders' feeds into one list.
        return {
          ...view,
          ...images,
          feedIds: feeds
            .filter((feed) => feed.category === selection.name && feed.view === selection.view)
            .map((feed) => feed.id)
            .sort(),
        }
      case "site":
        // A site row folds the feeds that have no folder, so its members are exactly the rows the
        // rail drew under that host: unfiled, same host, same view tab.
        return {
          ...images,
          feedIds: siteMembers(feeds, selection.host, selection.view)
            .map((feed) => feed.id)
            .sort(),
        }
      case "list": {
        const list = lists.find((item) => item.id === selection.listId)
        return { ...view, ...images, feedIds: [...(list?.feedIds ?? [])].sort() }
      }
      case "unread":
        return { ...view, ...images, unread: true, excludePrivate: preferences.hidePrivate }
      case "starred":
        return { starred: true }
      case "all":
        return { ...view, ...images, excludePrivate: preferences.hidePrivate }
    }
  }, [selection, feeds, lists, preferences.hidePrivate, activeView, layout])

  const scopeKey = JSON.stringify(scope)
  // Identity follows content: two renders with the same scope must not restart the list effect.
  const baseQuery = useMemo(() => scope, [scopeKey])

  // An empty feed set would ask the server for "no feeds", which reads as "everything" because the
  // parameter is omitted. A folder with no feeds genuinely has nothing to show.
  const emptySelection =
    "feedIds" in baseQuery && (baseQuery.feedIds?.length ?? 0) === 0

  const key = selectionKey(selection)
  // Starred is a saved set, not a reading queue: it always shows every saved article, whatever
  // the global unread filter says, and carries no read state. The filter stays out of this view
  // so a read article cannot disappear from a list the reader expects to be complete.
  const starred = selection.kind === "starred"
  const listUnreadOnly = starred ? false : unreadOnly
  /**
   * The guard a page's answer is checked against.
   *
   * `key` names the column; the view tab names what is drawn in it, and two view tabs load
   * different data into the same column. Keying the guard on the column alone let a slow social
   * page land on top of the picture wall — both answers carried the same column key, so whichever
   * arrived last won, and the first tab clicked was the one every other tab showed. It also has to
   * carry the unread filter, which is the other value that changes the query without changing the
   * column.
   */
  const guardKey = `${key}|view:${activeView}|unread:${listUnreadOnly ? 1 : 0}`
  const selectionRef = useRef(guardKey)
  // Written in an effect rather than during render: React 19 may render a component more than
  // once for one commit, and a ref assigned mid-render keeps the last attempt rather than the
  // committed result.
  useEffect(() => {
    selectionRef.current = guardKey
  }, [guardKey])

  /** Re-reads the header count without touching the list. Used after a read-state change. */
  const refreshScopeUnread = useCallback(async () => {
    if (emptySelection || starred) {
      setScopeUnread(0)
      return
    }
    try {
      setScopeUnread(await countUnread({ ...baseQuery, unread: listUnreadOnly ? true : baseQuery.unread }))
    } catch {
      // A count is decoration next to the list; a failure here must not replace the list's error.
    }
  }, [baseQuery, emptySelection, listUnreadOnly, starred])

  const loadPage = useCallback(
    async (before?: string) => {
      if (emptySelection) {
        setEntries([])
        setCursor("")
        setListError("")
        return
      }

      setLoadingEntries(true)
      if (!before) setListError("")

      const scoped = { ...baseQuery, unread: listUnreadOnly ? true : baseQuery.unread }

      try {
        const page = await listEntries({
          ...scoped,
          limit: preferences.pageSize,
          before,
        })
        // A slow answer for a view the reader already left must not overwrite the new one.
        if (selectionRef.current !== guardKey) return
        setEntries((current) => (before ? [...current, ...page.items] : page.items))
        setCursor(page.nextCursor)
      } catch (err) {
        if (selectionRef.current !== guardKey) return
        if (err instanceof ApiError && err.status === 403) {
          window.location.assign("/setup/profile")
          return
        }
        setListError(friendlyError(err))
      } finally {
        setLoadingEntries(false)
      }

      // The header's unread count is a property of the whole scope, not of this page. It is
      // fetched alongside the page so the two can never be showing different filters. Starred
      // carries no unread state, so it neither shows nor asks for that count.
      if (!starred) {
        try {
          const unread = await countUnread(scoped)
          if (selectionRef.current !== guardKey) return
          setScopeUnread(unread)
        } catch {
          // A count is decoration next to the list; a failure here must not replace the list's error.
        }
      }
    },
    [baseQuery, emptySelection, guardKey, preferences.pageSize, listUnreadOnly, starred],
  )

  // Switching what the column shows resets everything tied to the old selection: the open article,
  // the search box, the page cursor. Kept separate from the load below so that toggling 仅未读
  // refetches the list without also throwing away the article the reader is in the middle of.
  useEffect(() => {
    setEntries([])
    setCursor("")
    setOpenId(null)
    setDetail(null)
    setExtractError("")
    setQuery("")
    setSearchResults(null)
    // The overlays are indexed into the list that was on screen. Keeping an index across a
    // selection change would open whatever article happens to occupy that slot in the new list.
    setPictureIndex(null)
    setVideoIndex(null)
    // Keyed on the view too: two view tabs draw the same column from different data, so the rows of
    // the tab the reader left must not stay on screen while the new tab's page is still loading.
  }, [guardKey])

  // loadPage changes identity when the selection or the unread filter changes, which is exactly
  // when the list must be refetched.
  useEffect(() => {
    void loadPage()
  }, [loadPage])

  // ---------------------------------------------------------------- search

  useEffect(() => {
    const term = query.trim()
    if (term.length < 2) {
      setSearchResults(null)
      setSearching(false)
      return
    }

    setSearching(true)
    const timer = window.setTimeout(() => {
      search(term)
        .then((page) => setSearchResults(page.items))
        .catch(() => setSearchResults([]))
        .finally(() => setSearching(false))
    }, 260)

    return () => {
      window.clearTimeout(timer)
      setSearching(false)
    }
  }, [query])

  // ---------------------------------------------------------------- open

  const openEntry = useCallback(
    async (entry: Entry) => {
      setOpenId(entry.id)
      setOpenEntryRef(entry)
      setDetail(null)
      setDetailLoading(true)
      setDetailError("")
      setExtractError("")
      setMobileView("reader")

      try {
        setDetail(await getEntry(entry.id))
      } catch (err) {
        setDetailError(friendlyError(err))
      } finally {
        setDetailLoading(false)
      }

      if (!entry.read && preferences.markReadOnOpen) {
        // Fire and forget: the reading pane should not wait on a read mark, and a failure is
        // repaired by the next load.
        void setRead(entry.id, true)
          .then(() => {
            setEntries((current) =>
              current.map((item) => (item.id === entry.id ? { ...item, read: true } : item)),
            )
            setSearchResults((current) =>
              current?.map((item) => (item.id === entry.id ? { ...item, read: true } : item)) ?? null,
            )
            void refreshSidebar()
          })
          .catch(() => undefined)
      }
    },
    [preferences.markReadOnOpen, refreshSidebar],
  )

  const retryOpenEntry = useCallback(() => {
    if (openEntryRef) void openEntry(openEntryRef)
  }, [openEntry, openEntryRef])

  const toggleStar = useCallback(
    async (entry: Entry) => {
      const next = !entry.starred
      try {
        await setStar(entry.id, next)
        setEntries((current) =>
          current.map((item) => (item.id === entry.id ? { ...item, starred: next } : item)),
        )
        setSearchResults((current) =>
          current?.map((item) => (item.id === entry.id ? { ...item, starred: next } : item)) ?? null,
        )
        setDetail((current) =>
          current && current.entry.id === entry.id
            ? { ...current, entry: { ...current.entry, starred: next } }
            : current,
        )
        toast.notify(next ? "已收藏" : "已取消收藏")
      } catch (err) {
        toast.fail(friendlyError(err))
      }
    },
    [toast],
  )

  /** Flips one article's read mark, for the `r` shortcut and the row's own control. */
  const toggleRead = useCallback(
    async (entry: Entry) => {
      const next = !entry.read
      try {
        await setRead(entry.id, next)
        const patch = (list: Entry[]) =>
          list.map((item) => (item.id === entry.id ? { ...item, read: next } : item))
        setEntries(patch)
        setSearchResults((current) => (current ? patch(current) : null))
        setDetail((current) =>
          current && current.entry.id === entry.id
            ? { ...current, entry: { ...current.entry, read: next } }
            : current,
        )
        void refreshSidebar()
      } catch (err) {
        toast.fail(friendlyError(err))
      }
    },
    [refreshSidebar, toast],
  )

  const extract = useCallback(async () => {
    if (!detail) return
    setExtracting(true)
    setExtractError("")
    try {
      const content = await fetchFullText(detail.entry.id)
      setDetail((current) => (current ? { ...current, fullText: content } : current))
      // No toast: the body is replaced in front of the reader and the button itself disappears
      // once `fullText` is set. A confirmation would repeat what the screen already said, which is
      // the same reason the accent picker stays silent when a preset is chosen.
    } catch (err) {
      setExtractError(friendlyError(err))
    } finally {
      setExtracting(false)
    }
  }, [detail])

  // ---------------------------------------------------------------- bulk read

  // What the middle column is showing: the search hits when a search is active, the loaded page
  // otherwise. Declared before the bulk actions because they operate on exactly this list.
  const shown = searchResults ?? entries

  const markVisibleRead = useCallback(async () => {
    const unread = shown.filter((entry) => !entry.read)
    if (unread.length === 0) {
      toast.notify("当前列表没有未读文章")
      return
    }
    try {
      // One request for the whole page rather than one per article.
      await markRead(unread.map((entry) => entry.id))
      const patch = (list: Entry[]) =>
        list.map((entry) => (unread.some((item) => item.id === entry.id) ? { ...entry, read: true } : entry))
      setEntries(patch)
      setSearchResults((current) => (current ? patch(current) : null))
      void refreshSidebar()
      void refreshScopeUnread()
      toast.notify(`已标记 ${unread.length} 篇为已读`)
    } catch (err) {
      toast.fail(friendlyError(err))
    }
  }, [refreshScopeUnread, refreshSidebar, shown, toast])

  // A feed selection has a cheaper path: the server expands the feed-wide mark itself.
  const markAllRead = useCallback(async () => {
    if (selection.kind === "feed") {
      try {
        await markFeedRead(selection.feedId, true)
        const patch = (list: Entry[]) =>
          list.map((entry) => (entry.feedId === selection.feedId ? { ...entry, read: true } : entry))
        setEntries(patch)
        setSearchResults((current) => (current ? patch(current) : null))
        void refreshSidebar()
        void refreshScopeUnread()
        toast.notify("该订阅源的文章已全部标记为已读")
      } catch (err) {
        toast.fail(friendlyError(err))
      }
      return
    }
    // A folder, a saved list or a whole timeline is more than one page. Marking only what is
    // loaded reads as a broken button: the count drops by thirty out of nine hundred.
    if (!searchResults && (selection.kind === "category" || selection.kind === "list" || selection.kind === "all" || selection.kind === "unread")) {
      try {
        const updated = await markScopeRead(baseQuery, true)
        if (updated === 0) {
          toast.notify("当前列表没有未读文章")
          return
        }
        const patch = (list: Entry[]) => list.map((entry) => ({ ...entry, read: true }))
        setEntries(patch)
        void refreshSidebar()
        void refreshScopeUnread()
        toast.notify(`已标记 ${updated} 篇为已读`)
      } catch (err) {
        toast.fail(friendlyError(err))
      }
      return
    }
    await markVisibleRead()
  }, [baseQuery, markVisibleRead, refreshScopeUnread, refreshSidebar, searchResults, selection, toast])

  // ---------------------------------------------------------------- context menus

  // The tree's ordering is a view preference, not server state: it decides what the reader sees
  // first, not what the account contains, so it lives on the device next to the column widths.
  const [feedSort, setFeedSort] = useState<FeedSort>(loadFeedSort)

  // One array identity for the whole render. Building it inline handed the settings window a new
  // prop every time, so its grouped-feed list recomputed on every keystroke elsewhere.
  const categoryNames = useMemo(
    () => Array.from(new Set(categories.map((category) => category.name))),
    [categories],
  )

  const contextMenu = useContextMenu()

  /** Applies a read state to a set of rows in every list that could be showing them. */
  const patchRead = useCallback(
    async (rows: Entry[], read: boolean) => {
      const ids = new Set(rows.map((entry) => entry.id))
      try {
        await markRead([...ids], read)
        const patch = (list: Entry[]) =>
          list.map((entry) => (ids.has(entry.id) ? { ...entry, read } : entry))
        setEntries(patch)
        setSearchResults((current) => (current ? patch(current) : null))
        setDetail((current) =>
          current && ids.has(current.entry.id)
            ? { ...current, entry: { ...current.entry, read } }
            : current,
        )
        void refreshSidebar()
        toast.notify(read ? `已标记 ${ids.size} 篇为已读` : `已标记 ${ids.size} 篇为未读`)
      } catch (err) {
        toast.fail(friendlyError(err))
      }
    },
    [refreshSidebar, toast],
  )

  const copyToClipboard = useCallback(
    async (text: string, what: string) => {
      try {
        await navigator.clipboard.writeText(text)
        toast.notify(`已复制${what}`)
      } catch {
        toast.fail("复制失败：浏览器未授予剪贴板权限")
      }
    },
    [toast],
  )

  /** Runs a subscription mutation from a menu, reporting both outcomes. */
  const changeFeed = useCallback(
    async (input: Parameters<typeof updateSubscription>[0], message: string) => {
      try {
        await updateSubscription(input)
        toast.notify(message)
        void refreshSidebar()
      } catch (err) {
        toast.fail(friendlyError(err))
      }
    },
    [refreshSidebar, toast],
  )

  /**
   * The menu for one article.
   *
   * The order follows Folo: the state change first, then opening, then the read marks, then the
   * separators that group the copying actions. Items that cannot apply are omitted rather than
   * shown disabled — a menu of greyed rows makes the reader hunt for the one that works.
   */
  const entryMenu = useCallback(
    (entry: Entry): MenuEntry[] => {
      const index = shown.findIndex((item) => item.id === entry.id)
      const above = index > 0 ? shown.slice(0, index) : []
      const below = index >= 0 ? shown.slice(index + 1) : []

      return [
        {
          kind: "item",
          id: "star",
          label: entry.starred ? "取消收藏" : "收藏",
          icon: <IconStar size={16} filled={entry.starred} />,
          shortcut: "S",
          onSelect: () => void toggleStar(entry),
        },
        {
          kind: "item",
          id: "open-tab",
          label: "在新标签页打开",
          icon: <IconOpenInBrowser size={16} />,
          shortcut: "B",
          onSelect: () => window.open(entry.url, "_blank", "noopener,noreferrer"),
        },
        {
          kind: "item",
          id: "read",
          label: entry.read ? "标记为未读" : "标记为已读",
          icon: entry.read ? <IconMarkUnread size={16} /> : <IconMarkRead size={16} />,
          shortcut: "R",
          onSelect: () => void toggleRead(entry),
        },
        { kind: "separator" },
        {
          kind: "item",
          id: "above",
          label: "将上方文章标记为已读",
          icon: <IconDoneAll size={16} />,
          disabled: above.every((item) => item.read),
          onSelect: () => void patchRead(above, true),
        },
        {
          kind: "item",
          id: "below",
          label: "将下方文章标记为已读",
          icon: <IconDoneAll size={16} />,
          disabled: below.every((item) => item.read),
          onSelect: () => void patchRead(below, true),
        },
        { kind: "separator" },
        {
          kind: "item",
          id: "copy-link",
          label: "复制文章链接",
          icon: <IconLink size={16} />,
          onSelect: () => void copyToClipboard(entry.url, "文章链接"),
        },
        {
          kind: "item",
          id: "copy-id",
          label: "复制文章 ID",
          icon: <IconCopy size={16} />,
          onSelect: () => void copyToClipboard(entry.id, "文章 ID"),
        },
      ]
    },
    [copyToClipboard, patchRead, shown, toggleRead, toggleStar],
  )

  /** The submenu that files a subscription into a folder, with the current one ticked. */
  const folderSubmenu = useCallback(
    (feed: Feed): MenuEntry[] => [
      {
        kind: "item",
        id: "folder-none",
        label: "不归入文件夹",
        checked: !feed.category,
        onSelect: () => void changeFeed({ feedId: feed.id, category: "" }, "已移出文件夹"),
      },
      ...categoryNames.map((name) => ({
        kind: "item" as const,
        id: `folder-${name}`,
        label: name,
        checked: feed.category === name,
        onSelect: () => void changeFeed({ feedId: feed.id, category: name }, `已移到文件夹「${name}」`),
      })),
      { kind: "separator" as const },
      {
        kind: "item",
        id: "folder-new",
        label: "新建文件夹…",
        icon: <IconFolder size={16} />,
        onSelect: () =>
          void dialog.open({
            title: "新建文件夹",
            description: `把「${feed.title}」放进一个新文件夹。`,
            label: "文件夹名称",
            placeholder: "例如：设计、技术、稍后读",
            confirmLabel: "创建",
            onSubmit: async (value) => {
              // A folder is name plus view, so a label that exists under another view tab is a
              // different folder and does not block this one.
              if (categories.some((item) => item.name === value && item.view === feed.view)) {
                return "该文件夹已存在"
              }
              await updateSubscription({ feedId: feed.id, category: value })
              toast.notify(`已移到文件夹「${value}」`)
              void refreshSidebar()
            },
          }),
      },
    ],
    [categories, categoryNames, changeFeed, dialog, refreshSidebar, toast],
  )

  /** The submenu that moves a feed between the view tabs. */
  const viewSubmenu = useCallback(
    (feed: Feed): MenuEntry[] =>
      VIEWS.map((item) => ({
        kind: "item" as const,
        id: `view-${item.value}`,
        label: item.label,
        checked: feed.view === item.value,
        onSelect: () => void changeFeed({ feedId: feed.id, view: item.value }, `已移到「${item.label}」视图`),
      })),
    [changeFeed],
  )

  /** The submenu that adds a feed to a saved list. Lists are few, so a flat panel is enough. */
  const listSubmenu = useCallback(
    (feed: Feed): MenuEntry[] => {
      const rows: MenuEntry[] = lists.map((list) => {
        const member = list.feedIds.includes(feed.id)
        return {
          kind: "item" as const,
          id: `list-${list.id}`,
          label: list.title,
          checked: member,
          onSelect: () => {
            const feedIds = member
              ? list.feedIds.filter((id) => id !== feed.id)
              : [...list.feedIds, feed.id]
            void updateList({ id: list.id, feedIds })
              .then(() => {
                toast.notify(member ? `已从列表「${list.title}」中移除` : `已加入列表「${list.title}」`)
                void refreshSidebar()
              })
              .catch((err) => toast.fail(friendlyError(err)))
          },
        }
      })

      // The empty state is an instruction, not a dead row: it opens the same prompt a populated
      // submenu ends with, so a first-time reader is not left with nowhere to go.
      if (rows.length === 0) {
        rows.push({ kind: "item", id: "no-list", label: "还没有列表", disabled: true })
      }

      return [
        ...rows,
        { kind: "separator" },
        {
          kind: "item",
          id: "new-list",
          label: "新建列表…",
          icon: <IconPlaylistAdd size={16} />,
          onSelect: () =>
            void dialog.open({
              title: "新建列表",
              description: `创建一个包含「${feed.title}」的列表。`,
              label: "列表名称",
              placeholder: "例如：每周精读",
              confirmLabel: "创建",
              onSubmit: async (value) => {
                await createList({ name: value, feedIds: [feed.id] })
                toast.notify(`已创建列表「${value}」`)
                void refreshSidebar()
              },
            }),
        },
      ]
    },
    [dialog, lists, refreshSidebar, toast],
  )

  const feedMenu = useCallback(
    (feed: Feed): MenuEntry[] => [
      {
        kind: "item",
        id: "mark-read",
        label: "全部标记为已读",
        icon: <IconMarkRead size={16} />,
        onSelect: () => {
          void markFeedRead(feed.id, true)
            .then(() => {
              const patch = (list: Entry[]) =>
                list.map((entry) => (entry.feedId === feed.id ? { ...entry, read: true } : entry))
              setEntries(patch)
              setSearchResults((current) => (current ? patch(current) : null))
              void refreshSidebar()
              toast.notify("该订阅源的文章已全部标记为已读")
            })
            .catch((err) => toast.fail(friendlyError(err)))
        },
      },
      {
        kind: "item",
        id: "refresh",
        label: "立即刷新",
        icon: <IconRefresh size={16} />,
        onSelect: () => {
          void refreshFeed(feed.id)
            .then((added) => {
              toast.notify(added > 0 ? `已刷新，新增 ${added} 篇` : "已刷新，没有新文章")
              void refreshSidebar()
              void loadPage()
            })
            .catch((err) => toast.fail(friendlyError(err)))
        },
      },
      {
        kind: "item",
        id: "rename",
        label: "重命名订阅源",
        icon: <IconPen size={16} />,
        onSelect: () =>
          void dialog.open({
            title: "重命名订阅源",
            label: "显示名称",
            initial: feed.title,
            confirmLabel: "保存",
            onSubmit: async (value) => {
              if (value === feed.title) return
              await updateSubscription({ feedId: feed.id, title: value })
              toast.notify("已重命名订阅源")
              void refreshSidebar()
            },
          }),
      },
      {
        // Renaming stays its own one-field action above: it is the edit a reader makes most often.
        // This is everything else a subscription owns, including its address.
        kind: "item",
        id: "edit",
        label: "编辑订阅…",
        icon: <IconEditSquare size={16} />,
        onSelect: () => setEditingFeed(feed),
      },
      { kind: "separator" },
      {
        kind: "item",
        id: "to-list",
        label: "加入列表",
        icon: <IconPlaylistAdd size={16} />,
        submenu: listSubmenu(feed),
      },
      {
        kind: "item",
        id: "to-folder",
        label: "移到文件夹",
        icon: <IconMoveFile size={16} />,
        submenu: folderSubmenu(feed),
      },
      {
        kind: "item",
        id: "to-view",
        label: "更改视图",
        icon: <IconLayers size={16} />,
        submenu: viewSubmenu(feed),
      },
      { kind: "separator" },
      {
        kind: "item",
        id: "private",
        label: feed.isPrivate ? "取消私密" : "设为私密",
        icon: <IconLock size={16} />,
        onSelect: () =>
          void changeFeed(
            { feedId: feed.id, isPrivate: !feed.isPrivate },
            feed.isPrivate ? "已取消私密" : "已设为私密",
          ),
      },
      {
        kind: "item",
        id: "hide",
        label: feed.hideFromTimeline ? "恢复到时间线" : "从时间线隐藏",
        icon: <IconEyeOff size={16} />,
        onSelect: () =>
          void changeFeed(
            { feedId: feed.id, hideFromTimeline: !feed.hideFromTimeline },
            feed.hideFromTimeline ? "已恢复到时间线" : "已从时间线隐藏",
          ),
      },
      { kind: "separator" },
      {
        kind: "item",
        id: "unsubscribe",
        label: "取消订阅",
        icon: <IconUnsubscribe size={16} />,
        danger: true,
        onSelect: () =>
          void dialog.open({
            title: "取消订阅",
            description: `确定取消订阅「${feed.title}」？已下载的文章会保留，重新订阅后仍然可见。`,
            confirmLabel: "取消订阅",
            danger: true,
            onSubmit: async () => {
              await unsubscribe(feed.id)
              toast.notify("已取消订阅")
              void refreshSidebar()
            },
          }),
      },
    ],
    [changeFeed, dialog, folderSubmenu, listSubmenu, loadPage, refreshSidebar, toast, viewSubmenu],
  )

  const categoryMenu = useCallback(
    (name: string, view: number): MenuEntry[] => {
      const members = feeds.filter((feed) => feed.category === name && feed.view === view)
      return [
        {
          kind: "item",
          id: "mark-read",
          label: "全部标记为已读",
          icon: <IconMarkRead size={16} />,
          onSelect: () => {
            const ids = members.map((feed) => feed.id)
            void Promise.all(ids.map((id) => markFeedRead(id, true)))
              .then(() => {
                const patch = (list: Entry[]) =>
                  list.map((entry) => (ids.includes(entry.feedId) ? { ...entry, read: true } : entry))
                setEntries(patch)
                setSearchResults((current) => (current ? patch(current) : null))
                void refreshSidebar()
                toast.notify("该文件夹内的订阅源已全部标记为已读")
              })
              .catch((err) => toast.fail(friendlyError(err)))
          },
        },
        { kind: "separator" },
        {
          kind: "item",
          id: "rename",
          label: "重命名文件夹",
          icon: <IconPen size={16} />,
          onSelect: () =>
            void dialog.open({
              title: "重命名文件夹",
              label: "文件夹名称",
              initial: name,
              confirmLabel: "保存",
              onSubmit: async (value) => {
                if (value === name) return
                await renameCategory(name, value, view)
                toast.notify("文件夹已重命名")
                void refreshSidebar()
              },
            }),
        },
        {
          kind: "item",
          id: "ungroup",
          label: "取消文件夹分组",
          icon: <IconFolderOff size={16} />,
          onSelect: () =>
            void dialog.open({
              title: "取消文件夹分组",
              description: `删除文件夹「${name}」？其中的 ${members.length} 个订阅源不会被取消订阅，只是不再归入该文件夹。`,
              confirmLabel: "删除文件夹",
              danger: true,
              onSubmit: async () => {
                await deleteCategory(name, view)
                toast.notify("文件夹已删除")
                void refreshSidebar()
              },
            }),
        },
      ]
    },
    [dialog, feeds, refreshSidebar, toast],
  )

  const listMenu = useCallback(    (list: ReadingList): MenuEntry[] => [
      {
        kind: "item",
        id: "mark-read",
        label: "全部标记为已读",
        icon: <IconMarkRead size={16} />,
        onSelect: () => {
          const ids = list.feedIds
          void Promise.all(ids.map((id) => markFeedRead(id, true)))
            .then(() => {
              const patch = (rows: Entry[]) =>
                rows.map((entry) => (ids.includes(entry.feedId) ? { ...entry, read: true } : entry))
              setEntries(patch)
              setSearchResults((current) => (current ? patch(current) : null))
              void refreshSidebar()
              toast.notify("该列表内的订阅源已全部标记为已读")
            })
            .catch((err) => toast.fail(friendlyError(err)))
        },
      },
      { kind: "separator" },
      {
        kind: "item",
        id: "rename",
        label: "重命名列表",
        icon: <IconPen size={16} />,
        onSelect: () =>
          void dialog.open({
            title: "重命名列表",
            label: "列表名称",
            initial: list.title,
            confirmLabel: "保存",
            onSubmit: async (value) => {
              if (value === list.title) return
              await updateList({ id: list.id, name: value })
              toast.notify("列表已重命名")
              void refreshSidebar()
            },
          }),
      },
      {
        kind: "item",
        id: "delete",
        label: "删除列表",
        icon: <IconTrash size={16} />,
        danger: true,
        onSelect: () =>
          void dialog.open({
            title: "删除列表",
            description: `删除列表「${list.title}」？其中的订阅源不会被取消订阅。`,
            confirmLabel: "删除",
            danger: true,
            onSubmit: async () => {
              await deleteList(list.id)
              toast.notify("列表已删除")
              void refreshSidebar()
            },
          }),
      },
    ],
    [dialog, refreshSidebar, toast],
  )

  /**
   * The menu for the empty space in the list column.
   *
   * It carries the two list-wide actions a reader reaches for when they are looking at the column
   * rather than at one row, plus the unread filter that lives in the header — so the same two
   * actions are reachable without aiming at a 16px icon.
   */
  const areaMenu = useCallback(
    (): MenuEntry[] => [
      {
        kind: "item",
        id: "refresh",
        label: "刷新所有订阅源",
        icon: <IconRefresh size={16} />,
        onSelect: () => void refreshList(),
      },
      ...(starred
        ? []
        : [
            {
              kind: "item" as const,
              id: "mark-all",
              label: "将当前列表全部标记为已读",
              icon: <IconDoneAll size={16} />,
              onSelect: () => void markAllRead(),
            },
          ]),
      ...(starred
        ? []
        : [
            { kind: "separator" } as const,
            {
              kind: "item" as const,
              id: "unread-filter",
              label: "只看未读",
              checked: listUnreadOnly,
              onSelect: () => setUnreadOnly((current) => !current),
            },
          ]),
    ],
    [listUnreadOnly, loadPage, markAllRead, refreshSidebar, starred],
  )

  // ---------------------------------------------------------------- derived

  /**
   * A grid view is a two-column window: the rail and one wide content column.
   *
   * The reading column is a property of the list view, not of the window. In a grid the content
   * column is already the widest thing on screen — a timeline of posts, a wall of crops, a
   * grid of 16:9 covers — and giving 380px of it back to an empty reading column is what made the
   * three views look like the article list with different thumbnails. So in a grid the article
   * opens *inside* the content column, over the grid, with its own back button; the rail stays,
   * because switching subscriptions is still navigation.
   */
  const gridLayout = layout !== "rows"

  // The toast stack is a sibling of the shell, so it cannot inherit which grid template is active
  // from an ancestor. Mirror the shell state onto the root instead of asking CSS to `:has()`
  // through the whole document every time the DOM mutates.
  useEffect(() => {
    document.documentElement.dataset.shell = gridLayout ? "two" : "three"
    return () => {
      delete document.documentElement.dataset.shell
    }
  }, [gridLayout])

  /** A grid view with one article open over it. */
  const detailInPane = gridLayout && Boolean(openId)

  const title = useMemo(() => {
    if (searchResults) return "搜索结果"
    switch (selection.kind) {
      case "all":
        return "全部文章"
      case "unread":
        return "未读"
      case "starred":
        return "收藏"
      case "feed":
        return feeds.find((feed) => feed.id === selection.feedId)?.title ?? "订阅源"
      case "category":
        return selection.name
      case "site":
        return selection.host
      case "list":
        return lists.find((list) => list.id === selection.listId)?.title ?? "列表"
    }
  }, [feeds, lists, searchResults, selection])

  // The header count describes the whole scope, not the loaded page: a timeline with 900 unread
  // used to print "30 未读" and looked like a cache that never refreshed.
  const subtitle = searchResults
    ? `${searchResults.length} 篇`
    : starred
      ? ""
      : entries.length > 0
        ? `${scopeUnread} 篇未读`
        : ""

  const openEntryItem = detail?.entry ?? shown.find((entry) => entry.id === openId) ?? null

  // Stable callbacks for the three columns. Without them `memo` on Rail and EntryList would never
  // hit: a new arrow per render makes every prop change, and opening a modal would re-render the
  // whole reading screen behind it.
  const selectSidebar = useCallback(
    (next: Selection) => {
      setSelection(next)
      // The scope is what the address says. Replacing rather than pushing keeps one history entry
      // per screen: the back button leaves the reader, it does not walk back through every
      // subscription they looked at.
      navigate(scopePath(next, activeView), { replace: true })
      // The view tab filters the rail as well as the aggregate timelines, so picking a row from the
      // filtered tree must not clear it: the reader chose that tab to narrow the tree, and clearing
      // it here would repaint every other view's folders under the row they just clicked.
      setRailOpen(false)
      setMobileView("list")
    },
    [navigate, activeView],
  )
  const openAddFeed = useCallback(() => setShowAddFeed(true), [])
  const openRail = useCallback(() => setRailOpen(true), [])
  const toggleUnreadOnly = useCallback(() => setUnreadOnly((current) => !current), [])
  // A view narrows both the timeline and the rail, so choosing one from a feed or a folder has to
  // move the reader to the aggregate timeline: that row is not in the tree they just narrowed.
  const changeView = useCallback(
    (next: number) => {
      setActiveView(next)
      // Read from the closure rather than from a setState updater: an updater runs during render,
      // and writing history from there would run twice under React 19's double render. This
      // callback is re-created whenever the selection changes, so the closure holds the selection
      // the reader is looking at.
      const current = selection
      const scope =
        current.kind === "all" || current.kind === "unread" ? current : ({ kind: "all" } as const)
      if (scope !== current) setSelection(scope)
      navigate(scopePath(scope, next), { replace: true })
    },
    [navigate, selection],
  )
  const changeFeedSort = useCallback((next: FeedSort) => {
    setFeedSort(next)
    saveFeedSort(next)
  }, [])
  /**
   * The ordering menu: the field, a rule, then the two directions.
   *
   * Field and direction are two questions, not four combinations. A flat list of "未读降序 / 未读
   * 升序 / 名称升序 / 名称降序" makes the reader scan four rows to answer the second question, and it
   * grows as a product the moment a third field appears. The panel hangs off the button that opened
   * it rather than at the pointer, so it never covers the tree it is about to reorder.
   */
  const openSortMenu = useCallback(
    (event: React.MouseEvent) => {
      const pickField = (field: SortField) => changeFeedSort({ field, desc: naturalDesc(field) })
      contextMenu.open(
        event,
        [
          ...SORT_FIELDS.map((item) => ({
            kind: "item" as const,
            id: `sort-field-${item.value}`,
            label: item.label,
            checked: feedSort.field === item.value,
            onSelect: () => pickField(item.value),
          })),
          { kind: "separator" as const },
          ...sortDirections(feedSort.field).map((item) => ({
            kind: "item" as const,
            id: `sort-dir-${item.desc ? "desc" : "asc"}`,
            label: item.label,
            checked: feedSort.desc === item.desc,
            onSelect: () => changeFeedSort({ field: feedSort.field, desc: item.desc }),
          })),
        ],
        // Anchored to the header band, not to the button: a panel under the button covers the very
        // rows the choice is about to reorder, and a panel beside the button would still sit on top
        // of the band it belongs to. Anchoring the band and opening to its right puts the whole
        // panel outside the rail, so the tree stays readable while the choice is being made.
        {
          anchor: (event.currentTarget as HTMLElement).closest<HTMLElement>(".view-head") ?? undefined,
          placement: "side",
          compact: true,
        },
      )
    },
    [changeFeedSort, contextMenu, feedSort.desc, feedSort.field],
  )
  const openRow = useCallback((entry: Entry) => void openEntry(entry), [openEntry])
  const markAll = useCallback(() => void markAllRead(), [markAllRead])
  const loadMore = useCallback(() => void loadPage(cursor), [cursor, loadPage])

  /**
   * The pictures the full-size layer steps through: every picture of every visible article, in the
   * order they appear.
   *
   * Flattened rather than scoped to one post, because the arrow keys should cross the whole
   * timeline the reader is looking at — a post's nine pictures, then the next post's — which is
   * what a picture layer is for. The social view is the only one that asks for more than one
   * picture per article, so elsewhere this is one item per entry.
   */
  const pictureItems = useMemo(() => {
    const items: LightboxItem[] = []
    for (const entry of shown) {
      const full = entry.imagesFull?.length ? entry.imagesFull : [entry.imageFull || entry.image]
      for (const src of full) {
        if (src) items.push({ src, entry })
      }
    }
    return items
  }, [shown])

  /**
   * The picture a click opens: the full-size layer, not the reader.
   *
   * A picture view exists to look at pictures; opening the reading column there would show a
   * headline and a body under a picture the reader just saw at 120px. The article is still one
   * click away, from the layer's own toolbar and from the row menu.
   */
  const openPicture = useCallback(
    (entry: Entry, picture = 0) => {
      // The flat index is every picture of the articles before this one, plus which was clicked.
      let index = picture
      for (const item of shown) {
        if (item.id === entry.id) break
        index += item.imagesFull?.length || (item.imageFull || item.image ? 1 : 0)
      }
      if (!pictureItems[index]) return
      setVideoIndex(null)
      setPictureIndex(index)
      // Same read rule as the reader: looking at an entry counts as reading it. Fire and forget —
      // the grid should not wait on a write, and a failure is repaired by the next load.
      if (!entry.read && preferences.markReadOnOpen) {
        void setRead(entry.id, true)
          .then(() => {
            const patch = (list: Entry[]) =>
              list.map((item) => (item.id === entry.id ? { ...item, read: true } : item))
            setEntries(patch)
            setSearchResults((current) => (current ? patch(current) : null))
            void refreshSidebar()
          })
          .catch(() => undefined)
      }
    },
    [pictureItems, preferences.markReadOnOpen, refreshSidebar, shown],
  )

  /** The video view's click target: the player layer. */
  const playVideo = useCallback(
    (entry: Entry) => {
      const index = shown.findIndex((item) => item.id === entry.id)
      if (index < 0) return
      setPictureIndex(null)
      setVideoIndex(index)
      if (!entry.read && preferences.markReadOnOpen) {
        void setRead(entry.id, true)
          .then(() => {
            const patch = (list: Entry[]) =>
              list.map((item) => (item.id === entry.id ? { ...item, read: true } : item))
            setEntries(patch)
            setSearchResults((current) => (current ? patch(current) : null))
            void refreshSidebar()
          })
          .catch(() => undefined)
      }
    },
    [preferences.markReadOnOpen, refreshSidebar, shown],
  )

  const closePicture = useCallback(() => setPictureIndex(null), [])
  const closeVideo = useCallback(() => setVideoIndex(null), [])
  /**
   * The list header's refresh button.
   *
   * It used to reload the sidebar counts and the first page, which is not what a refresh button in
   * a feed reader means: the reader presses it to check for new articles. It now asks the server to
   * poll every subscription, waits a moment for the first fetches to land, then re-reads the list.
   * A feed whose fetch fails keeps its old rows and shows its error in the sidebar.
   */
  const refreshList = useCallback(async () => {
    try {
      const outcome = await refreshAllFeeds()
      if (outcome.total === 0) {
        toast.notify("还没有订阅源")
        return
      }
      toast.notify(`正在刷新 ${outcome.queued} 个订阅源…`)
      // The fetches run in the background; give the fast ones a head start before re-reading, so
      // the list usually already has the new rows when it repaints.
      await new Promise((resolve) => window.setTimeout(resolve, 2500))
      await Promise.all([refreshSidebar(), loadPage()])
      toast.notify("已刷新")
    } catch (err) {
      toast.fail(friendlyError(err))
    }
  }, [loadPage, refreshSidebar, toast])
  const starOpen = useCallback(() => {
    if (openEntryItem) void toggleStar(openEntryItem)
  }, [openEntryItem, toggleStar])
  const copyOpenLink = useCallback(() => {
    if (openEntryItem) void copyToClipboard(openEntryItem.url, "文章链接")
  }, [copyToClipboard, openEntryItem])
  const copyOpenTitle = useCallback(() => {
    if (openEntryItem) void copyToClipboard(openEntryItem.title, "文章标题")
  }, [copyToClipboard, openEntryItem])
  const toggleReadOpen = useCallback(() => {
    if (openEntryItem) void toggleRead(openEntryItem)
  }, [openEntryItem, toggleRead])

  /**
   * Shares the open article.
   *
   * `navigator.share` is the only path that reaches the system sheet, and it needs a user gesture
   * plus a secure context, so it is tested rather than assumed; every other case copies the link,
   * which is what "share" means in a desktop browser without one.
   */
  const shareOpen = useCallback(async () => {
    if (!openEntryItem) return
    const { url, title } = openEntryItem
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title, url })
        return
      } catch (err) {
        // A cancelled sheet rejects with AbortError; anything else falls back to the clipboard.
        if (err instanceof DOMException && err.name === "AbortError") return
      }
    }
    await copyToClipboard(url, "文章链接")
  }, [copyToClipboard, openEntryItem])

  const extractFullText = useCallback(() => void extract(), [extract])
  /**
   * Closing the article.
   *
   * Two shells, one action. Below 768px the list and the reader take turns, so the button only
   * flips back to the list. In a grid view there is no separate reading column: the article is
   * open *over* the grid, so closing it means dropping both the selection and the loaded body —
   * otherwise switching back to the list view would show an article whose row is no longer
   * selected.
   */
  const backToList = useCallback(() => {
    setMobileView("list")
    if (gridLayout) {
      setOpenId(null)
      setDetail(null)
    }
  }, [gridLayout])
  const changeSection = useCallback(
    (next: string) => navigate(`/settings/${next}`, { replace: true }),
    [navigate],
  )
  const closeAddFeed = useCallback(() => setShowAddFeed(false), [])
  const closeEditFeed = useCallback(() => setEditingFeed(null), [])
  const refreshSidebarLater = useCallback(() => void refreshSidebar(), [refreshSidebar])

  /**
   * Finishes an edit, keeping the reader where they were.
   *
   * A new address moves the subscription onto another feed, so the id the sheet reports can differ
   * from the one the selection holds. Following it is what stops the edit from looking like it
   * deleted the row the reader was reading.
   */
  const finishFeedEdit = useCallback(
    (previousId: string, nextId: string) => {
      if (previousId !== nextId) {
        setSelection((current) =>
          current.kind === "feed" && current.feedId === previousId
            ? { kind: "feed", feedId: nextId }
            : current,
        )
      }
      refreshSidebarLater()
    },
    [refreshSidebarLater],
  )

  // Column widths are a layout concern, so they live beside the shell rather than in settings: the
  // dividers are the only control, and the choice follows the device.
  const columns = useColumnWidths()

  return (
    <div
      className="app"
      data-view={mobileView}
      data-rail={railOpen ? "open" : "closed"}
      data-shell={gridLayout ? "two" : "three"}
      ref={columns.containerRef}
    >
      {railOpen && <div className="rail-scrim" onClick={() => setRailOpen(false)} />}

      <aside className="rail">
        <Rail
          feeds={feeds}
          categories={categories}
          lists={lists}
          selection={selection}
          userName={user.name}
          userEmail={user.email}
          unreadOnly={unreadOnly}
          hideReadFeeds={preferences.hideReadFeeds}
          groupFeedsBySite={preferences.groupFeedsBySite}
          view={activeView}
          sort={feedSort}
          onSortMenu={openSortMenu}
          loading={sidebarLoading}
          query={query}
          onViewChange={changeView}
          onQueryChange={setQuery}
          onSelect={selectSidebar}
          onAddFeed={openAddFeed}
          onOpenSettings={openSettings}
          onFeedMenu={(event, feed) => contextMenu.open(event, feedMenu(feed))}
          onCategoryMenu={(event, name, view) => contextMenu.open(event, categoryMenu(name, view))}
          onListMenu={(event, list) => contextMenu.open(event, listMenu(list))}
        />
      </aside>

      <ColumnDivider
        label="调整侧栏宽度"
        column="sidebar"
        onDrag={columns.startDrag}
        onNudge={columns.nudge}
        onReset={columns.reset}
      />

      <section className="pane">
        {sidebarError && (
          <p className="error-text sidebar-error">
            {sidebarError}
          </p>
        )}

        {/* A grid view opens the article in place rather than in a third column, so the two are
          * alternatives inside one column. The grid stays mounted underneath (hidden) so its
          * scroll position and measured card spans survive closing the article — remounting it
          * would re-measure every card and jump the column back to the top. */}
        {detailInPane && (
          <Reader
            detail={detail}
            loading={detailLoading}
            font={appearance.font}
            size={appearance.size}
            extracting={extracting}
            extractError={extractError}
            loadError={detailError}
            onStar={starOpen}
            onExtract={extractFullText}
            onToggleRead={toggleReadOpen}
            onCopyLink={copyOpenLink}
            onCopyTitle={copyOpenTitle}
            onShare={shareOpen}
            onBack={backToList}
            onRetry={retryOpenEntry}
            inPane
          />
        )}

        <div className="pane-grid" hidden={detailInPane}>
          <EntryList
            title={title}
            subtitle={searching ? "搜索中…" : subtitle}
            entries={shown}
            loading={loadingEntries || searching}
            error={listError}
            hasMore={!searchResults && Boolean(cursor)}
            unreadOnly={listUnreadOnly}
            showReadState={!starred}
            openId={openId}
            layout={layout}
            // The same key the page answers are checked against: a new view is a new subject, and
            // the scroll offset of the previous one belongs to rows that are no longer on screen.
            resetKey={guardKey}
            onToggleUnreadOnly={toggleUnreadOnly}
            onRefresh={refreshList}
            onRetry={() => void loadPage()}
            onOpen={openRow}
            onOpenPicture={openPicture}
            onPlayVideo={playVideo}
            onMarkAllRead={markAll}
            onLoadMore={loadMore}
            onOpenRail={openRail}
            onEntryMenu={(event, entry) => contextMenu.open(event, entryMenu(entry))}
            onAreaMenu={(event) => contextMenu.open(event, areaMenu())}
          />
        </div>
      </section>

      {/* The list divider and the reading column exist only in the list view. In a grid the
        * content column is the whole of the remaining width, and the article is inside it. */}
      {!gridLayout && (
        <ColumnDivider
          label="调整列表宽度"
          column="list"
          onDrag={columns.startDrag}
          onNudge={columns.nudge}
          onReset={columns.reset}
        />
      )}

      {!gridLayout && (
        <Reader
          detail={detail}
          loading={detailLoading}
          font={appearance.font}
          size={appearance.size}
          extracting={extracting}
          extractError={extractError}
          loadError={detailError}
          onStar={starOpen}
          onExtract={extractFullText}
          onToggleRead={toggleReadOpen}
          onCopyLink={copyOpenLink}
          onCopyTitle={copyOpenTitle}
          onShare={shareOpen}
          onBack={backToList}
          onRetry={retryOpenEntry}
        />
      )}

      {settingsSection && (
        <SettingsPage
          section={normalizeSection(settingsSection)}
          user={user}
          role={role}
          feeds={feeds}
          categories={categories}
          lists={lists}
          appearance={appearance}
          preferences={preferences}
          onSection={changeSection}
          onAppearance={setAppearance}
          onPreferences={changePreferences}
          onClose={closeSettings}
          onSignedOut={onSignedOut}
          onChanged={refreshSidebarLater}
          onEditFeed={setEditingFeed}
        />
      )}

      {showAddFeed && (
        <AddFeedSheet
          categories={categoryNames}
          defaultView={preferences.newFeedView}
          onClose={closeAddFeed}
          onAdded={refreshSidebarLater}
        />
      )}

      {editingFeed && (
        <EditFeedSheet
          feed={editingFeed}
          categories={categories}
          onClose={closeEditFeed}
          onSaved={(feedId) => finishFeedEdit(editingFeed.id, feedId)}
        />
      )}

      {contextMenu.menu && (
        <ContextMenu
          x={contextMenu.menu.x}
          y={contextMenu.menu.y}
          entries={contextMenu.menu.entries}
          anchor={contextMenu.menu.anchor}
          placement={contextMenu.menu.placement}
          compact={contextMenu.menu.compact}
          onClose={contextMenu.close}
        />
      )}

      {pictureIndex !== null && pictureItems[pictureIndex] && (
        <Lightbox
          state={{ items: pictureItems, index: pictureIndex }}
          onIndex={setPictureIndex}
          onClose={closePicture}
        />
      )}

      {videoIndex !== null && shown[videoIndex] && (
        <VideoPlayer
          entries={shown}
          index={videoIndex}
          onIndex={setVideoIndex}
          onClose={closeVideo}
        />
      )}

      {/* Keyboard shortcuts a reader expects: j/k move, s stars, r toggles read. Disabled while an
        * overlay owns the keyboard: j and k would otherwise walk the list behind a full-size
        * picture, and Escape there belongs to the layer. */}
      <Shortcuts
        entries={shown}
        openId={openId}
        onOpen={(entry) => void openEntry(entry)}
        onStar={(entry) => void toggleStar(entry)}
        onRead={(entry) => void toggleRead(entry)}
        enabled={
          !settingsSection &&
          !showAddFeed &&
          !editingFeed &&
          !query &&
          pictureIndex === null &&
          videoIndex === null
        }
      />
    </div>
  )
}

/**
 * Keyboard navigation over the visible list.
 *
 * Deliberately a separate component with no state: it only translates a key into the same callback
 * a click would call, so there is one code path per action.
 */
function Shortcuts({
  entries,
  openId,
  onOpen,
  onStar,
  onRead,
  enabled,
}: {
  entries: Entry[]
  openId: string | null
  onOpen: (entry: Entry) => void
  onStar: (entry: Entry) => void
  onRead: (entry: Entry) => void
  enabled: boolean
}) {
  useEffect(() => {
    if (!enabled) return

    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null
      // Never steal a key from a field the reader is typing in.
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
      if (event.metaKey || event.ctrlKey || event.altKey) return

      const index = entries.findIndex((entry) => entry.id === openId)
      const current = index >= 0 ? entries[index] : undefined

      switch (event.key) {
        case "j": {
          const next = entries[Math.min(index + 1, entries.length - 1)] ?? entries[0]
          if (next) onOpen(next)
          break
        }
        case "k": {
          const prev = entries[Math.max(index - 1, 0)]
          if (prev) onOpen(prev)
          break
        }
        case "s":
          if (current) onStar(current)
          break
        case "r":
          if (current) onRead(current)
          break
        case "b":
          if (current) window.open(current.url, "_blank", "noopener,noreferrer")
          break
        default:
          return
      }
      event.preventDefault()
    }

    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [enabled, entries, openId, onOpen, onRead, onStar])

  return null
}
