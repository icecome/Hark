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
  /** The tab grouping, 0..3: articles, social, pictures, videos. */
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
  /**
   * The view tab the reader lands on: one of the four, or `ALL_VIEWS` for no filter.
   *
   * A default, not a lock — the sidebar's view row still switches it for the session.
   */
  defaultView: number
  /** Opens the list filtered to unread. The header's dot button still toggles it. */
  defaultUnreadOnly: boolean
  /** How many articles one page holds. The server accepts 30, 50 or 100. */
  pageSize: number
  /** The view tab a new subscription is filed under before the reader changes it. */
  newFeedView: number
  /** Marks an article read when it is opened. Off leaves read state to explicit actions. */
  markReadOnOpen: boolean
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
  /**
   * The lead picture at the size a grid tile needs, empty when the article has none.
   *
   * This is the CDN's smaller copy, not the original: a masonry card is 260–320px wide and the
   * publisher serves 2000px, so the grid would otherwise download fifty times what it draws.
   */
  image: string
  /**
   * The same picture at the publisher's size, for the full-size view.
   *
   * Identical to `image` when no smaller copy exists, and empty whenever `image` is. The lightbox
   * and the player's poster frame read this one; nothing in the list does.
   */
  imageFull: string
  /**
   * Every picture of the article at tile size, in document order.
   *
   * Only the social timeline asks for these (`withImages`): a Weibo post is up to nine pictures and
   * a card that shows only the first throws the rest away. Absent on every other list, where one
   * picture per article is all that is drawn.
   */
  images?: string[]
  /** The same list at the publisher's size, index for index. Absent whenever `images` is. */
  imagesFull?: string[]
  /**
   * The poster frame of the article's live photo or video, at tile size; absent when it has none.
   *
   * It is kept apart from `images` because it is not an extra picture: it is the still of the
   * media the post announces. A Weibo live photo is the only case a post has this and no
   * pictures at all, which is why the frame is drawn on its own card rather than as a ninth shot.
   */
  video?: string
  /** The media behind `video` is a Weibo live photo rather than an ordinary video. */
  live?: boolean
  /** What `videoSrc` points at: `livephoto`, `video` or `embed`. */
  videoKind?: string
  /** The playable address of that media, absent when there is none. */
  videoSrc?: string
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
  /** The account's minted id, passed through under the key the renderer expects. */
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
    let message = `请求失败（错误码 ${res.status}）`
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
  if (!res.ok) throw new ApiError(res.status, "http_error", `请求失败（错误码 ${res.status}）`)
  return res.text()
}

/** The Folo-shaped envelope: `{code, data}`. */
interface Envelope<T> {
  code: number
  data: T
  message?: string
}

/**
 * Turns a failed request into something a Chinese reader can act on.
 *
 * Three layers. The exact table covers the messages a reader can trigger from this UI. The pattern
 * layer covers the fetch layer's own wording, which is assembled at runtime with a status code or a
 * URL inside it and therefore cannot be a fixed key. Anything left over is decided by language:
 * Chinese is the server's own wording for this UI and passes through, English is an internal cause
 * the reader cannot act on, so the status code is reported and the detail stays in the server log.
 */
