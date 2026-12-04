# 故障排查

按「现象 → 判据 → 处置」组织的排查手册，附错误信息速查表。

## 覆盖范围与读者

- 覆盖：部署、登录、前端显示、抓取、数据、界面样式六类故障，以及错误信息速查表。
- 读者：运维与开发者。
- 配置项含义见 [docs/operations/configuration.md](configuration.md)。

## 1. 排查前先确认的三件事

| 检查 | 命令 | 期望 |
| --- | --- | --- |
| 进程是否在跑 | `docker compose ps` | `running` 且 `healthy` |
| 服务是否可达 | `curl -sI http://<主机>:<端口>/health` | 200 |
| 日志是否有错误 | `docker compose logs --tail=100 riven` | 无 `riven: ` 开头的失败信息 |

三项都正常再看具体类别。

## 2. 启动与部署

### 2.1 容器启动后立刻退出

判据：`docker compose ps` 显示 `exited`，日志里有 `riven: ` 开头的错误。

| 日志关键字 | 原因 | 处置 |
| --- | --- | --- |
| `RIVEN_SESSION_DAYS must be at least 1` | 变量值非法 | 改成大于等于 1 的整数 |
| `RIVEN_MAX_ACCOUNTS must be at least 1` | 变量值非法 | 同上 |
| `RIVEN_FETCH_INTERVAL_MINUTES must be at least 1` | 变量值非法 | 同上 |
| `RIVEN_FETCH_CONCURRENCY must be 1..64` | 超出范围 | 改到 1 至 64 |
| `create data dir` | 数据目录不可写 | 检查卷挂载与目录属主 |
| `open database` | 数据库文件损坏或权限不足 | 从备份恢复 |
| `migrate:` | 表结构与代码不匹配 | 换回匹配的版本，或升级到新版本后重试 |

### 2.2 端口被占用

判据：`bind: address already in use`。

```bash
docker compose down
lsof -i :8080        # 或 Windows: netstat -ano | findstr :8080
```

改映射端口；改了之后 `-health` 探针依赖的 `RIVEN_ADDR` 也要对齐容器内端口。

## 3. 登录与账号

### 3.1 登录后立即跳回登录页

判据：登录成功返回后马上失效。

