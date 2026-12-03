# Folo 云化改造方案

> 目标：从 Folo 源码发展出一个可 Docker 部署、网页访问、功能全免费的 RSS 客户端。
> 本文是方案分析，不含实现代码。
> 查证日期：2026-11-26。

---

## 1. 需求拆解

| 需求 | 本质 | 影响面 |
|---|---|---|
| Docker 部署、网页访问 | 从「桌面应用」变成「B/S 应用」 | 去掉 Electron 外壳，后端要自建 |
| 付费功能改免费 | 去掉所有服务端额度校验 | 后端自己实现，天然无额度 |
| 外观改造成 BoardUI | 渲染层视觉重构 | 组件层，与后端无关 |
| 添加抓取功能 | 服务端抓 RSS、解析、入库 | **本方案的主工作量** |
| 借鉴 Flore | 复用成熟实现 | 抓取、解析、调度、全文提取 |

一句话概括：**这件事的本质是「给 Folo 的 Web UI 写一个自托管后端」**。付费免费不是改造项，是自建后端的自然结果。

---

## 2. 查证到的事实

以下全部基于源码实测，不是推测。

| 事实 | 证据 |
|---|---|
| Folo 仓库**没有服务端** | `apps/` 下只有 desktop / mobile / landing / ssr / cli / ota；`apps/ssr` 是分享页 SSR，自身也调官方 API |
| 服务端闭源私有 | 全仓无 `/entries` `/subscriptions` 等服务端实现 |
| 渲染层是**纯 Web 应用** | `apps/desktop` 支持 `WEB_BUILD=1 vite build`，产出 `out/web` 27 MB，Edge 直开可用（实测零 console error） |
| SDK 契约**完全公开** | `@follow-app/client-sdk` 有全部端点类型定义，30 个模块、约 150 个端点 |
| **13 个端点即可完整渲染** | 我此前的测试桩只实现 13 个，应用能登录、进主界面、渲染时间线（空态）、开设置页 |
| **sync 引擎 404 自动降级** | `sync-engine.ts:806` `markUnavailableIfMissing`：服务端回 404 就置 `unavailable=true`，日志明确写「keeping full refetch behaviour」 |
| 认证只需兼容一个结构 | `/better-auth/get-session` 返回 `{ session, user, role, feedSubscriptionLimit, rsshubSubscriptionLimit }`，客户端不校验签名来源 |
| 客户端**不做任何 RSS 解析** | 无 `rss-parser` / `fast-xml-parser` / `xml2js`；`DOMParser` 只用在「展示服务端返回的 XML」 |
| Flore 有完整 Go RSS 后端 | 60 个 Go 文件，`fetcher.go` 20 KB、`coordinator.go`、`readability.go`、`filter.go`、`backup.go` |
| Flore 用标准库解析 | `encoding/xml` 手写 `rssFeed` / `atomFeed` 结构体，**零 RSS 第三方依赖** |

### 三个「减法」

这是本方案能成立的关键，值得单独强调：

1. **不用实现 change log**。Folo 的增量同步（`/sync/state` + `/sync/delta`）是全后端最复杂的部分，需要单调递增的变更日志、游标、冲突合并。但客户端在 404 时会自动退回全量刷新，**只要不实现 `/sync/*`，这套复杂度直接消失**。
2. **不用实现完整认证**。better-auth 的注册、验证、2FA、OAuth 全都不需要。只要 `/better-auth/get-session` 返回正确结构，客户端就认为已登录。
3. **不用写外壳**。Electron / Tauri / Wails 全部不需要。渲染层直接当静态资源，浏览器访问。

### 一个「加法」

抓取引擎。这是唯一必须从零写的部分，也是 Flore 能补上的部分。

---

## 3. 架构选型

三条路，逐条评估。

### 方案 1：纯前端 + 官方 API 反代

部署 Folo Web 静态文件，加反向代理转发到 `api.folo.is`。

- 工作量：1 天
- 优点：极快
- **致命缺点**：仍然依赖官方账号、官方额度、官方服务端。付费额度一个都没少，等于没改。**不满足需求。**

### 方案 2：Folo Web UI + 自建 Go 后端

- 工作量：约 18～22 天
- 优点：
  - 单二进制 + distroless 镜像约 30 MB，内存约 50 MB
  - Flore 的 fetcher / coordinator / readability / filter 可直接搬，省 5～7 天
  - 抓取跑在服务端，无 CORS 问题
  - 天然无额度限制
