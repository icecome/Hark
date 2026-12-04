/**
 * The HTTP layer, written against the surfaces this instance actually serves.
 *
 * Two prefixes are in play and the split is deliberate:
 *
 *   /api/v1/*      the small contract designed for this frontend
 *   /subscriptions, /lists, /categories, /reads
 *                  the Folo-shaped surface, reused where its answer is already frontend-neutral
 *
 * A cookie session is the only credential; the server never hands a token to JavaScript.
 */

// ---------------------------------------------------------------- shapes

/** One subscription as the sidebar needs it. */
export interface Feed {
  id: string
  title: string
  url: string
  siteUrl: string
  image: string
  unread: number
  /** The folder this subscription was filed under; empty when unfiled. */
  category: string
  /** The tab grouping, 0..4. */
  view: number
  /** Kept out of the aggregated timeline when the reader asks for that. */
  isPrivate: boolean
  /** Never shown in any aggregate; reachable only through its own row. */
  hideFromTimeline: boolean
  error?: string
  lastFetchedAt?: string
  /** Whether a missing icon was looked for: "" (never), "ok", "missing" or "failed". */
  iconStatus?: string
}

/** Reader preferences stored on the server, so they follow the account. */
export interface Preferences {
  /** Drop a feed from the sidebar once it has no unread articles. */
  hideReadFeeds: boolean
  /** Keep private subscriptions out of the all-feeds timeline. */
  hidePrivate: boolean
  /** Fold subscriptions that share a site into one sidebar entry. */
  groupFeedsBySite: boolean
}

/** One article in a list. */
export interface Entry {
  id: string
  feedId: string
  feedTitle: string
  /** The subscription's icon, shown beside the row so a mixed timeline still says where it is from. */
  feedImage: string
  title: string
  url: string
  summary: string
  author: string
  publishedAt: string
  read: boolean
  starred: boolean
  /** A lead picture for the row, empty when the article has none. */
  image: string
  content?: string
}

/** One article with both bodies: the feed's own HTML and the readability extraction. */
export interface EntryDetail {
  entry: Entry
  content: string
  fullText: string
}

/** A page of articles. */
export interface Page {
  items: Entry[]
  /**
   * Pass back as `before` to continue. Empty when this was the last page.
   *
   * Opaque: it is `<timestamp>|<id>` on the wire. Treat it as a token and never parse it, so a
   * change to how ties are broken does not need a matching change here.
   */
  nextCursor: string
}

/** A folder, derived from the subscriptions filed under it. */
export interface Category {
  id: string
  name: string
  view: number
  feedCount: number
}

/** A saved group of feeds. */
export interface ReadingList {
  id: string
  title: string
  description: string
  view: number
  feedIds: string[]
}

/** The signed-in account. */
export interface SessionUser {
  id: string
  name: string
  email: string
}

/** The one error shape /api/v1 returns. */
interface APIErrorBody {
  error?: { code: string; message: string }
  message?: string
  code?: number
}

/** A request that failed, carrying the server's own message when there was one. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = "ApiError"
  }
}

// ---------------------------------------------------------------- transport

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    cache: "no-store",
    credentials: "same-origin",
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...init?.headers,
    },
  })

  if (res.status === 204) return undefined as T

  if (!res.ok) {
    let message = `请求失败（${res.status}）`
    let code = "http_error"
    try {
      const body = (await res.json()) as APIErrorBody
      const text = body.error?.message ?? body.message
      if (text) message = text
      if (body.error?.code) code = body.error.code
    } catch {
      // A non-JSON error is still an error; the status is what the caller acts on.
    }
    throw new ApiError(res.status, code, message)
  }

  return (await res.json()) as T
}

/** Reads a plain-text answer, used by the OPML export. */
async function requestText(path: string): Promise<string> {
  const res = await fetch(path, { cache: "no-store", credentials: "same-origin" })
  if (!res.ok) throw new ApiError(res.status, "http_error", `请求失败（${res.status}）`)
  return res.text()
}

/** The Folo-shaped envelope: `{code, data}`. */
interface Envelope<T> {
  code: number
  data: T
  message?: string
}

/**
 * Turns the server's English message into something a Chinese reader can act on.
 *
 * The mapping covers the messages a reader can actually trigger from this UI. Anything unmapped is
 * shown as-is, because inventing a translation for an unknown failure hides the real cause.
 */
