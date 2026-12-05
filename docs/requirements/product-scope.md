# 项目定位与能力边界

本文说明踪声是什么、做到哪一步、哪些能力由本项目提供、哪些仍由外部系统决定。

## 覆盖范围与读者

- 覆盖：项目定位、技术选型、能力边界、里程碑状态、待确认事项。
- 读者：需要判断「这个功能该不该在这里实现」的开发者与维护者。
- 起点：想先跑起来，读 [docs/operations/deploy-docker.md](../operations/deploy-docker.md)；想了解代码结构，读 [docs/architecture/modules.md](../architecture/modules.md)。

## 定位

踪声是一个自托管的 RSS 阅读器后端。它在一个 Go 二进制里提供三件事：

1. 订阅源抓取与解析：客户端只提交 URL，抓取、解析、去重、入库全部在服务端完成。
2. 兼容接口，让现成的第三方渲染层构建产物可以直接使用。
3. 本项目自建的前端（`webapp/`）及其稳定接口 `/api/v1/*`。

模块路径 `github.com/hark/hark`，二进制名 `hark`，环境变量前缀 `HARK_`。

## 为什么这样切分

RSS 阅读器的核心工作量在服务端。把抓取与额度交给外部服务，订阅规模就受外部策略约束；把这几项职责收进自己的进程，约束只剩本机资源与配置。

踪声把这四件事放在自己的进程里：

```
贴 URL → 本服务抓取 → 解析 RSS/Atom/JSON Feed → 按 GUID 去重 → 本地 SQLite → 时间线
```

因此订阅数量只受本机配置与资源约束，也不需要任何外部账号。

## 技术选型

| 层面 | 选型 | 理由 |
| --- | --- | --- |
| 后端语言 | Go 1.26 | 单二进制、启动快、静态链接可跑在 distroless 镜像 |
| HTTP 框架 | Gin 1.10 | 路由分组与中间件结构简单，够用 |
| 数据库 | SQLite（纯 Go 驱动，WAL） | 一个文件即备份单位；无 CGO，可静态编译 |
| ORM | GORM 1.31 | 自动建表，减少手写 DDL |
| 正文提取 | go-readability | 提取结果与兼容前端的显示逻辑一致 |
| 前端（自建） | React 19 + Vite 6 + TypeScript 5.7 | 与后端同源部署，接口全部相对路径 |
| 前端（兼容） | 第三方渲染层构建产物 | 保留回退路径，验证新前端时可切换 |
| 部署形态 | Docker 单镜像，运行阶段用 distroless | 无 shell、无包管理器，缩小攻击面 |

## 能力边界

### 本项目提供

| 能力 | 位置 |
| --- | --- |
| 首次初始化与令牌登录 | `internal/handlers/setup.go`、`internal/handlers/auth.go` |
| 多用户与管理员后台 | `internal/handlers/setup.go` 的 `Admin`、`router.go` 的 `/admin/*` 组 |
| 账号管理（创建、改角色、重设密码、启停、删除）与登录会话管理 | `internal/handlers/members.go`、`internal/handlers/sessions.go`、`/api/v1/members`、`/api/v1/sessions` |
| RSS 2.0 / RSS 1.0（RDF）/ Atom / JSON Feed 抓取与解析 | `internal/feed/parse.go` |
| 条件请求（ETag、If-Modified-Since）、失败退避、GUID 去重 | `internal/fetch/` |
| 订阅 CRUD、已读、收藏、分组（lists）、分类、OPML 导入导出 | `internal/handlers/` |
| 全文提取 | `internal/readability/` |
| 阅读偏好（订阅树形状 3 项、窗口默认态 3 项、阅读与订阅 2 项） | `internal/handlers/preferences.go`、`/api/v1/preferences` |
| 主题层（独立目录，服务端注入） | `theme/` |
| 自建前端 | `webapp/` |
| 维护子命令（全文回填、ID 回填、统计） | `cmd/hark/subcommands.go` |

### 本项目不提供

| 不提供 | 原因 | 替代 |
| --- | --- | --- |
| 增量同步 `/sync/state`、`/sync/delta` | 让客户端保持全量刷新，省掉变更日志与游标复杂度 | 故意返回 404，见 [docs/api/compat.md](../api/compat.md) |
| 公开注册 | 账号由管理员创建，不开放自助注册 | 设置页「账号管理」或 `/admin/users` 直接创建，管理员设定密码 |
| 第三档角色（只读 / 审核） | 权限面只有「自己的订阅」与「实例账号表」两片，没有对象级授权；三家同类自托管产品也都只有两档 | 需要只读运维视角时，先考虑把实例状态页对普通账号开放只读，而不是新增角色 |
| 邮箱验证与邮件重置密码 | 依赖外部 SMTP，未实现 | 管理员在账号管理里直接重设密码 |
| AI 摘要、翻译、对话 | 需要模型服务与密钥，未内建 | `/ai/chat/config` 只返回配置形状，不含生成能力 |
| 全文搜索的高级语义 | `/api/v1/search` 只做标题与正文的包含匹配 | 待确认是否引入 FTS5 |
| Postgres 支持 | 单实例、个人与小组规模，SQLite 足够 | 待确认 |

## 里程碑状态

依据项目起始阶段的方案文档（未随仓库保留）的阶段划分核对当前代码：

| 阶段 | 内容 | 状态 |
| --- | --- | --- |
| M1 | Go 骨架、静态服务、管理员初始化、令牌登录、用户管理、P0 端点 | 已交付 |
| M2 | 共享抓取引擎、订阅 CRUD、时间线 | 已交付 |
| M3 | 已读、收藏、分组、OPML、抓取状态页 | 已交付 |
| M4 | 全文提取、抓取失败退避 | 已交付 |
| M5 | 主题包 | 部分交付：`theme/` 九份文件已就绪，primitives 组件替换未开始 |
| M6 | Docker 打包与部署文档 | 已交付 |
| M7 | AI 中继 | 未开始 |
| M8 | SMTP 邮箱验证与邮件重置密码 | 未开始 |

基线之后新增的能力（不在原里程碑内）：自建前端改为默认启用、`/api/v1/*` 稳定接口、阅读偏好、成员管理与登录会话管理。

多账号切换器曾实现过，后来整体移除：一个浏览器一个登录，换账号即退出再登。理由见 [docs/reference/routes.md](../reference/routes.md) 第 3 节。

代码中 `internal/feedtext/` 提供了把 HTML 转纯文本的独立实现与测试，用于列表摘要，不属于上述任何阶段。

## 验收基线

以下命令在仓库根执行，结果来自本机实测：

| 命令 | 结果 |
| --- | --- |
| `go build -o dist/hark.exe ./cmd/hark` | 通过，产物约 28 MB |
| `go vet ./...` | 通过，无告警 |
| `go test ./...` | 通过，7 个包共 124 个测试函数 |
| `node scripts/verify.mjs` | 通过，191 项检查全绿 |

## 待确认事项

| 事项 | 影响 | 建议 |
| --- | --- | --- |
| 是否需要全文搜索索引 | 决定是否引入 SQLite FTS5 与相应迁移 | 先量数据量，再决定 |
| `web/` 是否继续保留 | 决定镜像体积与回退路径 | 自建前端稳定后再评估 |
| M5 的 primitives 替换范围 | 决定 `theme/` 的最终形态 | 待确认 |
| 是否需要 SMTP | 决定 M8 是否启动 | 取决于部署方是否有可用邮件服务 |
