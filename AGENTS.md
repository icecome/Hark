# AGENTS.md — hark

> 自托管的 RSS 阅读器后端：Go 单二进制 + SQLite，为自建前端与兼容前端同时供数据。
> 优先级：用户当前指令 > 本文件 > `docs/` 下的文档。
> 详细设计见 [docs/architecture/modules.md](docs/architecture/modules.md)，文档体系入口见 [docs/README.md](docs/README.md)。

## 1. 项目速览

| 层面 | 版本或取值 | 说明 |
| --- | --- | --- |
| Go | 1.26.0 | 模块路径 `github.com/hark/hark` |
| HTTP 框架 | Gin 1.10.0 | 路由在 `internal/handlers/router.go` 单点装配 |
| ORM | GORM 1.31.2 | `AutoMigrate` 于启动时建表 |
| 数据库 | SQLite（`glebarez/sqlite`，纯 Go） | 无 CGO，可静态编译 |
| 前端 | React 19 + TypeScript 5.7 + Vite 6 | `webapp/`，构建时先跑 `tsc -b` |
| 运行镜像 | distroless static，nonroot | 无 shell，探活靠二进制自身 `-health` |

反直觉事实，先记住再动手：

- 仓库根就是部署单元。`webapp/`、`theme/`、`cmd/`、`internal/` 平级，没有 `cloud/` 这一层。
- 两套接口并存。`webapp/` 读 `/api/v1/*`；兼容前端读根级路径。两者共用同一批数据表。兼容前端的产物不在本仓库，只有设置 `HARK_WEB_DIR` 时才会被服务。
- `/sync/state` 与 `/sync/delta` **故意返回 404**。这是让渲染层退回全量刷新的机制，不要"修好"它。
- 自建前端优先级高于渲染层：`HARK_APP_DIR/index.html` 存在时直接用它，`HARK_WEB_DIR` 只作回退。
- `theme/` 只对兼容前端生效，对 `webapp/` 无影响。

## 2. 目录结构

| 目录 | 用途 | 允许存放 | 禁止存放 |
| --- | --- | --- | --- |
| `cmd/hark/` | 入口、子命令、装配 | 参数解析与依赖装配 | 业务逻辑 |
| `internal/config/` | 环境变量读取与校验 | 默认值、校验 | 依赖其他 internal 包 |
| `internal/database/` | 打开数据库、迁移、pragma | DSN 配置 | 业务查询 |
| `internal/models/` | 表结构 | gorm tag、枚举常量 | HTTP 类型 |
| `internal/store/` | 数据访问 | 查询、事务 | HTTP 类型 |
| `internal/auth/` | 密码与令牌 | 哈希、校验 | 路由 |
| `internal/middleware/` | 会话解析与门禁 | 中间件 | 业务分支 |
| `internal/handlers/` | HTTP 层 | 路由、编解码、`dto.go`、`assets/`（服务端页面样式，`go:embed`） | 异步 goroutine |
| `internal/fetch/` | 抓取调度与退避 | 调度、条件请求 | 响应编码 |
| `internal/feed/` | RSS/Atom/JSON Feed 解析 | 解析与测试 | 数据库访问 |
| `internal/feedtext/` | HTML 转纯文本 | 转换与测试 | 网络访问 |
| `internal/readability/` | 全文提取 | go-readability 封装 | 数据库访问 |
| `internal/icon/` | 从站点 HTML 解析图标地址 | `golang.org/x/net/html` | 数据库访问、调度 |
| `internal/snowflake/` | 有序 ID 生成 | ID 生成 | 业务判断 |
| `internal/netguard/` | 出站目标地址校验 | 地址规则与拨号校验 | 业务判断 |
| `internal/ratelimit/` | 登录失败限速 | 计数与窗口 | 业务分支 |
| `webapp/` | 自建前端源码 | 组件、hook、样式 | 构建产物（`dist/` 已忽略） |
| （外部） | 兼容前端构建产物，由 `HARK_WEB_DIR` 指定 | 只读 | **手改**（重建即覆盖） |
| `theme/` | 主题层 | 契约、模块、样式 | 引用自建前端的类名 |
| `scripts/` | 构建与验收脚本 | Node 脚本 | 依赖本地绝对路径 |
| `docs/` | 项目文档 | 见 `docs/README.md` | 未登记的游离文档 |
| `repo/`、`electron-runtime/` | 外部检出与运行时 | 不提交 | 本项目改动（主题补丁放 `theme/`） |