export function friendlyError(err: unknown): string {
  if (!(err instanceof ApiError)) return "网络异常，请稍后重试"

  const known: Record<string, string> = {
    "Email or password is incorrect": "邮箱或密码不正确",
    "This account is disabled": "该账号已被停用",
    "Authentication required": "登录已失效，请重新登录",
    "Finish setting up the administrator account first": "请先在设置页完成账号初始化",
    "That email is already in use": "该邮箱已被占用",
    "Current password is incorrect": "当前密码不正确",
    "Enter a valid email address": "请输入有效的邮箱地址",
    "You are not subscribed to that feed": "你没有订阅该源",
    "No such feed": "找不到该订阅源",
    "No such entry": "找不到这篇文章",
    "A feed URL is required": "请填写订阅源地址",
    "This entry has no article URL": "这篇文章没有可抓取的原文地址",
    "That page has no readable article; the feed content is all there is":
      "该页面没有可提取的正文，已展示订阅源自带的内容",
    "This instance has no public sign-up. Ask the administrator for an account, then sign in with the email and password they give you.":
      "本实例不开放注册，请联系管理员开通账号",
    "That login has expired; sign in again": "该账号的登录已过期，请重新输入密码",
    "This account has reached the limit of saved logins":
      "这个账号保存的登录数已达上限，请先移除一个",
  }

  const mapped = known[err.message]
  if (mapped) return mapped

  // Feed resolution failures arrive as "<url>: <reason>"; the reason is the useful half.
  if (/unsupported|not a feed|unreachable|timed out|status/i.test(err.message)) {
    return `订阅源抓取失败：${err.message}`
  }
  return err.message
}

// ---------------------------------------------------------------- session

/**
 * Reports the current session.
 *
 * A 401 is the server saying "nobody is signed in", which is a first visit rather than a failure.
 */
export async function getSession(): Promise<SessionUser | null> {
  const res = await fetch("/better-auth/get-session", {
    cache: "no-store",
    credentials: "same-origin",
  })
  if (res.status === 401) return null
  if (!res.ok) throw new ApiError(res.status, "http_error", "无法读取登录状态")

  const body = (await res.json()) as { user: SessionUser | null }
  return body.user ?? null
}

/** Signs in with an email and password. */
export async function signIn(email: string, password: string): Promise<SessionUser> {
  const body = await request<{ user: SessionUser | null }>("/better-auth/sign-in/email", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  })
  if (!body.user) throw new ApiError(500, "no_user", "登录没有返回账号")
  return body.user
}

/** Signs out, clearing the session cookie server-side. */
export async function signOut(): Promise<void> {
  await request<void>("/better-auth/sign-out", { method: "POST" })
}

/**
 * Signs in with a one-time setup token.
 *
 * This is the only way into a freshly deployed instance: the first-boot account has no password,
 * and the terminal prints a token exactly once. Without this path the new frontend could not be
 * entered at all until an administrator had been created some other way.
 */
export async function signInWithToken(token: string): Promise<SessionUser> {
  const body = await request<{ data?: { user: SessionUser | null } }>("/api/login/token", {
    method: "POST",
    body: JSON.stringify({ token }),
  })
  const user = body.data?.user
  if (!user) throw new ApiError(500, "no_user", "令牌登录没有返回账号")
  return user
}

/** Changes the address, display name or password. */
export async function updateAccount(input: {
  email?: string
  name?: string
  currentPassword?: string
  newPassword?: string
}): Promise<void> {
  await request<unknown>("/account", { method: "PATCH", body: JSON.stringify(input) })
}

// ---------------------------------------------------------------- account switcher

/**
 * One row of the switcher.
 *
 * `expired` means the server no longer holds that session. The row stays in the list because it is
 * the only handle the reader has on that account: clicking it is how they sign it back in.
 * `lastUsedAt` is empty for an expired row, which the server cannot date.
 */
export interface AccountSummary {
  publicId: string
  userId: string
  name: string
  current: boolean
  expired: boolean
  lastUsedAt: string
}

/**
 * Resolves the ids this browser remembers into rows.
 *
 * Unauthenticated on purpose: the ids are not credentials, and the list has to stay readable after
 * the active login lapses, or the reader could never switch out of an expired account.
 */
/**
 * How many logins one account may hold. Seeded with the server's default and refreshed from the
 * list answer, because the real value is an operator setting the frontend cannot otherwise see.
 */
let maxAccountsCache = 8