- 缺点：要手写 Folo SDK 的 TS 类型到 Go 结构体的映射，约 2～3 天

### 方案 3：Miniflux 做后端 + 适配层

- 工作量：约 12～15 天
- 优点：Miniflux 是十年打磨的成熟引擎，Docker 一行部署
- 缺点：
  - Folo 的 `lists` / `categories` / `view` 概念 Miniflux 没有，要做语义映射
  - `entries.list` 的 `view` / `aiSort` / `isCollection` 参数 Miniflux 不支持，要转换或丢弃
  - 适配层本身不小，且每次 Miniflux 升级都可能破坏映射

### 结论：选方案 2

理由排序：

1. **Go 更适合 Docker 交付**。用户要部署到远程服务器，单二进制 + 静态资源、内存 50 MB、启动 <1 秒，比 Node 的 200 MB 和冷启动体验明显更好。
2. **Flore 的实现可直接搬**。这不是「参考」，是「移植」——`fetcher.go` 的条件请求与去重逻辑、`coordinator.go` 的退避与 worker 池，都是踩过坑的代码。
3. **Miniflux 的映射成本高于自写**。Folo 的数据模型比 Miniflux 多了 lists、categories、collections、views 四层，硬映射会持续产生摩擦。

---

## 4. 目标架构

```
                    ┌──────────────────────────────────┐
                    │         Docker 容器（单镜像）      │
 浏览器 ──────────► │                                  │
                    │  Go 服务（单二进制）              │
                    │  ├── 静态文件服务（Folo Web 构建） │
                    │  ├── /better-auth/*  认证          │
                    │  ├── /status/configs 配置          │
                    │  ├── /subscriptions  订阅 CRUD     │
                    │  ├── /feeds /entries 数据          │
                    │  ├── /reads /collections 状态      │
                    │  ├── /lists /categories 分组       │
                    │  ├── /settings 设置                │
                    │  └── /ai/*           转中继        │
                    │                                  │
                    │  抓取引擎（goroutine 池）          │
                    │  ├── 调度：per-feed interval       │
                    │  ├── 抓取：ETag / If-Modified-Since│
                    │  ├── 解析：RSS / Atom / JSON Feed  │
                    │  ├── 去重：GUID → URL hash         │
                    │  └── 全文：go-readability          │
                    │                                  │
                    │  SQLite（挂载 volume）             │
                    └──────────────────────────────────┘
                                   │
                                   ▼
                        api.folo.is（可选，AI 或 RSSHub）
                        自建 RSSHub（可选）
```

单容器、单端口、单 SQLite 文件。卷挂载 `/data` 即可备份。

---

## 5. 后端模块设计

### 5.1 目录结构

```
folo-cloud/
├── cmd/folo-cloud/main.go        # 入口
├── internal/
│   ├── config/                   # 环境变量、配置
│   ├── database/                 # gorm + 纯 Go SQLite
│   ├── models/                   # 表结构
│   ├── handlers/                 # HTTP 路由
│   │   ├── auth.go               # /better-auth/*
│   │   ├── status.go             # /status/configs
│   │   ├── subscription.go
│   │   ├── feed.go
│   │   ├── entry.go
│   │   ├── read.go
│   │   ├── list.go
│   │   ├── collection.go
│   │   ├── setting.go
│   │   └── ai.go                 # 转本地 AI 中继
│   ├── services/
│   │   ├── fetcher.go            # 移植自 Flore
│   │   ├── coordinator.go        # 移植自 Flore
│   │   ├── readability.go        # 移植自 Flore
│   │   ├── filter.go             # 移植自 Flore
│   │   ├── opml.go               # OPML 导入导出
│   │   └── rsshub.go             # rsshub:// 前缀展开
│   └── middleware/               # session、CORS、日志
├── web/                          # Folo 的 out/web 构建产物
├── Dockerfile
├── docker-compose.yml
└── README.md
```

### 5.2 数据表

