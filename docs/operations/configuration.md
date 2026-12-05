# 配置参考

踪声的全部配置来自环境变量。本文列出每个变量的默认值、取值约束与影响范围。

## 覆盖范围与读者

- 覆盖：17 个环境变量的完整清单、校验规则、部署场景下的推荐配置。
- 读者：部署与维护踪声实例的人。
- 定义位置：`internal/config/config.go`。
- 部署步骤见 [docs/operations/deploy-docker.md](deploy-docker.md)。

## 1. 变量总表

| 变量 | 默认 | 类型 | 说明 |
| --- | --- | --- | --- |
| `HARK_ADDR` | `:8080` | string | 监听地址 |
| `HARK_DATA_DIR` | `data` | 路径 | SQLite 所在目录，备份单位；相对当前工作目录 |
| `HARK_WEB_DIR` | `web` | 路径 | 兼容前端构建产物；相对当前工作目录 |
| `HARK_APP_DIR` | `webapp/dist` | 路径 | 自建前端构建产物；留空则回退到 `HARK_WEB_DIR`；相对当前工作目录 |
| `HARK_THEME_DIR` | `theme` | 路径 | 主题包目录；相对当前工作目录 |
| `HARK_SESSION_DAYS` | `30` | 整数，最小 1 | 登录有效期（天） |
| `HARK_SETUP_TOKEN_HOURS` | `24` | 整数 | 一次性令牌有效期（小时） |
| `HARK_FETCH_INTERVAL_MINUTES` | `120` | 整数，最小 1 | 订阅源默认抓取间隔（分钟） |
| `HARK_FETCH_TIMEOUT_SECONDS` | `15` | 整数 | 单次抓取超时（秒） |
| `HARK_FETCH_CONCURRENCY` | `8` | 整数，取值 1 至 64 | 抓取并发 worker 数 |
| `HARK_ICON_FETCH_ENABLED` | `true` | 布尔 | 是否为没有声明图标的订阅探测站点图标 |
| `HARK_ICON_RETRY_DAYS` | `30` | 整数，最小 1 | 站点明确没有图标后，多少天内不再重试 |
| `HARK_RSSHUB` | `https://rsshub.app` | URL | `rsshub://` 路由前缀展开使用的实例 |
| `HARK_TRUSTED_PROXIES` | 空 | 逗号分隔 | 可信反向代理地址，用于取回真实客户端 IP |
| `HARK_SECURE_COOKIES` | `false` | 布尔 | 会话 cookie 是否加 Secure 标记 |
| `HARK_ALLOW_PRIVATE_FETCH` | `false` | 布尔 | 是否允许出站抓取访问回环、私网与链路本地地址 |
| `HARK_DEBUG` | `false` | 布尔 | 打印 SQL 日志 |

## 2. 路径类变量

### HARK_ADDR

| 项目 | 说明 |
| --- | --- |
| 格式 | `:端口` 或 `主机:端口` |
| 默认 | `:8080` |
| 影响 | `-health` 探针从该值提取端口并改用回环地址 |
| 修改后注意 | 同步修改 `webapp/vite.config.ts` 的开发代理目标 |

### HARK_DATA_DIR

| 项目 | 说明 |
| --- | --- |
| 默认 | `data`，相对当前工作目录；镜像里覆盖为 `/data`，并声明了 `VOLUME` |
| 内容 | `hark.db` 与 WAL 文件 |
| 备份方式 | 备份整个目录，不能只拷 `hark.db` |

默认值是相对路径而不是绝对路径，这是刻意的：在仓库根执行 `./hark stats` 与服务在同一个目录时，两者打开同一个文件。若默认写成 `/data`，Windows 上会解析成 `D:\data`、Linux 上解析成 `/data`，命令看起来执行成功却动的是另一个空库。

相对路径的代价是从别的目录执行会得到另一个库，所以每条维护命令启动时都会打印它实际打开的路径：

```
database: data/hark.db (19 feeds)
```

容器里 `HARK_DATA_DIR=/data` 由 Dockerfile 显式设置，不受这条默认值影响。

### HARK_APP_DIR 与 HARK_WEB_DIR

两者决定服务哪套前端，探测顺序：

