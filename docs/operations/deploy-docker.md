# Docker 部署

用 Docker Compose 把 riven 部署到服务器，得到网页可访问的 RSS 阅读器。本文覆盖镜像构成、首次初始化、反向代理与升级。

## 覆盖范围与读者

- 覆盖：镜像构成、部署前置条件、首次初始化流程、反向代理配置、升级与回滚、验收判据。
- 读者：要把 riven 部署到服务器的人。
- 不用 Docker 的方式见 [docs/operations/deploy-binary.md](deploy-binary.md)；变量说明见 [docs/operations/configuration.md](configuration.md)。

## 1. 镜像构成

镜像分三个阶段构建，最终镜像不含构建工具：

| 阶段 | 基础镜像 | 产出 |
| --- | --- | --- |
| `webapp` | `node:22-alpine` | 自建前端编译产物 `/app/dist` |
| `server` | `golang:1.26-alpine` | 静态二进制 `/riven`（`CGO_ENABLED=0`） |
| 运行阶段 | `gcr.io/distroless/static-debian12:nonroot` | 上述两者 + `web/` + `theme/` |

运行镜像里没有 shell、没有包管理器、没有 libc 依赖。可执行文件只有 `/riven`，因此探活由二进制自身的 `-health` 完成。

镜像内的目录：

| 路径 | 内容 | 来源 |
| --- | --- | --- |
| `/riven` | 服务二进制 | `server` 阶段构建 |
| `/app` | 自建前端产物 | `webapp` 阶段构建 |
| `/web` | 兼容前端产物 | 构建上下文中的 `web/` |
| `/theme` | 主题包 | 构建上下文中的 `theme/` |
| `/data` | SQLite 与运行时状态 | 卷，持久化 |

## 2. 前置条件

| 项目 | 要求 |
| --- | --- |
| Docker | 支持 BuildKit 的版本，能读 `# syntax=docker/dockerfile:1` |
| Docker Compose | v2 |
| 网络 | 部署主机能访问 Docker Hub、gcr.io，以及镜像构建时的 Go 模块代理 |
| 磁盘 | 镜像约 30 MB 级别，数据目录随文章数增长 |
| 端口 | 默认 8080，可改 |

## 3. 部署步骤

### 3.1 上传部署单元

仓库根目录就是完整的部署单元。`web/` 已包含渲染层构建产物，`webapp/` 在镜像构建时编译，不需要在服务器上准备 Node 环境。

```bash
scp -r riven/ user@server:~/
```

上传内容不含 `repo/`、`electron-runtime/`、`.testdata/`、`.demo/`、`dist/`（已在 `.gitignore` 中排除）。

### 3.2 构建并启动

```bash
cd ~/riven
docker compose up -d --build
```

### 3.3 取首次令牌

```bash
docker compose logs riven | grep token
```

日志中会打印一条一次性初始化令牌。

### 3.4 完成初始化

浏览器访问 `http://<服务器地址>:8080/setup`，粘贴令牌，设置真实邮箱与密码。

初始化完成前，任何数据接口都返回 403 并带 `setupRequired: true`。

## 4. 首次初始化的账号模型

| 项目 | 说明 |
| --- | --- |
| 初始账号 | 首次启动自动创建 `admin@example.com` |
| 初始凭据 | 只有一次性令牌，**没有默认密码** |
| 令牌特性 | 24 小时有效（可通过 `RIVEN_SETUP_TOKEN_HOURS` 调整），只能用一次 |
| 强制步骤 | 登录后必须改邮箱并设密码，不能跳过 |
| 令牌丢失 | 在数据库所在主机用管理员身份重发令牌，见 [docs/reference/cli.md](../reference/cli.md) |

新增普通用户由管理员在 `/admin/users` 创建，同样只发一次性令牌，不放密码。

## 5. 反向代理

必须配置的场景：需要 HTTPS、需要域名、需要在 80 或 443 端口提供服务。

