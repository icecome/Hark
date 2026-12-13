# 路由清单

本文是踪声注册的全部 HTTP 路由，从 `internal/handlers/router.go` 直接枚举。新增或删除路由时必须同步更新本文。

## 覆盖范围与读者

- 覆盖：按鉴权等级分组的完整路由表、全局中间件、兜底行为。
- 读者：需要确认「这个路径是否存在、需要什么权限」的开发者。
- 接口语义见 [docs/api/v1.md](../api/v1.md) 与 [docs/api/compat.md](../api/compat.md)。

## 1. 全局中间件

按注册顺序：

| 顺序 | 中间件 | 作用 |
| --- | --- | --- |
| 1 | `securityHeaders` | `X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: strict-origin-when-cross-origin` |
| 2 | `responsePolicy` | 响应前先写 `Content-Security-Policy: default-src 'self' …`（`style-src 'self'`，不含 `unsafe-inline`）；数据响应由写出方改用 `frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'none'` |
| 3 | `noStaleTimestamps` | 非 2xx 响应删掉 `Last-Modified`，避免 404 泄露构建时间 |
| 4 | `staticCacheRule` | `/assets/` 下带哈希的产物为 `public, max-age=31536000, immutable`，其余仍是 `no-store` |
| 5 | `gzipStatic` | `/assets/` 与 `/theme/` 下可压缩类型（JS、CSS、SVG、JSON 等，且正文不小于 1 KB）按 `Accept-Encoding` 做 gzip |
| 6 | 请求体上限 | 默认 256 KB，`/subscriptions/import` 为 4 MB |
| 7 | 会话解析 | 读 `hark_session` cookie，命中则把账号挂到 context；**不拒绝**请求 |

缓存控制是必需的：渲染层有 Service Worker，缓存过的数据响应会长期留在客户端，退出登录后仍能读到旧数据。会话解析不拒绝请求，是为了让公开路径不必区分有无 cookie。

前五个中间件必须在任何路由注册之前挂上：gin 在注册路由时就固定了该路由的处理器链，晚一步注册的中间件不会作用于已注册的路由。两套前端都通过 NoRoute 兜底，首屏与静态资源同样走这五个中间件。

`responsePolicy` 在处理器运行**之前**就写入 `Content-Security-Policy`，需要数据策略的处理器（JSON、图片、文件）在自己的写出点把它改成数据策略并立即写出。原因不是风格：`net/http` 在状态被逻辑写出后会用头 map 的副本回答 `Header()`，处理器返回之后再改头不会到达客户端。这一条在 httptest 的 recorder 上不复现，只有真实连接受影响，所以回归测试用 `httptest.NewServer` 而不是 recorder 断言。

`style-src` 不含 `'unsafe-inline'`：界面里需要随数据变化的值（强调色、浮动面板的测量位置、滚动条滑块）一律以自定义属性写在 `style` 属性里，由样式表读取；其余样式全部在样式表里。改动前端样式时先跑 `node scripts/check-inline-styles.mjs`，普通内联样式会被浏览器拒绝且不报错。`/setup` 与 `/admin/users` 是服务端模板页，各自带一个内联脚本，因此单独签发一次性 nonce（`cspForNonce`，`script-src 'self' 'nonce-…'`）；`/admin/feeds` 没有脚本，沿用数据策略。

## 2. 公开路由

无需登录。

| 方法 | 路径 | 处理器 |
| --- | --- | --- |
| GET | `/health` | `status.Health` |
| GET | `/api/setup/status` | `setup.Status` |
| POST | `/api/setup/enrol` | `setup.Enrol`（用一次性令牌设定邮箱与密码） |
| POST | `/api/login` | `auther.Login`（唯一的登录方式） |
| GET | `/status/configs` | `status.Configs` |
| GET | `/better-auth/get-providers` | `auther.GetProviders` |

`/status/configs` 刻意公开：渲染层在登录前就会调用它，既读功能开关也当作可达性探针。要求登录会返回 401，探针判定接口不可达，读者永远到不了登录页。

`/health` 只返回 `{"status":"ok"}`。抓取间隔与 RSSHub 实例地址不在这里返回：该接口对公网可达，而这两项只对运维有用，随便一个匿名请求就能读到轮询窗口与依赖的外部服务。运维需要时用 `hark stats`、日志或配置文件。

## 3. 账号与会话

一个浏览器只持有一个登录。没有账号列表，也没有切换接口：要换账号就退出登录，再在登录页用另一个账号的邮箱和密码登进来。

| 方法 | 路径 | 处理器 | 需要登录 |
| --- | --- | --- | --- |
| POST | `/api/login` | `auther.Login` | 否 |
| POST | `/better-auth/sign-in/email` | `auther.SignInWithEmail` | 否 |
| POST | `/better-auth/sign-out` | `auther.SignOut` | 否 |
| GET | `/better-auth/get-session` | `auther.GetSession` | 否 |
| PATCH | `/account` | `auther.UpdateProfile` | 是 |

`PATCH /account` 改自己的邮箱、显示名和密码。改密码必须提供当前密码，改完服务端会清掉该账号的全部会话并重新签发当前这一个，所以其他设备上的登录同时失效。