/** The switcher limit last reported by the server. */
export function getMaxAccounts(): number {
  return maxAccountsCache
}

/**
 * Resolves the ids this browser remembers into rows.
 *
 * `requesterPublicId` is the entry the browser believes is current. The server requires the caller
 * to hold one of the rows it asks about, so a lapsed cookie still works as long as this id travels
 * with it — which is the case this route exists for.
 */
export async function listAccounts(
  publicIds: string[],
  requesterPublicId: string,
): Promise<AccountSummary[]> {
  if (publicIds.length === 0) return []

  const res = await fetch("/api/v1/accounts/list", {
    method: "POST",
    cache: "no-store",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ publicIds, requesterPublicId }),
  })

  const limit = Number(res.headers.get("X-Riven-Max-Accounts"))
  if (Number.isFinite(limit) && limit > 0) maxAccountsCache = limit

  if (!res.ok) {
    let message = `请求失败（${res.status}）`
    let code = "http_error"
    try {
      const body = (await res.json()) as APIErrorBody
      const text = body.error?.message ?? body.message
      if (text) message = text
      if (body.error?.code) code = body.error.code
    } catch {
      // The status is what the caller acts on.
    }
    throw new ApiError(res.status, code, message)
  }

  return (await res.json()) as AccountSummary[]
}

/**
 * Names the session this browser's cookie belongs to.
 *
 * The cookie is HttpOnly, so the page cannot read its own public id. Without this call a fresh
 * browser has no way to put the login it is already using into its own switcher.
 */
export async function getCurrentAccount(): Promise<{ publicId: string; expired: boolean }> {
  return request<{ publicId: string; expired: boolean }>("/api/v1/accounts/current")
}

/** Makes one stored session current. Answers the session it minted in its place. */
export async function switchAccount(publicId: string): Promise<{ publicId: string; user: SessionUser | null }> {
  const body = await request<{
    publicId?: string
    data?: { user?: SessionUser | null }
  }>("/api/v1/accounts/switch", {
    method: "POST",
    body: JSON.stringify({ publicId }),
  })
  if (!body.publicId) throw new ApiError(500, "no_session", "切换没有返回会话")
  return { publicId: body.publicId, user: body.data?.user ?? null }
}

/**
 * Adds another account by password.
 *
 * `switchAfterAdd` is off by default: adding a second account usually means keeping a spare rather
 * than leaving the one being read. With it on, the answer carries the new session like `switch`.
 */
export async function addAccount(input: {
  email: string
  password: string
  switchAfterAdd?: boolean
}): Promise<{ publicId: string; user: SessionUser | null }> {
  const body = await request<{
    publicId?: string
    data?: { user?: SessionUser | null }
  }>("/api/v1/accounts/add", {
    method: "POST",
    body: JSON.stringify({
      email: input.email,
      password: input.password,
      switchAfterAdd: input.switchAfterAdd ?? false,
    }),
  })
  if (!body.publicId) throw new ApiError(500, "no_session", "添加账号没有返回会话")
  return { publicId: body.publicId, user: body.data?.user ?? null }
}

/** Signs an expired entry back in, replacing it under the same account. */
export async function reloginAccount(input: {
  publicId: string
  email: string
  password: string
}): Promise<{ publicId: string }> {
  const body = await request<{ publicId?: string }>("/api/v1/accounts/relogin", {
    method: "POST",
    body: JSON.stringify(input),
  })
  if (!body.publicId) throw new ApiError(500, "no_session", "重新登录没有返回会话")
  return { publicId: body.publicId }
}

/** Forgets one stored session. Idempotent on the server. */
export async function removeAccount(publicId: string): Promise<void> {
  await request<unknown>(`/api/v1/accounts/${encodeURIComponent(publicId)}`, {
    method: "DELETE",
  })
}

// ---------------------------------------------------------------- feeds

/** Every subscription, with its unread count, folder and view. */
export async function listFeeds(): Promise<Feed[]> {
  const body = await request<{ items: Feed[] }>("/api/v1/feeds")
  return body.items
}

/** Adds a feed by URL. The server fetches it first, so this can take a second. */
export async function subscribe(input: {
  url: string
  category?: string
  title?: string
  view?: number
}): Promise<{ existing: boolean }> {
  const body = await request<Envelope<{ existing?: boolean } | null>>("/subscriptions", {
    method: "POST",
    body: JSON.stringify(input),
  })
  return { existing: Boolean(body.data && "existing" in body.data && body.data.existing) }
}

