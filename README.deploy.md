# 部署与运维说明

本文是面向部署者的操作速查：安装、账号、配置、验证、维护。完整文档入口在 [docs/README.md](docs/README.md)，仓库概况见 [README.md](README.md)。

## 定位

单 Go 二进制加 SQLite 的自托管 RSS 阅读器后端，Docker 部署，网页访问。

浏览器只提交订阅地址，抓取、解析、去重、入库全部在服务端完成。因此订阅数量只受服务端配置与本机资源约束，不受任何外部账号额度的限制。

服务端职责链：

```
提交地址 → 抓取 → 解析 RSS/Atom/JSON Feed → 按 GUID 去重 → 本地 SQLite → 时间线
```

## 快速部署

```sh
# 镜像来自 GitHub Container Registry，无需 Docker Hub
docker compose pull
docker compose up -d
docker compose logs hark | grep token
```

需要本地构建时把前两行换成 `docker compose up -d --build`。

浏览器打开 `http://<服务器>:8080/setup`，粘贴令牌，填写邮箱、设定密码。

首次启动自动创建管理员账号 `admin@example.com`，**没有默认密码**：进入实例的唯一凭据是日志里的一次性令牌，默认 24 小时有效、只能用一次。令牌在 `/setup` 这一步被消费，之后登录页只有账号密码一种方式。

完整的部署、反向代理、升级与回滚流程见 [docs/operations/deploy-docker.md](docs/operations/deploy-docker.md)。

## 账号模型

管理员加普通用户，没有公开注册。

| 操作 | 位置 |
| --- | --- |
| 创建普通用户 | `/admin/users` 创建，得到一次性令牌 |
| 停用或启用 | `/admin/users` 行尾按钮 |
| 重发令牌 | `/admin/users` 的 Issue token |
| 改自己的密码 | 设置 → 账号 |
| 看抓取状态 | `/admin/feeds`，30 秒自动刷新 |

新账号可以带初始密码，也可以只发令牌。只发令牌时，持有人必须先到 `/setup` 用令牌设定邮箱与密码，令牌在这一步失效；此后与首次启动的管理员同一路径，只用账号密码登录。

抓取是共享的：`feeds` 与 `entries` 跨用户共享，`subscriptions`、已读、收藏按用户隔离。10 个人订阅同一个源，抓取压力不变。

## 前端

镜像里有两个前端，由环境变量决定用哪一个：

| 目录 | 说明 |
| --- | --- |
| `webapp/` | 本项目自建前端，使用 `/api/v1` 契约；镜像构建时自动编译到 `/app` |
| `web/` | 第三方渲染层构建产物，配合 `theme/` 主题包；作为回退保留 |

`HARK_APP_DIR` 指向的目录里有 `index.html` 时优先服务自建前端，否则回退到 `web/`。切回兼容界面只需把 `HARK_APP_DIR` 置空，不需要重新构建镜像。

### 本地构建自建前端

```sh
cd webapp
npm install
npm run build   # 先 tsc 类型检查，再 vite build，产物在 webapp/dist
```

`npm run dev` 会把接口请求代理到 `127.0.0.1:8080`，也就是服务端默认端口。改了 `HARK_ADDR` 就同步改 `webapp/vite.config.ts` 的 proxy。

### 兼容前端（可选）

本项目只自带一个前端：`webapp/` 编译出的产物。旧渲染层是可选的回退路径，仓库不提供检出或刷新它的脚本，也不把它的产物纳入版本控制。需要时自行准备产物目录，并把 `HARK_WEB_DIR` 指过去；`HARK_APP_DIR` 有 `index.html` 时优先用它。

## 接口

两套接口共用同一批数据表：

| 接口面 | 前缀 | 契约来源 |
| --- | --- | --- |
| 自建前端接口 | `/api/v1/*` | 本项目定义，字段拼写完整，时间用 RFC 3339 |
| 兼容接口 | `/subscriptions`、`/entries`、`/reads` 等根级路径 | 既有渲染层契约，不能改名 |

**故意返回 404**：`/sync/state`、`/sync/delta`。渲染层探测到 404 会把同步引擎标记为不可用并退回全量刷新，这是省掉增量同步复杂度的关键。

