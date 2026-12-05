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
| `verify.mjs` | 端到端验收，139 项检查 | 已构建的二进制 | 否 |
| `inspect.mjs` | 用真实浏览器测量界面结构 | 检出目录中的 Playwright | 是（本机服务） |
| `check-tokens.mjs` | 静态检查 `webapp` 与 `theme/` 两套 token 的未定义引用与死代码 | 无 | 否 |
| `verify-accent.mjs` | 验证强调色 7 套色板的全部对比度门槛；可从任意色相推导一整套 token | 无 | 否 |
| `icons.mjs` 等 | 图标集生成与对照预览 | 无 | 否 |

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

覆盖范围：首次启动、初始化流程、兼容接口端点、订阅真实假源、增量轮询、已读状态、分类、分组、OPML、全文提取、管理员页面、主题文件可访问性、账号隔离。

不覆盖前端构建产物的内容。`web/` 是外部渲染层的产物，不入版本控制；断言它的标题或主题注入会让一份从未构建过前端的检出必然失败。页面路由只断言「返回 HTML 而不是 JSON 404」，两种前端、以及都没有时的说明页都算通过。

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
| 输出 | 盒模型尺寸、位置、计算后的 `display`、是否存在主题标记 |
| 用途 | 主题层的每条布局规则都依赖必须先测量、不能假设的结构 |

这个脚本存在的原因：项目早期靠猜渲染层的 DOM，产生了多次错误修复。现在所有布局判断都先测量再改。

## 3b. verify-accent.mjs

| 项 | 说明 |
| --- | --- |
| 用法 | `node scripts/verify-accent.mjs`（全表）；`node scripts/verify-accent.mjs --derive <hue> <sat>`（从色相推导） |
| 依赖 | 无（纯 Node，零第三方包） |
| 输出 | 7 套强调色 × 9 项对比度门槛，末尾 `FAILS: n`；`n > 0` 时退出码 1 |
| 纸面口径 | 以 `docs/design/design-system.md` 2.2 的 A 套为准，**不是** `webapp/src/styles/tokens.css` 的现值 |
| 相关 | 规范见 [docs/design/accent-theming.md](../design/accent-theming.md) 第 14 章 |

**这个脚本是强调色规范里所有对比度数字的唯一权威。** 规范里的表可能与脚本输出不同步，冲突时以脚本为准——表会过时，脚本不会。

## 4. 脚本清单的维护

新增脚本时：

1. 文件头写注释块，说明它解决的问题、为什么不放在别处、如何重复运行。
2. 在本文第 1 节总览表登记。
3. 若有参数，在对应小节列出参数表。
4. 若被其他脚本调用，在「调用方」一行写清。

删除脚本时同步从本文删除，并检查 [docs/README.md](../README.md) 与仓库根 `README.md` 是否有引用。