### 5.1 Caddy

```caddyfile
rss.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

Caddy 自动处理 HTTPS 与转发头。容器部署时把 `127.0.0.1:8080` 换成容器名与端口，例如 `riven:8080`。

### 5.2 nginx

```nginx
server {
    listen 443 ssl;
    server_name rss.example.com;

    ssl_certificate     /etc/ssl/certs/rss.example.com.pem;
    ssl_certificate_key /etc/ssl/private/rss.example.com.key;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

### 5.3 代理后的配置

| 变量 | 设置 | 原因 |
| --- | --- | --- |
| `RIVEN_SECURE_COOKIES` | `true` | cookie 只在 HTTPS 下发送 |
| `RIVEN_TRUSTED_PROXIES` | 代理的地址 | 取回真实客户端 IP |

代理未转发 `Host` 时，服务生成的链接会指向容器内部地址。

## 6. 升级

```bash
cd ~/riven
# 替换代码或拉取新版本
docker compose up -d --build
```

升级不涉及数据迁移操作：进程启动时自动执行 `AutoMigrate`。升级前先备份，见 [docs/operations/backup-restore.md](backup-restore.md)。

## 7. 回滚

| 场景 | 操作 |
| --- | --- |
| 只回滚镜像 | 改回旧镜像标签后 `docker compose up -d` |
| 代码回滚 | `git checkout <旧提交>` 后重新 `--build` |
| 数据回滚 | 停服务，用备份覆盖 `/data`，再启动 |
| 只想切回旧界面 | `RIVEN_APP_DIR=""`，重启，不重建镜像 |

## 8. 验收判据

部署完成后逐项确认：

| 检查项 | 命令 | 通过判据 |
| --- | --- | --- |
| 容器在跑 | `docker compose ps` | 状态为 `running`，healthcheck 为 `healthy` |
| 探针可用 | `docker compose ps` 的 health 列 | `healthy` |
| 首页可访问 | `curl -sI http://<主机>:8080/` | 200 |
| 健康接口 | `curl -s http://<主机>:8080/health` | 200，返回健康状态 |
| 初始化页 | 浏览器打开 `/setup` | 页面可输入令牌 |
| 主题生效 | `curl -s http://<主机>:8080/ \| grep '/theme/'` | 列出十个主题文件（使用兼容前端时） |
| 数据持久化 | 重启容器后登录 | 会话与订阅仍在 |

healthcheck 由 `docker-compose.yml` 定义，间隔 30 秒，超时 5 秒，重试 3 次，启动后等待 10 秒。

## 9. 部署后的日常操作

| 操作 | 命令 |
| --- | --- |
| 看日志 | `docker compose logs -f riven` |
| 重启 | `docker compose restart riven` |
| 停服务 | `docker compose stop riven` |
| 进容器执行子命令 | `docker compose exec riven /riven stats` |
| 备份数据 | 见 [docs/operations/backup-restore.md](backup-restore.md) |

容器内没有 shell，因此 `exec` 只能直接调用二进制。

## 10. 常见失败

| 现象 | 原因 | 处置 |
| --- | --- | --- |
| `docker compose up` 报端口占用 | 宿主 8080 已被占用 | 改映射端口或停掉占用进程 |
| healthcheck 一直 `starting` | 进程启动失败，看日志 | `docker compose logs riven` |
| 访问首页 503 | 两套前端目录都不在，或构建产物缺失 | 检查镜像内 `/app` 与 `/web` 是否存在 |
| 登录后立即掉线 | 通过 HTTPS 访问但 `RIVEN_SECURE_COOKIES=false`，或反之 | 按第 5.3 节对齐 |
| 抓取全部失败 | 容器内出站网络受限 | 在容器内验证出站连通性，参见 [docs/operations/troubleshooting.md](troubleshooting.md) |

完整的错误码速查表见 [docs/operations/troubleshooting.md](troubleshooting.md)。