/** Renames a subscription or refiles it under another folder. */
export async function updateSubscription(input: {
  feedId: string
  title?: string
  category?: string
  view?: number
  isPrivate?: boolean
  hideFromTimeline?: boolean
}): Promise<void> {
  await request<Envelope<null>>("/subscriptions", {
    method: "PATCH",
    body: JSON.stringify(input),
  })
}

/** The preferences a fresh account starts with, mirroring the server's defaults. */
export const DEFAULT_PREFERENCES: Preferences = {
  hideReadFeeds: true,
  hidePrivate: false,
  groupFeedsBySite: true,
}

/** Reads the reader's preferences. A never-configured account gets the defaults. */
export async function getPreferences(): Promise<Preferences> {
  return request<Preferences>("/api/v1/preferences")
}

/** Writes only the fields passed, leaving the rest untouched. */
export async function updatePreferences(next: Partial<Preferences>): Promise<Preferences> {
  return request<Preferences>("/api/v1/preferences", {
    method: "PATCH",
    body: JSON.stringify(next),
  })
}

/** Removes one subscription. The feed row and its articles stay for other readers. */
export async function unsubscribe(feedId: string): Promise<void> {
  await request<Envelope<null>>(`/subscriptions/${encodeURIComponent(feedId)}`, {
    method: "DELETE",
  })
}

/** Polls one feed immediately. */
export async function refreshFeed(feedId: string): Promise<number> {
  const body = await request<Envelope<{ added: number }>>("/feeds/refresh", {
    method: "POST",
    body: JSON.stringify({ id: feedId }),
  })
  return body.data.added
}

/**
 * Polls every feed this account follows, now.
 *
 * Answers immediately with how many feeds were queued; the fetches land in the background, so the
 * caller re-reads the list afterwards rather than waiting on this promise for new articles.
 */
export async function refreshAllFeeds(): Promise<{ queued: number; total: number }> {
  return request<{ queued: number; total: number }>("/api/v1/refresh", { method: "POST" })
}

// ---------------------------------------------------------------- entries

/** Options for one page of articles. */
export interface EntryQuery {
  feedId?: string
  /** A folder or a saved list: the articles of several feeds at once. */
  feedIds?: string[]
  /** Numeric view; omitted means every view. */
  view?: number
  unread?: boolean
  starred?: boolean
  /** Excludes subscriptions the reader marked private from an aggregate timeline. */
  excludePrivate?: boolean
  limit?: number
  before?: string
}

/** One page of articles. */
export async function listEntries(query: EntryQuery = {}): Promise<Page> {
  const params = scopeParams(query)
  if (query.limit) params.set("limit", String(query.limit))
  if (query.before) params.set("before", query.before)

  const suffix = params.toString()
  return request<Page>(`/api/v1/entries${suffix ? `?${suffix}` : ""}`)
}

/** One article with its bodies. */
export async function getEntry(id: string): Promise<EntryDetail> {
  return request<EntryDetail>(`/api/v1/entries/${encodeURIComponent(id)}`)
}

/** Marks one article read or unread. */
export async function setRead(id: string, read: boolean): Promise<void> {
  await request<void>(`/api/v1/entries/${encodeURIComponent(id)}/read`, {
    method: read ? "POST" : "DELETE",
  })
}

/** Stars or unstars one article. */
export async function setStar(id: string, starred: boolean): Promise<void> {
  await request<void>(`/api/v1/entries/${encodeURIComponent(id)}/star`, {
    method: starred ? "POST" : "DELETE",
  })
}

/**
 * Marks many articles read in one request.
 *
 * The bulk endpoint expands a feed-wide mark server-side, so "mark this feed read" costs one round
 * trip instead of one per article.
 */
export async function markRead(ids: string[], read = true): Promise<void> {
  if (ids.length === 0) return
  await request<Envelope<null>>("/reads", {
    method: "POST",
    body: JSON.stringify({ entryIds: ids, read }),
  })
}

/** Marks every article of one feed read or unread. */
export async function markFeedRead(feedId: string, read: boolean): Promise<void> {
  await request<Envelope<null>>("/reads", {
    method: "POST",
    body: JSON.stringify({ feedId, read }),
  })
}

/**
 * Marks every article the current list query matches read or unread.
 *
 * Server-side expansion of the same filter the list sends, so the header's "mark all read" covers
 * the whole folder or timeline instead of the thirty rows that happen to be loaded.
 */
