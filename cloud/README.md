# riven — 自托管的 RSS 阅读器后端

给 Folo 的 Web 界面接一个自带抓取能力的后端，Docker 部署，网页访问，无付费门禁。

> 设计见 `../docs/PLAN-cloud-client.md`。
> 当前进度：**M1～M4 完成**，69 项验收全绿。

## 它解决什么

Folo 官方客户端自己不讲 RSS：贴一个订阅链接，客户端只把 URL 发给官方 API，抓取、解析、去重、入库全在服务端。官方服务端闭源，并且按账号收额度。

这个服务把那四行职责搬到自己这边：

```
贴 URL → 本服务抓取 → 解析 RSS/Atom/JSON Feed → 按 GUID 去重 → 本地 SQLite → 时间线
```

结果是订阅数量不再有上限，也不需要官方账号。

## 部署

**这个目录就是完整的部署单元**，`web/` 里已经放好了前端构建产物。

```bash
# 整个目录传到服务器
scp -r riven/ user@server:~/

# 服务器上
cd ~/riven
docker compose up -d --build
docker compose logs riven | grep token
```

打开 `http://<服务器>:8080/setup`，粘贴令牌，改邮箱、设密码。

首次启动自动创建 `admin@example.com`，**没有默认密码** —— 唯一入口是日志里那个一次性令牌，24 小时有效、只能用一次。

### 不用 Docker

```bash
CGO_ENABLED=0 go build -o riven ./cmd/riven
RIVEN_DATA_DIR=./data RIVEN_WEB_DIR=./web RIVEN_THEME_DIR=./theme ./riven
```

CGO 关掉是安全的：SQLite 驱动是纯 Go 的。

### 前端

镜像里有两个前端，按目录选择：

| 目录 | 说明 |
|---|---|
| `webapp/` | 本项目自建的前端，`/api/v1` 契约，独立设计系统。镜像构建时自动编译，产物放在 `/app` |
| `web/` | Folo 渲染层加 `theme/` 主题包，作为回退保留 |

`RIVEN_APP_DIR` 指向的目录里有 `index.html` 时优先服务自建前端，否则回退到 `web/`。所以切回旧界面只需要把 `RIVEN_APP_DIR` 置空。

本地构建自建前端：

```bash
cd webapp
npm install
npm run build   # 先 tsc --noEmit，再 vite build，产物在 webapp/dist
```

开发时 `npm run dev` 会把接口请求代理到 `127.0.0.1:8080`，也就是服务端默认端口；改了 `RIVEN_ADDR` 就同步改 `webapp/vite.config.ts` 的 proxy。

`web/` 已提交，日常部署不需要动它。要重新构建（需要完整的 Folo 仓库）：

```bash
node scripts/update-web.mjs --build
```

## 配置

全部通过环境变量：

| 变量 | 默认 | 说明 |
|---|---|---|
| `RIVEN_ADDR` | `:8080` | 监听地址 |
| `RIVEN_DATA_DIR` | `/data` | SQLite 所在目录，挂载卷即可备份 |
| `RIVEN_APP_DIR` | `/app` | 自建前端产物，留空则回退到 `RIVEN_WEB_DIR` |
| `RIVEN_WEB_DIR` | `/web` | Folo 渲染层产物 |
| `RIVEN_THEME_DIR` | `/theme` | 主题包 |
| `RIVEN_FETCH_INTERVAL_MINUTES` | `120` | 默认抓取间隔 |
| `RIVEN_FETCH_TIMEOUT_SECONDS` | `15` | 单次抓取超时 |
| `RIVEN_FETCH_CONCURRENCY` | `8` | 抓取并发 |
| `RIVEN_SESSION_DAYS` | `30` | 登录有效期 |
| `RIVEN_SETUP_TOKEN_HOURS` | `24` | 首次令牌有效期 |
| `RIVEN_SECURE_COOKIES` | `false` | 走 HTTPS 后设为 `true` |
| `RIVEN_TRUSTED_PROXIES` | 空 | 反向代理地址，逗号分隔 |
| `RIVEN_RSSHUB` | `https://rsshub.app` | `rsshub://` 订阅展开用的实例 |
| `RIVEN_DEBUG` | `false` | 打印 SQL |

## 账号模型

管理员 + 普通用户，**没有公开注册**：

| 操作 | 位置 |
|---|---|
| 创建普通用户 | `/admin/users` → Create account，得到一次性令牌 |
| 停用 / 启用 | `/admin/users` 行尾按钮 |
| 重发令牌 | `/admin/users` → Issue token |
| 改自己邮箱密码 | `/setup/profile` |
| 看抓取状态 | `/admin/feeds`（30 秒自动刷新） |

