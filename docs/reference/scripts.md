# 脚本参考

`scripts/` 下每个脚本的用途、用法与前置条件。全部为 Node.js 脚本，在仓库根目录执行。

## 覆盖范围与读者

- 覆盖：仓库内脚本的职责、参数、依赖、输出判据。
- 读者：要构建前端、跑验收、或排查界面问题的开发者。
- 相关：命令行为见 [docs/reference/cli.md](cli.md)，部署流程见 [docs/operations/deploy-docker.md](../operations/deploy-docker.md)。

## 1. 总览

| 脚本 | 用途 | 依赖 | 需要网络 |
| --- | --- | --- | --- |
| `start.ps1` / `start.sh` | 一键构建并启动本地实例 | go、npm | 首次 npm install 需要 |
| `dev-up.sh` | 一键启动前后端测试环境并初始化测试账号 | go、npm | 首次 npm install 需要 |
| `verify.mjs` | 端到端验收，182 项检查 | 已构建的二进制 | 否 |
| `inspect.mjs` | 用真实浏览器测量界面结构 | 检出目录中的 Playwright | 是（本机服务） |
| `check-tokens.mjs` | 静态检查 `webapp` token 的未定义引用与死代码 | 无 | 否 |
| `check-icon-rules.mjs` | 校验服务端 `iconAssetMarkers` 与前端 `ICON_ASSETS` 两张图标标记表逐项一致；不一致则以非零码退出 | 无 | 否 |
| `check-inline-styles.mjs` | 校验没有 `style` 属性声明普通 CSS 属性；CSP 的 `style-src` 不含 `'unsafe-inline'`，普通内联样式会被浏览器拒绝且不报错 | 无 | 否 |
| `design-fixtures.mjs` | 起一个带固定订阅树的临时实例（含文件夹与同站多源），供界面截图使用 | 已构建的二进制 | 否 |
| `cdp-shot.mjs` | 用本机 Edge 的 CDP 驱动页面并截图，可带会话 cookie、点击与脚本 | 本机 Edge | 否 |
| `verify-accent.mjs` | 验证强调色 5 套色板的全部对比度门槛；可从任意色相推导一整套 token | 无 | 否 |
| `verify-rail-and-views.mjs` | 验收「视图切换不串台」与「侧栏任意空白回到全部时间线」两项；用 CDP 驱动本机 Edge，按需限速并记录各方框实际画出的形状 | 本机 Edge、一个运行中的实例 | 否 |
| `icons.mjs` | 从 `.iconwork/remixicon` 的 Remix Icon 源生成 `webapp/src/components/remix-icons.tsx`（`fetch` / `build` / `check`）；对照预览见 `icons-preview.mjs` | npm（仅 `fetch`） | 仅 `fetch` |

## 1b. start.ps1 / start.sh

```powershell
pwsh -File scripts/start.ps1                          # Windows
pwsh -File scripts/start.ps1 -Port 8100 -Rebuild      # 换端口、强制重建
```

```bash
./scripts/start.sh                                    # Linux / macOS / Git Bash
./scripts/start.sh -p 8100 -r                         # 换端口、强制重建
```

两个脚本是同一条流水线，参数一一对应：

| PowerShell | Bash | 默认 | 作用 |
| --- | --- | --- | --- |
| `-Port` | `-p` | 8099 | 监听端口 |
| `-DataDir` | `-d` | `data` | 数据目录（相对仓库根） |
| `-NoBrowser` | `-n` | 关闭 | 不自动打开浏览器 |
| `-Rebuild` | `-r` | 关闭 | 无条件重建，忽略产物新鲜度 |

执行顺序：检查 go 与 npm → 前端过期则构建（`node_modules` 缺失时先 `npm install`）→ 后端过期则编译 → 探测端口 → 建数据目录 → 起进程 → 轮询 `/health` → 打印入口与初始化令牌 → 前台等待 → 收到中断时优雅停止。

| 项目 | 说明 |
| --- | --- |
| 新鲜度判据 | 产物 mtime 与源目录 mtime 比较，源更新才重建 |
| 端口占用 | 直接报错退出，不静默换端口：本地调试时端口漂移比报错更难查 |
| 首次启动 | 从进程输出中提取一次性初始化令牌并打印；已有账号时不打印 |
| 日志 | `<数据目录>/hark.log` 与 `hark.err.log` |
| 停止 | `Ctrl+C`；PowerShell 用 `Stop-Process`，Bash 用 `SIGTERM` 后超时 `SIGKILL` |