1. `HARK_APP_DIR/index.html` 存在 → 用自建前端。
2. 否则 `HARK_WEB_DIR/index.html` 存在 → 用兼容前端。
3. 都不存在 → 返回 503。

| 目标 | 配置 |
| --- | --- |
| 自建前端（默认） | `HARK_APP_DIR=/app` |
| 切回兼容前端 | `HARK_APP_DIR=""`，保证 `HARK_WEB_DIR=/web` |

### HARK_THEME_DIR

指向 `theme/` 目录，服务在 `/theme/` 路径静态提供。置空则不注入主题，兼容前端按原样显示。对自建前端无影响。

## 3. 会话与账号

### HARK_SESSION_DAYS

| 项目 | 说明 |
| --- | --- |
| 默认 | 30 |
| 约束 | 小于 1 时启动失败，报错 `HARK_SESSION_DAYS must be at least 1, got N` |
| 影响 | 会话过期时间 |

### HARK_SETUP_TOKEN_HOURS

| 项目 | 说明 |
| --- | --- |
| 默认 | 24 |
| 用途 | 首次初始化令牌与管理员重发的令牌 |
| 令牌特性 | 一次性使用，过期后需管理员重发 |

## 4. 抓取

### HARK_FETCH_INTERVAL_MINUTES

| 项目 | 说明 |
| --- | --- |
| 默认 | 120 |
| 约束 | 小于 1 时启动失败 |
| 含义 | 新建订阅的默认抓取间隔；单个源可以在订阅里覆盖 |
| 调度粒度 | 调度器每分钟扫描一次到期源 |

### HARK_FETCH_TIMEOUT_SECONDS

| 项目 | 说明 |
| --- | --- |
| 默认 | 15 |
| 影响 | 单次 HTTP 请求超时；超时计入失败并触发退避 |

### HARK_FETCH_CONCURRENCY

| 项目 | 说明 |
| --- | --- |
| 默认 | 8 |
| 约束 | 小于 1 或大于 64 时启动失败，报错 `HARK_FETCH_CONCURRENCY must be 1..64, got N` |
| 影响 | 同时抓取的源数量；过高会给小内存机器带来压力，也更容易触发目标站限流 |

### HARK_ICON_FETCH_ENABLED

| 项目 | 说明 |
| --- | --- |
| 默认 | `true` |
| 影响 | 关闭后完全不探测图标，侧边栏与列表继续用标题首字符兜底，不产生任何额外出站请求。同时关闭 `GET /api/v1/icon` 图片代理（该端点返回 503） |
| 何时关闭 | 出站请求受限的环境，或不想让实例向每个订阅站点发请求 |

### HARK_ICON_RETRY_DAYS

| 项目 | 说明 |
| --- | --- |
| 默认 | 30 |
| 约束 | 小于 1 时启动失败，报错 `HARK_ICON_RETRY_DAYS must be at least 1, got N` |
| 含义 | 探测结论为「站点没有图标」后，隔多少天才再问一次 |
| 与失败的区别 | 网络失败或站点 5xx 走抓取退避重试，不受这个值约束；连续失败 5 次后同样转为「没有图标」 |

### HARK_RSSHUB

| 项目 | 说明 |
| --- | --- |
| 默认 | `https://rsshub.app` |
| 作用 | 把 `rsshub://路由` 形式的订阅展开为该实例上的完整 URL |
| 反向 | 订阅时命中该实例域名的 `https://` 地址会改写为 `rsshub://路由` 再入库，因此换实例只需改这个变量，不必逐条改订阅 |
| 建议 | 公共实例有速率限制，自建后指向自己的实例 |

## 5. 网络与安全

### HARK_TRUSTED_PROXIES

| 项目 | 说明 |
| --- | --- |
| 格式 | 逗号分隔的地址列表，例如 `172.18.0.1,10.0.0.5` |
| 作用 | 让服务信任来自这些地址的 `X-Forwarded-For`，取回真实客户端 IP |
| 何时必需 | 部署在 Caddy、nginx、Traefik 之后 |
| 空值的后果 | 所有请求的来源 IP 都是代理地址，不利于审计 |

### HARK_SECURE_COOKIES

