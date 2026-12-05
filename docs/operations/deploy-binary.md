# 不用 Docker 的编译与运行

直接编译 Go 二进制并在本机运行，适合开发、调试与不需要容器的部署。

## 覆盖范围与读者

- 覆盖：编译前置条件、构建命令、运行方式、前端构建、开发模式、验收判据。
- 读者：本机开发或需要脱离容器调试的人。
- 容器部署见 [docs/operations/deploy-docker.md](deploy-docker.md)。

## 1. 前置条件

| 项目 | 版本要求 | 验证命令 |
| --- | --- | --- |
| Go | 1.26 或以上 | `go version` |
| Node.js | 22 或以上（只在需要改自建前端时） | `node -v` |
| 已构建的前端 | `webapp/dist/index.html` 存在 | `ls webapp/dist/index.html` |

SQLite 驱动是纯 Go 实现，因此不需要 CGO、不需要本地 C 编译器。

## 2. 编译

```bash
go build -o dist/hark.exe ./cmd/hark
```

| 项目 | 说明 |
| --- | --- |
| 产物 | `dist/hark.exe`，约 28 MB |
| 版本控制 | `dist/` 已在 `.gitignore` 中排除 |
| 交叉编译 | `GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o hark ./cmd/hark` |

`-trimpath -ldflags="-s -w"` 去掉构建路径与调试符号，容器镜像使用这一组参数。

## 3. 运行

在仓库根执行，全部路径都有相对当前工作目录的默认值，不需要任何变量：

```bash
./dist/hark.exe
```

默认读 `data/`、`theme/`、`webapp/dist`。要换端口或换数据目录时再显式覆盖：

```bash
HARK_ADDR=":8099" HARK_DATA_DIR="./.testdata/a" ./dist/hark.exe
```

| 变量 | 默认 | 作用 |
| --- | --- | --- |
| `HARK_ADDR` | `:8080` | 监听端口 |
| `HARK_DATA_DIR` | `data` | 数据目录；指向别处便于删除重建 |
| `HARK_APP_DIR` | `webapp/dist` | 自建前端产物；不存在时自动回退到 `HARK_WEB_DIR` |
| `HARK_WEB_DIR` | `web` | 兼容前端产物；只在本仓库之外准备好该目录时才需要设置 |
| `HARK_THEME_DIR` | `theme` | 主题包 |

路径默认相对当前工作目录，所以服务与维护子命令必须从同一个目录启动，否则会打开两个不同的数据库。子命令每次都会打印它实际打开的路径，见 [docs/reference/cli.md](../reference/cli.md)。

首次启动会打印初始化令牌，浏览器打开 `http://127.0.0.1:8099/setup` 完成初始化。

## 4. 前端构建

### 4.1 自建前端

```bash
cd webapp
npm install
npm run build
```

`build` 先执行 `tsc -b`（类型检查，失败即中断），再执行 `vite build`，产物在 `webapp/dist`。

### 4.2 兼容前端（可选）

本项目只自带一个前端：`webapp/` 编译出的 `webapp/dist`。若还要挂载旧渲染层，需要在本仓库之外准备好它的构建产物目录，然后把 `HARK_WEB_DIR` 指过去。仓库不再提供检出或刷新该产物的脚本，也不把产物纳入版本控制。

## 5. 开发模式

前后端分开跑，前端热更新：

```bash
# 终端 1：后端，固定 8080
HARK_ADDR=":8080" HARK_DATA_DIR="./.demo" ./dist/hark.exe

# 终端 2：前端开发服务器
cd webapp && npm run dev
```

访问 `http://127.0.0.1:5273`。开发服务器的代理目标写死在 `webapp/vite.config.ts` 里，指向 `http://127.0.0.1:8080`；改了后端端口需要同步改代理。

代理覆盖的路径前缀：`/api`、`/better-auth`、`/account`、`/subscriptions`、`/entries`、`/reads`、`/lists`、`/categories`、`/feeds`、`/setup`。新增根级接口路径时同步加入该列表，否则开发模式下请求会 404。

## 6. 验收判据

| 检查项 | 命令 | 通过判据 |
| --- | --- | --- |
| 编译 | `go build -o dist/hark.exe ./cmd/hark` | 退出码 0 |
| 静态检查 | `go vet ./...` | 无输出 |
| 单元测试 | `go test ./...` | 全部 `ok` |
| 端到端验收 | `node scripts/verify.mjs` | 输出 `verified — 183 checks passed` |
| 服务可达 | `curl -sI http://127.0.0.1:8099/health` | 200 |
| 探针 | `HARK_ADDR=":8099" ./dist/hark.exe -health` | 退出码 0 |

`verify.mjs` 会自己起进程与假源，不需要手工启动服务，也不访问外网。

## 7. 停止与清理

| 目标 | 操作 |
| --- | --- |
| 正常停止 | Ctrl+C，进程优雅关闭 |
| 清空数据重来 | 停止后删除 `HARK_DATA_DIR` 目录 |
| 只切回旧界面 | `HARK_APP_DIR=""` 且 `HARK_WEB_DIR` 指向外部准备的产物目录，重启 |

删除数据目录前确认绝对路径是本机工作区内的目录，不要对生产数据执行。

## 8. 常见失败

| 现象 | 原因 | 处置 |
| --- | --- | --- |
| 编译报 `go.mod requires go >= 1.26` | Go 版本过低 | 升级 Go |
| 启动报 `migrate: ...` | 数据库结构与代码不匹配 | 备份后查看错误详情，参见 [docs/operations/troubleshooting.md](troubleshooting.md) |
| 访问首页 503 | 没有可用的前端构建产物 | 在 `webapp/` 下执行 `npm run build`，或把 `HARK_APP_DIR` 指向已有的产物目录 |
| 前端页面能开但接口 404 | 开发服务器代理未覆盖该路径 | 补充 `webapp/vite.config.ts` 的代理配置 |
| `npm run build` 报类型错误 | TypeScript 严格模式未通过 | 修类型，不要放宽 `tsconfig.json` |