export function friendlyError(err: unknown): string {
  if (!(err instanceof ApiError)) return "网络连接失败，请稍后重试"

  const known: Record<string, string> = {
    "Email or password is incorrect": "邮箱或密码不正确",
    "This account has not been set up yet. Use the one-time token at /setup to choose its email and password.":
      "该账号还没有设置密码，暂时不能通过密码登录。请管理员在 /admin/users 为它设置初始密码，或用它的一次性令牌在 /setup 完成初始化",
    "This account is disabled": "该账号已停用",
    "This token is invalid, used or expired. An administrator can issue a new one at /admin/users.":
      "令牌无效、已使用或已过期。请管理员在 /admin/users 重新签发",
    "Choose an address other than the placeholder one": "请更换邮箱地址，占位地址不能继续使用",
    "A token, an email address and a password are required": "请填写令牌、邮箱和密码",
    "Authentication required": "登录状态已失效，请重新登录",
    "Finish setting up the administrator account first": "请先在设置页完成账号初始化",
    "That email is already in use": "该邮箱已被占用",
    "Current password is incorrect": "当前密码不正确",
    "Enter a valid email address": "请输入有效的邮箱地址",
    "You are not subscribed to that feed": "尚未订阅该订阅源",
    "You already follow that feed": "已订阅该订阅源，更换地址后会与之重复",
    "Could not change the feed address": "修改订阅地址失败，请稍后重试",
    "No such feed": "找不到该订阅源",
    "No such entry": "找不到这篇文章",
    "A feed URL is required": "请填写订阅地址",
    "This entry has no article URL": "这篇文章没有可提取的原文地址",
    "That page has no readable article; the feed content is all there is":
      "该页面没有可提取的正文，已显示订阅源自带的内容",
    "This instance has no public sign-up. Ask the administrator for an account, then sign in with the email and password they give you.":
      "本实例不开放注册，请联系管理员创建账号",
    "That login has expired; sign in again": "该账号的登录已过期，请重新输入密码",
    "This account has reached the limit of saved logins":
      "该账号同时登录的设备数已达上限，请先在「登录设备」中撤销一台",
    "Administrator only": "该操作仅限管理员",
    "You cannot change your own role": "不支持修改自己的角色",
    "You cannot delete your own account": "不支持删除自己的账号",
    "You cannot disable your own account": "不支持停用自己的账号",
    "Could not create the account": "创建账号失败，请稍后重试",
    "Could not save the account": "保存账号失败，请稍后重试",
    "Could not delete the account": "删除账号失败，请稍后重试",
    "Could not load accounts": "账号列表加载失败，请稍后重试",
    "Could not load logins": "登录记录加载失败，请稍后重试",
    "Could not load sessions": "登录记录加载失败，请稍后重试",
    "Could not end that login": "撤销该登录失败，请稍后重试",
    "Could not end the other logins": "撤销其他设备的登录失败，请稍后重试",
    "Could not load entries": "文章列表加载失败，请稍后重试",
    "Could not load subscriptions": "订阅源加载失败，请稍后重试",
    "Could not load the feeds": "订阅源加载失败，请稍后重试",
    "Could not run the search": "搜索失败，请稍后重试",
    "Could not save read state": "保存阅读状态失败，请稍后重试",
    "Could not clear the read mark": "清除已读标记失败，请稍后重试",
    "Could not count unread entries": "统计未读文章数失败",
    "Could not remove the star": "取消收藏失败，请稍后重试",
    "Could not store the preferences": "保存偏好设置失败，请稍后重试",
    "Icon fetching is turned off on this instance": "本实例已关闭图标获取",
    "Malformed request": "请求格式不正确",
    "No such account": "找不到该账号",
    "No such login": "找不到该登录记录",
    "No such list": "找不到该列表",
    "Sign in first": "请先登录",
    "A session id is required": "缺少登录记录标识",
    "A category name is required": "请填写文件夹名称",
    "A list name is required": "请填写列表名称",
    "A list id is required": "缺少列表标识",
    "A new password is required": "请填写新密码",
    "An email address and a password are required": "请填写邮箱和密码",
    "Email and password are required": "请填写邮箱和密码",
    "The one-time token is required": "请填写一次性令牌",
    "The OPML content is required": "请选择要导入的 OPML 文件",
    "Role must be admin or user": "角色只能是管理员或普通账号",
    "Provide id or url": "请提供订阅源 ID 或地址",
    "This instance needs at least one administrator who can sign in": "本实例至少需要保留一个可登录的管理员账号",
    "Too many sign-in attempts. Wait a few minutes and try again.": "登录尝试次数过多，请等待几分钟后重试",
    "The address is not valid": "地址格式不正确",
    "The image could not be loaded": "图片加载失败",
    "The address did not answer with an image": "该地址返回的不是图片",
    "This address does not need the proxy": "该地址无需通过代理访问",
    "Could not check the address": "地址校验失败，请稍后重试",
    "Could not check the subscription": "订阅状态校验失败，请稍后重试",
    "Could not check the remaining administrators": "管理员数量校验失败，请稍后重试",
    "Could not save the password": "保存密码失败，请稍后重试",
    "Could not save the subscription": "保存订阅失败，请稍后重试",
    "Could not update the subscription": "更新订阅失败，请稍后重试",
    "Could not remove the subscription": "取消订阅失败，请稍后重试",
    "Could not load the feed": "订阅源加载失败，请稍后重试",
    "Could not load categories": "文件夹加载失败，请稍后重试",
    "Could not load lists": "列表加载失败，请稍后重试",
    "Could not load starred entries": "收藏文章加载失败，请稍后重试",
    "Could not load users": "账号列表加载失败，请稍后重试",
    "Could not load the list members": "列表成员加载失败，请稍后重试",
    "Could not create the list": "创建列表失败，请稍后重试",
    "Could not save the list": "保存列表失败，请稍后重试",
    "Could not save the list membership": "保存列表成员失败，请稍后重试",
    "Could not add the feeds to the list": "将订阅源加入列表失败，请稍后重试",
    "Could not delete the list": "删除列表失败，请稍后重试",
    "Could not rename the category": "重命名文件夹失败，请稍后重试",
    "Could not remove the category": "删除文件夹失败，请稍后重试",
    "Could not read the existing subscriptions": "读取现有订阅失败，请稍后重试",
    "Could not create a session": "创建登录记录失败，请稍后重试",
    "Could not close the enrolment path": "关闭初始化入口失败，请稍后重试",
    "password must be at least 8 characters": "密码至少 8 位",
    "password must be at most 200 characters": "密码最多 200 位",
    "defaultView must be -1 or 0..3": "默认视图只能是全部或四个视图之一",
    "newFeedView must be 0..3": "新订阅的视图只能是四个视图之一",
    "pageSize must be one of 30, 50, 100": "每页文章数只能是 30、50 或 100",
    "The preference body could not be read": "偏好设置格式不正确",
    "the name must be at most 120 characters": "昵称最长 120 个字符",
    "the address must be at most 255 characters": "邮箱地址最长 255 个字符",
    "Too many enrolment attempts. Wait a few minutes and try again.": "初始化尝试次数过多，请等待几分钟后重试",
  }

  const mapped = known[err.message]
  if (mapped) return mapped

  const described = describeFeedError(err.message)
  if (described) return described

  // A message the table does not know. Chinese text is the server's own wording for this UI and is
  // shown as it stands; English text is a server-side cause the reader cannot act on, so the status
  // code is reported instead and the detail stays in the server log.
  if (/[\u4e00-\u9fff]/.test(err.message)) return err.message
  return err.status > 0 ? `操作未完成，请稍后重试（HTTP ${err.status}）` : "操作未完成，请稍后重试"
}