`/api/v1/accounts/*` 已整体移除。曾经存在过一套多账号切换器（列表、切换、添加、重新登录、移除），它需要一个「添加账号」表单，而那个表单容易被读成「创建账号」——实际上它只是拿已有账号的密码再登一次。删掉之后，创建账号只剩管理员页面一条路径，登录只剩登录页一条路径。

## 4. 纯 HTML 页面

| 方法 | 路径 | 处理器 | 说明 |
| --- | --- | --- | --- |
| GET | `/setup` | `setup.Page` | 首次初始化页 |
| GET | `/setup/profile` | `setup.Page` | 修改邮箱与密码页 |

## 5. 登录用户

需要有效会话，未登录返回 401。

### 5.1 认证

| 方法 | 路径 | 处理器 |
| --- | --- | --- |
| GET | `/better-auth/get-session` | `auther.GetSession` |
| POST | `/better-auth/sign-out` | `auther.SignOut` |
| POST | `/better-auth/sign-in/email` | `auther.SignInWithEmail` |
| POST | `/better-auth/sign-up/email` | `auther.SignUpWithEmail` |
| POST | `/api/setup/profile` | `auther.UpdateProfile` |
| PATCH | `/account` | `auther.UpdateProfile` |

### 5.2 订阅与源

| 方法 | 路径 | 处理器 |
| --- | --- | --- |
| GET | `/subscriptions` | `data.Subscriptions` |
| POST | `/subscriptions` | `sub.Subscribe` |
| PATCH | `/subscriptions` | `sub.Update` |
| DELETE | `/subscriptions/:feedId` | `sub.Unsubscribe` |
| GET | `/feeds` | `sub.Feed` |
| POST | `/feeds/refresh` | `sub.Refresh` |

### 5.3 阅读

| 方法 | 路径 | 处理器 |
| --- | --- | --- |
| POST | `/entries` | `data.Entries` |
| GET | `/entries` | `article.EntryGet` |
| POST | `/entries/get` | `article.Entry` |
| POST | `/entries/content` | `article.Content` |
| GET | `/reads` | `data.ReadStatus` |
| GET | `/reads/total-count` | `data.ReadTotal` |
| POST | `/reads` | `data.MarkRead` |
| GET | `/collections` | `data.Collections` |
| POST | `/collections` | `data.ToggleCollection` |

### 5.4 组织

| 方法 | 路径 | 处理器 |
| --- | --- | --- |
| GET | `/lists` | `data.Lists` |
| GET | `/lists/list` | `data.Lists` |
| POST | `/lists` | `org.CreateList` |
| PATCH | `/lists` | `org.UpdateList` |
| DELETE | `/lists/:id` | `org.DeleteList` |
| GET | `/categories` | `org.Categories` |
| PATCH | `/categories` | `org.RenameCategory` |
| DELETE | `/categories/:name` | `org.DeleteCategory` |
| GET | `/subscriptions/export` | `org.ExportOPML` |
| POST | `/subscriptions/import` | `org.ImportOPML` |

`/lists` 与 `/lists/list` 指向同一处理器：渲染层实际调用的是后者，旧路径保留兼容。

### 5.5 其它

| 方法 | 路径 | 处理器 |
| --- | --- | --- |
| GET | `/inboxes` | `data.Inboxes` |
| GET | `/actions` | `data.Actions` |
| GET | `/ai/chat/config` | `data.AIChatConfig` |

### 5.6 故意不实现

| 方法 | 路径 | 处理器 | 状态码 |
| --- | --- | --- | --- |
| GET | `/sync/state` | `syncAbsent` | 404 |
| GET | `/sync/delta` | `syncAbsent` | 404 |

## 6. 稳定接口 /api/v1

需要登录。