新账号没有密码，只有令牌。登录后强制设置邮箱和密码，和首次启动的管理员同一路径。

**共享抓取**：`feeds` 和 `entries` 跨用户共享，`subscriptions`、已读、收藏按 `user_id` 隔离。10 个人订阅同一个源，抓取压力不变。

## 已实现的端点

```
认证      GET /better-auth/get-session    POST /better-auth/sign-out
          POST /api/login                 POST /api/login/token
          POST /api/setup/profile         PATCH /account

配置      GET /status/configs             GET /health

订阅      GET /subscriptions              POST /subscriptions
          PATCH /subscriptions            DELETE /subscriptions/:feedId
          GET /feeds                      POST /feeds/refresh
          GET /subscriptions/export       POST /subscriptions/import   (OPML)

阅读      POST /entries                   POST /entries/get
          POST /entries/content           GET /reads
          GET /reads/total-count          POST /reads
          GET /collections                POST /collections

组织      GET /lists                       POST /lists
          PATCH /lists                    DELETE /lists/:id
          GET /categories                 PATCH /categories
          DELETE /categories/:name

其它      GET /settings                   GET /inboxes    GET /actions
          GET /ai/chat/config             GET /admin/users  GET /admin/feeds
          POST /api/admin/users           POST /api/admin/users/:id/disabled
          POST /api/admin/users/:id/reset-password
```

**故意返回 404**：`/sync/state`、`/sync/delta`。客户端探测到 404 会把同步引擎标记为不可用，退回全量刷新。这是省掉增量同步复杂度的关键。

## 抓取引擎

移植自 Flore 的实现，写在 Go 标准库里，零 RSS 第三方依赖：

| 能力 | 说明 |
|---|---|
| 格式 | RSS 2.0 / RSS 1.0 (RDF) / Atom / JSON Feed，按首字节嗅探 |
| 条件请求 | `ETag` + `If-Modified-Since`，未变更的源回 304，不解析 |
| 去重 | `(feed_id, guid)` 唯一索引 + `ON CONFLICT DO NOTHING` |
| 退避 | 失败后 5/15/30/60/120/240/480 分钟，封顶不再增长 |
| 调度 | 每分钟扫一次到期源，8 worker 并发 |
| RSSHub | `rsshub://x` 按配置的实例展开 |
| 全文提取 | `go-readability`，提取后回写数据库，二次打开不重复下载 |

## 主题

`theme/` 是独立目录，可整体替换：

```
tokens.css      设计令牌，改配色只改这个文件
overrides.css   覆盖 Folo 的 481 处圆角、75 处 blur、18 处自定义阴影
layout.css      三栏改画布 + 卡片
inject.js       运行时给结构节点打 data-fc-* 标记
```

服务端返回 `index.html` 时把这些文件追加进 `<head>`，**不改渲染层源码**。升级前端不会丢主题，删掉这些文件就回到底层渲染器的原样。

构建产物的品牌元数据由 `scripts/brand.mjs` 改写：标题、描述、Open Graph、结构化数据里的上游产品信息全部替换，`robots` 改成 `noindex`（私有实例不该被索引），App Store 推广和上游 canonical 链接直接删除。这个脚本已接入 `update-web.mjs`，重新构建前端后自动执行。

## 命名约定

| 位置 | 规则 |
|---|---|
| 模块路径 | `github.com/riven/riven` |
| 环境变量 | `RIVEN_*` |
| 数据库文件 | `data/riven.db` |
| 会话 cookie | `riven_session` |
| 主题变量前缀 | `--rv-*` |
| DOM 结构标记 | `data-rv-*` |
| 二进制 | `riven` |

代码里仍会出现「Folo」的地方都保留了：那是在说明**为什么要这样做**（接口契约由已有客户端决定、`rsshub://` 是上游定义的标记、`view` 字段的含义来自上游模型）。删掉这些注释会让后来的人不明白为什么接口长这样。

## 开发

```bash
go build -o dist/riven.exe ./cmd/riven
go vet ./...
go test ./...                    # 解析器 + 抓取器，15 组单元测试

node scripts/verify.mjs          # 69 项端到端验收（起真进程 + 本地假源）
```

`verify.mjs` 自带一个可变的测试 RSS 服务，所以不需要外网。

跑本地实例：

```bash
RIVEN_ADDR=":8099" RIVEN_DATA_DIR="./.testdata/a" \
RIVEN_WEB_DIR="./web" RIVEN_THEME_DIR="./theme" \
./dist/riven.exe
```

## 备份

一个文件：`./data/riven.db`。拷贝整个 `data/` 目录即可（WAL 文件一起带上）。

## 下一步

M5 主题细化（primitives 组件替换）、M7 AI 中继、M8 SMTP 邮箱验证。