/**
 * Rewrites the fetch layer's runtime messages in the reader's terms.
 *
 * These are assembled with a status code or a wrapped transport error inside them, so they cannot
 * be table keys. Each pattern states what happened and what the reader can do about it; the
 * transport detail is kept in parentheses only where it is the sole clue to the cause.
 */
function describeFeedError(message: string): string | null {
  const status = /^the feed answered HTTP (\d{3})$/.exec(message)
  if (status) {
    const code = status[1]!
    if (code === "404") return "订阅地址不存在（HTTP 404），请检查地址是否正确"
    if (code === "401" || code === "403") return `订阅源拒绝访问（HTTP ${code}），可能需要登录凭据`
    if (code.startsWith("5")) return `订阅源服务器出错（HTTP ${code}），请稍后重试`
    return `订阅源返回异常状态（HTTP ${code}）`
  }

  if (/not a recognised feed format/.test(message)) {
    if (/this is an HTML page/.test(message)) {
      return "该地址是一个网页，不是订阅源。请填写 RSS 或 Atom 地址，而不是网站首页"
    }
    if (/empty body/.test(message)) return "订阅源返回了空内容"
    return "该地址的内容不是可识别的订阅源格式（RSS、Atom 或 JSON Feed）"
  }

  if (/this address is not reachable from the server/.test(message)) {
    return "该地址不允许从服务器访问，请换一个公开可访问的地址"
  }
  if (/this subscription needs an RSSHub instance, but none is configured/.test(message)) {
    return "该地址依赖 RSSHub，本实例尚未配置 RSSHub"
  }
  if (/the RSSHub route is empty/.test(message)) return "rsshub:// 后面缺少路由"
  if (/the feed URL is empty/.test(message)) return "请填写订阅地址"
  if (/only http and https URLs can be subscribed to/.test(message)) {
    return "只支持 http 与 https 地址"
  }
  if (/that is not a valid URL|the URL has no host/.test(message)) {
    return "订阅地址格式不正确，请检查是否包含 http:// 或 https://"
  }
  if (/the feed is larger than (\d+) MB/.test(message)) {
    const size = /the feed is larger than (\d+) MB/.exec(message)?.[1] ?? ""
    return `订阅源内容超过 ${size} MB，本次刷新已跳过`
  }
  if (/could not reach the feed/.test(message)) {
    return "无法连接到订阅源，请检查地址或稍后重试"
  }
  if (/could not read the feed/.test(message)) {
    return "读取订阅源内容时中断，请稍后重试"
  }
  if (/unsupported charset/.test(message)) {
    return "该文件使用了不支持的字符编码，请另存为 UTF-8 后重试"
  }
  return null
}