| 可能原因 | 确认方式 | 处置 |
| --- | --- | --- |
| HTTPS 访问但 `RIVEN_SECURE_COOKIES=false` 或未开代理转发 | 看浏览器是否保存了 cookie | 按 [deploy-docker.md](deploy-docker.md#53-代理后的配置) 设置 |
| 通过代理访问但未设置可信代理 | 应用日志里客户端 IP 全是代理地址 | 设置 `RIVEN_TRUSTED_PROXIES` |
| 浏览器装了两个标签页共用一个会话组 | 复现时可观察到 | 在账号切换器里确认当前会话 |

### 3.2 访问 `/setup` 提示没有令牌

判据：页面提示令牌无效或过期。

| 原因 | 处置 |
| --- | --- |
| 已读过令牌，超时（默认 24 小时） | 重新生成一次性令牌 |
| 令牌已被使用 | 一次性，用后作废；已在初始化流程中的账号直接登录 |

### 3.3 数据接口返回 403 且带 `setupRequired: true`

判据：`code: 1004`。

含义是管理员尚未完成初始化。用初始化令牌访问 `/setup` 提交邮箱与密码，完成后接口恢复。

## 4. 前端显示

### 4.1 首页返回 503

判据：响应体是提示缺少前端构建产物的页面。

原因：`RIVEN_APP_DIR` 与 `RIVEN_WEB_DIR` 都没有 `index.html`。镜像默认只带 `/app`，`/web` 只有在外部挂载时才有。

```bash
docker compose exec riven ls /app/index.html
```

| 结果 | 处置 |
| --- | --- |
| `/app` 缺失 | 重新构建镜像，确认 `webapp` 阶段的 `npm run build` 成功 |
| `/app` 缺失但挂了 `/web` | 设置 `RIVEN_APP_DIR=""` 回退到外部渲染层产物 |
| 两者都缺 | 构建 `webapp/`；镜像本身不再打包第二个前端 |

### 4.2 界面空白，控制台无报错

判据：页面骨架在，数据区域空。

这是最需要警惕的一类：接口返回 200 但内容是 HTML，前端把 HTML 当 JSON 解析得到空数据，且因为状态 200 而不报错。

| 检查 | 命令 | 判据 |
| --- | --- | --- |
| 接口是否返回 JSON | `curl -s -b <cookie> http://<主机>:8080/api/v1/feeds` | 第一字符是 `{` |
| 是否存在兜底误伤 | 直接对比响应头 | 头部是 `text/html` 即为误伤 |

处置：确认调用的路径在 `router.go` 里已注册，且被 `isAPICall` 覆盖。

### 4.3 页面标题还是外部品牌名

判据：浏览器标签显示的是渲染层自带的品牌名，而不是本实例的名称。

只会在挂载了外部渲染层产物（`RIVEN_WEB_DIR`）时出现。仓库不再提供改写该产物元数据的脚本，因此处置方式是把 `RIVEN_APP_DIR` 指回自建前端产物：

```bash
RIVEN_APP_DIR="./webapp/dist" ./dist/riven.exe
```

自建前端的标题写在 `webapp/index.html` 里，随源码一起维护。

### 4.4 退出登录退不出去，刷新后又是登录状态

判据：点退出，页面重载后仍是已登录。

只会在挂载了外部渲染层产物时出现：它的 Service Worker 缓存了 `get-session` 响应，缓存活过 cookie。自建前端不注册 Service Worker，不存在这个问题。

处置：改用自建前端（`RIVEN_APP_DIR` 指向 `webapp/dist`），或在浏览器里清除该站点的 Service Worker。

### 4.5 `/settings` 在浏览器里返回 JSON

判据：直接导航到 `/settings` 得到 `{"code":1000,...}`。

正常行为应该是返回页面外壳。若返回 JSON，说明请求被判定为 API 调用。判定顺序是：`Content-Type` 含 `application/json` 即判为 API；否则 `Accept` 含 `text/html` 判为页面；两者都不满足时看路径是否命中 API 前缀表（见 `router.go` 的 `hasAPIPrefix`）。用浏览器直接导航会带上 `Accept: text/html`，因此不会被误判。

## 5. 抓取

### 5.1 所有源都抓取失败

判据：`/admin/feeds` 中全部源的 `fail_count` 同时上升，错误信息多为超时或连接被拒。

```bash
docker compose exec riven /riven stats
```

| 检查 | 命令 | 判据 |
| --- | --- | --- |
| 容器能否出站 | 在宿主上用同类环境访问同一批源 | 宿主能通、容器不能，即容器网络受限 |

处置：检查容器的 DNS 与出站策略；使用 HTTP 代理时把代理地址配置在容器网络层。

### 5.2 单个源持续失败

| 错误信息关键字 | 含义 | 处置 |
| --- | --- | --- |
| `400` / `403` | 目标站拒绝当前请求 | 确认源地址仍有效；部分站点需要特定 UA |
| `404` | 源地址失效 | 找到新地址后重新订阅 |
| `parse` / `unsupported` | 内容不是 RSS/Atom/JSON Feed | 确认地址指向的是源而不是网页 |
| `timeout` | 超过 `RIVEN_FETCH_TIMEOUT_SECONDS` | 提高超时或确认站点响应速度 |

### 5.3 抓取成功但时间线没有新文章

判据：`/admin/feeds` 显示成功，但条目数不增长。

| 原因 | 判据 | 处置 |
| --- | --- | --- |
| 源确实没有新内容 | 源返回 304 | 无问题 |
| GUID 重复 | 同一 GUID 已存在 | 源自身的 GUID 设计问题，无法在服务端区分 |
| 视图过滤 | 当前视图与源视图不一致 | 切换到对应视图查看 |

## 6. 数据

### 6.1 打开文章报「not found」，列表却正常

判据：列表有内容，点开任意一篇失败。

原因：条目的 ID 是十六进制，客户端只接受 13 至 19 位十进制雪花 ID。

```bash
docker compose stop riven
docker compose run --rm riven /riven backfill-ids --dry-run
docker compose run --rm riven /riven backfill-ids
docker compose start riven
```

必须先跑试运行确认影响行数。命令在单个事务里改写主键与全部外键。

### 6.2 列表摘要里显示 HTML 标签

判据：列表行里出现 `<p>` 之类的字面标签。

原因：`description` 里存的是 HTML，而列表把 `description` 当 Markdown 渲染。

```bash
docker compose exec riven /riven backfill-text --dry-run
docker compose exec riven /riven backfill-text
```

### 6.3 `database is locked`

判据：日志出现 `database is locked`。

| 原因 | 处置 |
| --- | --- |
| 多个进程同时打开同一数据库 | 确认只有一个服务进程；维护子命令需先停服务 |
| 长事务占住写锁 | 停服务后确认 WAL 已合并 |
| 数据库放在网络文件系统上 | 换到本地磁盘 |

连接池已限制为 1，正常情况下不会因为并发连接触发。

## 7. 界面样式

### 7.1 主题完全不生效

判据：页面是渲染层原样。

| 检查 | 命令 | 判据 |
| --- | --- | --- |
| 主题文件可访问 | `curl -s http://<主机>:8080/theme/tokens.css \| head -3` | 有 CSS 内容 |
| 页面是否引入主题 | `curl -s http://<主机>:8080/ \| grep '/theme/'` | 列出十个文件 |
| `RIVEN_THEME_DIR` 是否为空 | 对比 compose 环境变量 | 不为空 |

### 7.2 主题部分生效

判据：部分样式正常，某一块错位或缺失。

原因：DOM 契约失效，通常是渲染层结构变了。

处置：浏览器控制台执行 `Riven.check()`，逐条看哪个契约解析失败或走了 fallback。修复方式见 [docs/architecture/theme.md](../architecture/theme.md#2-契约机制)。

### 7.3 自建前端样式与主题不一致

判据：两套界面的颜色与间距完全不同。

这是预期行为：`theme/` 只作用于兼容前端，自建前端使用自己的 `webapp/src/styles/tokens.css`。两者不是同一套实现。

## 8. 错误信息速查表

| 错误信息 | 来源 | 含义 | 处置 |
| --- | --- | --- | --- |
| `RIVEN_SESSION_DAYS must be at least 1, got N` | 启动校验 | 会话天数非法 | 改为大于等于 1 |
| `RIVEN_MAX_ACCOUNTS must be at least 1, got N` | 启动校验 | 会话组上限非法 | 改为大于等于 1 |
| `RIVEN_FETCH_INTERVAL_MINUTES must be at least 1, got N` | 启动校验 | 抓取间隔非法 | 改为大于等于 1 |
| `RIVEN_FETCH_CONCURRENCY must be 1..64, got N` | 启动校验 | 并发数越界 | 改到 1 至 64 |
| `create data dir <路径>` | 启动 | 数据目录创建失败 | 检查挂载与权限 |
| `open database <路径>` | 启动 | 数据库打开失败 | 检查文件权限与完整性 |
| `migrate: ...` | 启动 | 表结构调整失败 | 版本不匹配或库损坏 |
| `bind: address already in use` | 启动 | 端口被占用 | 换端口或停占用进程 |
| `database is locked` | 运行 | 写锁竞争或长事务 | 见第 6.3 节 |
| `code: 1000` | 接口 | 未登录 | 重新登录 |
| `code: 1004` | 接口 | 管理员未完成初始化 | 走 `/setup` |
| `code: 1404` | 接口 | 该实例没有这个端点 | 确认路径；`/sync/*` 属预期 |
| `code: 1501` | 接口 | 该实例没有公开注册 | 由管理员在 `/admin/users` 创建账号 |
| `Cannot convert undefined or null to object` | 前端控制台 | 接口返回了 `data: null` 而渲染层期望对象 | 对应端点返回空对象而非 null |

## 9. 拿不到结论时的取证顺序

1. `docker compose ps` 与 `docker compose logs --tail=200 riven`。
2. 浏览器开发者工具的 Network 面板，找状态码与响应体的第一字符。
3. `docker compose exec riven /riven stats`，确认数据层是否正常。
4. 若是界面问题，`Riven.check()` 与 `node scripts/inspect.mjs` 给出结构测量结果。
5. 以上都不足以定位时，用 `node scripts/verify.mjs` 跑一遍，确认是否属于集成回归。