| 表 | 关键字段 | 说明 |
|---|---|---|
| `users` | `id`, `email`, `password_hash`, `name`, `handle`, `role`(admin/user), `disabled` | TTRSS 式；客户端看到的 `role` 恒为 `pro` |
| `sessions` | `token`, `user_id`, `expires_at` | 简单 cookie session，不用 better-auth |
| `setup_tokens` | `token`, `used_at`, `expires_at` | 首次启动建管理员用 |
| `feeds` | `id`, `url`, `title`, `site_url`, `image`, `etag`, `last_modified`, `error_at`, `error_message` | 订阅源；`etag`/`last_modified` 支撑条件请求 |
| `subscriptions` | `id`, `user_id`, `feed_id`, `view`, `category`, `title`, `is_private`, `hide_from_timeline`, `created_at` | 用户与源的关系；Folo 的 `view` 概念保留 |
| `entries` | `id`, `feed_id`, `guid`, `title`, `url`, `content`, `readability_content`, `description`, `author`, `published_at`, `media`, `categories` | `guid` 建唯一索引做去重 |
| `entry_reads` | `user_id`, `entry_id`, `read_at` | 已读状态独立存，便于多用户 |
| `collections` | `user_id`, `entry_id`, `created_at`, `view` | 收藏 |
| `lists` | `id`, `user_id`, `name`, `view`, `description` | 自定义列表 |
| `list_feeds` | `list_id`, `feed_id` | 列表与源 |
| `categories` | `id`, `user_id`, `name`, `view` | 分组 |
| `settings` | `user_id`, `tab`, `payload`（JSON） | 设置同步 |
| `ai_history` | `id`, `user_id`, `kind`, `entry_id`, `payload`, `created_at` | AI 摘要/翻译缓存 |

索引重点：`entries(feed_id, published_at desc)`、`entries(guid)`、`entry_reads(user_id, entry_id)`、`subscriptions(user_id, feed_id)`。

**共享模型**：`feeds` 和 `entries` 跨用户共享（按 url / guid 唯一），`subscriptions`、`entry_reads`、`collections`、`lists`、`categories`、`settings` 按 `user_id` 隔离。抓取只遍历 `feeds`，多用户订阅同一个源不会增加抓取压力。详见 7.4。

### 5.3 端点清单（按优先级）

**P0 —— 能登录、能渲染（13 个，约 2 天）**

```
GET  /better-auth/get-session
POST /better-auth/sign-out
GET  /status/configs
GET  /reads
GET  /reads/total-count
GET  /settings
GET  /subscriptions
GET  /lists
GET  /inboxes
GET  /actions
POST /entries
GET  /ai/chat/config
GET  /health
```

注意：**刻意不实现 `/sync/state` 和 `/sync/delta`**，让客户端自动降级到全量刷新。

**P1 —— 能加源、能读（12 个，约 4 天）**

```
POST   /subscriptions           # 加订阅（核心：URL → 抓取 → 入库）
PATCH  /subscriptions
DELETE /subscriptions
GET    /feeds                   # 按 url 或 id 查 feed（FeedForm 的预览就靠它）
GET    /feeds/reset
POST   /entries                 # 分页查询（已含在 P0，此处补全参数）
POST   /entries/stream          # 可选，SSE 增量
POST   /reads                   # 标记已读
GET    /collections
POST   /collections
DELETE /collections
GET    /lists/list
```

**P2 —— 日常可用（10 个，约 3 天）**

```
POST   /lists  PATCH /lists  DELETE /lists  POST /lists/feeds
POST   /categories ...
GET    /subscriptions/export    # OPML 导出
POST   /subscriptions/import    # OPML 导入
GET    /feeds/claim/list
GET    /profiles
PATCH  /profiles
```

**P3 —— AI 与增强（可选，约 3 天）**

```
POST /ai/chat                   # 转本地中继
GET  /ai/summary
GET  /ai/translation
POST /ai/translation/batch
POST /ai/tts                    # 可 501
POST /ai/summary-title
```

AI 部分**不需要重新实现**，直接把上一轮写的 `scripts/local-ai-relay.mjs` 的逻辑抽成 Go 版，或者用 Node 跑中继、Go 反代过去。

**明确不做**（返回 404 或空数据即可）：

```
/sync/*          # 让客户端降级
/admin/*         # 管理后台
/wallets/*       # 支付
/referrals/*     # 邀请
/messaging/*     # 推送
/mcp/*           # MCP 服务
/trending/*      # 热门
/discover/*      # 官方发现（可保留，做成本地推荐）
/probes/*        # 探针
```

---

## 6. 抓取引擎（移植 Flore）

Flore 这块做得完整，直接搬逻辑。

### 6.1 抓取流程