export async function markScopeRead(query: EntryQuery, read = true): Promise<number> {
  const params = scopeParams(query)
  const body = await request<{ updated: number }>(`/api/v1/read-all?${params.toString()}`, {
    method: "POST",
    body: JSON.stringify({ read }),
  })
  return body.updated
}

/** How many unread articles the current list query matches. */
export async function countUnread(query: EntryQuery): Promise<number> {
  const params = scopeParams(query)
  const body = await request<{ unread: number }>(`/api/v1/unread?${params.toString()}`)
  return body.unread
}

/** Turns a list query into the parameters the scope endpoints share with /entries. */
function scopeParams(query: EntryQuery): URLSearchParams {
  const params = new URLSearchParams()
  if (query.feedId) params.set("feedId", query.feedId)
  if (query.feedIds?.length) params.set("feedIds", query.feedIds.join(","))
  if (query.view !== undefined) params.set("view", String(query.view))
  if (query.unread !== undefined) params.set("unread", String(query.unread))
  if (query.starred) params.set("starred", "true")
  if (query.excludePrivate) params.set("excludePrivate", "true")
  return params
}

/** Searches titles and summaries. */
export async function search(term: string): Promise<Page> {
  return request<Page>(`/api/v1/search?q=${encodeURIComponent(term)}`)
}

/** Asks the server to extract an article's full text. The result is cached in the entry row. */
export async function fetchFullText(id: string): Promise<string> {
  const body = await request<Envelope<{ content: string }>>("/entries/content", {
    method: "POST",
    body: JSON.stringify({ entryId: id }),
  })
  return body.data.content
}

// ---------------------------------------------------------------- folders

/** The folders derived from the subscriptions. */
export async function listCategories(): Promise<Category[]> {
  const body = await request<Envelope<Category[]>>("/api/v1/categories")
  return body.data ?? []
}

/** Renames a folder on every subscription carrying it. */
export async function renameCategory(from: string, to: string, view?: number): Promise<void> {
  await request<Envelope<unknown>>("/categories", {
    method: "PATCH",
    body: JSON.stringify({ from, to, view }),
  })
}

/** Unfiles every subscription carrying the folder. The subscriptions survive. */
export async function deleteCategory(name: string, view?: number): Promise<void> {
  const suffix = view === undefined ? "" : `?view=${view}`
  await request<Envelope<unknown>>(`/categories/${encodeURIComponent(name)}${suffix}`, {
    method: "DELETE",
  })
}

// ---------------------------------------------------------------- lists

/** Every saved group of feeds. */
export async function listLists(): Promise<ReadingList[]> {
  const body = await request<Envelope<ReadingList[]>>("/lists/list")
  return body.data ?? []
}

/** Creates a list, optionally with its first members. */
export async function createList(input: {
  name: string
  description?: string
  feedIds?: string[]
}): Promise<string> {
  const body = await request<Envelope<{ id: string }>>("/lists", {
    method: "POST",
    body: JSON.stringify(input),
  })
  return body.data.id
}

/** Replaces a list's name, description and membership. */
export async function updateList(input: {
  id: string
  name?: string
  description?: string
  feedIds?: string[]
}): Promise<void> {
  await request<Envelope<null>>("/lists", { method: "PATCH", body: JSON.stringify(input) })
}

/** Deletes a list. Its feeds stay subscribed. */
export async function deleteList(id: string): Promise<void> {
  await request<Envelope<null>>(`/lists/${encodeURIComponent(id)}`, { method: "DELETE" })
}

// ---------------------------------------------------------------- OPML

/** Downloads the subscription file as text. */
export async function exportOPML(): Promise<string> {
  return requestText("/api/v1/subscriptions/export")
}

/** One feed found in an OPML document. */
export interface ImportItem {
  url: string
  title: string
  category: string
  /** True when this account already follows the URL, so a re-import can say so. */
  existing: boolean
}

/** What an OPML document contained. Per-feed outcomes come from the subscribe calls after it. */
export interface ImportOutcome {
  found: number
  skipped: string[]
  items: ImportItem[]
}

/** Parses an OPML document and reports which outlines it found. */
export async function importOPML(content: string): Promise<ImportOutcome> {
  const body = await request<Envelope<ImportOutcome>>("/subscriptions/import", {
    method: "POST",
    body: JSON.stringify({ content }),
  })
  return body.data
}
