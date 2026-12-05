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
  /**
   * Fold subscriptions that share a site into one sidebar entry.
   *
   * Applies to the unfiled half of the tree only: a folder is structure the reader built by hand,
   * and it stays the top level whether this is on or off.
   */
  groupFeedsBySite: boolean
}

/** One article in a list. */
export interface Entry {
  id: string
  feedId: string
  feedTitle: string
  /** The subscription's icon, shown beside the row so a mixed timeline still says where it is from. */
  feedImage: string
  /**
   * The icon of the site the article comes from, resolved per host on the server and cached.
   *
   * Empty when the article is on the subscription's own site, which is the common case; the row
   * then uses `feedImage`. On an aggregator every row carries one, which is what keeps a list of a
   * hundred different sites from being a column of the same logo.
   */
  sourceImage: string
  /** The site the article comes from, for the tooltip. Empty on a single-site feed. */
  sourceHost: string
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

/** A role, as the member list reports it. */
export type MemberRole = "admin" | "user"

/** The signed-in account. */
export interface SessionUser {
  id: string
  name: string
  email: string
  /** The display handle, unique across the instance. */
  handle: string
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
    "This account has not been set up yet. Use the one-time token at /setup to choose its email and password.":
      "这个账号还没有设置密码，无法用密码登录。请让管理员在 /admin/users 为它设置初始密码，或用它的一次性令牌在 /setup 完成初始化",
    "This account is disabled": "该账号已被停用",
    "This token is invalid, used or expired. An administrator can issue a new one at /admin/users.":
      "令牌无效、已被使用或已过期。请让管理员在 /admin/users 重新签发一个",
    "Choose an address other than the placeholder one": "请换一个邮箱地址，不能继续用占位地址",
    "A token, an email address and a password are required": "请填写令牌、邮箱和密码",
    "Authentication required": "登录已失效，请重新登录",
    "Finish setting up the administrator account first": "请先在设置页完成账号初始化",
    "That email is already in use": "该邮箱已被占用",
    "Current password is incorrect": "当前密码不正确",
    "Enter a valid email address": "请输入有效的邮箱地址",
    "You are not subscribed to that feed": "你没有订阅该源",
    "You already follow that feed": "你已经订阅了这个源，换地址会与它重复",
    "Could not change the feed address": "改不了订阅地址，请稍后重试",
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

