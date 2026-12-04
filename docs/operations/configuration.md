# 配置参考

riven 的全部配置来自环境变量。本文列出每个变量的默认值、取值约束与影响范围。

## 覆盖范围与读者

- 覆盖：15 个环境变量的完整清单、校验规则、部署场景下的推荐配置。
- 读者：部署与维护 riven 实例的人。
- 定义位置：`internal/config/config.go`。
- 部署步骤见 [docs/operations/deploy-docker.md](deploy-docker.md)。

## 1. 变量总表

| 变量 | 默认 | 类型 | 说明 |
| --- | --- | --- | --- |
| `RIVEN_ADDR` | `:8080` | string | 监听地址 |
| `RIVEN_DATA_DIR` | `/data` | 路径 | SQLite 所在目录，备份单位 |
| `RIVEN_WEB_DIR` | `/web` | 路径 | 兼容前端构建产物 |
| `RIVEN_APP_DIR` | `/app` | 路径 | 自建前端构建产物；留空则回退到 `RIVEN_WEB_DIR` |
| `RIVEN_THEME_DIR` | `/theme` | 路径 | 主题包目录 |
| `RIVEN_SESSION_DAYS` | `30` | 整数，最小 1 | 登录有效期（天） |
| `RIVEN_MAX_ACCOUNTS` | `8` | 整数，最小 1 | 一个浏览器会话组可保存的登录数上限 |
| `RIVEN_SETUP_TOKEN_HOURS` | `24` | 整数 | 一次性令牌有效期（小时） |
| `RIVEN_FETCH_INTERVAL_MINUTES` | `120` | 整数，最小 1 | 订阅源默认抓取间隔（分钟） |
| `RIVEN_FETCH_TIMEOUT_SECONDS` | `15` | 整数 | 单次抓取超时（秒） |
| `RIVEN_FETCH_CONCURRENCY` | `8` | 整数，取值 1 至 64 | 抓取并发 worker 数 |
| `RIVEN_ICON_FETCH_ENABLED` | `true` | 布尔 | 是否为没有声明图标的订阅探测站点图标 |
| `RIVEN_ICON_RETRY_DAYS` | `30` | 整数，最小 1 | 站点明确没有图标后，多少天内不再重试 |
| `RIVEN_RSSHUB` | `https://rsshub.app` | URL | `rsshub://` 路由前缀展开使用的实例 |
| `RIVEN_TRUSTED_PROXIES` | 空 | 逗号分隔 | 可信反向代理地址，用于取回真实客户端 IP |
| `RIVEN_SECURE_COOKIES` | `false` | 布尔 | 会话 cookie 是否加 Secure 标记 |
| `RIVEN_DEBUG` | `false` | 布尔 | 打印 SQL 日志 |

## 2. 路径类变量

### RIVEN_ADDR

| 项目 | 说明 |
| --- | --- |
| 格式 | `:端口` 或 `主机:端口` |
| 默认 | `:8080` |
| 影响 | `-health` 探针从该值提取端口并改用回环地址 |
| 修改后注意 | 同步修改 `webapp/vite.config.ts` 的开发代理目标 |

### RIVEN_DATA_DIR

| 项目 | 说明 |
| --- | --- |
| 默认 | `/data`，镜像内已声明 `VOLUME` |
| 内容 | `riven.db` 与 WAL 文件 |
| 备份方式 | 备份整个目录，不能只拷 `riven.db` |

### RIVEN_APP_DIR 与 RIVEN_WEB_DIR

两者决定服务哪套前端，探测顺序：

1. `RIVEN_APP_DIR/index.html` 存在 → 用自建前端。
2. 否则 `RIVEN_WEB_DIR/index.html` 存在 → 用兼容前端。
3. 都不存在 → 返回 503。

| 目标 | 配置 |
| --- | --- |
| 自建前端（默认） | `RIVEN_APP_DIR=/app` |
| 切回兼容前端 | `RIVEN_APP_DIR=""`，保证 `RIVEN_WEB_DIR=/web` |