| 项目 | 说明 |
| --- | --- |
| 默认 | `false` |
| 何时改为 true | 通过 HTTPS 提供服务时 |
| 只配代理未配此项的后果 | cookie 缺 Secure 标记，明文传输阶段可被截获 |

### HARK_ALLOW_PRIVATE_FETCH

| 项目 | 说明 |
| --- | --- |
| 默认 | `false` |
| 作用 | 允许订阅抓取、全文提取与图标探测访问回环、私网与链路本地地址 |
| 默认关闭的理由 | 订阅地址是用户输入；不限制时任何已登录账号都能借服务端探测本机与内网，包括云主机元数据地址 |
| 何时改为 true | 订阅源本身就在本机或内网，例如自建 RSSHub、内网 wiki、`127.0.0.1` 上的测试源 |
| 实现位置 | `internal/netguard`，解析后校验并在拨号时二次校验 |

### HARK_DEBUG

| 项目 | 说明 |
| --- | --- |
| 默认 | `false` |
| 作用 | 把 gorm 日志级别调到 Info，打印每条 SQL |
| 生产建议 | 保持关闭；日志量会显著增加 |

## 6. 启动校验

启动时读入全部变量并校验，失败直接退出且不监听端口。校验项：

| 变量 | 规则 | 失败信息 |
| --- | --- | --- |
| `HARK_SESSION_DAYS` | 至少 1 | `HARK_SESSION_DAYS must be at least 1, got N` |
| `HARK_FETCH_INTERVAL_MINUTES` | 至少 1 | `HARK_FETCH_INTERVAL_MINUTES must be at least 1, got N` |
| `HARK_FETCH_CONCURRENCY` | 1 至 64 | `HARK_FETCH_CONCURRENCY must be 1..64, got N` |

完整性检查：

```bash
grep -oE 'HARK_[A-Z_]+' internal/config/config.go | sort -u
```

输出应为 17 个变量，与第 1 节表格一一对应。有差异说明本文或代码有一方过期。

## 7. 场景配置

### 7.1 本机快速验证

```bash
HARK_ADDR=":8099" \
HARK_DATA_DIR="./.testdata/a" \
HARK_APP_DIR="./webapp/dist" \
HARK_WEB_DIR="./web" \
HARK_THEME_DIR="./theme" \
./dist/hark.exe
```

### 7.2 Docker 单机

```yaml
environment:
  HARK_FETCH_INTERVAL_MINUTES: "120"
  HARK_SESSION_DAYS: "30"
  HARK_SECURE_COOKIES: "false"
  HARK_TRUSTED_PROXIES: ""
  HARK_RSSHUB: "https://rsshub.app"
```

### 7.3 反向代理后 + HTTPS

```yaml
environment:
  HARK_SECURE_COOKIES: "true"
  HARK_TRUSTED_PROXIES: "172.18.0.1"
  HARK_RSSHUB: "https://rsshub.example.com"
```

代理侧需要转发 `Host`、`X-Forwarded-For`、`X-Forwarded-Proto`，并把请求体转发到容器 8080 端口。完整代理配置见 [docs/operations/deploy-docker.md](deploy-docker.md#5-反向代理)。

### 7.4 多人共用的资源调优

| 场景 | 建议 |
| --- | --- |
| 订阅数超过数百 | 提高 `HARK_FETCH_CONCURRENCY` 到 16，同时观察内存 |
| 更新频率要求高 | 降低 `HARK_FETCH_INTERVAL_MINUTES`，配合目标站限流情况 |
| 网络慢或目标站响应慢 | 提高 `HARK_FETCH_TIMEOUT_SECONDS` 到 30 |
| 用户按共享终端使用 | 降低 `HARK_SESSION_DAYS` |

## 8. 修改配置后的生效方式

| 部署方式 | 生效方式 |
| --- | --- |
| Docker Compose | 改 `docker-compose.yml` 后 `docker compose up -d`（无需 `--build`） |
| 直接运行二进制 | 重启进程 |
| 派生子进程或 systemd | 修改 unit 文件的 `Environment=` 后 `systemctl restart` |

配置只在启动时读取一次，运行中修改不会生效。