**为什么产物判定用 mtime 而不是哈希**：改一行业务代码不该触发前端重新打包，而全量哈希每次启动都要扫一遍 `node_modules` 之外的所有源文件。mtime 的失效场景是「改回旧内容但时间戳变新」，那只会多构建一次，代价可以接受。

**为什么端口冲突不自动换**：脚本若在 8099 被占用时悄悄改用 8100，用户会对着浏览器里的旧实例调试新代码。

## 1b-2. dev-up.sh

```bash
./scripts/dev-up.sh                     # 启动后端 :8099 与 Vite :5273，打开浏览器
./scripts/dev-up.sh -n                  # 不打开浏览器
./scripts/dev-up.sh -p 8100 -r          # 换后端端口、强制重建产物
./scripts/dev-up.sh -d .testdata/other  # 换数据目录
./scripts/dev-up.sh stop                # 停止本脚本启动的前后端
```

与 `start.sh` 的区别：本脚本不退到单端口构建产物，而是同时启动 Vite 开发服务器（`:5273`，代理到后端）与后端（`:8099`），并在首次启动时用一次性初始化令牌自动注册测试账号 `demo@localhost` / `Demo12345!`；已有账号时跳过初始化，密码不写入日志。Go 不在 `PATH` 时会从 `~/sdk/go*/bin/go` 等常见位置查找。后端端口必须与 `webapp/vite.config.ts` 的代理目标一致；停止脚本按 `.testdata/dev/*.pid` 逐个终止，不误伤其他进程。

## 1c. verify-rail-and-views.mjs

前置条件：已构建的前端产物（`webapp/dist`）与一个运行中的实例，且手上有该实例的一条有效 `hark_session` 令牌。

```powershell
node scripts/verify-rail-and-views.mjs --url http://127.0.0.1:8099 --token <HEX>
```

参数：

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `--url` | 是 | 实例地址，不带路径 |
| `--token` | 是 | `hark_session` 的明文值，脚本用 `Network.setCookie` 注入 |

覆盖项：

| 项 | 判据 |
| --- | --- |
| 视图串台 | 在「全部视图」起步，依次点社交、图片、视频（三个请求同时在路上），最终中间栏必须画视频格；`layout` 与 DOM 里的 `.social-post`、`.wall-image`、`.video-cell` 计数一致 |
| 侧栏行间空白 | 选中一行后点两行之间的空隙，列表标题必须回到「全部」 |
| 侧栏末行下方空白 | 选中一行后点树尾留白，列表标题必须回到「全部」 |
| 行内点击不被吞 | 点订阅源行，列表标题必须变成该源名 |
| 视图行点击不被吞 | 点「图片」视图按钮，必须停在图片视图 |

退出码：全部通过为 0，任一失败为 1。脚本自带 900ms 延迟限速；改动视图请求链路后重跑，可复现请求乱序下的覆盖问题。

## 2. verify.mjs

```bash
node scripts/verify.mjs
```

| 项目 | 说明 |
| --- | --- |
| 作用 | 起真实进程与本地假源，用 HTTP 驱动整个产品 |
| 二进制路径 | Windows 默认 `dist/hark.exe`，Linux/macOS 默认 `dist/hark`，可用 `HARK_BIN` 覆盖 |
| 服务端口 | 默认 8094，可用 `HARK_TEST_PORT` 覆盖 |
| 假源端口 | 默认 4456，可用 `HARK_FEED_PORT` 覆盖 |
| 数据目录 | 一次性临时目录，跑完不保留 |
| 网络 | 不需要，假源是本机 HTTP 服务 |

覆盖范围：首次启动、初始化流程、兼容接口端点、订阅真实假源、增量轮询、已读状态、分类、分组、OPML、全文提取、管理员页面、已退役主题路由返回 404、账号隔离。

不覆盖前端构建产物的内容。`webapp/dist` 是构建产物，不入版本控制；断言它的标题或样式会让一份从未构建过前端的检出必然失败。页面路由只断言「返回 HTML 而不是 JSON 404」，有产物与没有产物时的说明页都算通过。

输出：每项打印 `ok` 或 `FAIL`，最后打印 `verified — N checks passed`。

为什么对着真实进程断言：这套检查抓到的都是集成缺陷，例如 GORM 派生出不同的列名、端点被挂在它本应绕过的门禁内部、OPML 的 outline 名与函数名冲突。用 mock 的 handler 测不出这类问题。

新增功能时优先在这里加一项检查，而不是另起测试脚本。

## 3. inspect.mjs