### RIVEN_THEME_DIR

指向 `theme/` 目录，服务在 `/theme/` 路径静态提供。置空则不注入主题，兼容前端按原样显示。对自建前端无影响。

## 3. 会话与账号

### RIVEN_SESSION_DAYS

| 项目 | 说明 |
| --- | --- |
| 默认 | 30 |
| 约束 | 小于 1 时启动失败，报错 `RIVEN_SESSION_DAYS must be at least 1, got N` |
| 影响 | 会话过期时间；切换器里的每条记录独立计时 |

### RIVEN_MAX_ACCOUNTS

| 项目 | 说明 |
| --- | --- |
| 默认 | 8 |
| 约束 | 小于 1 时启动失败 |
| 含义 | 一个浏览器会话组里可以保存、可切回的登录数上限，不是站点的用户数上限 |
| 暴露方式 | 响应头 `X-Riven-Max-Accounts` |

### RIVEN_SETUP_TOKEN_HOURS

| 项目 | 说明 |
| --- | --- |
| 默认 | 24 |
| 用途 | 首次初始化令牌与管理员重发的令牌 |
| 令牌特性 | 一次性使用，过期后需管理员重发 |

## 4. 抓取

### RIVEN_FETCH_INTERVAL_MINUTES

| 项目 | 说明 |
| --- | --- |
| 默认 | 120 |
| 约束 | 小于 1 时启动失败 |
| 含义 | 新建订阅的默认抓取间隔；单个源可以在订阅里覆盖 |
| 调度粒度 | 调度器每分钟扫描一次到期源 |

### RIVEN_FETCH_TIMEOUT_SECONDS

| 项目 | 说明 |
| --- | --- |
| 默认 | 15 |
| 影响 | 单次 HTTP 请求超时；超时计入失败并触发退避 |

### RIVEN_FETCH_CONCURRENCY

| 项目 | 说明 |
| --- | --- |
| 默认 | 8 |
| 约束 | 小于 1 或大于 64 时启动失败，报错 `RIVEN_FETCH_CONCURRENCY must be 1..64, got N` |
| 影响 | 同时抓取的源数量；过高会给小内存机器带来压力，也更容易触发目标站限流 |

### RIVEN_ICON_FETCH_ENABLED

| 项目 | 说明 |
| --- | --- |
| 默认 | `true` |
| 影响 | 关闭后完全不探测图标，侧边栏与列表继续用标题首字符兜底，不产生任何额外出站请求 |
| 何时关闭 | 出站请求受限的环境，或不想让实例向每个订阅站点发请求 |

### RIVEN_ICON_RETRY_DAYS

| 项目 | 说明 |
| --- | --- |
| 默认 | 30 |
| 约束 | 小于 1 时启动失败，报错 `RIVEN_ICON_RETRY_DAYS must be at least 1, got N` |
| 含义 | 探测结论为「站点没有图标」后，隔多少天才再问一次 |
| 与失败的区别 | 网络失败或站点 5xx 走抓取退避重试，不受这个值约束；连续失败 5 次后同样转为「没有图标」 |

### RIVEN_RSSHUB

| 项目 | 说明 |
| --- | --- |
| 默认 | `https://rsshub.app` |
| 作用 | 把 `rsshub://路由` 形式的订阅展开为该实例上的完整 URL |
| 反向 | 订阅时命中该实例域名的 `https://` 地址会改写为 `rsshub://路由` 再入库，因此换实例只需改这个变量，不必逐条改订阅 |
| 建议 | 公共实例有速率限制，自建后指向自己的实例 |

## 5. 网络与安全

### RIVEN_TRUSTED_PROXIES

| 项目 | 说明 |
| --- | --- |
| 格式 | 逗号分隔的地址列表，例如 `172.18.0.1,10.0.0.5` |
| 作用 | 让服务信任来自这些地址的 `X-Forwarded-For`，取回真实客户端 IP |
| 何时必需 | 部署在 Caddy、nginx、Traefik 之后 |
| 空值的后果 | 所有请求的来源 IP 都是代理地址，不利于审计 |