## 3. 常用命令（已核实）

以下命令在仓库根实际执行过，结果见括号。

```bash
# 后端
go build -o dist/hark.exe ./cmd/hark    # 退出码 0，产物约 28 MB
go vet ./...                              # 无输出
go test ./...                             # 9 个包有测试，207 个测试函数，全部 ok

# 端到端验收（自带本地假源，不访问外网）
node scripts/verify.mjs                   # verified — 191 checks passed

# 自建前端
cd webapp && npm install && npm run build # tsc -b 后 vite build，产物 webapp/dist

# 本地起实例（路径默认相对当前工作目录，在仓库根不需要任何变量）
HARK_ADDR=":8099" ./dist/hark.exe
# 换数据目录时显式覆盖
HARK_ADDR=":8099" HARK_DATA_DIR="./.testdata/a" ./dist/hark.exe

# 子命令（与上面同一个默认 data/，所以不需要带变量）
./dist/hark.exe stats
./dist/hark.exe icon-reset --dry-run
./dist/hark.exe backfill-source-host --dry-run
./dist/hark.exe backfill-text --dry-run
./dist/hark.exe backfill-media --dry-run
./dist/hark.exe backfill-ids --dry-run
```

没有 lint 脚本，也没有前端测试脚本。不要把 `npm run build` 当成唯一验证：它只覆盖类型与打包。

## 4. 架构与分层铁律

依赖方向单向，下层不认识上层：

```
cmd → handlers → middleware → auth → store → models → database
                  ├→ fetch → feed
                  │       └→ icon
                  ├→ readability
                  ├→ ratelimit
                  └→ snowflake

出站方向另有 netguard：fetch、icon、readability 三处在拨号前都经过它。
```

1. 禁止反向 import：`feed` 不依赖 `fetch`，`store` 不依赖 `handlers`。
2. 禁止跨层跳跃：`handlers` 不直接调用 `database`，一律经 `store`。
3. 禁止在 `internal/models/` 引入 HTTP 相关类型。
4. 所有路由只在 `internal/handlers/router.go` 注册，不在其他文件里 `r.GET`。

新增功能的落点：

| 要新增 | 动作 |
| --- | --- |
| 一个接口 | 处理函数放 `internal/handlers/`，响应结构放 `dto.go` 或 `api_v1.go`，在 `router.go` 注册一行，更新 `docs/reference/routes.md` |
| 一张表 | 结构体加到 `models.go` 的 `AllModels()`（按依赖位置插入），同步 `docs/architecture/data-model.md` |
| 一种源格式 | `internal/feed/parse.go` 加嗅探分支与结构体，`parse_test.go` 加用例 |
| 一个子命令 | `cmd/hark/subcommands.go` 的 `switch` 加分支，用 `flag.NewFlagSet`，同步 `docs/reference/cli.md` |
| 一个环境变量 | `internal/config/config.go` 的默认值常量、`Load` 与 `Load` 末尾的校验段都要有，同步 `docs/operations/configuration.md` |

## 5. 编码规范

| 实体 | 规范 | 示例 |
| --- | --- | --- |
| 包名 | 小写单词，与目录同名 | `feedtext` |
| 构造函数 | `New` 加类型名 | `NewAPIServer` |
| 处理函数 | 与端点语义一致的名词 | `Feeds`、`MarkRead` |
| 响应字段（v1） | 小驼峰，完整拼写 | `publishedAt`、`feedTitle` |
| 响应字段（兼容接口） | 保持渲染层期望写法，不统一 | `view`、`feeds` |
| 环境变量 | 大写下划线 | `HARK_FETCH_INTERVAL_MINUTES` |
| 错误包装 | `fmt.Errorf("上下文: %w", err)` | — |

最少必要代码示例，新增接口时照此结构：

```go
func (h *APIServer) ExampleThing(c *gin.Context) {
	user := middleware.CurrentUser(c)
	if user == nil {
		fail(c, http.StatusUnauthorized, "unauthorized", "Sign in first")
		return
	}
	// 查询走 store，不在处理函数里写 gorm 链
	c.JSON(http.StatusOK, gin.H{"items": []APIFeed{}})
}
```

## 6. 硬性规则

以下规则来自实际踩过的问题，遇到同类情况直接遵循：

**R1 空列表返回空数组，不返回 null。**
集合字段未命中时写 `[]T{}` 再编码。依据：渲染层对 `null` 会抛 `Cannot convert undefined or null to object`，界面白屏。
适用条件：所有返回集合的端点。