  // Feed resolution failures arrive as "<url>: <reason>"; the reason is the useful half. The
  // reason is the fetch layer's own wording — "the feed answered HTTP 404", "this is an HTML page,
  // not a feed" — so the match has to cover the verbs it uses, not only the word "status".
  if (/unsupported|not a feed|unreachable|timed out|status|answered HTTP|could not read|could not reach|larger than/i.test(err.message)) {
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

/**
 * Reports whether this instance has finished enrolment.
 *
 * A deployment that has never completed first run has no account anyone can sign in with, so the
 * sign-in form is the wrong page: the shell routes the browser to /setup instead of showing a form
 * whose every submission fails.
 */
export async function getSetupStatus(): Promise<{
  enrolRequired: boolean
  /** The signed-in account's role, or empty when nobody is signed in. */
  role: MemberRole | ""
}> {
  const body = await request<
    Envelope<{ enrolRequired?: boolean; role?: MemberRole }>
  >("/api/setup/status")
  return {
    enrolRequired: Boolean(body.data?.enrolRequired),
    role: body.data?.role ?? "",
  }
}

/**
 * Enrols the first-boot account.
 *
 * The one-time token is an enrolment credential, not a login: it is exchanged for an address and a
 * password, and the session it returns is the account's first. It works once.
 */
export async function enrol(input: {
  token: string
  email: string
  password: string
}): Promise<SessionUser> {
  const body = await request<Envelope<{ user: SessionUser | null }>>("/api/setup/enrol", {
    method: "POST",
    body: JSON.stringify(input),
  })
  const user = body.data?.user
  if (!user) throw new ApiError(500, "no_user", "初始化没有返回账号")
  return user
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


/** Changes the address, display name or password. */
export async function updateAccount(input: {
  email?: string
  name?: string
  handle?: string
  currentPassword?: string
  newPassword?: string
}): Promise<void> {
  await request<unknown>("/account", { method: "PATCH", body: JSON.stringify(input) })
}

// ---------------------------------------------------------------- feeds

/** Every subscription, with its unread count, folder and view. */
export async function listFeeds(): Promise<Feed[]> {
  const body = await request<{ items: Feed[] }>("/api/v1/feeds")
  return body.items
}

/**
 * Adds a feed by URL. The server fetches it first, so this can take a second.
 *
 * `allowUnreachable` keeps the subscription when the address cannot be read right now: the row is
 * written with the failure recorded on it instead of the call failing. An import sets it, because
 * an unreachable source is still one the reader wants and the row is the only place its address can
 * be corrected from. `errorMessage` carries the recorded reason in that case.
 */
export async function subscribe(input: {
  url: string
  category?: string
  title?: string
  view?: number
  allowUnreachable?: boolean
}): Promise<{ existing: boolean; errorMessage: string; feedId: string }> {
  const body = await request<
    Envelope<{ existing?: boolean; errorMessage?: string; feed?: { id?: string } } | null>
  >("/subscriptions", {
    method: "POST",
    body: JSON.stringify(input),
  })
  return {
    existing: Boolean(body.data && "existing" in body.data && body.data.existing),
    errorMessage: body.data?.errorMessage ?? "",
    feedId: body.data?.feed?.id ?? "",
  }
}

/**
 * Edits a subscription: its display title, its address, its folder, its view, its two flags.
 *
 * Every field is optional and only the ones passed are written. `url` is the exception in kind
 * rather than in shape: the address belongs to the shared feed row, so changing it moves this
 * subscription onto another feed instead of rewriting the one other readers follow. That means the
 * id can change, which is why the new one comes back.
 *
 * `allowUnreachable` keeps a corrected address that still fails, recording the reason on the row.
 * It is what makes a broken source repairable: without it the new address is rejected and the row
 * stays on the old one.
 */
export async function updateSubscription(input: {
  feedId: string
  url?: string
  allowUnreachable?: boolean
  title?: string
  category?: string
  view?: number
  isPrivate?: boolean
  hideFromTimeline?: boolean
}): Promise<{ feedId: string; errorMessage: string }> {
  const body = await request<Envelope<{ feedId?: string; errorMessage?: string } | null>>(
    "/subscriptions",
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  )
  return {
    feedId: body.data?.feedId ?? input.feedId,
    errorMessage: body.data?.errorMessage ?? "",
  }
}

/** The preferences a fresh account starts with, mirroring the server's defaults. */
export const DEFAULT_PREFERENCES: Preferences = {
  hideReadFeeds: true,
  hidePrivate: false,
  groupFeedsBySite: false,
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
  /** The view tab the file filed this feed under. Only a Folo export carries one. */
  view?: number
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

// ---------------------------------------------------------------- members

/** One row of the account list. */
export interface Member {
  id: string
  email: string
  name: string
  handle: string
  role: MemberRole
  disabled: boolean
  /** True for the signed-in account, so the row can say "you" and offer no destructive action. */
  isSelf: boolean
  createdAt: string
  /** Empty when the account has never signed in. */
  lastLoginAt: string
  /** How many logins the account currently holds. */
  sessionCount: number
}

/** Every account on this instance. Administrator only. */
export async function listMembers(): Promise<Member[]> {
  const body = await request<{ items: Member[] }>("/api/v1/members")
  return body.items
}

/**
 * Creates an account that can sign in immediately.
 *
 * The password is part of the request: this instance has no invitation flow, because a second
 * account exists so that one login is the administrator and the others are not, not so that
 * somebody outside the server can be handed access.
 */
export async function createMember(input: {
  email: string
  password: string
  name?: string
  role?: MemberRole
}): Promise<Member> {
  const body = await request<{ member: Member }>("/api/v1/members", {
    method: "POST",
    body: JSON.stringify(input),
  })
  return body.member
}

/** Changes a role, or turns an account on or off. */
export async function updateMember(
  id: string,
  patch: { role?: MemberRole; disabled?: boolean },
): Promise<Member> {
  const body = await request<{ member: Member }>(`/api/v1/members/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  })
  return body.member
}

/** Sets a new password for another account and signs its existing logins out. */
export async function resetMemberPassword(id: string, password: string): Promise<Member> {
  const body = await request<{ member: Member }>(`/api/v1/members/${id}/password`, {
    method: "POST",
    body: JSON.stringify({ password }),
  })
  return body.member
}

/** Deletes an account and reports how many subscriptions went with it. */
export async function deleteMember(id: string): Promise<{ removedSubscriptions: number }> {
  return request<{ removedSubscriptions: number }>(`/api/v1/members/${id}`, { method: "DELETE" })
}

// ---------------------------------------------------------------- sessions

/** One live login of the signed-in account. */
export interface SessionView {
  /** Empty for a login created before the column existed; such a row cannot be revoked alone. */
  id: string
  /** True for the login making this request. */
  current: boolean
  userAgent: string
  ip: string
  createdAt: string
  expiresAt: string
}

/** The signed-in account's own logins. */
export async function listSessions(): Promise<SessionView[]> {
  const body = await request<{ items: SessionView[] }>("/api/v1/sessions")
  return body.items
}

/** Ends one of the caller's own logins. */
export async function revokeSession(id: string): Promise<void> {
  await request<{ code: number }>(`/api/v1/sessions/${id}`, { method: "DELETE" })
}

/** Ends every login of the caller except the one making this request. */
export async function revokeOtherSessions(): Promise<{ removed: number }> {
  return request<{ removed: number }>("/api/v1/sessions", { method: "DELETE" })
}