```
定时器（每 60 秒扫一次）
  → 选出「距上次成功抓取 > 自身 interval」的源
  → 投入 worker 池（默认 8 并发）
  → 每个任务：
     1. 构建请求：带 ETag / If-Modified-Since（上次响应的值）
     2. 发送：超时 15s、可配代理、UA 可配
     3. 304 Not Modified → 直接返回，不解析
     4. 200 → 解析 XML
     5. 逐条目去重：guid 优先，无 guid 用 url 的 hash
     6. 新条目入库，回写 etag / last_modified
     7. 失败 → 指数退避（1/2/4/8/16 分钟，上限 60）
```

### 6.2 解析（Flore 的手写结构体，可直接用）

Flore 用 `encoding/xml` 定义了三套：

```go
type rssFeed struct {
    XMLName xml.Name   `xml:"rss"`
    Channel rssChannel `xml:"channel"`
}
type rssItem struct {
    Title   string  `xml:"title"`
    Link    string  `xml:"link"`
    GUID    rssGUID `xml:"guid"`
    Content string  `xml:"encoded"`  // content:encoded
    PubDate string  `xml:"pubDate"`
}
type atomFeed struct {
    XMLName xml.Name    `xml:"feed"`
    Title   string      `xml:"title"`
    Entries []atomEntry `xml:"entry"`
}
type atomEntry struct {
    Title     string     `xml:"title"`
    Link      atomLink   `xml:"link"`
    Summary   string     `xml:"summary"`
    Content   string     `xml:"content"`
    Published string     `xml:"published"`
    ID        string     `xml:"id"`
}
```

需要补的：**JSON Feed**（`application/feed+json`），Flore 目前只处理 RSS/Atom。JSON Feed 的规范简单，多一个 `encoding/json` 分支即可。

### 6.3 全文提取

`go-readability`，Flore 已经做了这些必须的处理：

- URL 绝对化（`toAbsoluteURL`）
- `srcset` 重写（`rewriteSrcsetAbsolute`）
- 复用 HTTP client 与 cookie jar
- 可配 `Referer`（有些站点防盗链）

### 6.4 RSSHub 接入

Folo 客户端存的是 `rsshub://twitter/user/xxx` 这种前缀。后端要做的是：

```go
func expandRSSHub(rawURL, instance string) string {
    if strings.HasPrefix(rawURL, "rsshub://") {
        return instance + "/" + strings.TrimPrefix(rawURL, "rsshub://")
    }
    return rawURL
}
```

`instance` 从设置里读，默认可以是 `https://rsshub.app`，用户可填自建实例（`docker run -d -p 1200:1200 diygod/rsshub`）。