**R2 未实现的接口返回 JSON 404，不回落 HTML。**
依据：HTML 配 200 会让前端的 `JSON.parse` 得到空数据且永不报错，界面显示的空状态看起来像真实数据。
适用条件：`NoRoute` 与所有新产品路径。

**R3 `/sync/*` 保持 404。**
依据：渲染层 404 时标记同步引擎不可用并退回全量刷新；返回空 delta 会让客户端信任游标，此后永远看不到新文章。

**R4 `HARK_APP_DIR` 优先于 `HARK_WEB_DIR`。**
依据：新前端回退路径靠环境变量切换，不改代码。修改探测顺序等于拆掉回退能力。

**R5 数据库连接池保持 1。**
依据：SQLite 单写者，扩大池只会把排队变成 `database is locked`。
适用条件：`internal/database/db.go`。

**R6 `feeds` 表的 `etag`、`last_modified` 必须显式写 `column:`。**
依据：GORM 会把 `ETag` 派生成 `e_tag`，而查询里写的是 `etag`，运行期才报错；SQLite 不支持改列名。

**R7 兼容前端的产物文件不手改。**
依据：该目录是外部渲染层的构建输出，重建即覆盖。需要调整用 `theme/`；本项目自带的界面改 `webapp/`。

**R8 主题层只通过 `contracts.js` 取 DOM。**
依据：直接写选择器的改动在渲染层结构变化时无法定位失效点；契约自检能把问题收在一处。

**R9 改动路由、环境变量、子命令、脚本时同步更新对应文档。**
落点见第 4 节的表格。依据：文档与源码冲突时，`docs/reference/` 是代理与人的共同依据。

**R10 不添加第三方 RSS 解析库。**
依据：解析是手写在 `encoding/xml` 与 `encoding/json` 上的，引入库会让 `feed` 包的字段语义与兼容前端的模型漂移。

**R10b 不得在 `style` 属性里声明普通 CSS 属性。**
依据：文档的 CSP 是 `style-src 'self'`，浏览器拒绝内联样式时不报错，React 也只是静默丢弃——一处 `style={{ width: 120 }}` 就等于元素丢了尺寸，而测试与构建都不会发现。随数据变化的值以自定义属性（`--x: …`）写在 `style` 里，由样式表读取；其余样式写进 `webapp/src/styles/app.css`。改动前端后跑 `node scripts/check-inline-styles.mjs`。服务端模板页（`templates.go`）的内联脚本用一次性 nonce，不用 `unsafe-inline`。

**R11 出站请求必须经 `internal/netguard`。**
依据：订阅地址、文章地址与站点地址都来自用户输入；不校验时任何已登录账号都能借服务端探测本机与内网。测试用 `netguard.AllowAll()`，生产用 `netguard.Default()`。`Policy.CheckURL` 同时限制协议（只有 http/https）与端口（80、443、8080、8443），并覆盖 `IsPrivate` 不管的 `100.64.0.0/10`、`198.18.0.0/15`、`2002::/16` 等段；`DialControl` 在拨号时再校验一次，防 DNS rebinding。两处都要留着：`file:`、`gopher:` 目标根本不会拨号。

**R12 入站请求体有上限，读接口必须做归属校验。**
依据：`router.go` 的中间件把 body 限制在 256 KB（OPML 导入 4 MB）；`entries` 是共享表，按 id 取行必须同时校验调用者订阅了该源。

## 7. 禁止事项

| 禁止项 | 原因 |
| --- | --- |
| 提交 `dist/`、`web/`、`webapp/dist/` | 构建产物，可重建；会让 diff 不可读 |
| 提交 `data/`、`.demo/`、`.testdata/`、`*.db` | 含账号与会话等凭据，属于运行时状态 |
| 提交 `repo/` | 嵌套 git 仓库，记录为空 gitlink，克隆后缺失 |
| 手改兼容前端的产物文件 | 重建即覆盖，且该产物不在本仓库维护 |
| 用 `localStorage` 存登录凭据 | 服务端只把令牌放在 HttpOnly cookie 里，目的是不让 JavaScript 读到 |
| 在 `internal/handlers/` 里起 goroutine 做后台任务 | 抓取有自己的调度器 |
| 给 `image`、`url` 这类字段硬编码域名 | 同源部署，一律相对路径 |
| 在 Go 代码里写 emoji | 用户全局规则禁止 |

## 8. 已知坑位

以下为本机与开发过程中实际遇到的问题，处置已验证：