字段与端点清单见 [docs/api/v1.md](docs/api/v1.md) 与 [docs/api/compat.md](docs/api/compat.md)。

## 抓取引擎

零 RSS 第三方依赖，解析写在 `encoding/xml` 与 `encoding/json` 上：

| 能力 | 说明 |
| --- | --- |
| 格式 | RSS 2.0、RSS 1.0（RDF）、Atom、JSON Feed，按内容嗅探 |
| 条件请求 | `ETag` 与 `If-Modified-Since`，未变更的源回 304 不解析 |
| 去重 | `(feed_id, guid)` 唯一索引，冲突忽略 |
| 退避 | 失败后 5、15、30、60、120、240、480 分钟，到顶后不再增长 |
| 调度 | 每分钟扫描一次到期源，默认 8 个并发 worker |
| RSSHub 路由 | `rsshub://` 前缀按 `HARK_RSSHUB` 展开为完整地址 |
| 全文提取 | `go-readability`，提取后回写数据库，二次打开不重复下载 |

## 主题

`theme/` 是独立目录，可整体替换，只作用于兼容前端：

| 文件 | 职责 |
| --- | --- |
| `contracts.js` | DOM 契约与自检 `Hark.check()` |
| `layout.js`、`nav.js`、`session.js`、`content.js` | 按契约给结构节点打标记、做页面级处理 |
| `theme.js` | 统一调度，一个 `MutationObserver` 驱动全部模块 |
| `tokens.css` | 设计令牌，改配色只改这个文件 |
| `layout.css` | 结构与布局 |
| `components.css` | 组件外观 |

服务端返回 `index.html` 时把这些文件追加进去，**不改渲染层源码**。升级前端不会丢主题，删掉这些文件就回到渲染层原样。结构见 [docs/architecture/theme.md](docs/architecture/theme.md)。

## 命名约定

| 位置 | 规则 |
| --- | --- |
| 模块路径 | `github.com/hark/hark` |
| 环境变量 | `HARK_*` |
| 数据库文件 | `data/hark.db` |
| 会话 cookie | `hark_session` |
| 主题变量前缀 | `--hk-*` |
| DOM 结构标记 | `data-hk-*` |
| 二进制 | `hark` |

兼容接口沿用既有渲染层的字段写法（`view`、`feeds` 等），这部分是契约而非本项目命名，不能改。完整规则见 [docs/reference/naming.md](docs/reference/naming.md)。

## 开发与验证

```sh
go build -o dist/hark.exe ./cmd/hark
go vet ./...
go test ./...                    # 5 个包共 66 个测试函数

node scripts/verify.mjs          # 端到端验收，105 项检查，自带假源
```

`verify.mjs` 起真实进程与本地假源，用 HTTP 驱动整个产品，不访问外网。

跑本地实例：

```sh
HARK_ADDR=":8099" HARK_DATA_DIR="./.testdata/a" \
HARK_APP_DIR="./webapp/dist" HARK_WEB_DIR="./web" HARK_THEME_DIR="./theme" \
./dist/hark.exe
```

维护子命令：

```sh
./dist/hark.exe stats                      # 行数与数据健康告警
./dist/hark.exe backfill-text --dry-run    # 摘要里的 HTML 标签
./dist/hark.exe backfill-ids --dry-run     # 打开文章报 not found 时的 ID 修复
```

参数见 [docs/reference/cli.md](docs/reference/cli.md)。

## 备份

一个目录：`HARK_DATA_DIR`。整体拷贝即可（WAL 文件一起带上），只拷 `hark.db` 会丢掉最近写入。流程见 [docs/operations/backup-restore.md](docs/operations/backup-restore.md)。

## 配置

15 个环境变量，完整清单与取值约束见 [docs/operations/configuration.md](docs/operations/configuration.md)。

## 下一步

| 方向 | 状态 |
| --- | --- |
| 主题层 primitives 组件替换 | 未开始 |
| AI 摘要与翻译中继 | 未开始 |
| SMTP 邮箱验证与邮件重置密码 | 未开始 |

范围与取舍见 [docs/requirements/product-scope.md](docs/requirements/product-scope.md)。
