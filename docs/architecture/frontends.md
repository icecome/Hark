# 两套前端的并存与切换

本文说明 riven 同时支持的两套前端：本项目自建的 `webapp/`，以及兼容前端的构建产物 `web/`。包括选择规则、请求落到哪一套、切换方法以及各自的约束。

## 覆盖范围与读者

- 覆盖：选择规则、各自的技术栈与目录、切换方法、共同约束、构建与部署差异。
- 读者：要改前端、或要决定部署哪套界面的开发者。
- 接口层：自建前端读 [docs/api/v1.md](../api/v1.md)；兼容前端读 [docs/api/compat.md](../api/compat.md)。

## 1. 选择规则

服务启动时按固定顺序探测，只有一处判断：

```
RIVEN_APP_DIR 存在且其中有 index.html
        ├── 是 → 使用自建前端，mountApp()，探测到此结束
        └── 否 → 继续
RIVEN_WEB_DIR 存在且其中有 index.html
        ├── 是 → 使用兼容前端，由 NoRoute 兜底服务
        └── 否 → 返回 503，页面提示缺少构建产物
```

实现位置：`internal/handlers/router.go` 的 `mountShell`。

| 配置 | 实际界面 |
| --- | --- |
| `RIVEN_APP_DIR=/app`（镜像默认） | 自建前端 |
| `RIVEN_APP_DIR=""` 且 `RIVEN_WEB_DIR=/web` | 兼容前端 + `theme/` |
| 两者都不可用 | HTTP 503 |

镜像里两者都在，Dockerfile 构建阶段编译 `webapp/` 并把产物放到 `/app`，同时把 `web/` 复制到 `/web`。因此镜像默认启用自建前端，回退到旧界面只需改一个环境变量，不用重新构建镜像。

## 2. 自建前端 webapp

| 项目 | 取值 |
| --- | --- |
| 位置 | `webapp/` |
| 技术栈 | React 19 + TypeScript 5.7 + Vite 6 |
| 状态管理 | 组件内 state + 自定义 hook，不引入全局 store |
| 样式 | CSS 变量（`webapp/src/styles/tokens.css`）+ 语义类名，不使用 Tailwind |
| HTML 净化 | `dompurify`，入口在 `webapp/src/lib/sanitize.ts` |
| 接口调用 | 全部相对路径，同源，无双前缀区分 |
| 开发端口 | 5273，`vite.config.ts` 把 API 前缀代理到 `127.0.0.1:8080` |

### 2.1 目录

```
webapp/src/
├── App.tsx              应用壳：三栏布局、路由、数据加载
├── api.ts               HTTP 层与全部类型定义
├── main.tsx             挂载入口
├── components/          界面组件（20 个）
├── hooks/               自定义 hook：外观、列宽、右键菜单、路由
├── lib/                 纯逻辑：账号存储、格式化、净化、选择、视图
├── screens/             整页级界面（登录页）
└── styles/              全局样式与设计令牌
```

### 2.2 构建

```bash
cd webapp
npm install
npm run build
```

`build` 脚本先跑 `tsc -b` 再做 `vite build`，类型不通过就中断。产物在 `webapp/dist`，该目录不入版本控制。

### 2.3 开发

```bash
# 终端 1：后端
RIVEN_ADDR=":8080" ./dist/riven.exe

# 终端 2：前端
cd webapp && npm run dev
```

访问 `http://127.0.0.1:5273`。改了 `RIVEN_ADDR` 时同步修改 `webapp/vite.config.ts` 的 `server.proxy` 目标。

## 3. 兼容前端 web（可选）

| 项目 | 取值 |
| --- | --- |
| 位置 | 任意目录，由 `RIVEN_WEB_DIR` 指定；默认值 `/web` 只在镜像或外部挂载里才有 |
| 来源 | 第三方渲染层仓库的纯 Web 构建输出，在本仓库之外准备 |
| 更新方式 | 本仓库不提供脚本；产物由使用者自行构建与更新 |
| 外观改造 | 通过 `theme/` 注入，不改构建产物 |

仓库只自带一个前端：`webapp/` 编译出的产物。兼容前端是回退路径，存在与否不影响构建与验收。

### 3.1 服务方式

`web/` 不是用通配路由挂载的：`router.go` 用 `NoRoute` 兜底。原因是 Gin 无法在已有显式路由旁边再挂一个 catch-all，且渲染层会产出 `/assets`、`/vendor`、`/locales` 等多个子目录，硬编码目录清单曾在早期导致白屏。

兜底逻辑按顺序判断：

1. 请求路径形如 API 调用 → 返回 JSON 404，不返回 HTML 外壳。
2. 请求路径对应构建产物里的真实文件 → 从磁盘返回。
3. 路径带扩展名且不是 `.html` → 404。
4. 其余页面路径 → 返回 `index.html`，并按需注入主题文件。

第 1 条是必需的：把一个未实现的接口回成 200 加 HTML，客户端会把 HTML 当 JSON 解析，得到空数据且永远不报错，界面显示的空状态看起来像真实数据。

## 4. 切换方法

| 目标 | 操作 | 是否需要重新构建 |
| --- | --- | --- |
| 默认用自建前端 | 保持 `RIVEN_APP_DIR` 指向编译产物目录 | 否 |
| 切回兼容前端 | 设置 `RIVEN_APP_DIR=""`，确认 `RIVEN_WEB_DIR` 指向 `web/` | 否 |
| 同时维护两套 | 两处目录都存在，靠环境变量切换 | 否 |
| 彻底移除旧界面 | 删除 `web/`，镜像体积减少约 27 MB | 需要重新构建镜像 |

验证切换是否生效：

```bash
curl -s http://127.0.0.1:8080/ | head -5
```

自建前端的 `index.html` 只有 `<div id="root">` 与 Vite 注入的 module 脚本；兼容前端的 `index.html` 带有大量 `<meta>`、`manifest.webmanifest` 引用与主题 `<link>`。

## 5. 共同约束

| 约束 | 原因 | 违反后果 |
| --- | --- | --- |
| 两套前端共用同一批数据表 | 保留回退路径 | 字段语义冲突时必须由服务端转换，不能让前端互相迁就 |
| 接口一律相对路径 | 同源部署，无跨域 | 绝对地址会把部署主机的端口写死 |
| 登录凭据只有 cookie | 服务端不把令牌交给 JavaScript | 用 localStorage 存凭据会被 XSS 直接取走 |
| 不改兼容前端的产物文件 | 重新构建会覆盖 | 改动丢失 |
| 主题只通过 `theme/` 注入 | 与构建产物物理隔离 | 升级渲染层时丢主题 |

## 6. 构建与部署差异

| 维度 | webapp | web（可选） |
| --- | --- | --- |
| 是否入版本控制 | 源码入库，产物不入库 | 源码不在本仓库，产物不入库 |
| 构建依赖 | 只需 Node 22 | 需要第三方渲染层单仓检出的完整安装，体积与耗时都显著更高 |
| 构建时机 | Dockerfile 的 `webapp` 阶段每次构建都编译 | 本仓库之外自行准备 |
| 更新频率 | 每次改前端代码 | 只在同步外部渲染层版本时 |

镜像只打包 `webapp` 的产物。兼容前端需要时用 `RIVEN_WEB_DIR` 指到外部目录，缺省情况下服务端直接使用自建前端。
