# folo-pro

Folo（[RSSNext/Folo](https://github.com/RSSNext/Folo)，AGPL-3.0）自建改造现场。目标：让桌面端把付费面（Pro 计划、BYOK、AI 摘要/翻译、图片代理、无限 AI 任务）全部解锁，并且在没有可用官方 API 的网络里也能跑起来。

上游版本：`292d15d`（2026-11-19），桌面端 `1.18.0`，Electron 44.4.3。

---

## 0. 先读这一段：解锁边界

Folo 是**客户端 + 服务端**的架构。付费内容分成两半，只改客户端只能拿到一半：

| 层 | 归属 | 这次做了什么 |
|---|---|---|
| 界面门禁（按钮禁用、计划页、Pro 徽章、设置项可编辑性） | 客户端 | **已全部解除**：客户端把账号角色固定成 `pro`，付费设置不再被降级 |
| 额度上限的**展示**（列表数、收件箱数、AI 任务数、BYOK 是否属于当前计划） | 客户端 | **已解除**：一律按 Pro 计划的上限显示 |
| 额度上限的**执行**（服务端拒绝第 101 个列表、拒绝第 N 次 AI 请求） | 服务端 | 改不到。本地构建连的是官方 API 时，服务端仍按真实账号判定 |
| AI 生成（摘要、翻译、对话、语音） | 服务端 | 用 `scripts/local-ai-relay.mjs` 换成自己的模型密钥，见第 3 节 |
| 订阅源抓取、去重、RSSHub 解析 | 服务端 | 不改。要么用官方 API，要么自己起一套服务端（不在本次范围） |

一句话：**客户端能解锁的已经全解锁；服务端不给你额度的部分，用本地中继 + 自己的模型密钥绕开 AI 那一块，其余的仍受官方账号额度约束。**

---

## 1. 目录

```
folo-pro/
├── cloud/                自建服务端（Go），部署单位，与 Folo 无源码依赖
│   ├── cmd/riven/        入口：首启建管理员、-health 探针、子命令
│   ├── internal/         配置、库、鉴权、抓取、正文提取、HTTP 处理器
│   ├── theme/            主题层（见第 8 节），构建后由服务注入到渲染层
│   ├── webapp/           自建前端（React 19 + Vite），默认不启用
│   ├── web/              Folo 渲染层构建产物（由 scripts/update-web.mjs 生成）
│   ├── scripts/          构建、验证、主题注入脚本
│   ├── Dockerfile        部署用镜像
│   └── docker-compose.yml
├── repo/                 Folo 源码（独立 git 仓库，分支 local-unlock）
├── electron-runtime/     Electron 44.7.0（44.4.3 在本机启动即崩，见坑 1）
├── docs/
│   ├── PLAN-cloud-client.md   云化改造设计文档
│   └── design/                当前外观截图
├── .scratch/             调试截图与探针产物（不入版本控制）
├── _bak-20261126/        上游 pnpm-lock.yaml 原始副本（上游那份是坏的，见坑 2）
├── _probe/cfg.json       官方 /status/configs 的实抓快照
├── .gitignore
└── README.md
```

`repo/` 是一个嵌套的 git 仓库，已由 `.gitignore` 排除：它的历史独立于本项目，而主题补丁全部放在
`cloud/theme/`，不写入 `repo/`。桌面端源码里的改动（解锁付费面）仍然发生在 `repo/` 内，记录在那
个仓库自己的提交里。

### cloud/ 的组成

| 路径 | 作用 |
|---|---|
| `internal/handlers/api_v1.go` | `/api/v1/*`：为自建前端设计的稳定接口，字段名不迁就 Folo |
| `internal/handlers/dto.go` | Folo 渲染层期望的响应形状（`{code,data}` 包装、数字 `view` 枚举） |
| `internal/handlers/router.go` | 全部路由；两套接口共用同一批数据表 |
| `internal/fetch/` | 抓取：条件请求、退避、去重、雪花 ID 生成 |
| `internal/readability/` | 正文提取（go-readability） |
| `theme/` | 主题层六个模块 + 三份样式，见第 8 节 |

### repo/ 里属于本项目的改动

| 文件 | 作用 |
|---|---|
| `packages/internal/constants/src/enums.ts` | 新增开关 `LOCAL_UNLOCK_PAID_FEATURES`；`isFreeRole()` 恒返回 false |
| `packages/internal/store/src/modules/user/store.ts` | 会话返回后把 `role` 固定成 `pro` |
| `packages/internal/atoms/src/helper/setting.ts` | 付费设置项不再被降级为默认值 |
| `apps/desktop/layer/renderer/src/lib/img-proxy.ts` | 图片代理不再按计划限制 |
| `apps/desktop/layer/renderer/src/modules/ai-task/query.ts` | AI 任务上限按 Pro |
| `apps/desktop/layer/renderer/src/modules/settings/tabs/ai/byok/ByokSection.tsx` | BYOK 视为当前计划包含 |
| `apps/desktop/layer/renderer/src/styles/boardui-theme.css` | 渲染层主题变量（`--fo-*`），由 `cloud/theme/` 接管 |

---

## 2. 从零跑起来

### 2.1 依赖

```pwsh
cd C:\opt\workstations\project\script\folo-pro\repo
$env:npm_config_manage_package_manager_versions = "false"   # 上游把 pnpm 钉在 12.5.1，该版本不存在
pnpm install --ignore-scripts
```

`--ignore-scripts` 是必需的：上游 `postinstall` 会跑 `link-cf-build-tools.mjs` 和全量包构建，而 `wa-sqlite` 的 git 依赖在国内直连会断（见坑 3）。

Electron 二进制不会随 `--ignore-scripts` 下载，用 `electron-runtime/` 里已经备好的 44.7.0，或者：

```pwsh
$env:ELECTRON_MIRROR = "https://npmmirror.com/mirrors/electron/"
node node_modules\electron\install.js
```

### 2.2 构建

```pwsh
cd apps\desktop
$env:VITE_API_URL = "http://127.0.0.1:3120"   # 指向本地中继；不设则连官方 https://api.folo.is
pnpm exec electron-vite build
```

产物：`apps/desktop/dist/{main,preload,renderer}`。API 地址是**编译期**写进包里的（`import.meta.env.VITE_API_URL`），换地址必须重新构建。

### 2.3 启动

```pwsh
# 推荐：用备好的 44.7.0 运行时
& "C:\opt\workstations\project\script\folo-pro\electron-runtime\electron.exe" `
  --no-sandbox --disable-gpu --user-data-dir="C:\opt\workstations\project\script\folo-pro\ud" `
  "C:\opt\workstations\project\script\folo-pro\repo\apps\desktop"
```

或者用脚本：

```pwsh
node scripts\build-local.mjs --api http://127.0.0.1:3120 --run
```

---

## 3. 本地 AI 中继

`scripts/local-ai-relay.mjs` 是一个进程干两件事：把 `/ai/*` 换成你自己的模型，其余请求原样转发给上游 API。

```pwsh
cd C:\opt\workstations\project\script\folo-pro\repo

$env:AI_API_KEY  = "sk-..."                    # 必填，否则 /ai/chat 直接报 500
$env:AI_BASE_URL = "https://api.openai.com/v1"  # 任何 OpenAI 兼容网关
$env:AI_MODEL    = "gpt-4o-mini"
$env:PORT        = "3120"
$env:UPSTREAM_API = "https://api.folo.is"       # 官方 API 不可达时用代理，见下
$env:PROXY_URL   = "http://127.0.0.1:17891"     # 可选，中继自己的出站代理

node scripts\local-ai-relay.mjs
```

路由：

| 路径 | 行为 |
|---|---|
| `POST /ai/chat` | AI SDK v7 的 UI message stream，`text-start/delta/end` + `finish` 元数据 |
| `GET /ai/chat/config` | 报告 Pro 计划形状的配置，`freeQuota.shouldCheckDailyLimit = false`，前端不再显示额度 |
| `POST /ai/summary-title` | 用第一条用户消息生成会话标题 |
| `GET /ai/summary?id=&language=&target=` | 从上游取正文，生成摘要 |
| `POST /ai/translation/batch` | NDJSON，一行一条 `{id, data:{title, description, content}}` |
| `POST /ai/tts` | 返回 501，音频需要语音模型，本中继不含 |
| 其他一切 | 原样反代到 `UPSTREAM_API`，透传 Cookie |

回归：

```pwsh
node scripts\local-ai-relay.test.mjs   # 16 项，全绿
```

---

## 4. 验证

### 4.1 单元与回归

```pwsh
cd repo
pnpm --filter @follow/constants typecheck
pnpm --filter @follow/store typecheck
pnpm --filter @follow/atoms typecheck
pnpm --filter @follow/web typecheck
pnpm --filter @follow/store exec vitest run src/modules/user/store.test.ts   # 23 passed
node scripts\local-ai-relay.test.mjs                                          # 16 checks
```

### 4.2 端到端解锁验证

```pwsh
cd repo
node scripts\verify-unlock.mjs
```

它会：起一个假上游（`/better-auth/get-session` 返回 `role: "free"`）→ 起中继 → 用一次性 profile 启动桌面端 → 通过 CDP 读界面。断言：

```
ok   the app renders past the boot screen
ok   plan page lists the paid tiers
ok   a plan card is marked current
ok   the current plan is Pro
ok   AI settings show the BYOK section
ok   paid setting switches are not all disabled
ok   the Pro badge surfaces in the UI
unlock verified
```

关键点：服务端明确说 `free`，界面显示 `Pro`，这就是解锁生效的判据。

---

## 5. 官方 API 的连通性（2026-11-26 实测）

`api.folo.is` 解析到 Facebook 的 IP（`157.240.x.x` / `31.13.x.x`），本机直连与 DNS 都指向那里，TLS 握手被 RST。三条路实测：

| 方式 | 结果 |
|---|---|
| 直连 | 超时 / RST |
| 系统 DNS 解析（阿里、腾讯 DoH 一致） | 都给出 Facebook IP，连不通 |
| 用 mihomo + 免费节点代理 | 400 个节点里 9 个能到 `api.folo.is`，代理成功后 `/status/configs` 返回 200 |

也就是说：**只要有一条能出境的代理，中继的 `PROXY_URL` 一填，官方 API 的其余部分就正常可用**。中继自身也支持 `PROXY_URL`，实测 `GET /status/configs` 经中继 1.2 秒返回。

---

## 6. 坑

| 坑 | 现象 | 处置 |
|---|---|---|
| 上游把 pnpm 钉在 `12.5.1` | `ERR_PNPM_NO_MATCHING_VERSION: @pnpm/win-x64@12.5.1`，npm 上最高 11.29.0 | `$env:npm_config_manage_package_manager_versions="false"` 用本机 pnpm 10.11.0 |
| 上游 `pnpm-lock.yaml` 是两份 YAML 文档拼接 | `Ignoring broken lockfile ... found more`，随后重新解析全部依赖并从 GitHub 拉 `wa-sqlite` 失败 | 已删掉第二份（`_bak-20261126/pnpm-lock.yaml.upstream-broken` 留原件） |
| `wa-sqlite` 是 git 依赖 | 直连 GitHub `git ls-remote` 被 RST | `git config --global url."https://ghproxy.net/https://github.com/".insteadOf "https://github.com/"`，或直接 `--ignore-scripts` + `--filter Folo...` 只装桌面端树 |
| Electron 44.4.3 在本机启动即崩 | `0xc0000005`，偏移 `0x7d1315b`，应用错误日志里能看到；换 `--no-sandbox`、`--disable-gpu`、`--single-process` 都无效 | 换 44.7.0（`electron-runtime/`），同样的最小用例能正常起窗口 |
| 旧 Electron 进程残留且杀不掉 | `Get-Process electron` 有 23 个，`Stop-Process` 报「拒绝访问」 | 这些是历次崩溃留下的僵尸；用 `taskkill /F /PID` 逐个也不行时，忽略即可，不影响新实例（新实例用独立 `--user-data-dir`） |
| `C:\Users\bing\AppData\Roaming\Folo\logs` 权限 | `EPERM: operation not permitted`，主进程日志写不进去 | 用 `--user-data-dir` 指到工作区里，日志跟 profile 一起走 |
| 假上游返回 `{data: null}` 给 `/reads` | 界面白屏 + `Cannot convert undefined or null to object` | 假上游要给 `{code:0, data:{}, lastSyncId:0}`；`/settings` 要给 `{settings:{...}, updated:{}}` |
| `VITE_API_URL` 是编译期常量 | 改了 `.env` 不重新构建，界面还是连旧地址 | 每次换 API 地址都重跑 `electron-vite build` |
| 中继的 `/ai/summary` 拿不到正文 | 上游 `/entries?id=` 返回的是 `{data:{feeds, entries}}` 不是裸 entry | 中继里已按 `payload.data.entries ?? payload.data` 取值 |

---

## 7. 回滚

```pwsh
cd repo
git checkout -- .          # 丢掉全部改动
git checkout main          # 或上游分支名
```

`LOCAL_UNLOCK_PAID_FEATURES = false` 也能单独关掉解锁，代码结构保留。

---

## 8. 主题层

外观改造全部落在 `cloud/theme/`，不改 Folo 组件。分四层，每层只做一件事。

### 8.1 文件与职责

```
cloud/theme/
├── contracts.js    DOM 契约：所有选择器集中声明，带自检 Riven.check()
├── layout.js       列识别（只读契约）：三栏 -> 卡片
├── nav.js          选中行标记、品牌标记
├── session.js      登录表单默认态、登出后清理本地库
├── content.js      产品名替换、发现页裁剪
├── theme.js        统一调度：一个 MutationObserver 驱动全部模块
├── tokens.css      MD3 色彩 + Fluent 2 阴影 + 布局尺寸
├── layout.css      结构：画布、卡片、分割线、阅读区
└── components.css  组件：按钮、输入、导航、列表卡片、对话框
```

注入顺序由 `internal/handlers/router.go` 决定：先样式后脚本，脚本按依赖顺序（`contracts` →
各模块 → `theme`）。

### 8.2 四层设计系统

| 层 | 来源 | 实现 |
|---|---|---|
| 色彩 | Material Design 3 | 完整 tonal palette：primary 13 档、neutral 16 档、neutral-variant 5 档；surface tint 按层级 4%–14% 叠加 |
| 布局 | Apple HIG / Liquid Glass | 列头 `backdrop-filter: blur(20px)` + 镜面高光；弹窗 `blur(24px)`；胶囊控件 |
| 阴影 | Fluent 2 | 四级 elevation，双层柔和投影 alpha ≤ 10%，配 inset 顶部高光 |
| 卡片 | 卡片式布局 | 每条文章独立卡片，由 `a::before` 伪元素绘制，避开虚拟列表的行高测量 |

### 8.3 强调色跟随设置

Folo 把用户选的强调色写到 `document.documentElement` 的 `--fo-a`（HSL 三元组）。主题层的
`--rv-primary` 直接绑定它：

```css
--rv-primary: hsl(var(--fo-a, 250 100% 32%));
```

改强调色时，`--rv-accent`、surface tint、选中态一起变，不需要额外同步。

### 8.4 契约自检

`contracts.js` 把每一处 DOM 依赖写成一条契约，附用途与回退。Folo 升级后变了结构，不必猜为什么
样式失效：

```js
Riven.check()   // 控制台执行，逐条报告是否解析成功
```

### 8.5 与渲染层变量的衔接

渲染层用自己的变量画背景（`--fo-item-active`、`--fo-background`、`--fo-sidebar` 等），其中
`!bg-theme-item-active` 展开成 `background-color: var(--fo-item-active) !important`。主题层把这些
变量重新绑定到 MD3 角色，而不是去和那条 `!important` 竞争 —— 见 `components.css` 末尾。

### 8.6 验证

```bash
node cloud/scripts/verify.mjs        # 77 项结构检查
```

浏览器里另有两项手工确认：列宽（1680px 下 256/450/940）、契约自检全绿。

---

## 9. 关于换掉 Electron

结论：**技术上可行，但这不是一次「换个依赖」的操作，而是一次重写外壳。** 下面给三条路的真实工作量，以及本次会话实测到的边界。

### 9.1 先看耦合有多深

| 面 | 现状 | 换壳要处理 |
|---|---|---|
| 主进程 | 34 个文件 `import from "electron"`，约 1.1 万行 | 全部要映射到新外壳 API |
| 用到的 Electron API | `app` 80 处、`webContents` 52、`session` 44、`Menu` 35、`net` 26、`dialog` 25、`autoUpdater` 18、`shell` 16、`protocol` 5、`BrowserWindow` 4、`screen` 3、`nativeTheme` 3、`Tray` 2、`clipboard` 1 | Tauri/Wails 没有 1:1 对应 |
| 渲染层 | 148 处 `IN_ELECTRON` 分支，只有 4 个平台 shim 文件（`.web.*` / `.electron.*`） | 分支要重判，shim 要补 |
| IPC | 10 个服务类，渲染层 10 处调用点 + 11 处 `window.electron` | 要重写传输层 |
| 更新器 | `electron-updater` + 自研 `follow-update-provider` + 热更新，共约 900 行 | Tauri 的 updater 语义不同，要重做 |
| 原生模块 | **零**（数据库是 `sqlocal` + `wa-sqlite`，纯 WASM） | 这条反而是好消息：没有 ABI 重编译负担 |

### 9.2 三条路

**A. 升级 Electron（推荐先做）**

上游钉 `44.4.3`。实测 45.5.0 能直接跑起这个应用：

```
Electron 45.5.0 + 现有 dist/ → CDP 正常，主进程日志正常，页面加载 app://folo.is/... 正常
```

代价只有两处，且都不是代码问题：

1. `pnpm-lock.yaml` 里 `electron@44.4.3` 有 11 处（两个 importer + 4 个 peer 后缀 + 包条目）。手改版本号，`pnpm install` 会把它重写回去；正确做法是改两个 `package.json` 后跑一次 `pnpm install --filter Folo --filter @follow/electron-main`，**但**这会顺带把 `vite` 从 7.3.6 拉到 8.3.0（因为 `apps/landing` 钉了 `vite: 8.3.0`，workspace 内 `vite-tsconfig-paths` 等包的 peer 被重解析）。
2. `vite` 升到 8 之后，`apps/desktop/layer/renderer/vitest.config.ts` 会报 `Plugin<any>` 类型不兼容（rollup vs rolldown 的 `PluginContextMeta`），`tsc --noEmit` 失败。`pnpm-workspace.yaml` 加 `overrides: vite: 7.3.6` 实测压不住——`apps/landing` 的直接依赖优先。

所以升级 Electron 的正确顺序是：**先把 `apps/landing` 的 `vite` 也降到 7.3.6**（或把 renderer 的 vitest 配置改成不依赖 vite 8 的类型），再升 Electron。这一步我没替你改，因为动 `apps/landing` 属于跨应用变更。

**B. 换成 Tauri 2**

Tauri 2 的 WebView 直接跑现有渲染层（纯 Web 构建已经实测可跑，见 9.3），但外壳要重写：

- `app`/`BrowserWindow`/`webContents`/`session`/`protocol` → Tauri 的 `App`/`WebviewWindow`/`Webview`，其中 `session`（cookie 管理、`net.fetch`）在 Tauri 里是 `tauri-plugin-http` + 自建 cookie jar，**没有等价物**，`auth.ts` 那 300 行要重写。
- `electron-updater` 的增量热更新 → Tauri updater 只支持整包，热更新那套（`hot-updater.ts` 353 行）要弃掉或另做。
- `Menu`/`Tray`/`dialog`/`shell` 有官方插件，但要逐个改调用点。
- 原生模块为零，所以没有 Rust 侧 ABI 问题。

工作量估计：外壳 1.1 万行里大约 60% 是 Electron 专属逻辑，重写 + 联调 3～5 个工作日，且会丢掉热更新、部分集成（Notion/Obsidian 的本地文件访问）需要重新验证。

**C. 换成 Wails 3 / 其他**

比 Tauri 更少现成插件，`session` 与更新器同样要自建，不建议。

### 9.3 已经实测过的、对换壳有用的事实

| 事实 | 怎么测的 |
|---|---|
| 渲染层本身就是**纯 Web 应用**，不依赖 Electron 也能跑 | `WEB_BUILD=1 vite build` 出 `apps/desktop/out/web`，Edge 直开，界面完整、token 正确、零 console error |
| 唯一的跨域障碍是 API 的 CORS | 纯 Web 构建直连 relay 时被 CORS 拦；给 `scripts/local-ai-relay.mjs` 加上 CORS 回显后，preflight 204、`access-control-allow-origin` 正确，页面完全正常 |
| Electron 44.4.3 在本机能跑（与早先结论相反） | 用 `node` 的 `spawn`（清掉 `ELECTRON_RUN_AS_NODE`）启动，`--no-sandbox --disable-gpu --user-data-dir=...`，连续三次 CDP 都正常。早先的 `0xc0000005` 是 shell 直接启动 + 共享 profile 的组合问题 |
| Electron 45.5.0 也能跑 | 同一套启动方式，`45.5.0` 版本号、页面、日志均正常 |

### 9.4 建议顺序

1. **先做 A 的前置**：把 `apps/landing` 的 `vite` 降到 7.3.6，再升 Electron 到 45.5.0。这是零风险、纯收益的一步。
2. **再决定要不要 B**：如果目标是减体积/减内存，先量一下现状——Electron 44.4.3 空载约 5 个进程、`dist` 31 MB + 运行时 368 MB；Tauri 的 WebView2 在 Windows 上是系统自带，安装包能压到 ~10 MB，但外壳重写成本远大于收益。
3. **别为了「换底层」而换**：这个应用的重逻辑（同步引擎、数据库、渲染）都在 Web 层，外壳换掉只影响窗口、菜单、更新、文件访问这四块。

---

## 10. 云化改造（riven）

需求从「桌面端解锁」转向「可 Docker 部署、网页访问、功能全免费的 RSS 客户端」。

**架构决定**：Folo 仓库没有服务端（`apps/ssr` 只是分享页，自身也调官方 API），客户端完全不做 RSS 解析。所以这件事的本质是**给 Folo 的 Web 界面写一个自托管后端**。

| 项 | 结论 |
|---|---|
| 后端 | Go 单二进制 + SQLite（WAL），distroless 镜像 |
| 前端 | 复用 Folo 的 `WEB_BUILD` 产物（27 MB 静态） |
| 用户模型 | TTRSS 式：管理员 + 普通用户，无公开注册 |
| 共享抓取 | `feeds`/`entries` 跨用户共享，抓取只遍历 feeds |
| 认证 | 首次启动自动建 `admin@example.com`，只给一次性令牌，无默认密码 |
| 主题 | `cloud/theme/` 独立目录，服务端注入，不改渲染层源码 |
| 数据库 | SQLite，一个文件，拷 `data/` 即备份 |

**三个「减法」让工作量从 2 个月降到 25 天**（全部有源码证据）：

1. 不实现增量同步 —— `sync-engine.ts:806` 在 `/sync/*` 返回 404 时自动降级为全量刷新
2. 不实现完整认证 —— `/better-auth/get-session` 只要返回正确结构，客户端不校验来源
3. 不写外壳 —— 渲染层 `WEB_BUILD=1 vite build` 产出纯静态，浏览器直开

**命名**：项目定名 `riven`，模块路径 `github.com/riven/riven`，环境变量 `RIVEN_*`，数据库 `riven.db`，主题前缀 `--rv-*`。

**进度**：M1～M4 完成（约 6300 行 Go，77 项端到端验收全绿 + 15 组单元测试）。已实现：认证、多用户、RSS/Atom/JSON Feed 抓取、条件请求、GUID 去重、指数退避、订阅 CRUD、已读/收藏、分组/列表、OPML 导入导出、全文提取、抓取状态页、独立主题包。

**部署**：`cloud/` 是完整部署单元（前端产物已在内），`scp -r` 到服务器后 `docker compose up -d --build` 即可。

细节见 `docs/PLAN-cloud-client.md`（751 行方案）与 `cloud/README.md`。