| 坑 | 处置 |
| --- | --- |
| 渲染层 Service Worker 缓存 `get-session`，退出登录后仍然返回已登录 | 只在挂载外部渲染层产物时出现；用 `HARK_APP_DIR` 指回 `webapp/dist`，或在浏览器里清除该站点的 Service Worker |
| 渲染层产出 `/assets`、`/vendor`、`/locales` 多个子目录 | 用 `NoRoute` + 动态查找，不硬编码目录清单（硬编码曾导致白屏） |
| 验收脚本断言前端产物内容，干净克隆必然失败 | 只断言本仓库拥有的东西：主题文件可达、页面路由返回 HTML。产物内容不在验收范围内 |
| 旧数据带十六进制 ID，点开文章报 not found | `./hark backfill-ids --dry-run` 确认后执行，需先停服务 |
| `description` 里存 HTML，列表显示字面标签 | `./hark backfill-text --dry-run` 确认后执行 |
| 旧数据 `media` 为空，社交与图片视图没有配图 | `./hark backfill-media --dry-run` 确认后执行，需先停服务；重复执行幂等 |
| 开发服务器代理只覆盖固定前缀 | 新增根级接口路径时同步改 `webapp/vite.config.ts` 的 `server.proxy` |
| 改了 `HARK_ADDR` 后 `-health` 探不通 | 探针从 `HARK_ADDR` 取端口，`:` 开头的地址会替换成回环地址 |
| Playwright 只装在 `repo/` 里 | `scripts/inspect.mjs` 通过 `PLAYWRIGHT_HOME` 默认指向 `repo/` |
| 处理器返回之后再设置响应头，测试通过、线上丢头 | `net/http` 在状态逻辑写出后让 `Header()` 返回头 map 的副本，之后的修改到不了客户端。响应头要么在中间件里提前设好，要么由写出方在写 body 前设置。回归测试用 `httptest.NewServer`，不要用 recorder：recorder 的头 map 在状态之后仍可写，会掩盖这个差异 |
| gin 在注册路由时就固定处理器链，晚注册的中间件不生效 | 全局中间件必须在任何 `r.Use`/路由之前挂上；`NoRoute` 与静态挂载也走链头那批中间件 |
| Node 原生 `fetch` 遇到 `content-encoding: gzip` 不解压 | `scripts/verify.mjs` 统一带 `accept-encoding: identity`；否则断言文件内容会去读 gzip 字节流 |

## 9. 文档体系入口

| 主题 | 文档 |
| --- | --- |
| 全部文档索引 | [docs/README.md](docs/README.md) |
| 文档规则与命名 | [docs/governance/doc-conventions.md](docs/governance/doc-conventions.md) |
| 能力边界与里程碑 | [docs/requirements/product-scope.md](docs/requirements/product-scope.md) |
| 模块与依赖 | [docs/architecture/modules.md](docs/architecture/modules.md) |
| 数据模型 | [docs/architecture/data-model.md](docs/architecture/data-model.md) |
| 两套前端 | [docs/architecture/frontends.md](docs/architecture/frontends.md) |
| 订阅源图标 | [docs/architecture/feed-icons.md](docs/architecture/feed-icons.md) |
| 主题层 | [docs/architecture/theme.md](docs/architecture/theme.md) |
| 自建接口 | [docs/api/v1.md](docs/api/v1.md) |
| 兼容接口 | [docs/api/compat.md](docs/api/compat.md) |
| 部署与运维 | [docs/operations/](docs/operations/) |
| 路由、命令、脚本清单 | [docs/reference/routes.md](docs/reference/routes.md)、[docs/reference/cli.md](docs/reference/cli.md)、[docs/reference/scripts.md](docs/reference/scripts.md) |

冲突裁决：源码 > `docs/reference/` 与 `docs/api/` > `docs/architecture/` 与 `docs/operations/` > 仓库根 `README.md`。

## 10. 维护规则

- 改了源码就回写受影响的文档，不攒到整理时统一处理。
- 新增文档先登记到 `docs/README.md` 的目录结构，再创建文件。
- 被取代的文档不保留：本项目不收录外部项目的方案与说明。历史版本由 Git 承载。
- 本文件超过 550 行是拆分信号：细节移到 `docs/`，这里只留一句话规则与链接。
- 本文件与 `README.md` 不重复：README 面向首次接触者，本文件只写代理执行需要的约束与坑位。
- 文档中不出现其他项目的名称、介绍、借鉴与参考说明，只写本项目的事实与理由。
