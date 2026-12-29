# 前端结构

本文说明踪声唯一的前端 `webapp/`：目录结构、构建方式、请求落点与约束。兼容前端与 `theme/` 已删除，不再有第二套界面或环境变量切换。

## 覆盖范围与读者

- 覆盖：服务方式、技术栈与目录、构建与开发、请求落点、约束。
- 读者：要改前端的开发者。
- 接口层：前端读 [docs/api/v1.md](../api/v1.md)；根级兼容接口见 [docs/api/compat.md](../api/compat.md)。
- 视觉规范：[docs/design/design-system.md](../design/design-system.md)。

## 1. 服务方式

服务端只按一个规则探测前端目录：

```
HARK_APP_DIR/index.html 存在
        ├── 是 → mountApp() 服务前端产物
        └── 否 → 返回 503，页面提示缺少构建产物
```

实现位置：`internal/handlers/router.go` 的 `mountShell`。

| 配置 | 实际界面 |
| --- | --- |
| `HARK_APP_DIR=/app`（镜像默认） | 前端产物 |
| `HARK_APP_DIR` 缺失或其中没有 `index.html` | HTTP 503 说明页 |

镜像里只有这一套前端：Dockerfile 在构建阶段编译 `webapp/` 并把产物放到 `/app`。

## 2. 技术栈与目录

| 项目 | 取值 |
| --- | --- |
| 位置 | `webapp/` |
| 技术栈 | React 19 + TypeScript 5.7 + Vite 6 |
| 状态管理 | 组件内 state + 自定义 hook，不引入全局 store |
| 样式 | CSS 变量（`webapp/src/styles/tokens.css`）+ 语义类名，不使用 Tailwind |
| 图标 | Remix Icon（70 glyph / 54 `Icon*`），由 `scripts/icons.mjs` 生成到 `webapp/src/components/remix-icons.tsx` |
| HTML 净化 | `dompurify`，入口在 `webapp/src/lib/sanitize.ts` |
| 接口调用 | 全部相对路径，同源，无双前缀区分 |
| 开发端口 | 5273，`vite.config.ts` 把 API 前缀代理到 `127.0.0.1:8080` |

### 2.1 目录

```
webapp/src/
├── App.tsx              应用壳：三栏/两栏外壳、路由、数据加载
├── api.ts               HTTP 层与全部类型定义
├── main.tsx             挂载入口
├── components/          界面组件（含统一弹窗调度 DialogHost、灯箱与播放器浮层）
├── hooks/               自定义 hook：外观、列宽、右键菜单、路由、触底加载
├── lib/                 纯逻辑：格式化、净化、选择、视图、排序、媒体地址解析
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
HARK_ADDR=":8080" ./dist/hark.exe

# 终端 2：前端
cd webapp && npm run dev
```

访问 `http://127.0.0.1:5273`。改了 `HARK_ADDR` 时同步修改 `webapp/vite.config.ts` 的 `server.proxy` 目标。

## 3. 请求落点

`router.go` 用 `NoRoute` 兜底。原因是 Gin 无法在已有显式路由旁边再挂一个 catch-all，前端产物也带有 `/assets` 等子目录。

兜底逻辑按顺序判断：

1. 请求路径形如 API 调用 → 返回 JSON 404，不返回 HTML 外壳。
2. 请求路径对应构建产物里的真实文件 → 从磁盘返回。
3. 路径带扩展名且不是 `.html` → 404。
4. 其余页面路径 → 返回 `index.html`。

第 1 条是必需的：把一个未实现的接口回成 200 加 HTML，客户端会把 HTML 当 JSON 解析，得到空数据且永远不报错，界面显示的空状态看起来像真实数据。

API 调用的识别规则（`isAPICall`），按顺序判断：

| 顺序 | 条件 | 判定 |
| --- | --- | --- |
| 1 | `Content-Type` 含 `application/json` | 是 API 调用 |
| 2 | `Accept` 含 `text/html` | 不是 API 调用 |
| 3 | 路径命中 `hasAPIPrefix` 的前缀表 | 是 API 调用 |
| 4 | 其余 | 不是，返回页面外壳 |

## 4. 约束

| 约束 | 原因 | 违反后果 |
| --- | --- | --- |
| 只有一套前端 | 主题层与兼容前端已删除 | 多出来的回退路径无人维护 |
| 接口一律相对路径 | 同源部署，无跨域 | 绝对地址会把部署主机的端口写死 |
| 登录凭据只有 cookie | 服务端不把令牌交给 JavaScript | 用 localStorage 存凭据会被 XSS 直接取走 |
| 不手改 `webapp/dist` | `npm run build` 重建即覆盖 | 改动丢失 |
| 图标只从 `scripts/icons.mjs` 生成 | 保持字重与边界框一致 | 手写路径与集合漂移 |
