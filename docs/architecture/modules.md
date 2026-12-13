# 后端模块构成

本文说明 Go 服务端的模块划分、依赖方向与扩展方式。目的是让「新增一个功能要动哪几个文件」成为查表动作。

## 覆盖范围与读者

- 覆盖：进程组成、目录职责、依赖方向、请求链路、五个扩展场景的具体落点。
- 读者：要修改 Go 后端的开发者。
- 前置阅读：[docs/requirements/product-scope.md](../requirements/product-scope.md)。

## 1. 进程组成

一个进程同时承担四类工作，全部由 `cmd/hark/main.go` 装配：

```
main()
├── -health 参数        → 自探活，容器 healthcheck 用，不触碰数据库
├── 子命令参数          → backfill-text / backfill-ids / stats，操作已存在的库后退出
└── run()               → 正常服务
    ├── config.Load()         读环境变量并校验
    ├── database.Open()       gorm + SQLite，WAL
    ├── store.New()           数据访问层
    ├── auth.New()            令牌与密码
    ├── fetch.NewService()    抓取调度器（goroutine）
    ├── handlers.NewRouter()  路由装配
    └── http.Server           优雅关闭，监听信号
```

装配顺序不能颠倒：`store` 依赖已迁移的数据库，`fetch` 依赖 `store` 与 `readability`，`handlers` 依赖前四者。

## 2. 目录职责

| 目录 | 职责 | 允许依赖 | 禁止 |
| --- | --- | --- | --- |
| `cmd/hark/` | 入口、参数解析、装配、优雅关闭 | 全部 internal 包 | 承载业务逻辑 |
| `internal/config/` | 环境变量读取、默认值、合法性校验 | 标准库 | 依赖其他 internal 包 |
| `internal/database/` | 打开数据库、迁移、pragma | `models` | 直接写业务查询 |
| `internal/models/` | 表结构定义与常量枚举 | gorm tag | HTTP 类型、业务逻辑 |
| `internal/store/` | 数据访问：查询、写入、事务 | `models`、`database` | HTTP 类型 |
| `internal/auth/` | 密码哈希、令牌生成与校验、会话校验 | `store`、`models` | 路由装配 |
| `internal/middleware/` | 从 cookie 解析当前账号、管理员门禁 | `auth`、`store` | 业务分支 |
| `internal/handlers/` | HTTP 层：路由、请求解析、响应编码 | 其他全部 internal 包 | 跨用 `gin.Context` 之后的异步处理 |
| `internal/fetch/` | 抓取调度、条件请求、退避、去重写入 | `store`、`feed`、`models` | HTTP 响应编码 |
| `internal/feed/` | RSS / Atom / JSON Feed 解析 | 标准库 `encoding/xml`、`encoding/json` | 数据库访问 |
| `internal/feedtext/` | HTML 转纯文本，供列表摘要使用 | 标准库 | 网络访问 |
| `internal/readability/` | 全文提取 | go-readability | 数据库访问 |
| `internal/icon/` | 从站点 HTML 解析图标地址；为防盗链图床取图 | `golang.org/x/net/html` | 数据库访问、调度 |
| `internal/snowflake/` | 时间有序 ID 生成 | 标准库 | 业务判断 |
| `internal/netguard/` | 出站目标地址校验：只放行 http/https、公开端口与公网地址，覆盖 `IsPrivate` 之外的 100.64.0.0/10、198.18.0.0/15、2002::/16 等段 | 解析与拨号校验 | 业务判断 |
| `internal/ratelimit/` | 登录失败计数的固定窗口限速 | 计数与窗口 | 业务分支 |

## 3. 依赖方向

```
cmd/hark
   │
   ├─► handlers ──► middleware ──► auth ──► store ──► models ──► database
   │      │                        │
   │      ├─► fetch ──► feed       │
   │      │       └──► icon        │
   │      ├─► icon (图片代理)      │
   │      ├─► readability          │
   │      ├─► ratelimit            │
   │      └─► snowflake            │
   └───────────────────────────────┘

出站请求另经 `internal/netguard`：fetch、icon、readability 在解析后与拨号时各校验一次。`CheckURL` 是唯一能拒绝非 http/https 协议的地方——`file:` 目标根本不会建立套接字，拨号校验看不到它。
```

规则：

1. 依赖单向，下层不知道上层存在。`feed` 不认识 `fetch`，`store` 不认识 `handlers`。
2. `models` 只被依赖，不主动依赖任何业务包。
3. 跨层禁止跳跃引用：`handlers` 不直接调用 `database`，一律经过 `store`。

