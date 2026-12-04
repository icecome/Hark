# 踪声 (hark)

自托管的 RSS 阅读器后端，单 Go 二进制加 SQLite，网页访问，自带抓取引擎。

中文名踪声，英文名与全部代码标识符使用 `hark`。

![standard-readme compliant](https://img.shields.io/badge/readme%20style-standard-brightgreen.svg?style=flat-square)

踪声把 RSS 订阅的抓取、解析、去重、入库全部放在自己的进程里完成。浏览器只提交订阅地址，服务端负责把内容取回来并整理成时间线。一个进程、一个数据库文件、一个容器，不需要外部账号，也不需要额外的抓取服务。

它同时提供两套界面与两套接口：

| 界面 | 位置 | 接口面 | 默认 |
| --- | --- | --- | --- |
| 自建前端 | `webapp/`，React 19 + Vite 6 | `/api/v1/*`，本项目定义的稳定契约 | 镜像默认启用 |
| 兼容前端 | 第三方渲染层产物，目录由 `HARK_WEB_DIR` 指定 | 根级路径，由该渲染层的既有契约决定 | 可选回退路径，仓库不自带 |

两套界面共用同一批数据表，切换只改一个环境变量，不需要重新构建镜像。

## 目录

- [背景](#背景)
- [安装](#安装)
- [用法](#用法)
- [API](#api)
- [如何贡献](#如何贡献)
- [使用许可](#使用许可)

## 背景

RSS 阅读器的核心工作量不在界面，而在服务端的四件事：按间隔抓取订阅源、解析多种feed格式、按条目标识去重、把结果组织成可翻页的时间线。这些工作与界面无关，却决定了阅读器能不能长期稳定运行。

踪声把这四件事拆成独立的模块：抓取调度器按退避策略轮询，解析器在标准库上实现，去重靠数据库唯一索引，时间线查询由订阅关系联表得到。界面层因此可以换，服务端不必跟着改——这也是它能同时支撑两套前端的原因。

设计上有三个刻意的减法，都写在代码注释里：

| 减法 | 做法 | 收益 |
| --- | --- | --- |
| 不做增量同步 | `/sync/*` 返回 404，客户端自行退回全量刷新 | 省掉变更日志、游标与冲突合并三层复杂度 |
| 不做公开注册 | 账号由管理员创建，初始凭据是一次性令牌 | 无需邮件服务，也没有注册攻击面 |
| 不自建桌面外壳 | 渲染层作为静态资源由同一进程提供 | 部署单位收缩为一个容器 |

代价同样明确：全量刷新在订阅量很大时会拉取较多数据；没有邮件意味着找回凭据要联系管理员；单进程单数据库意味着规模上限在 SQLite 的写入能力上。

## 安装

前置条件：

| 项目 | 要求 |
| --- | --- |
| Docker | 支持 BuildKit，能读取 `# syntax=docker/dockerfile:1` |
| Docker Compose | v2 |
| 网络 | 构建期能访问 Docker Hub、gcr.io 与 Go 模块代理 |
| 端口 | 默认 8080，可改 |

仓库根目录就是完整部署单元，前端产物已在其中。

```sh
docker compose up -d --build
docker compose logs hark | grep token
```

首次启动自动创建管理员账号 `admin@example.com`，**没有默认密码**。进入实例的唯一凭据是日志里的一次性令牌，默认 24 小时有效、只能用一次。

浏览器打开 `http://<服务器地址>:8080/setup`，粘贴令牌，填写邮箱与密码。这一步就是初始化，令牌在这一步被消费掉，之后该账号只能用新设的邮箱和密码登录。

**邮箱不能继续用 `admin@example.com`**：这个地址是所有扫描器都会试的占位值，初始化时必须换成你自己的地址，否则页面会提示「不能使用占位地址」。

登录页只有账号密码一种方式，不出现令牌输入框，也不出现指向初始化的链接。令牌是**初始化凭据**，不是登录凭据：它不能直接建立会话，只能换取一次「设定邮箱与密码」的机会。需要初始化的人根本到不了登录页——未初始化的实例会直接跳到 `/setup`。

### 本机一键启动

不想碰 Docker 时，用仓库自带的启动脚本。它会把编译、前端构建、起服务、等健康检查、打印入口一次做完，重复执行只做还没做的部分。

```powershell
pwsh -File scripts/start.ps1              # Windows
pwsh -File scripts/start.ps1 -Port 8100 -Rebuild   # 换端口并强制重建
```

```bash
./scripts/start.sh                       # Linux / macOS / Git Bash
./scripts/start.sh -p 8100 -r            # 换端口并强制重建
```

首次执行会自动 `npm install` 并构建前端；之后改代码只重建受影响的那一半。启动后终端直接打印地址和初始化令牌，首次部署按提示打开 `/setup` 完成初始化。

### 依赖

不用 Docker 时需要本机具备：

| 项目 | 版本 | 验证命令 |
| --- | --- | --- |
| Go | 1.26 或以上 | `go version` |
| Node.js | 22 或以上（仅改自建前端时） | `node -v` |

SQLite 驱动是纯 Go 实现，不需要 CGO，也不需要本地 C 编译器。

## 用法

### 部署与首次初始化

```sh
scp -r hark/ user@server:~/    # 仓库根即完整部署单元
cd ~/hark
docker compose up -d --build
docker compose logs hark | grep token
```

打开 `/setup` 完成初始化。初始化完成前，未登录访客会被直接引导到 `/setup`（`GET /api/setup/status` 的 `enrolRequired`），登录接口对没有密码的账号返回 403 并说明需要先初始化。

### 账号管理

没有公开注册，账号由管理员在 `/admin/users` 创建。管理员可以指定初始密码，也可以留空只发令牌：留空时，账号持有人在 `/setup` 用令牌设定自己的邮箱和密码，令牌随即失效。

| 操作 | 位置 |
| --- | --- |
| 创建普通用户 | `/admin/users` 创建，得到一次性令牌 |
| 停用或启用 | `/admin/users` 行尾按钮 |
| 重发令牌 | `/admin/users` 的 Issue token |
| 改自己的密码 | 设置 → 账号 |
| 查看抓取状态 | `/admin/feeds`，30 秒自动刷新 |

### 本地编译运行

```sh
go build -o dist/hark.exe ./cmd/hark

HARK_ADDR=":8099" HARK_DATA_DIR="./.testdata/a" \
HARK_APP_DIR="./webapp/dist" HARK_WEB_DIR="./web" HARK_THEME_DIR="./theme" \
./dist/hark.exe
```

自建前端产物需要先构建：

```sh
cd webapp
npm install
npm run build
```

### CLI

二进制带三个维护子命令与一个容器探针：

```sh
./hark -health                        # 自探活，退出码 0 表示健康，不触碰数据库
./hark stats                          # 各表行数与数据健康告警
./hark backfill-text --dry-run        # 摘要里残留 HTML 标签时的修复
./hark backfill-ids --dry-run         # 打开文章报 not found 时的 ID 修复，执行前必须停服务
```

容器内调用：

```sh
docker compose exec hark /hark stats
docker compose stop hark
docker compose run --rm hark /hark backfill-ids --dry-run
docker compose restart hark
```

参数与输出说明见 [docs/reference/cli.md](docs/reference/cli.md)。

### 验证

```sh
go vet ./...
go test ./...
node scripts/verify.mjs
```

`verify.mjs` 起真实进程与本地假源，用 HTTP 驱动整个产品，不访问外网。通过判据是输出 `verified — 105 checks passed`。

### 开发模式

前后端分开跑，前端热更新：

终端一，后端固定 8099：

```sh
HARK_ADDR=":8099" HARK_DATA_DIR="./.demo" ./dist/hark.exe
```

终端二，前端开发服务器默认 5273：

```sh
cd webapp && npm run dev
```

开发服务器的代理目标写死在 `webapp/vite.config.ts`，指向 `127.0.0.1:8099`。改端口时两处要一起改：`vite.config.ts` 的 `server.proxy` 与这里的 `HARK_ADDR`，否则前端拿到的是代理连不上的 502。

### 实现概要

```
浏览器
  │
  ├─► /api/v1/*        自建前端接口（本项目定义）
  ├─► /subscriptions   兼容接口（渲染层既有契约）
  ├─► /theme/*         主题包静态资源
  └─► 其余路径          前端外壳，按目录优先级选择
        │
        ▼
   Gin 路由 ──► 中间件（缓存控制、会话解析、登录门禁、管理员门禁）
        │
        ├─► handlers    请求解析、响应编码
        ├─► middleware  会话与权限
        ├─► auth        密码哈希、令牌
        ├─► store       数据访问
        ├─► fetch       抓取调度、条件请求、退避
        │     ├─► feed         RSS / Atom / JSON Feed 解析
        │     └─► readability  全文提取
        └─► models ──► database  GORM + SQLite（WAL）
```

依赖单向，下层不认识上层。抓取独立于 HTTP 层运行：每分钟扫描一次到期订阅源，默认 8 个并发 worker，失败后按 5、15、30、60、120、240、480 分钟退避，到达最后一档后不再增长。

数据分两类：`feeds` 与 `entries` 跨用户共享，抓取只遍历源表；订阅、已读、收藏、分组按用户隔离。10 个人订阅同一个源，抓取压力与 1 个人相同。

模块职责与扩展落点见 [docs/architecture/modules.md](docs/architecture/modules.md)，数据表与索引见 [docs/architecture/data-model.md](docs/architecture/data-model.md)，两套前端的并存规则见 [docs/architecture/frontends.md](docs/architecture/frontends.md)。

### 配置

全部通过环境变量，共 15 个。常用项：

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `HARK_ADDR` | `:8080` | 监听地址 |
| `HARK_DATA_DIR` | `/data` | 数据库目录，备份单位 |
| `HARK_APP_DIR` | `/app` | 自建前端产物，置空则回退到 `HARK_WEB_DIR` |
| `HARK_WEB_DIR` | `/web` | 兼容前端产物；只有挂载外部准备的目录时才需要 |
| `HARK_THEME_DIR` | `/theme` | 主题包，置空则不注入 |
| `HARK_SECURE_COOKIES` | `false` | 走 HTTPS 后设为 `true` |
| `HARK_TRUSTED_PROXIES` | 空 | 反向代理地址，逗号分隔，用于取回真实客户端 IP |
| `HARK_FETCH_INTERVAL_MINUTES` | `120` | 新建订阅的默认抓取间隔 |
| `HARK_FETCH_CONCURRENCY` | `8` | 抓取并发，取值 1 至 64 |

完整清单、取值约束与校验失败时的报错原文见 [docs/operations/configuration.md](docs/operations/configuration.md)。

### 数据与备份

全部持久状态在 `HARK_DATA_DIR` 一个目录里：`hark.db` 及其 WAL、SHM 文件。备份单位就是整个目录。

```sh
docker compose stop hark
docker cp hark:/data ./backup-$(date +%Y%m%d-%H%M%S)
docker compose start hark
```

只拷贝 `hark.db` 会丢掉 WAL 里尚未合并的最近写入。在线备份不做一致性保证，写入频率低时多数时间点可用，但不构成承诺。

恢复、换主机迁移与保留策略见 [docs/operations/backup-restore.md](docs/operations/backup-restore.md)。

## API

两套接口共用同一批数据表，字段风格不同是刻意的：`/api/v1/*` 由本项目定义，字段拼写完整、时间用 RFC 3339；兼容接口的形状由既有前端决定，不能改名。

### `GET /api/v1/feeds`

返回当前用户的全部订阅，含各自的未读数。一次请求给出侧边栏渲染所需的全部数据。

```json
{
  "items": [
    {
      "id": "3f2a8c1d0b7e4a6f",
      "title": "Example Feed",
      "url": "https://example.com/rss",
      "siteUrl": "https://example.com",
      "image": "",
      "unread": 12,
      "category": "技术",
      "view": 0,
      "isPrivate": false,
      "hideFromTimeline": false,
      "error": "",
      "lastFetchedAt": "2026-12-03T02:15:00Z"
    }
  ]
}
```

`view` 是数字枚举：0 文章、1 社交、2 图片、3 视频，与 Folo 的四个视图标签一致。无订阅时返回 `{"items": []}`，不返回 `null`。

### `GET /api/v1/entries`

参数：`feedId`、`feedIds`（逗号分隔）、`view`、`unread`、`starred`、`limit`（1 至 100，默认 30）、`before`（上一页返回的 `nextCursor`）、`withContent`。

```json
{
  "items": [
    {
      "id": "7d1c9f0a2e",
      "feedId": "3f2a8c1d0b7e4a6f",
      "feedTitle": "Example Feed",
      "feedImage": "",
      "title": "Example article",
      "url": "https://example.com/post",
      "summary": "First paragraphs as plain text.",
      "author": "",
      "publishedAt": "2026-12-03T02:00:00Z",
      "read": false,
      "starred": false,
      "image": "https://example.com/lead.jpg"
    }
  ],
  "nextCursor": "2026-12-03T02:00:00Z"
}
```

### 错误结构

所有失败响应只有一种形状：

```json
{
  "error": {
    "code": "not_found",
    "message": "Entry not found"
  }
}
```

| 状态码 | `code` | 触发条件 |
| --- | --- | --- |
| 400 | `bad_request` | 参数格式不合法 |
| 401 | `unauthorized` | 无会话 cookie 或会话已过期 |
| 404 | `not_found` | 目标不存在或不属于当前用户 |
| 500 | `db_error` | 数据库查询失败 |

完整端点清单、字段表与调用示例见 [docs/api/v1.md](docs/api/v1.md)；兼容接口的形状与兼容性约束见 [docs/api/compat.md](docs/api/compat.md)；全部 73 条已注册路由见 [docs/reference/routes.md](docs/reference/routes.md)。

## 如何贡献

欢迎提交 Issue 与 PR。开始之前请读 [CONTRIBUTING.md](CONTRIBUTING.md)，其中列明了哪些改动需要事先确认、提交前必须通过的检查，以及提交信息与代码规范。

本地验证的最小闭环：

```sh
go build -o dist/hark.exe ./cmd/hark && go vet ./... && go test ./... && node scripts/verify.mjs
```

文档的目录约定与写作规范见 [docs/governance/doc-conventions.md](docs/governance/doc-conventions.md)，文档入口见 [docs/README.md](docs/README.md)。

遇到运行故障时，先对照 [docs/operations/troubleshooting.md](docs/operations/troubleshooting.md) 的错误信息速查表。

## 使用许可

本仓库未指定开源许可证，未授予任何许可。详见 [LICENSE](LICENSE)。
