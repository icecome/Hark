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
# 仓库根就是完整部署单元，前端产物已在其中
docker compose up -d --build
docker compose logs riven | grep token
```

浏览器打开 `http://<服务器>:8080/setup`，粘贴令牌，改邮箱、设密码。

首次启动自动创建管理员账号 `admin@example.com`，**没有默认密码**：唯一入口是日志里的一次性令牌，默认 24 小时有效、只能用一次。

完整的部署、反向代理、升级与回滚流程见 [docs/operations/deploy-docker.md](docs/operations/deploy-docker.md)。

## 账号模型

管理员加普通用户，没有公开注册。

| 操作 | 位置 |
| --- | --- |
| 创建普通用户 | `/admin/users` 创建，得到一次性令牌 |
| 停用或启用 | `/admin/users` 行尾按钮 |
| 重发令牌 | `/admin/users` 的 Issue token |
| 改自己的邮箱密码 | `/setup/profile` |
| 看抓取状态 | `/admin/feeds`，30 秒自动刷新 |

新账号没有密码，只有令牌。登录后强制设置邮箱与密码，与首次启动的管理员同一路径。

抓取是共享的：`feeds` 与 `entries` 跨用户共享，`subscriptions`、已读、收藏按用户隔离。10 个人订阅同一个源，抓取压力不变。

## 前端

镜像里有两个前端，由环境变量决定用哪一个：

| 目录 | 说明 |
| --- | --- |
| `webapp/` | 本项目自建前端，使用 `/api/v1` 契约；镜像构建时自动编译到 `/app` |
| `web/` | 第三方渲染层构建产物，配合 `theme/` 主题包；作为回退保留 |

`RIVEN_APP_DIR` 指向的目录里有 `index.html` 时优先服务自建前端，否则回退到 `web/`。切回兼容界面只需把 `RIVEN_APP_DIR` 置空，不需要重新构建镜像。

### 本地构建自建前端

```sh
cd webapp
npm install
npm run build   # 先 tsc 类型检查，再 vite build，产物在 webapp/dist
```

`npm run dev` 会把接口请求代理到 `127.0.0.1:8080`，也就是服务端默认端口。改了 `RIVEN_ADDR` 就同步改 `webapp/vite.config.ts` 的 proxy。

### 刷新兼容前端

`web/` 已是构建产物，日常部署不需要动它。只有同步渲染层版本时才需要重建：

```sh
node scripts/update-web.mjs --build
```

该脚本需要仓库根存在 `repo/` 检出（一份独立的外部前端仓库，不入本项目版本控制）。不存在时脚本会退出并提示 `web/` 已就绪、无需运行。

构建产物里的品牌元数据由 `scripts/brand.mjs` 改写：标题、描述、Open Graph、结构化数据里的第三方产品信息全部替换，`robots` 改为 `noindex`，第三方应用商店推广与外部 canonical 链接删除。该脚本由 `update-web.mjs` 在复制后自动调用。

`scripts/sw-passthrough.mjs` 让渲染层的 Service Worker 放行 API 请求，避免缓存的会话响应活过它的 cookie。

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
| RSSHub 路由 | `rsshub://` 前缀按 `RIVEN_RSSHUB` 展开为完整地址 |
| 全文提取 | `go-readability`，提取后回写数据库，二次打开不重复下载 |

## 主题

`theme/` 是独立目录，可整体替换，只作用于兼容前端：

| 文件 | 职责 |
| --- | --- |
| `contracts.js` | DOM 契约与自检 `Riven.check()` |
| `layout.js`、`nav.js`、`session.js`、`content.js` | 按契约给结构节点打标记、做页面级处理 |
| `theme.js` | 统一调度，一个 `MutationObserver` 驱动全部模块 |
| `tokens.css` | 设计令牌，改配色只改这个文件 |
| `layout.css` | 结构与布局 |
| `components.css` | 组件外观 |

服务端返回 `index.html` 时把这些文件追加进去，**不改渲染层源码**。升级前端不会丢主题，删掉这些文件就回到渲染层原样。结构见 [docs/architecture/theme.md](docs/architecture/theme.md)。

## 命名约定

| 位置 | 规则 |
| --- | --- |
| 模块路径 | `github.com/riven/riven` |
| 环境变量 | `RIVEN_*` |
| 数据库文件 | `data/riven.db` |
| 会话 cookie | `riven_session` |
| 主题变量前缀 | `--rv-*` |
| DOM 结构标记 | `data-rv-*` |
| 二进制 | `riven` |

兼容接口沿用既有渲染层的字段写法（`view`、`feeds` 等），这部分是契约而非本项目命名，不能改。完整规则见 [docs/reference/naming.md](docs/reference/naming.md)。

## 开发与验证

```sh
go build -o dist/riven.exe ./cmd/riven
go vet ./...
go test ./...                    # 3 个包共 23 个测试函数

node scripts/verify.mjs          # 端到端验收，82 项检查，自带假源
```

`verify.mjs` 起真实进程与本地假源，用 HTTP 驱动整个产品，不访问外网。

跑本地实例：

```sh
RIVEN_ADDR=":8099" RIVEN_DATA_DIR="./.testdata/a" \
RIVEN_APP_DIR="./webapp/dist" RIVEN_WEB_DIR="./web" RIVEN_THEME_DIR="./theme" \
./dist/riven.exe
```

维护子命令：

```sh
./dist/riven.exe stats                      # 行数与数据健康告警
./dist/riven.exe backfill-text --dry-run    # 摘要里的 HTML 标签
./dist/riven.exe backfill-ids --dry-run     # 打开文章报 not found 时的 ID 修复
```

参数见 [docs/reference/cli.md](docs/reference/cli.md)。

## 备份

一个目录：`RIVEN_DATA_DIR`。整体拷贝即可（WAL 文件一起带上），只拷 `riven.db` 会丢掉最近写入。流程见 [docs/operations/backup-restore.md](docs/operations/backup-restore.md)。

## 配置

15 个环境变量，完整清单与取值约束见 [docs/operations/configuration.md](docs/operations/configuration.md)。

## 下一步

| 方向 | 状态 |
| --- | --- |
| 主题层 primitives 组件替换 | 未开始 |
| AI 摘要与翻译中继 | 未开始 |
| SMTP 邮箱验证与邮件重置密码 | 未开始 |

范围与取舍见 [docs/requirements/product-scope.md](docs/requirements/product-scope.md)。