**注意 Folo 官方服务端对 RSSHub 有白名单/缓存**（见 [issue #4301](https://github.com/RSSNext/Folo/issues/4301)：自建 RSSHub 后 Folo 内容不更新）。自建后端没这个限制，因为抓取是自己发起的。

---

## 7. 认证与用户模型（TTRSS 式）

### 7.1 模型

参考 Tiny Tiny RSS：

| 角色 | 权限 |
|---|---|
| `admin` | 全部；可在后台创建、停用、删除用户；可改全局设置（抓取间隔、RSSHub 实例、代理） |
| `user` | 只能操作自己的订阅、已读、收藏、分组；看不到别人的数据 |

**没有公开注册。** 只有两条建号路径：

1. 首次启动：若 `users` 表为空，服务端打印一次性初始化令牌到日志，访问 `/setup` 用它建管理员
2. 管理员登录后，在 `/admin/users` 创建普通用户（填邮箱 + 初始密码）

### 7.2 表结构补充

```sql
users
  id                TEXT PRIMARY KEY
  email             TEXT UNIQUE NOT NULL
  email_verified_at INTEGER                 -- NULL = 未验证（M1 建字段，M8 才开始写值）
  password_hash     TEXT                    -- NULL = 只能凭一次性令牌登录
  name              TEXT
  handle            TEXT
  role              TEXT NOT NULL DEFAULT 'user'   -- admin | user
  disabled          INTEGER NOT NULL DEFAULT 0
  created_at        INTEGER NOT NULL
  updated_at        INTEGER NOT NULL

auth_tokens
  token_hash  TEXT PRIMARY KEY              -- 存 sha256，不存明文
  user_id     TEXT NOT NULL
  purpose     TEXT NOT NULL                 -- setup | verify_email | reset_password
  payload     TEXT                          -- 待验证的新邮箱等
  expires_at  INTEGER NOT NULL
  used_at     INTEGER
  created_at  INTEGER NOT NULL
```

令牌**只存哈希**，明文只在生成时打印一次或发进邮件。`purpose` 让同一张表支撑三种流程，`payload` 存「待确认的新邮箱」这类中间状态，避免为每个流程建一张表。

`/better-auth/get-session` 对任何登录用户都返回 `role: "pro"`（这是给客户端的会员门禁看的），**管理员身份不进这个字段**——它由服务端自己判断，客户端不需要知道谁是谁的管理员。

### 7.2.1 首次初始化流程

服务端启动时检查 `users` 表，为空就自动建管理员，并把一次性令牌打到日志：

```
============================================================
首次启动：管理员账户已创建
  邮箱     : admin@example.com
  登录令牌 : ABCD-EFGH-IJKL-MNOP-QRST
  有效期   : 24 小时
  初始化   : http://<你的地址>:8080/setup
============================================================
```

完整流程：

```
1. 服务端启动 → users 为空
2. 建 admin@example.com（role=admin，password_hash=NULL）
3. 生成 32 字节随机令牌，sha256 存库，明文打日志
4. 访问 /setup → 粘贴令牌
5. 令牌校验通过 → 建 session → 跳 /setup/profile
6. 强制两步：
     ① 设置真实邮箱（改掉 admin@example.com）
     ② 设置密码
7. 令牌标记 used_at，session 转为正常登录态
```

关键点：

- **`password_hash` 允许为 NULL**。首次登录只能凭令牌，没有「默认密码」这种可被爆破的东西。
- **强制初始化不能跳过**。`/setup/profile` 之前所有业务路由都重定向回来，避免有人就用 `admin@example.com` 裸着跑。
- **令牌 24 小时过期、单次使用**。过期后管理员可以重新生成（`folo-cloud reset-token` 子命令，直接改库，不需要登录）。

### 7.2.2 账号生命周期

| 操作 | 是否需要 SMTP | 阶段 |
|---|---|---|
| 令牌登录（首次） | 否 | M1 |
| 改邮箱（不验证） | 否 | M1 |
| 设密码 / 改密码（需旧密码） | 否 | M1 |
| 管理员重置某个用户的密码（直接给临时密码） | 否 | M1 |
| 邮箱验证（发信 → 点链接） | **是** | M8 |
| 改邮箱（发信到新邮箱确认后才生效） | **是** | M8 |
| 忘记密码（邮件重置链接） | **是** | M8 |

设计原则：**M1 把「不需要邮件」的部分全部做完，SMTP 相关能力作为一个独立的开关式模块，后补。**

`users.email_verified_at` 字段从 M1 就建好（值恒为 NULL），M8 才开始写值。这样后续启用邮箱验证不需要迁移表结构。

### 7.2.3 邮箱验证与密码重置（M8）

配置了 SMTP 就自动启用，没配置就隐藏入口：

```yaml
environment:
  FOLO_SMTP_HOST: "smtp.example.com"
  FOLO_SMTP_PORT: "587"
  FOLO_SMTP_USER: "noreply@example.com"
  FOLO_SMTP_PASSWORD: "..."
  FOLO_SMTP_FROM: "Folo Cloud <noreply@example.com>"
  FOLO_SMTP_TLS: "starttls"      # starttls | ssl | none
```

三种邮件，三个模板：

| 用途 | 触发 | 链接 |
|---|---|---|
| 验证邮箱 | 改邮箱后 | `/auth/verify?token=...` |
| 重置密码 | 忘记密码 | `/auth/reset?token=...` |
| 新用户欢迎 | 管理员建号时 | 带初始令牌，让用户自己设密码 |

实现要点：

- 改邮箱时**旧邮箱不动**，新邮箱存进 `auth_tokens.payload`，点链接确认后才落库。避免改错了把账号锁死。
- 忘记密码返回统一响应「如果该邮箱存在，已发送邮件」，不泄露邮箱是否注册。
- 单用户 1 小时内最多 3 封，防刷。

### 7.3 数据隔离

所有业务表带 `user_id`，每个查询强制 `WHERE user_id = ?`。中间件从 session 取，不接受请求参数传入。

例外是 `feeds` 和 `entries`——它们**跨用户共享**，见 7.4。

### 7.4 共享抓取（TTRSS 的核心优化）

同一个 RSS 地址被 3 个用户订阅，只抓一次：

```
feeds            一条记录（按 url 唯一）
subscriptions    N 条（每个用户一条，指向同一个 feed_id）
entries          一条记录（属于 feed，不属于用户）
entry_reads      按 user_id 隔离
```

抓取调度只遍历 `feeds`，不遍历 `subscriptions`。10 个用户订阅同一个源，抓取压力不增加。

这也让新增用户变得很轻——订阅一个已有 feed 只是插一行 `subscriptions`，历史文章立即可见（`entries` 已经在库里）。

### 7.5 管理后台

一个独立的轻量页面，不需要 Folo 的渲染层：

```
/admin            用户列表（创建、停用、重置密码、删除）
/admin/settings   全局设置（抓取间隔、超时、代理、RSSHub 实例）
/admin/feeds      所有 feed 的抓取状态（最后成功、失败次数、退避状态）
/admin/logs       抓取日志
```

用 `html/template` 直接渲染，不引前端框架，约 400 行。

---

## 8. 外观层设计（自建主题包）

上一轮只改 token 没效果，原因已量化：481 处圆角（13 种值混用）、75 处 `backdrop-blur`、18 处自定义阴影。只改 CSS 变量动不了这些。

### 8.1 目标：外观与 Folo 源码物理隔离

「以后想更换或升级尽量方便」这一条，落实到架构上就是三条硬约束：

1. **主题包是一个独立目录**，可整体替换，不散落在 Folo 的组件里
2. **后端 API 契约与外观无关**。换前端不用碰 Go 代码
3. **Folo 源码的修改点收敛到可枚举的个位数**，每次上游升级只需要复核这几处

### 8.2 目录结构

```
folo-cloud/
├── web/                          # 构建产物（Folo 的 out/web）
└── theme/                        # 主题包，可整体替换
    ├── tokens.css                # 设计令牌（唯一改颜色的地方）
    ├── primitives/               # 自建基础组件
    │   ├── card.tsx              # 卡片容器
    │   ├── pill.tsx              # 导航选中态
    │   ├── badge.tsx             # 徽章
    │   ├── stat.tsx              # 数字块
    │   └── button.tsx
    ├── overrides.css             # 对 Folo class 的覆盖（收口圆角/去玻璃/阴影）
    ├── layout.css                # 三栏网格与卡片模型
    └── inject.ts                 # 结构钩子：4 处 patch 的注入点
```

`inject.ts` 是唯一需要碰 Folo 构建的方式：在 `index.html` 里追加一行 `<script src="/theme/inject.js">`，由它在运行时给几个关键节点打标记（比如给三栏容器加 `data-folocloud-shell`），CSS 再按标记布局。**这样连 4 处源码 patch 都能省掉。**

### 8.3 覆盖层内容（`overrides.css`）

| 目标 | 做法 |
|---|---|
| 圆角收口 | `[class*="rounded-lg"]{border-radius:10px!important}`、`[class*="rounded-md"]{border-radius:8px!important}`、`[class*="rounded-xl"]{border-radius:14px!important}`、其余归 `6px` |
| 去玻璃 | `[class*="backdrop-blur"]{backdrop-filter:none!important}`、`[class*="bg-material"]{background:var(--cc-surface)!important}` |
| 阴影归一 | 覆盖 18 处自定义阴影为 6%/10% 两档 |
| 间距放大 | 卡片内 `padding:20px`，块间距 `16px` |
| 侧栏 pill | `[data-folocloud-nav] [aria-current="page"]{background:var(--cc-accent)!important;color:#fff!important}` |
| 排版层级 | 页面标题 `26px/600`、卡片标题 `14px/500`、数字 `32px/600` |

### 8.4 令牌命名独立

主题包用**自己的前缀**，不依赖 Folo 的 `--color-*`：

```css
:root {
  --cc-surface: #fff;
  --cc-canvas: #f7f7f7;
  --cc-accent: #3b82f6;
  --cc-text: #0a0a0a;
  --cc-text-2: #737373;
  --cc-border: #ebebeb;
  --cc-radius-card: 16px;
  --cc-radius-control: 10px;
  --cc-shadow-card: 0 1px 2px rgb(0 0 0 / .06), 0 1px 3px rgb(0 0 0 / .1);
}
```

好处：**换风格只改这一个文件**。以后想换成别的设计系统，替换 `tokens.css` + `overrides.css` 即可，Folo 源码不动。

### 8.5 渐进式替换（关键）

不必一次性决定「用 Folo 的 UI 还是全自己写」。按这个顺序推进，每一步都可停：

| 阶段 | 前端形态 | 天数 | 可停 |
|---|---|---|---|
| T1 | Folo 渲染层 + 覆盖层 | 3 | 能看，观感已明显改善 |
| T2 | + `layout.css` 三栏卡片模型 | 2 | 结构到位 |
| T3 | + 用 `primitives` 替换高频组件（卡片、按钮、徽章、导航） | 3 | 细节到位 |
| T4 | 只把「时间线 + 阅读器」两个页面用自建组件重写 | 8 | 核心页面完全自主 |
| T5 | 其余页面逐步重写，最终可移除 Folo 渲染层 | 20+ | 全自主 |

**T1～T3 合计 8 天**，就能得到一个「结构 + 视觉都是自己掌控」的外观，同时保留 Folo 的全部交互能力。T4 之后是否继续，取决于你对 Folo 交互层的满意程度。

### 8.6 为什么不清空重写

Folo 渲染层里有大量非视觉能力，重写成本很高：

| 能力 | 自己写的代价 |
|---|---|
| 虚拟滚动（长列表） | 2～3 天 |
| 命令面板 + 快捷键体系 | 3 天 |
| 拖拽排序（列表/分组） | 2 天 |
| 富文本编辑器（AI 输入框） | 5 天以上 |
| 500+ 组件的交互细节 | 无法估算 |

这些与「外观像不像 BoardUI」无关。把它们留着，只换视觉层，是投入产出比最高的做法。

---

## 9. Docker 部署

### 9.1 镜像

```dockerfile
# 构建阶段
FROM node:24-alpine AS web
WORKDIR /src
COPY folo/repo /src
RUN corepack enable && pnpm install --filter Folo... --ignore-scripts
WORKDIR /src/apps/desktop
RUN WEB_BUILD=1 VITE_API_URL=/ pnpm exec vite build

FROM golang:1.26-alpine AS server
WORKDIR /src
COPY folo-cloud /src
RUN CGO_ENABLED=0 go build -o /folo-cloud ./cmd/folo-cloud

# 运行阶段
FROM gcr.io/distroless/static
COPY --from=server /folo-cloud /folo-cloud
COPY --from=web /src/apps/desktop/out/web /web
COPY folo-cloud/web/boardui.css /web/boardui.css
VOLUME /data
EXPOSE 8080
ENTRYPOINT ["/folo-cloud"]
```

镜像估计 40～50 MB（Go 二进制 ~15 MB + 静态 27 MB）。

### 9.2 compose

```yaml
services:
  folo:
    image: folo-cloud:latest
    ports: ["8080:8080"]
    volumes: ["./data:/data"]
    environment:
      FOLO_PASSWORD: "改成你的密码"
      FOLO_RSSHUB: "https://rsshub.app"     # 或自建实例
      FOLO_AI_BASE_URL: "https://api.openai.com/v1"
      FOLO_AI_KEY: "sk-..."
      FOLO_AI_MODEL: "gpt-4o-mini"
      FOLO_FETCH_INTERVAL: "30"             # 分钟
    restart: unless-stopped
```

### 9.3 反向代理

Caddy 一行即可拿到 HTTPS：

```
folo.example.com {
    reverse_proxy folo:8080
}
```

---

## 10. 里程碑

按 TTRSS 式多用户、AI 延后、SQLite、自建主题包重排。

| 阶段 | 内容 | 天数 | 交付状态 |
|---|---|---|---|
| M1 | Go 骨架 + 静态服务 + 管理员初始化 + 令牌登录 + 改邮箱改密码 + 用户管理 + P0 端点 | 5 | 能登录，能看到空界面 |
| M2 | 共享抓取引擎（feeds/entries 跨用户）+ 订阅 CRUD + 时间线 | 5 | **能读 RSS** |
| M3 | 已读/收藏/分组 + OPML 导入导出 + 抓取状态页 | 3 | 日常可用 |
| M4 | 全文提取（readability）+ 抓取失败退避可视化 | 2 | 功能完整 |
| M5 | 主题包 T1～T3（tokens + 覆盖层 + 三栏卡片 + primitives） | 8 | 外观自主 |
| M6 | Docker 打包 + docker-compose + 部署文档 | 2 | 可上线 |
| M7 | AI（摘要/翻译/对话，复用已有中继逻辑） | 3 | 可选增强 |
| M8 | SMTP：邮箱验证 + 邮件重置密码 + 欢迎信 | 2 | 可选增强 |
| **主线合计（M1～M6）** | | **25** | 可上线 |
| **含增强（M1～M8）** | | **30** | 完整 |

与前一版的差异：

| 变化 | 天数影响 |
|---|---|
| 单用户 → TTRSS 多用户 + 管理后台 | +2 |
| AI 移出主线（M4 从 3 天降到 2 天） | −1 |
| 外观从「覆盖层 + 4 处 patch」改为「自建主题包 T1～T3」 | +4 |
| 令牌登录 + 强制改邮箱改密码（M1） | +1 |
| 净变化 | **+6**（20 → 26，其中 M1～M6 为 25 天） |

可裁剪：

- 只做 M1 + M2：**10 天就能读 RSS**（含完整认证，但缺已读和分组）
- M1～M4 做完：15 天，功能完整但外观还是 Folo 原样
- 外观 T4（时间线 + 阅读器自己写）：再 +8 天
- M7（AI）+3 天、M8（邮件）+2 天，都在主线之后

排期策略：**M8 依赖外部 SMTP，可能因你手上没有可用的邮件服务而卡住**，所以它排在最末且完全可选。M1 的认证已经能独立跑通（令牌登录 + 密码），不依赖任何邮件。


---

## 11. 风险与取舍

| 风险 | 说明 | 处置 |
|---|---|---|
| **渲染层隐式依赖** | SDK 类型没写、但客户端实际会调的端点（比如某个组件挂了额外请求），漏实现会白屏或报错 | M1 阶段用 CDP 抓一遍真实网络请求，补全清单；参考我之前的 `verify-unlock.mjs` 做法 |
| **`web` 路由刷新 404** | SPA 用 hash 路由，问题不大；但分享页用 path 路由 | 静态服务加 fallback 到 `index.html` |
| **OPML 兼容** | 各家 RSS 阅读器的 OPML 格式有差异 | 用 Flore 的 `export.go` 做参考，导入做宽松解析 |
| **抓取被封** | 部分站点要 UA / Referer / Cookie | 请求头可配；Flore 的 `filter.go` 已有部分处理 |
| **SQLite 并发** | 多用户写入 | WAL 模式 + 单写连接；个人使用足够，团队过 20 人再考虑 Postgres |
| **Folo 上游更新** | fork 了渲染层，升级要合并 | 覆盖层优先，源码 patch 控制在 4 处；每次升级重跑 M1 的 CDP 检查 |
| **私有订阅 / 第三方集成** | 原来服务端校验 | 自建后端无校验，直接可用 |

---

## 12. 未采纳的方案及原因

| 方案 | 为什么不选 |
|---|---|
| 纯前端 + 官方 API 反代 | 依赖官方账号与额度，「免费」目标一点没达成 |
| Miniflux + 适配层 | Folo 的 lists/categories/views/collections 四层概念 Miniflux 没有，映射成本高于自写 |
| 换掉 Folo 的 UI，用 Flore 的前端 | 用户明确要从 Folo 继续，且 Folo 的 UI 更完整 |
| 保留 Electron + 本地抓取 | 无法云端部署，与本轮需求冲突 |
| Tauri 换壳 | 与「网页访问」目标冲突，外壳不再需要 |

---

## 13. 已确认的决策

| 决策点 | 结论 | 落点 |
|---|---|---|
| 用户模型 | TTRSS 式：管理员 + 普通用户，无公开注册 | 第 7 节，M1 |
| AI | 最后做，不进主线 | M7，约 3 天 |
| 外观 | 自建主题包，与 Folo 源码物理隔离，渐进式替换 | 第 8 节，M5 |
| 数据库 | SQLite（WAL 模式） | 第 5 节 |

### 13.1 已确认的认证流程

| 环节 | 设计 | 阶段 |
|---|---|---|
| 首次启动 | 自动建 `admin@example.com`，令牌打日志，访问 `/setup` | M1 |
| 首次登录 | 只能凭一次性令牌，没有默认密码 | M1 |
| 强制初始化 | 改真实邮箱 + 设密码，不能跳过 | M1 |
| 日常登录 | 邮箱 + 密码 | M1 |
| 改邮箱（不验证） | 直接改 | M1 |
| 找回令牌 | `folo-cloud reset-token` 子命令 | M1 |
| 邮箱验证 | 发信 → 点链接 | M8 |
| 改邮箱（需新邮箱确认） | 旧邮箱不动，确认后才落库 | M8 |
| 忘记密码 | 邮件重置链接 | M8 |

### 13.2 仍需你确认的一点

**抓取间隔**：默认多少分钟？我倾向「全局默认 30 分钟，单源可覆盖」。TTRSS 是自适应（快的源抓得勤），但那要维护一份源更新频率统计，多约 1 天工作量。