/**
 * The one-line form of a stored fetch failure, for tooltips and table cells.
 *
 * `Feed.error` is written by the fetch layer and is English by construction. Anything unrecognised
 * is reported as a generic refresh failure rather than shown raw: a reader cannot act on
 * `dial tcp 10.0.0.2:443: connect: connection refused`.
 */
export function feedErrorText(raw: string): string {
  if (!raw.trim()) return ""
  return describeFeedError(raw) ?? "最近一次刷新失败，请检查订阅地址后重试"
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
  if (!res.ok) throw new ApiError(res.status, "http_error", "读取登录状态失败")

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
  if (!user) throw new ApiError(500, "no_user", "初始化未返回账号信息")
  return user
}

/** Signs in with an email and password. */
export async function signIn(email: string, password: string): Promise<SessionUser> {
  const body = await request<{ user: SessionUser | null }>("/better-auth/sign-in/email", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  })
  if (!body.user) throw new ApiError(500, "no_user", "登录未返回账号信息")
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
  defaultView: -1,
  defaultUnreadOnly: false,
  pageSize: 30,
  newFeedView: 0,
  markReadOnOpen: true,
}

/** The page lengths the general pane offers. The server refuses anything else. */
export const PAGE_SIZES = [30, 50, 100] as const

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
  /**
   * Asks for every picture of an article, not just the first.
   *
   * The social timeline is the only view that draws more than one, and the array is up to nine
   * URLs per article — asking for it everywhere would put that in every list payload.
   */
  withImages?: boolean
  limit?: number
  before?: string
}

/** One page of articles. */
export async function listEntries(query: EntryQuery = {}): Promise<Page> {
  const params = scopeParams(query)
  if (query.withImages) params.set("withImages", "true")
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
  /** Minted once at creation and never editable; the row's stable identity. */
  accountId: string
  email: string
  name: string
  role: MemberRole
  disabled: boolean
  /** True for the signed-in account, so the row can say "you" and offer no destructive action. */
  isSelf: boolean
  createdAt: string
  /** Empty when the account has never signed in. */
  lastLoginAt: string
  /** How many logins the account currently holds; null when the count could not be read. */
  sessionCount: number | null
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
  /** Left out, the server derives one from the address. */
  name?: string
  role?: MemberRole
}): Promise<Member> {
  const body = await request<{ member: Member }>("/api/v1/members", {
    method: "POST",
    body: JSON.stringify(input),
  })
  return body.member
}

/** What PATCH accepts: any subset of the profile, the role, and the on/off switch. */
export interface MemberPatch {
  name?: string
  email?: string
  /** A new password. The account's other logins are signed out when it is set. */
  password?: string
  role?: MemberRole
  disabled?: boolean
}

/** Edits an account. Fields left out are left alone. */
export async function updateMember(id: string, patch: MemberPatch): Promise<Member> {
  const body = await request<{ member: Member }>(`/api/v1/members/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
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