| 方法 | 路径 | 处理器 | 文档 |
| --- | --- | --- | --- |
| GET | `/api/v1/feeds` | `api.Feeds` | [v1.md](../api/v1.md#4-get-apiv1feeds) |
| GET | `/api/v1/entries` | `api.Entries` | [v1.md](../api/v1.md#5-get-apiv1entries) |
| GET | `/api/v1/entries/:id` | `api.Entry` | [v1.md](../api/v1.md#6-get-apiv1entriesid) |
| POST | `/api/v1/entries/:id/read` | `api.MarkRead` | [v1.md](../api/v1.md#7-状态变更端点) |
| DELETE | `/api/v1/entries/:id/read` | `api.MarkRead` | 同上 |
| POST | `/api/v1/entries/:id/star` | `api.Star` | 同上 |
| DELETE | `/api/v1/entries/:id/star` | `api.Star` | 同上 |
| GET | `/api/v1/search` | `api.Search` | [v1.md](../api/v1.md#8-get-apiv1search) |
| GET | `/api/v1/unread` | `api.Unread` | 当前筛选下的未读总数，参数与 `/api/v1/entries` 相同 |
| POST | `/api/v1/read-all` | `api.MarkScope` | 把当前筛选下的全部文章标为已读，参数同上 |
| POST | `/api/v1/refresh` | `api.RefreshMine` | 立即抓取本账号的全部订阅源，返回排队数 |
| GET | `/api/v1/preferences` | `api.GetPreferences` | [v1.md](../api/v1.md#9-阅读偏好) |
| PATCH | `/api/v1/preferences` | `api.UpdatePreferences` | 同上 |
| GET | `/api/v1/categories` | `org.Categories` | 复用兼容接口实现 |
| GET | `/api/v1/subscriptions/export` | `org.ExportOPML` | 复用兼容接口实现 |
| GET | `/api/v1/icon?u=<encoded>` | `IconProxy.Serve` | 图片代理，只服务防盗链 CDN 的地址；见 [feed-icons.md](../architecture/feed-icons.md#28-防盗链图床) |

### 6.1 账号与会话

账号管理走 `/api/v1`，与兼容前端那组 `/api/admin/*` 并存。处理器在每次请求里重复管理员判定：角色是账号行上的属性，路由表是本文件的属性，把判定放在查询旁边才不会因为某次搬动路由而放大权限。

| 方法 | 路径 | 处理器 | 权限 |
| --- | --- | --- | --- |
| GET | `/api/v1/members` | `members.List` | 管理员 |
| POST | `/api/v1/members` | `members.Create` | 管理员 |
| PATCH | `/api/v1/members/:id` | `members.Update` | 管理员 |
| DELETE | `/api/v1/members/:id` | `members.Delete` | 管理员 |
| GET | `/api/v1/sessions` | `sessions.List` | 本人 |
| DELETE | `/api/v1/sessions` | `sessions.RevokeOthers` | 本人 |
| DELETE | `/api/v1/sessions/:id` | `sessions.Revoke` | 本人 |

创建账号必须带密码，建好即可登录：本实例不提供邀请令牌，账号也不会停在「待接受」这种谁都用不了的状态。

会话接口只覆盖调用者自己的登录，没有管理员的他人会话视图：管理员的职责是维护实例与账号，不是查看别人从哪里阅读。

## 7. 管理员

### 7.1 页面

| 方法 | 路径 | 处理器 |
| --- | --- | --- |
| GET | `/admin/users` | `admin.UsersPage` |
| GET | `/admin/feeds` | `org.FeedsPage` |
| POST | `/admin/feeds/refresh` | `org.RefreshAll` |
| GET | `/admin` | 302 重定向到 `/admin/users` |

### 7.2 接口

| 方法 | 路径 | 处理器 |
| --- | --- | --- |
| POST | `/api/admin/users` | `admin.CreateUser` |
| POST | `/api/admin/users/:id/disabled` | `admin.SetDisabled` |
| POST | `/api/admin/users/:id/reset-password` | `admin.ResetPassword` |

非管理员访问返回 403。

## 8. 主题与外壳

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/theme/*filepath` | 静态服务 `HARK_THEME_DIR` |
| GET | `/settings` | 双重语义，见下 |
| 兜底 | 其余路径 | `NoRoute` |

### 8.1 /settings 的双重语义

`/settings` 既是自建前端的一个页面，也是渲染层的数据路径。因此这条路由在 API 分组之外注册：

| 条件 | 行为 |
| --- | --- |
| 不是 API 调用（浏览器导航） | 返回页面外壳，走登录界面 |
| 是 API 调用且未登录 | 401，`code: 1000` |
| 是 API 调用但管理员未完成初始化 | 403，`code: 1004`，`data.setupRequired=true` |
| 其余 | 返回设置数据 |

如果把它放进 API 分组，浏览器直接访问 `/settings` 会得到 JSON 401 而不是页面。

### 8.2 兜底行为

`NoRoute` 的判断顺序：

1. API 调用 → JSON 404，`code: 1404`。
2. 构建产物中的真实文件 → 从磁盘返回。
3. 带扩展名且非 `.html` → 404。
4. 其余 → 返回 `index.html`，并按需注入主题。

API 调用的识别规则（`isAPICall`），按顺序判断：

| 顺序 | 条件 | 判定 |
| --- | --- | --- |
| 1 | `Content-Type` 含 `application/json` | 是 API 调用 |
| 2 | `Accept` 含 `text/html` | 不是 API 调用 |
| 3 | 路径命中 `hasAPIPrefix` 的前缀表 | 是 API 调用 |
| 4 | 其余 | 不是，返回页面外壳 |

前缀表覆盖 `/api/`、`/better-auth/`、`/status/`、`/subscriptions`、`/entries`、`/reads`、`/collections`、`/lists`、`/inboxes`、`/actions`、`/settings`、`/ai/`、`/sync/`、`/feeds`、`/categories`、`/admin/` 等根级路径。这张表刻意不求穷尽：未命中的未知路径落回外壳，方向是安全的——缺失的页面仍然能渲染，而不是显示 JSON。

## 9. 路由总数核对

```bash
grep -cE '\.(GET|POST|PUT|PATCH|DELETE)\(' internal/handlers/router.go
```

改动路由后，把本文与实际输出逐条比对；数量不一致即说明有一方已过期。