## 4. 请求链路

一次需要登录的接口请求依次经过：

| 顺序 | 环节 | 代码位置 | 说明 |
| --- | --- | --- | --- |
| 1 | 全局中间件 | `handlers/router.go` | 请求日志、恢复、可信代理 |
| 2 | 会话解析 | `middleware/session.go` | 读 `hark_session` cookie，解析出账号挂到 context；缺失不报错 |
| 3 | 登录门禁 | `middleware.RequireUser` | 无账号时返回 401 |
| 4 | 管理员门禁 | `middleware.RequireAdmin` | 非管理员返回 403 |
| 5 | 处理函数 | `handlers/*.go` | 解析输入、调用 store、编码响应 |

会话解析放在独立中间件里，且不主动拒绝请求，是为了让公开路径（登录页、`/setup`、静态资源）不必为无 cookie 的情况写分支。

## 5. 扩展方式

### 5.1 新增一个接口

1. 在 `internal/handlers/` 下对应的文件里增加处理函数，返回结构定义在 `dto.go`（兼容形状）或 `api_v1.go`（稳定接口形状）。
2. 在 `internal/handlers/router.go` 的相应分组内注册一行路由，选择 `RequireUser` 或 `RequireAdmin` 分组。
3. 若需要新的查询，在 `internal/store/store.go` 增加方法，不在处理函数里直接写 gorm 查询。
4. 更新 [docs/reference/routes.md](../reference/routes.md) 与对应接口文档。

### 5.2 新增一张表

1. 在 `internal/models/models.go` 增加结构体，写全 gorm tag（主键、唯一索引、索引、默认值）。
2. 在 `internal/database/db.go` 的自动迁移清单里追加该结构体。
3. 在 `internal/store/store.go` 增加访问方法。
4. 更新 [docs/architecture/data-model.md](data-model.md)。

### 5.3 新增一种订阅源格式

1. 在 `internal/feed/parse.go` 增加格式嗅探分支与结构体。
2. 在 `internal/feed/parse_test.go` 增加用例，覆盖字段缺省与时间格式差异。
3. 抓取链路无需改动：`fetch` 只调用 `feed.Parse`。

### 5.4 新增一个维护子命令

1. 在 `cmd/hark/subcommands.go` 的 `switch` 增加分支，并在 `runSubcommand` 返回 `handled=true`。
2. 用 `flag.NewFlagSet` 定义参数，参数缺失时打印用法而非静默使用默认值。
3. 子命令只操作已存在的数据库，不启动 HTTP 服务。
4. 更新 [docs/reference/cli.md](../reference/cli.md)。

### 5.5 新增一个环境变量

1. 在 `internal/config/config.go` 增加常量默认值、结构体字段、`Load` 中的读取。
2. 在 `Load` 末尾的校验段里增加约束检查（`internal/config/config.go`，紧接默认值填充之后），错误信息写明变量名与实际值。
3. 更新 [docs/operations/configuration.md](../operations/configuration.md)。
4. 若该变量影响部署，同步更新 `Dockerfile` 的 `ENV` 与 `docker-compose.yml`。

## 6. 抓取子系统

抓取独立于 HTTP 层运行，结构如下：

```
fetch.Service
├── Start(ctx)          启动调度 goroutine
├── poll loop           每分钟扫描一次到期订阅源
├── worker pool         HARK_FETCH_CONCURRENCY 个并发 worker（默认 8）
├── fetchOne(url)       发条件请求（ETag / If-Modified-Since）
├── feed.Parse()        解析成本地结构
└── store.UpsertEntries 按 (feed_id, guid) 冲突忽略
```

退避策略：抓取失败后按 5、15、30、60、120、240、480 分钟递增，达到上限后不再增长。退避状态存在 `feeds` 表的 `fail_count` 与 `next_retry_at` 字段上，进程重启不丢失。

## 7. 已知约束

| 约束 | 原因 | 后果 |
| --- | --- | --- |
| SQLite 单写连接 | 避免 `database is locked` | 高并发写入会排队；用户数超过约 20 人时应重新评估 |
| 抓取按 `feeds` 表遍历，不按用户 | 共享抓取设计 | 用户数不影响抓取压力 |
| `web/` 与 `webapp/` 可同时存在 | 保留回退路径 | 两套前端共用同一批数据表，字段含义必须保持兼容 |
| `/sync/*` 返回 404 | 让客户端退回全量刷新 | 不能实现增量同步，否则需要完整变更日志 |