```bash
node scripts/inspect.mjs                      # 布局报告
node scripts/inspect.mjs --route /discover    # 指定页面
node scripts/inspect.mjs --sel ".some-el"     # 单个选择器的详情
```

| 参数或环境变量 | 默认 | 说明 |
| --- | --- | --- |
| `--route` | `/` | 要测量的页面路径 |
| `--sel` | 空 | 只报告该选择器的详情 |
| `HARK_ORIGIN` | `http://127.0.0.1:8088` | 目标实例地址 |
| `HARK_EMAIL` | `demo@localhost` | 登录邮箱 |
| `HARK_PASSWORD` | `Demo12345!` | 登录密码 |
| `PLAYWRIGHT_HOME` | `<仓库根>/repo` | 用于解析 Playwright 的目录 |

| 项目 | 说明 |
| --- | --- |
| 前置条件 | 实例已运行；`repo/` 中存在 Playwright（它只装在该检出里） |
| 输出 | 盒模型尺寸、位置、计算后的 `display`、`--hs-glass-*` 材质是否生效，以及 `.rail` / `.pane` / `.reader` 三栏的盒模型 |
| 用途 | 布局规则依赖必须先测量、不能假设的结构 |

这个脚本存在的原因：项目早期靠猜 DOM，产生了多次错误修复。现在所有布局判断都先测量再改。

## 3b. verify-accent.mjs

| 项 | 说明 |
| --- | --- |
| 用法 | `node scripts/verify-accent.mjs`（全表）；`node scripts/verify-accent.mjs --derive <hue> <sat>`（从色相推导） |
| 依赖 | 无（纯 Node，零第三方包） |
| 输出 | 5 套强调色 × 9 项对比度门槛，末尾 `FAILS: n`；`n > 0` 时退出码 1 |
| 纸面口径 | 以 `docs/design/design-system.md` 2.2 的纸面色阶为准，与 `webapp/src/styles/tokens.css` 现值一致 |
| 相关 | 规范见 [docs/design/accent-theming.md](../design/accent-theming.md) 第 14 章 |

**这个脚本是强调色规范里所有对比度数字的唯一权威。** 规范里的表可能与脚本输出不同步，冲突时以脚本为准——表会过时，脚本不会。

## 3c. design-fixtures.mjs 与 cdp-shot.mjs

界面改动的自检回路：一个脚本造出要看的数据，另一个把它拍下来。

```bash
node scripts/design-fixtures.mjs        # 打印 BASE= 与 COOKIE=，进程保持运行
node scripts/cdp-shot.mjs --url http://127.0.0.1:8123/ --out shot.png \
  --cookie "hark_session=…" --w 1440 --h 900 --wait 2500 \
  --click ".rail-head .icon-btn" --eval "(() => 'ok')()" --clip "470,480,500,160" --scale 2
```

| 参数或环境变量 | 默认 | 说明 |
| --- | --- | --- |
| `HARK_ADDR` / `PORT` | `:8123` | 临时实例的监听地址 |
| `FEED_PORT` | `8124` | 本地假源端口 |
| `--url` | 必填 | 要截图的页面 |
| `--cookie` | 空 | 以 `name=value` 形式在首次导航前注入会话 cookie |
| `--init` | 空 | 在页面脚本之前执行的 JS，用于写 `localStorage`（外观偏好：主题与强调色） |
| `--click` | 空 | 依次点击的选择器，可重复 |
| `--eval` | 空 | 截图前执行的 JS，返回值打印到标准输出 |
| `--clip` / `--scale` | 空 / 2 | 裁切区域与放大倍数，用于看 12px 级别的细节 |
| `CHROME_PATH` | 本机 Edge | 要驱动的浏览器 |

| 项目 | 说明 |
| --- | --- |
| 数据目录 | `.testdata/design-fixtures`，不写 `data/` |
| 为什么用 CDP 而不是 `--screenshot` | 命令行截图在 SPA 完成自己的请求前就拍了，需要交互才出现的面板只能拍到骨架 |
| 为什么单独造数据 | 订阅树要同时有「文件夹」与「同站多源」两种形状才看得出一处改动是否成立，而这些不能手点出来 |

## 4. 脚本清单的维护

新增脚本时：

1. 文件头写注释块，说明它解决的问题、为什么不放在别处、如何重复运行。
2. 在本文第 1 节总览表登记。
3. 若有参数，在对应小节列出参数表。
4. 若被其他脚本调用，在「调用方」一行写清。

删除脚本时同步从本文删除，并检查 [docs/README.md](../README.md) 与仓库根 `README.md` 是否有引用。
