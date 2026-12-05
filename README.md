# 踪声 (hark)

自托管的 RSS 阅读器后端，单 Go 二进制加 SQLite，网页访问，自带抓取引擎。

[![standard-readme compliant](https://img.shields.io/badge/readme%20style-standard-brightgreen.svg?style=flat-square)](https://github.com/RichardLitt/standard-readme)

踪声把订阅的抓取、解析、去重和入库放在同一个进程里完成，数据只需一个 SQLite 数据库文件。它提供两套界面：默认启用的自建前端，以及按需挂载的兼容前端；二者共用同一批数据，切换只改环境变量。

## 目录

- [背景](#背景)
- [安装](#安装)
- [用法](#用法)
- [API](#api)
- [如何贡献](#如何贡献)
- [使用许可](#使用许可)

## 背景

RSS 阅读器服务端要稳定处理四件事：定时抓取订阅源、解析多种 feed 格式、按条目标识去重、组织成可翻页的时间线。踪声把这些工作收进一个进程，让部署单元保持为一个二进制、一个数据库文件、一个容器。

界面与数据层解耦：自建前端走 `/api/v1/*`，兼容前端走根级路径，两者使用同一批数据表。没有公开的增量同步接口，客户端在 404 时退回全量刷新；也没有公开注册，账号由管理员创建。

更多设计说明见 [docs/requirements/product-scope.md](docs/requirements/product-scope.md) 与 [docs/architecture/modules.md](docs/architecture/modules.md)。

## 安装

### 依赖

| 方式 | 要求 |
| --- | --- |
| Docker（拉取镜像） | Docker 20.10+、Docker Compose v2；只需能访问 `ghcr.io` |
| Docker（本地构建） | 另需 BuildKit、gcr.io 与 Go 模块代理 |
| 本机编译 | Go 1.26+；仅修改自建前端时需要 Node.js 22+；SQLite 为纯 Go 驱动，无需 CGO |

镜像发布在 GitHub Container Registry，由 GitHub Actions 构建，不依赖 Docker Hub。

```sh
docker compose pull
docker compose up -d
docker compose logs hark | grep token
```

需要改代码或自建镜像时用 `docker compose up -d --build`。镜像标签见 [docs/operations/deploy-docker.md](docs/operations/deploy-docker.md) 第 3 节。

首次启动会创建管理员账号 `admin@example.com`，但没有默认密码。日志中的一次性令牌是初始化凭据，默认 24 小时有效、只能用一次。浏览器打开 `http://<服务器地址>:8080/setup`，粘贴令牌并设置邮箱与密码；初始化时不能使用占位邮箱 `admin@example.com`。

不想使用 Docker 时，可用仓库自带脚本完成编译、构建与启动：

```powershell
pwsh -File scripts/start.ps1
pwsh -File scripts/start.ps1 -Port 8100 -Rebuild
```

```sh
./scripts/start.sh
./scripts/start.sh -p 8100 -r
```

## 用法

### 配置

常用环境变量如下，完整清单见 [docs/operations/configuration.md](docs/operations/configuration.md)。

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `HARK_ADDR` | `:8080` | 监听地址 |
| `HARK_DATA_DIR` | `/data` | 数据库目录，也是备份单位 |
| `HARK_APP_DIR` | `/app` | 自建前端产物目录，置空则回退到 `HARK_WEB_DIR` |
| `HARK_WEB_DIR` | `/web` | 兼容前端产物目录，仅在挂载外部产物时设置 |
| `HARK_THEME_DIR` | `/theme` | 主题包目录，置空则不注入 |
| `HARK_SECURE_COOKIES` | `false` | 使用 HTTPS 时设为 `true` |
| `HARK_TRUSTED_PROXIES` | 空 | 反向代理地址，逗号分隔，用于取回真实客户端 IP |
| `HARK_FETCH_INTERVAL_MINUTES` | `120` | 新建订阅的默认抓取间隔 |
| `HARK_FETCH_CONCURRENCY` | `8` | 抓取并发数，取值 1 至 64 |

### 账号管理

管理员在 `/admin/users` 创建账号，可指定初始密码或只发一次性令牌。账号管理入口包括：

| 操作 | 位置 |
| --- | --- |
| 创建普通用户 | `/admin/users`，留空密码则生成一次性令牌 |
| 停用或启用账号 | `/admin/users` 行尾按钮 |
| 重发令牌 | `/admin/users` 的 Issue token |
| 修改自己的密码 | 设置 → 账号 |
| 查看抓取状态 | `/admin/feeds`，30 秒自动刷新 |

### 订阅与备份

登录后在自建前端添加 RSS/Atom/JSON Feed 订阅；抓取由服务端调度，按用户隔离已读、收藏和分组。

全部持久状态位于 `HARK_DATA_DIR`（`hark.db` 及 WAL、SHM 文件）。备份整个目录：

```sh
docker compose stop hark
docker cp hark:/data ./backup-$(date +%Y%m%d-%H%M%S)
docker compose start hark
```

仅拷贝 `hark.db` 会遗漏 WAL 中尚未合并的写入。恢复与迁移说明见 [docs/operations/backup-restore.md](docs/operations/backup-restore.md)。

### 本机编译运行

```sh
go build -o dist/hark.exe ./cmd/hark
cd webapp && npm install && npm run build
HARK_ADDR=":8099" HARK_DATA_DIR="./.testdata/a" \
HARK_APP_DIR="./webapp/dist" HARK_WEB_DIR="./web" HARK_THEME_DIR="./theme" \
./dist/hark.exe
```

### CLI

```sh
./hark -health                  # 健康检查，退出码 0 表示正常
./hark stats                    # 各表行数与数据健康告警
./hark backfill-text --dry-run  # 摘要残留 HTML 标签时先预览修复
./hark backfill-ids --dry-run   # 打开文章报 not found 时先预览 ID 修复；执行前需停服务
```

容器内可运行 `docker compose exec hark /hark stats`。参数与输出见 [docs/reference/cli.md](docs/reference/cli.md)。

## API

两套接口共用同一批数据表。完整端点见 [docs/api/v1.md](docs/api/v1.md)、[docs/api/compat.md](docs/api/compat.md) 与 [docs/reference/routes.md](docs/reference/routes.md)。

### `GET /api/v1/feeds`

返回当前用户的订阅及未读数。无订阅时返回 `{"items": []}`。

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

### `GET /api/v1/entries`

参数：`feedId`、`feedIds`（逗号分隔）、`view`、`unread`、`starred`、`limit`（1 至 100，默认 30）、`before`（上一页的 `nextCursor`）、`withContent`。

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

失败响应统一为：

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
| 401 | `unauthorized` | 无有效会话 |
| 404 | `not_found` | 目标不存在或不属于当前用户 |
| 500 | `db_error` | 数据库查询失败 |

## 如何贡献

欢迎提交 Issue 与 PR。开始之前请阅读 [CONTRIBUTING.md](CONTRIBUTING.md)，了解贡献约定。

本地验证命令：

```sh
go build -o dist/hark.exe ./cmd/hark && go vet ./... && go test ./... && node scripts/verify.mjs
```

`verify.mjs` 会启动真实进程和本地假源，通过 HTTP 驱动产品，不访问外网。文档写作规范见 [docs/governance/doc-conventions.md](docs/governance/doc-conventions.md)。

## 使用许可

本仓库未指定开源许可证，未授予任何许可。详见 [LICENSE](LICENSE)。
