# 路由清单

本文是 riven 注册的全部 HTTP 路由，从 `internal/handlers/router.go` 直接枚举。新增或删除路由时必须同步更新本文。

## 覆盖范围与读者

- 覆盖：按鉴权等级分组的完整路由表、全局中间件、兜底行为。
- 读者：需要确认「这个路径是否存在、需要什么权限」的开发者。
- 接口语义见 [docs/api/v1.md](../api/v1.md) 与 [docs/api/compat.md](../api/compat.md)。

## 1. 全局中间件

按注册顺序：

| 顺序 | 中间件 | 作用 |
| --- | --- | --- |
| 1 | 缓存控制 | 给所有响应加 `Cache-Control: no-store`、`Pragma: no-cache`、`Expires: 0` |
| 2 | 会话解析 | 读 `riven_session` cookie，命中则把账号挂到 context；**不拒绝**请求 |

缓存控制是必需的：渲染层有 Service Worker，缓存过的数据响应会长期留在客户端，退出登录后仍能读到旧数据。会话解析不拒绝请求，是为了让公开路径不必区分有无 cookie。

## 2. 公开路由

无需登录。

| 方法 | 路径 | 处理器 |
| --- | --- | --- |
| GET | `/health` | `status.Health` |
| GET | `/api/setup/status` | `setup.Status` |
| GET | `/api/setup/token-hint` | `setup.TokenHint` |
| POST | `/api/login` | `auther.Login` |
| POST | `/api/login/token` | `auther.LoginWithToken` |
| GET | `/status/configs` | `status.Configs` |
| GET | `/better-auth/get-providers` | `auther.GetProviders` |

`/status/configs` 刻意公开：渲染层在登录前就会调用它，既读功能开关也当作可达性探针。要求登录会返回 401，探针判定接口不可达，读者永远到不了登录页。

## 3. 账号切换器

登录门禁，但切换列表单独放宽，理由见第 6 节。

| 方法 | 路径 | 处理器 | 需要登录 |
| --- | --- | --- | --- |
| GET | `/api/v1/accounts/current` | `accounts.Current` | 是 |
| POST | `/api/v1/accounts/list` | `accounts.List` | 否 |
| POST | `/api/v1/accounts/switch` | `accounts.Switch` | 否 |
| POST | `/api/v1/accounts/add` | `accounts.Add` | 是 |
| POST | `/api/v1/accounts/relogin` | `accounts.Relogin` | 是 |
| DELETE | `/api/v1/accounts/:publicId` | `accounts.Remove` | 是 |

响应头 `X-Riven-Max-Accounts` 携带当前实例允许保存的会话数上限。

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
| GET | `/api/v1/settings` | `data.Settings` | 复用兼容接口实现 |

### 6.1 账号切换器为什么不属于普通登录分组

浏览器只保存一个登录 cookie，所以「多账号」的实现方式是一个实时会话加一份可切回的会话清单。切换入口不能复用旧行：令牌哈希是单向的，切换时服务端新签一个会话并丢弃被替换的那个。

切换清单本身不是凭据：`PublicID` 只用来命名一个会话，不能用来认证任何东西。因此清单接口放在登录门禁之外，当前登录失效时读者仍能看到其他账号并切过去。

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
| GET | `/theme/*filepath` | 静态服务 `RIVEN_THEME_DIR` |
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
