# 兼容接口

本文说明兼容接口的契约：`web/` 下那套第三方渲染层构建产物所期望的响应形状，以及踪声为满足这些形状所做的取舍。这是兼容层文档，不是设计目标——字段命名与响应包装都由既有前端决定，本项目只负责照抄形状。

自建前端使用另一套接口，见 [docs/api/v1.md](v1.md)。

## 覆盖范围与读者

- 覆盖：响应形状约束、端点分组、故意不实现的端点、兜底行为、修改方法。
- 读者：要修改或新增兼容端点的开发者。

## 1. 这一层为什么长这样

`web/` 下的渲染层是现成的构建产物，本项目不修改它。它按自己的预期解析响应：

| 预期 | 后果 |
| --- | --- |
| 响应外层是 `{code, data}` | 少一层包装，界面拿不到数据且不报错 |
| 时间是毫秒时间戳或特定 ISO 形式 | 时间显示错乱或排序异常 |
| `view` 是数字枚举 0 至 3 | 分组筛选失效 |
| 字段名是复数（`feeds`、`entries`） | 字段读不到，渲染空列表 |

因此这一层的实现原则是照抄形状：不给字段改名，不做语义简化。兼容层与 `/api/v1` 共用同一批数据表。

## 2. 认证与会话

| 项目 | 取值 |
| --- | --- |
| 会话端点 | `GET /better-auth/get-session` |
| 响应结构 | `{ session, user, role, feedSubscriptionLimit, rsshubSubscriptionLimit }` |
| 客户端校验方式 | 只按结构解析，不校验签发来源 |
| 会话 cookie | `hark_session`，HttpOnly |
| 退出 | `POST /better-auth/sign-out` |

渲染层不校验会话令牌的来源与签发方，只要求结构正确。这是本项目能实现自托管认证的前提。

`POST /api/admin/users` 创建普通账号，请求体 `{email, name, password?}`：

| 结果 | 含义 |
| --- | --- |
| 200 + `{id, email, token}` | 账号已创建。`password` 为空时 `token` 是唯一的进入方式 |
| 400 | 邮箱无效、用了占位地址 `admin@example.com`、或密码少于 8 位 |
| 409 | 邮箱已被其他账号占用 |

`get-session` 的 `user.handle` 现在返回账号创建时铸造的标识（16 位小写字母与数字），不是从邮箱派生的登录名。渲染层只是把它当字符串展示，形状不变；列名仍是 `handle`，因为 SQLite 不支持改列名，值是可替换的。

`POST /api/setup/enrol` 是首次初始化的唯一入口，请求体 `{token, email, password}`：

| 结果 | 含义 |
| --- | --- |
| 200 + 会话 cookie | 令牌已消费，账号的邮箱与密码已设定，直接进入 |
| 400 | 邮箱无效、用的是占位地址 `admin@example.com`、密码少于 8 位，或字段缺失 |
| 401 | 令牌无效、已使用或已过期 |
| 409 | 邮箱已被其他账号占用 |

令牌不是登录凭据：`/api/login/token` 已移除，令牌不能直接建立会话。

没有密码的账号在四条校验入口上得到同一类回答，而不是「邮箱或密码不正确」：

| 入口 | 状态 | `code` |
| --- | --- | --- |
| `POST /api/login` | 403 | `1007` |
| `POST /better-auth/sign-in/email` | 403 | `1007` |

区分靠的是 `auth.CheckPassword` 的返回值：账号没有密码时返回 `ErrAccountNotEnrolled`，密码不匹配时返回 `ErrBadPassword`。前者是「从未有过密码」，后者才是「输错了」。未知邮箱与错误密码仍然给出完全相同的回答，登录表单不会变成地址探测器。

### 3.2 配置与探测

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/status/configs` | 客户端读的功能开关 |
| GET | `/health` | 服务健康，正文只有 `{"status":"ok"}` |

### 3.3 订阅与源

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/subscriptions` | 订阅列表 |
| POST | `/subscriptions` | 新建订阅。`allowUnreachable` 为 `true` 时，地址暂时读不到也照常写入并返回 `data.errorMessage`（失败原因记在源行上，由抓取调度按退避重试）；不带该字段时，抓取失败仍返回 400 |
| PATCH | `/subscriptions` | 修改订阅（重命名、分类、视图、私有标记、订阅地址）。带 `url` 时把这条订阅移到新地址对应的源上，响应里的 `data.feedId` 是新 ID；共享的 `feeds` 行不改写，其他读者的订阅不受影响。地址解析失败返回 400，已关注同一源返回 409。带 `allowUnreachable` 时，新地址读不到也照常保存，失败原因在 `data.errorMessage` 里返回 |
| DELETE | `/subscriptions/:feedId` | 取消订阅 |
| GET | `/feeds` | 源信息 |
| POST | `/feeds/refresh` | 立即抓取 |
| GET | `/subscriptions/export` | 导出 OPML。`?redact=1` 时把 URL 里的密钥类查询参数替换为 `REDACTED`，用于对外分享的文件；不带参数时导出完整 URL，作为备份 |
| POST | `/subscriptions/import` | 解析 OPML 并返回其中每个源，不实际订阅。`items[].existing` 表示本账号已关注该源；文件夹保留完整层级，形如 `Articles/博客`。`head/title` 为 `Folo` 时按 Folo 视图解析：顶层 `Articles`、`SocialMedia`、`Pictures`、`Videos` 映射为 `view` 0~3 且不进入分类路径，`items[].view` 随之给出；其余文件不带 `view` 字段。解析层的问题（文件结构错乱、条目本身没有地址）进 `skipped`；地址连不上不算跳过，由调用方带 `allowUnreachable` 订阅 |