### RIVEN_SECURE_COOKIES

| 项目 | 说明 |
| --- | --- |
| 默认 | `false` |
| 何时改为 true | 通过 HTTPS 提供服务时 |
| 只配代理未配此项的后果 | cookie 缺 Secure 标记，明文传输阶段可被截获 |

### RIVEN_DEBUG

| 项目 | 说明 |
| --- | --- |
| 默认 | `false` |
| 作用 | 把 gorm 日志级别调到 Info，打印每条 SQL |
| 生产建议 | 保持关闭；日志量会显著增加 |

## 6. 启动校验

启动时读入全部变量并校验，失败直接退出且不监听端口。校验项：

| 变量 | 规则 | 失败信息 |
| --- | --- | --- |
| `RIVEN_SESSION_DAYS` | 至少 1 | `RIVEN_SESSION_DAYS must be at least 1, got N` |
| `RIVEN_MAX_ACCOUNTS` | 至少 1 | `RIVEN_MAX_ACCOUNTS must be at least 1, got N` |
| `RIVEN_FETCH_INTERVAL_MINUTES` | 至少 1 | `RIVEN_FETCH_INTERVAL_MINUTES must be at least 1, got N` |
| `RIVEN_FETCH_CONCURRENCY` | 1 至 64 | `RIVEN_FETCH_CONCURRENCY must be 1..64, got N` |

完整性检查：

```bash
grep -oE 'RIVEN_[A-Z_]+' internal/config/config.go | sort -u
```

输出应为 15 个变量，与第 1 节表格一一对应。有差异说明本文或代码有一方过期。

## 7. 场景配置

### 7.1 本机快速验证

```bash
RIVEN_ADDR=":8099" \
RIVEN_DATA_DIR="./.testdata/a" \
RIVEN_APP_DIR="./webapp/dist" \
RIVEN_WEB_DIR="./web" \
RIVEN_THEME_DIR="./theme" \
./dist/riven.exe
```

### 7.2 Docker 单机

```yaml
environment:
  RIVEN_FETCH_INTERVAL_MINUTES: "120"
  RIVEN_SESSION_DAYS: "30"
  RIVEN_SECURE_COOKIES: "false"
  RIVEN_TRUSTED_PROXIES: ""
  RIVEN_RSSHUB: "https://rsshub.app"
```

### 7.3 反向代理后 + HTTPS

```yaml
environment:
  RIVEN_SECURE_COOKIES: "true"
  RIVEN_TRUSTED_PROXIES: "172.18.0.1"
  RIVEN_RSSHUB: "https://rsshub.example.com"
```

代理侧需要转发 `Host`、`X-Forwarded-For`、`X-Forwarded-Proto`，并把请求体转发到容器 8080 端口。完整代理配置见 [docs/operations/deploy-docker.md](deploy-docker.md#5-反向代理)。

### 7.4 多人共用的资源调优

| 场景 | 建议 |
| --- | --- |
| 订阅数超过数百 | 提高 `RIVEN_FETCH_CONCURRENCY` 到 16，同时观察内存 |
| 更新频率要求高 | 降低 `RIVEN_FETCH_INTERVAL_MINUTES`，配合目标站限流情况 |
| 网络慢或目标站响应慢 | 提高 `RIVEN_FETCH_TIMEOUT_SECONDS` 到 30 |
| 用户按共享终端使用 | 降低 `RIVEN_SESSION_DAYS`，降低 `RIVEN_MAX_ACCOUNTS` |

## 8. 修改配置后的生效方式

| 部署方式 | 生效方式 |
| --- | --- |
| Docker Compose | 改 `docker-compose.yml` 后 `docker compose up -d`（无需 `--build`） |
| 直接运行二进制 | 重启进程 |
| 派生子进程或 systemd | 修改 unit 文件的 `Environment=` 后 `systemctl restart` |

配置只在启动时读取一次，运行中修改不会生效。