### 3.4 阅读与状态

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| POST | `/entries` | 文章列表 |
| POST | `/entries/get` | 单篇文章 |
| GET | `/entries` | 按 ID 取文章 |
| POST | `/entries/content` | 取正文 |
| GET | `/reads` | 已读状态 |
| GET | `/reads/total-count` | 未读总数 |
| POST | `/reads` | 标记已读 |
| GET | `/collections` | 收藏列表 |
| POST | `/collections` | 切换收藏 |

### 3.5 组织

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/lists` | 分组列表 |
| GET | `/lists/list` | 分组列表（渲染层实际调用的路径） |
| POST | `/lists` | 新建分组 |
| PATCH | `/lists` | 修改分组 |
| DELETE | `/lists/:id` | 删除分组 |
| GET | `/categories` | 分类列表 |
| PATCH | `/categories` | 重命名分类 |
| DELETE | `/categories/:name` | 删除分类 |

### 3.6 其它

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/settings` | 设置页数据，按 tab 返回 JSON |
| GET | `/inboxes` | 收件箱 |
| GET | `/actions` | 动作列表 |
| GET | `/ai/chat/config` | AI 配置形状 |

## 4. 故意不实现的端点

### 4.1 /sync/state 与 /sync/delta

返回：

```json
{ "code": 1404, "message": "No sync endpoints on this instance" }
```

状态码 404。实现位置：`internal/handlers/router.go` 的 `syncAbsent`。

原理：渲染层的同步引擎在 `/sync/*` 返回 404 时把自身标记为不可用，并保持全量刷新行为。返回空 delta 比返回 404 更糟：客户端会信任游标，此后永远看不到新文章。

这一步省掉了整套变更日志、游标与冲突合并的实现。代价是每次刷新都拉全量列表，在个人与小组规模下可以接受。

### 4.2 公开注册

`/api/auth/sign-up/email` 这类公开注册路径返回：

```json
{ "code": 1501, "message": "This instance has no public registration; an administrator creates accounts" }
```

状态码 501。实现位置：`notImplemented`。

## 5. 兜底行为

未匹配任何路由的请求落到 `NoRoute`，判断顺序：

1. 路径形如 API 调用 → 返回 JSON 404（`code: 1404`）。
2. 路径对应构建产物中的真实文件 → 返回文件。
3. 路径带扩展名且不是 `.html` → 404。
4. 其余页面路径 → 返回 `index.html`，并按需注入主题。

第 1 条防止未实现的接口返回 200 加 HTML：客户端会把 HTML 当 JSON 解析，得到空数据，且因为状态码是 200 而永远不报错。

判断覆盖的根级路径包括 `/entries`、`/subscriptions`、`/collections` 等，详见 [docs/reference/routes.md](../reference/routes.md)。

## 6. 兼容性约束

| 约束 | 依据 | 违反后果 |
| --- | --- | --- |
| 响应外层 `{code, data}` | 渲染层统一解包 | 界面空白且无错误提示 |
| `/settings` 返回 `{settings:{...}, updated:{}}` | 渲染层读取两个键 | 设置页白屏 |
| `/reads` 返回 `{code:0, data:{}, lastSyncId:0}` | 空对象会让渲染层抛 `Cannot convert undefined or null to object` | 白屏 |
| 不改字段名 | 客户端硬编码 | 字段读不到 |
| 不改 `view` 枚举 | 分组筛选依赖数字 | 筛选失效 |

## 7. 修改这一层的正确做法

1. 先在浏览器开发者工具里抓真实请求与响应，确认渲染层实际调用的路径与它读取的字段。
2. 在对应的 `internal/handlers/*.go` 里修改，响应结构体定义在 `dto.go`。
3. 重跑 `node scripts/verify.mjs`，其中包含针对兼容接口的检查。
4. 更新 [docs/reference/routes.md](../reference/routes.md) 与本文。

## 8. 与自建接口的关系

| 维度 | 兼容层 | /api/v1 |
| --- | --- | --- |
| 设计依据 | 既有渲染层契约 | 本项目自建前端 |
| 字段命名 | 由渲染层决定 | 本项目决定 |
| 时间格式 | 渲染层期望的形式 | RFC 3339 |
| 增量同步 | 故意不实现 | 不适用 |
| 可否改名 | 否 | 需同步改前端与文档 |

两套接口并存期间，任何涉及字段语义的改动都要同时检查两侧，因为数据表是共用的。
