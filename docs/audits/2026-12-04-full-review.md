# 全面审查报告（2026-12-04）

六项专项审查的结论、证据、共性问题与修复批次。本报告是一次时点快照，修复完成后仍然成立的结论回写到 `docs/reference/` 与 `docs/architecture/`。

## 覆盖范围与读者

- 覆盖：架构一致性、代码复用、综合代码审查、上线风险、必要性（剃刀）、产品与代码库审计，六项各一节，保留原始编号。
- 读者：执行修复的开发者；核对「某条结论是否已处理」的维护者。
- 基线：分支 `master`，提交 `c933c3f`，139 个受控文件，35 个 Go 源文件。

## 1. 审查基线与方法

| 项 | 值 |
| --- | --- |
| 提交 | `c933c3f`（2026-12-04 17:01） |
| 受控文件 | 139（Go 35、TS/TSX 33、JS 17、CSS 7、md 29、其它） |
| 后端栈 | Go 1.26 + Gin 1.10 + GORM 1.31 + SQLite（`glebarez/sqlite` 纯 Go） |
| 前端栈 | React 19 + TypeScript 5.7 + Vite 6，生产依赖仅 react/react-dom/dompurify |
| 实跑命令 | `go vet ./...`（退出码 0）、`go test ./...`（5 包 ok / 9 包无测试）、`node scripts/verify.mjs`（`verified — 104 checks passed`）、`node scripts/verify-accent.mjs`（`FAILS: 0`）、`node scripts/check-tokens.mjs`（`MISSING 0 / UNUSED 6`） |

六项审查各自独立执行，使用只读手段（读源码、grep、实跑命令、起临时实例做 HTTP 抽样）。全部结论标注了证据位置；无法验证的写入「未验证项」。

## 2. 结论总表

| 项目 | 结论 | 量化 | 阻塞项 |
| --- | --- | --- | --- |
| 架构一致性 | 立即重构（数据访问层收口 + 测试补齐，非重写） | 健康度 43/100 | 1 项 P0 |
| 代码复用 | 高价值复用点集中在「两套接口各自长出一套查询层」与「已装依赖却手写正则」 | 30+ 单元，HIGH 5 项 | — |
| 综合代码审查 | 需要重大重构 | SPEAR 41/100 | 1 项 CRITICAL |
| 上线风险 | 阻塞（不可放行） | 5 项检查：2 通过、3 不通过 | B1–B5 |
| 必要性（剃刀） | 核心 Keep，12 项 Delete，1 项 Replace，6 项 Prove first | 净删代码 < 700 行、文档约 2900 行 | — |
| 产品审计 | 有条件可用，C+ | 77/100，Launch Readiness 62 | P0-1、P0-2 |

分数口径不同，**不可横向比较**：前两项与综合审查是缺陷导向（每条缺陷扣分），产品审计是十类加权（优点也计分）。三者指向同一结论：先修访问控制与出站边界。

## 3. 架构一致性审查

**健康度 43/100（🔴 危险）→ 裁决「立即重构」**。按语义读：数据访问层收口 + 测试补齐，不是推倒重写。地基健康——依赖方向单向无环、路由单点注册、R1–R6 落地、`go vet` 零告警、67 个测试函数全绿。

| 编号 | 问题 | 等级 | 依据 |
| --- | --- | --- | --- |
| A-P0 | `handlers` 整层绕过 `store` 直连 gorm，7/12 张表无 store 方法 | P0 | `api_v1.go:125`、`router.go:141`、`store.go:30`；`store.DB()` 59 处 + `h.db.` 15 处 |
| A-P1-1 | 双接口面并行实现：已读 2 份、收藏 2 份、详情 3 份、未读计数 4 份 | P1 | `api_v1.go:598` vs `data.go:283`；`api_v1.go:618` vs `data.go:396`；`api_v1.go:580`、`article.go:109`、`article.go:148` |
| A-P1-2 | 未读谓词 SQL 字面量复制 7 次 | P1 | `api_v1.go:191/345/366/395`、`data.go:128/305`、`subscription.go:339` |
| A-P1-3 | 单条目读取缺归属校验 | P1 | `api_v1.go:584`、`article.go:48/119/160` |
| A-P1-4 | `GET /api/v1/feeds` 是 2N+1 查询 | P1 | `api_v1.go:180-200`；正确写法在 `data.go:41-56` |
| A-P1-5 | 职责堆积：`handlers` 5256 行 / 143 函数占后端 48%；`router.go` 516 行、`Router()` 11 参数、两份 `NoRoute` | P1 | `router.go:21`、`:286`、`:441` |
| A-P1-6 | 14 包中 9 包零测试 | P1 | `handlers` 6.6%、`store`/`middleware`/`auth`/`config` 0% |
| A-P1-7 | 文档漂移（违反 R9） | P1 | `api/v1.md:45-59` 缺三端点；`modules.md:116` 让读者改不存在的 `Validate`；`AGENTS.md:59` 说 66 个测试，实测 67 |
| A-P2-1 | R8 违反：主题层在 `contracts.js` 之外直写选择器 | P2 | `theme/layout.js:29`、`theme/nav.js:55,57` |
| A-P2-2 | `/admin` 未登录 302 到不存在的 `/login` | P2 | `middleware/session.go:70` |

R1–R10 落地：R1/R2/R3/R4/R5/R6/R7/R10 落实；R8 三处违反；R9 三处漂移。

## 4. 代码复用审查

核心判断：重复问题不在「小函数抄两遍」，而在两套 HTTP 接口各自长出一套查询层，以及服务端已装 `golang.org/x/net/html` 却在 `feedtext` 里手写正则。

### 4.1 HIGH

| 编号 | 单元 | 位置 | 结论 | 证据 |
| --- | --- | --- | --- | --- |
| R-H1 | `feedtext.ToText` 正则解析 HTML | `internal/feedtext/feedtext.go:65`（`anyTag` 在 `:30`） | `USE_EXISTING_DEP` | 实测 `<a title="a > b">visible text</a>` → 输出 `b">visible text`；`[^>]` 遇属性值内 `>` 截断。`feedtext_test.go` 7 个用例全部未覆盖带 `>` 的属性值 |
| R-H2 | `applyRead` 未分块 | `data.go:326` vs `api_v1.go:416` | `REUSE_EXISTING_DEPRECATE` | v1 版按 `chunk=400` 分块并注释了 `too many SQL variables` 的实测故障；兼容版单条 `IN ?` 无分块 |
| R-H3 | 未读谓词 ×7 | 同 A-P1-2 | `PARTIAL_REUSE` | 抽常量；`data.go:227` 用 `e.id` 别名需两套 |
| R-H4 | `theme/components.css` 引用未定义 token | `components.css:274`、`:382` | `REUSE_EXISTING` | `--rv-surface-2`/`-3` 在 `tokens.css` 不存在（149 定义 vs 89 引用差集）；浏览器丢弃该声明 |
| R-H5 | `check-tokens.mjs` 未扫 `theme/` | `scripts/check-tokens.mjs:43` | `REUSE_EXISTING` | 脚本已具备差集能力，只是没扫 theme |

### 4.2 MEDIUM

| 编号 | 单元 | 位置 | 结论 |
| --- | --- | --- | --- |
| R-M1 | `api_v1.Feeds` 消除 N+1（167→3 次查询） | `api_v1.go:180-200` | `REUSE_EXISTING` |
| R-M2 | 删 `lib/overlays.ts` + 修 `useFocusTrap` 不可达分支 | `overlays.ts:1-17`、`useFocusTrap.ts:14,49-58` | `DEPRECATE` |
| R-M3 | `failCompat()` 替换 141 处 `gin.H{"code":…}` | 全 `handlers` | `PARTIAL_REUSE` |
| R-M4 | `useColumnWidths` 改 `ResizeObserver` + 删死状态 | `useColumnWidths.ts:73,76-87,157` | `USE_NATIVE_API` + `DEPRECATE` |
| R-M5 | `parseEntryCursor` 复用 `parseCursor` | `api_v1.go:452` + `data.go:522` | `PARTIAL_REUSE` |
| R-M6 | `truncate` ×2 合并 + 修 UTF-8 | `store.go:302`、`fetch/service.go:837` | `PARTIAL_REUSE` |
| R-M7 | 抽 `scripts/lib/cdp.mjs` | `icons-shot.mjs:19-96`、`icons-verify.mjs:18-90` | `REUSE_EXISTING` |
| R-M8 | 补 `sanitize.ts` XSS 测试 | `lib/sanitize.ts` | `KEEP` + 补测试 |
| R-M9 | 抽 `serveFallback` 合并两处 `NoRoute` | `router.go:296-313`、`:447-463` | `PARTIAL_REUSE` |

### 4.3 明确保留（不应合并）

| 单元 | 位置 | 理由 |
| --- | --- | --- |
| `accent.ts` 与 `verify-accent.mjs` 双实现 | `lib/accent.ts`、`scripts/verify-accent.mjs` | 独立实现互检，合并即销毁发现错误的能力 |
| `snowflake` | `internal/snowflake` | 外部渲染层 `isBizId` 只接受 13–19 位十进制，uuid 必然失败 |
| `relativeTime` | `lib/format.ts` | `Intl.RelativeTimeFormat` 会把「2 天前」变「前天」、中文不插空格 |
| `ScrollArea` | `components/ScrollArea.tsx` | `data-scrolled` 写在列容器上供 `.pane[data-scrolled="true"]` / `.reader[data-scrolled="true"]` 读取（替代 `:has()`），原生滚动条替代不了 |
| `xmlEscape` | `organise.go:671` | `xml.EscapeText` 把换行转 `&#xA;`，破坏「两次导出同样字节」 |
| `plainText` 的防御性重复 | `lib/format.ts:59` | 兼容 `backfill-text` 之前的旧行 |

### 4.4 LOW

`USE_STDLIB`：`itoa`（`organise.go:141`）、`min`（`parse.go:556`）、6 处 `ROOT` 改 `import.meta.dirname`。

## 5. 综合代码审查

**SPEAR 41/100 — 🟠 需要重大重构**

```
(S×3)+(P×2)+(E×2)+(A×1.5)+(R×1.5) = (3×3)+(5×2)+(4×2)+(5×1.5)+(4×1.5) = 9+10+8+7.5+6 = 40.5 → 41
```

安全维度因命中 CRITICAL 按规则封顶 3 分。共 33 条：CRITICAL 1 / MAJOR 11 / MINOR 15 / NIT 6，另有 3 条待确认不计入。

### 5.1 CRITICAL

| 编号 | 问题 | 位置 | 置信度 |
| --- | --- | --- | --- |
| C-01 | 任意登录账号可按 entry id 读取他人订阅条目（含私有源） | `article.go:47-51`、`:118-124`、`:159-163`、`api_v1.go:583-587` | 确定 |

依据：四处均 `First(&entry, "id = ?", …)`，无 `subscriptions.user_id` 关联；`data.go:19-21` 包注释写明隔离是有意设计，故这四处是遗漏而非选择。四条路由都在 `RequireUser()` 组内，攻击者模型是任意已登录账号。

### 5.2 MAJOR

| 编号 | 问题 | 位置 |
| --- | --- | --- |
| M-S1 | SSRF：`ResolveURL` 只校验 scheme 与 host 非空，无 IP 解析 | `fetcher.go:72-101`、`readability.go:61-70`、`resolver.go:98-108` |
| M-S2 | 认证端点无速率限制 | `router.go:55-56,76`、`auth.go:100-126,284-318` |
| M-S3 | 入站请求体无上限（全仓无 `MaxBytesReader`） | `auth.go:102`、`organise.go:496`、`subscription.go:52` |
| M-S4 | 账号枚举时间侧信道：未知邮箱立即返回，已知邮箱跑 bcrypt cost=12 | `auth.go:107-113` vs `118-122` |
| M-R1 | 未登录访问 `/admin` 302 到不存在的 `/login` | `middleware/session.go:70` |
| M-R2 | enrol 先消费令牌再校验邮箱占用，409 时令牌已烧 | `setup.go:80-97` + `store.go:191-194` |
| M-R3 | `Search` 未应用 `hide_from_timeline`/`is_private` | `api_v1.go:643-665` |
| M-R4 | 列表成员替换无事务：先 `Delete` 再插入 | `organise.go:239-243` |
| M-P1 | `GET /api/v1/feeds` 2N+1 查询，跑在 `MaxOpenConns=1` 上 | `api_v1.go:179-221` |
| M-A1 | handler 直连 gorm 绕过 store（59 + 15 处） | 5 个 handler 文件 |
| M-E1 | `attachFeeds` 完全吞掉插入错误 | `organise.go:272-290` |

### 5.3 MINOR（15 条，摘录）

| 编号 | 问题 | 位置 |
| --- | --- | --- |
| m-01 | `RefreshAll` 未接线，从不调用 `RefreshNow`，返回的 `queued` 是假的 | `organise.go:632-638` |
| m-02 | `readability.Cache` 整套死代码，`main.go:124` 仍白建对象 | `readability.go:36,120-197` |
| m-03 | `data.go:443` 丢弃错误，列表成员静默丢失 | `data.go:443` |
| m-04 | `organise.go:521` 丢弃错误，OPML 导入把已订阅源报成新增 | `organise.go:521-524` |
| m-05 | `total += len(rows)` 统计构造行数而非 `RowsAffected` | `api_v1.go:437` |
| m-06 | `expiresAt` 硬编码 30 天，与 `RIVEN_SESSION_DAYS` 无关 | `dto.go:85` |
| m-07 | 搜索前导通配符全表扫描，结果固定 50 条不可翻页 | `api_v1.go:652-660` |
| m-08 | `MarkRead` 的 feed 级展开不分批，大源撞 SQLite 绑定参数上限 | `data.go:297-313` |
| m-09 | `recordFailure` 丢弃更新错误，退避静默失效 | `fetch/service.go:373-383` |
| m-10 | 改密码后清理会话丢弃错误 | `auth.go:206-212` |
| m-11 | `InvalidateTokens` 丢弃错误 | `setup.go:107` |
| m-12 | 两个 `truncate` 按字节切，切断 UTF-8 多字节序列 | `store.go:302-307`、`fetch/service.go:837-842` |
| m-13 | `models.Category` 表全仓零读写 | `models.go:201-206` |
| m-14 | 渲染期写 ref（React 19 并发渲染下不保证顺序） | `App.tsx:283-284` |
| m-15 | `COPY . .` 无 `.dockerignore` | `Dockerfile:30` |

### 5.4 NIT（6 条）

`SameHash` 零调用（`auth.go:108-111`）、`ConsumeToken` 零调用（`store.go:132-152`）、`notImplemented` 零调用（`router.go:223-229`）、`PurposeVerify`/`PurposeResetPass` 未使用（`models.go:29-30`）、`status.go:28-30` 注释与实现不符、`organise.go:165` 注释错位。

### 5.5 待确认（不计入总数）

| 编号 | 疑问 | 位置 |
| --- | --- | --- |
| Q-01 | `self` 与 `api` 两组同前缀 `Group("/")` 的中间件重复挂载是否必要 | `router.go:83-91` |
| Q-02 | 重复订阅后重读 `updated_at` 是否多余 | `subscription.go:103-111` |
| Q-03 | `EnrolmentPending` 错误被吞，DB 故障时降级到登录页是否符合产品意图 | `setup.go:119-140` |

### 5.6 做得好的地方

1. XSS 防线完整：全仓唯一 `dangerouslySetInnerHTML` 在 `Reader.tsx:139`，输入必经 `sanitizeArticle`（DOMPurify + `FORBID_TAGS` + 相对 URL 解析 + `rel="noreferrer noopener"`）；`theme/content.js` 走 `TreeWalker` 只改文本节点。
2. 会话令牌合规：32 字节 `crypto/rand`、只存 SHA-256、`HttpOnly` + `SameSite=Lax`、bcrypt cost=12；读路径刻意不删过期行。
3. SQL 全参数化：`Sprintf("SELECT` 零命中，两处 `Raw()` 都是常量 SQL + `?`。
4. 路径遍历防护正确：`serveBuildFile:405-433` 用 `filepath.Abs` + 前缀包含校验。
5. 无 CSRF token 是合理取舍：`SameSite=Lax` + 状态变更全走 POST/PATCH/DELETE + 无 CORS 通配。
6. 注释质量高：多数解释「为什么」并附真实事故记录。

## 6. 上线前风险评估

**结论：阻塞（不可放行）**

| 检查项 | 结论 | 关键证据 |
| --- | --- | --- |
| 1 前端无效代码 + 字体 | ⚠️ 部分通过 | 字体：零字体文件、零 `@font-face`、零远程字体，全系统字体栈；唯一内嵌字形是 Apache-2.0 的 Material Symbols SVG path。死代码：8 个零引用导出 + 1 死模块 + 1 未使用 import + 4 条死 CSS |
| 2 后端废弃测试路由 | ⚠️ 部分通过 | 无 `/test`/`/debug`/`/mock`/`/pprof`/`/metrics`；数据类路由鉴权有效。但 `notImplemented` 死 handler、`/api/admin/*` 匿名 302+HTML、未知路径 200+SPA 外壳 |
| 3 函数中文注释 | ❌ 不通过 | 268 个函数含中文注释 2 个 = 0.7%；导出维度 2/145 = 1.4%；3 处注释与实现不符 |
| 4 开源组件 license | ⚠️ 部分通过 | 零 copyleft（Go 33 模块：MIT 18 / BSD-3 9 / BSD-2 1 / MIT+Apache 1；npm 126 包：MIT 116 / ISC 5 / Apache-2.0 2 / BSD-3 1 / CC-BY-4.0 1 / MPL-2.0 OR Apache-2.0 1）。但无任何 NOTICE 文件，BSD/Apache 复现义务未履行；`LICENSE` 明写禁止再分发 |
| 5 漏洞扫描 | ❌ 不通过 | `govulncheck` 退出码 3：21 条标准库漏洞命中可达路径，最高要求 go1.26.11；第三方模块 0；`npm audit`（官方源）0；`gitleaks` 工作区与 25 提交均 0 |

### 阻塞项

| 编号 | 阻塞项 | 关闭标准 |
| --- | --- | --- |
| B1 | 缺 `.dockerignore`：`COPY webapp/ ./` 把宿主 `node_modules` 覆盖 `npm ci` 装好的 linux 依赖；`COPY . .` 把 `data/*.db` 带进镜像层 | 新增 `.dockerignore` |
| B2 | 21 条标准库漏洞可达；`go.mod` 无 `toolchain`、`Dockerfile` 用浮动 `golang:1.26-alpine` | 加 `toolchain go1.26.11` + 固定镜像，重跑归零 |
| B3 | 三个 `FROM` 全浮动，`@sha256:` 计数 0 | 改 digest 固定 |
| B4 | `LICENSE` 明确禁止再分发与商用，与对外发布冲突 | 维护者出具正式许可声明 |
| B5 | 第三方许可声明义务未履行 | 生成 `THIRD-PARTY-NOTICES.md` 并 `COPY` 到镜像 |

### 未验证项（关键）

镜像层 CVE 完全未评估（本机无 docker / trivy / grype）；`docker build` 端到端未执行；`npm audit` 默认 registry 的 audit 端点返回 404；浏览器 E2E 未执行（无 Playwright）。

## 7. 必要性审查（剃刀）

**Verdict：核心 Keep，12 项 Delete，1 项 Replace，6 项 Prove first。**

真正过度的不是架构，而是「两套前端中只有一套有构建产物」所带出的整条回退链路；数据库、配置、鉴权、抓取这些看起来复杂的部分，每一项都能指出删除后具体坏掉什么。

### 7.1 Delete（零风险）

| 编号 | 概念 | 位置 | 证据 |
| --- | --- | --- | --- |
| Z-01 | `lib/overlays.ts` 整模块 + `useFocusTrap` 的 `TRAP_PORTAL` 分支 | `overlays.ts:1-17`、`useFocusTrap.ts:14,49-58` | 零引用；`data-focus-trap-portal` 唯一写入者就是该死文件，故 portal 分支永不可达 |
| Z-02 | `notImplemented` | `router.go:223-229` | 零调用；`compat.md:147` 还声称 501 由它实现，实际 `auth.go:329` 返回 403 |
| Z-03 | `SameHash` | `auth.go:108-111` | 零调用 |
| Z-04 | `AuthToken.Payload` 列 | `models.go:61`；`main.go:198`、`setup.go:290,359` | 三处写入全是空串，零读取 |
| Z-05 | `PurposeVerify` / `PurposeResetPass` | `models.go:29-30` | 各 1 次命中（定义处） |
| Z-06 | `EntryDTO.AuthorURL` / `AuthorAvatar` | `dto.go:309-310` | `models.Entry` 无对应列，永远为空串 |
| Z-07 | `categories` 表 | `models.go:201-207,229` | 零读写；分类走 `subscriptions.category` 的 GROUP BY |
| Z-08 | `List.View` 字段 | `models.go:188`；`organise.go:172,181-191`；`data.go:452` | `UpdateList` 请求体无 View 字段，无更新路径 |
| Z-09 | `mustExit` 的 `RIVEN_DEBUG` 分支 | `subcommands.go:295-301` | 对字符串是恒等变换 |
| Z-10 | 6 个零消费图标 | `icons.tsx` | 词元扫描 53→47 导出 |
| Z-11 | `cdp_shot.py` | `scripts/` | 零引用 |
| Z-12 | `icons-compare.mjs` | `scripts/` | 自述前置条件（旧版本在 git history）已消失 |

### 7.2 Delete（文档）

| 编号 | 概念 | 证据 |
| --- | --- | --- |
| Z-D1 | `docs/design/tokens.md` | 它描述的不是当前代码：`--rs-ink`、`#48484a`、`#68686d`、`#005cb8`、`--rs-danger-text`、`--rs-surface-4`、`--rs-row-active` 在 `tokens.css` 全部 0 命中 |
| Z-D2 | `accent-theming.md` 的 `14.12` 起方法记录（约 2570 行） | 「本文终」×7、「全文完」×4 是多轮追加残留；全文仅 141 行涉及色值 |

### 7.3 Replace

`accent-theming.md` 的 `14.1`–`14.11`（约 770 行色板规范）并入 `design-system.md`——它自己写「本文件是 design-system.md 的第 14 章」。

### 7.4 Prove first

兼容前端回退路径、`theme/` 整体、`GET /lists` vs `/lists/list`、`isAPIPrefix` 的 13 条纯渲染层前缀、`Setting.tab` 维度、`AI_CHAT_ENABLED: true`。

关键证据：`Dockerfile` 无 `COPY web/`；`verify.mjs:236-240` 注释写明验收「必须在从未构建前端的检出上通过」，故回退路径从未被测试覆盖。

### 7.5 必须保留的复杂度

会话与凭据边界、`sanitizeArticle`、`/sync/*` 404 语义、R6 的显式 `column:`、R4 的探测顺序、可观测性（`-health` 不碰库、`stats` 三类告警）、退避与条件请求、v1 分页全序游标、`preferences` 指针字段、`templates.go` 独立 HTML 页、`verify.mjs` 的「不断言前端产物」决策、`theme/contracts.js` 的契约集中制。

### 7.6 被证伪的误解

| 误解 | 真相 |
| --- | --- |
| v1 已能完全替代兼容面 | 证伪：`webapp/src/api.ts` 仍有 17 处根级兼容路径调用 |
| 存在双图标体系 | 证伪：`material-symbols.tsx` 是路径数据、`icon-base.tsx` 是构造器、`icons.tsx` 是 API，三层一条链 |
| 存在三套 star/已读状态 | 证伪：`star` 就是 `collection`，两个名字是两套接口契约 |
| 配置项有僵尸 | 证伪：15 个环境变量逐个核对，无一僵尸 |

## 8. 产品与代码库审计

**有条件可用，C+，77/100。** 单人自托管可上线；以多用户为卖点不可上线。

| 类别 | 权重 | 得分 |
| --- | ---: | ---: |
| 产品清晰度 | 10% | 82 |
| 核心功能 | 15% | 84 |
| UX / 用户流程 | 15% | 74 |
| 视觉完成度 | 10% | 88 |
| 架构 | 12% | 84 |
| 安全 / 隐私 | 12% | 55 |
| 性能 | 8% | 76 |
| 可靠性 / 测试 | 8% | 78 |
| 功能完整度 | 6% | 78 |
| 商业 / 上线就绪 | 4% | 60 |

加权 Overall 76.8 → 77；Launch Readiness 62；True Score 72；AI 生成感 2.5/10；预期投诉严重度 6/10。

### 8.1 P0

| 编号 | 问题 | 证据 |
| --- | --- | --- |
| P0-1 | 任意登录用户可按 entry id 读取他人订阅正文（含私有源） | 实测：bob 未订阅，`GET /api/v1/entries/<id>` 返回 200 + 完整正文；alice 设 `isPrivate:true` 后仍 200。`docs/api/v1.md:196` 承诺 404 |
| P0-2 | 服务端抓取无目标地址校验 | 实测：`GET /feeds?url=http://169.254.169.254/latest/meta-data/` 返回 `dial tcp 169.254.169.254:80`，证明请求由服务端发起 |

### 8.2 P1

| 编号 | 问题 | 位置 |
| --- | --- | --- |
| P1-1 | `/api/v1` 绕过 setup 门禁 | `router.go:138-139` 只挂 `RequireUser()`，兼容组 `:90-91` 挂了 `SetupGate()` |
| P1-2 | 管理员「刷新全部」是空实现 | `organise.go:633-638`，`Organise` 结构体无 scheduler 字段 |
| P1-3 | 登录无任何限速 | 连续 5 次错误密码均 401，无延迟/锁定/验证码 |
| P1-4 | 打开文章失败显示「选一篇文章」 | `Reader.tsx:93` 的 `detail && entry &&` 把 `:132` 的错误块包在内部 |
| P1-5 | 手机设置弹窗不可用 | `app.css:2048-2052` 固定 `208px minmax(0,1fr)`，11 个 `@media` 无一条命中 `.settings` |
| P1-6 | 侧栏加载中显示「还没有订阅源」 | `App.tsx:135` 初始 `feeds=[]`，`Rail.tsx:377-381` 无条件渲染空态 |
| P1-7 | 「填首页会自动发现订阅源」是文案承诺，后端未实现 | `AddFeedSheet.tsx:87` vs `feed/parse.go:17` |

### 8.3 P2（9 条，摘录）

N+1、read-all 全量 `Pluck`、`expiresAt` 硬编码 30 天、抽屉宽度未按 `ux-spec.md:800` 实现（`app.css:2877` 固定 264px）、feed 操作仅右键可达、6 处文档漂移、死代码与死表、前端错误文案含两条永不匹配条目、未映射错误直接显示英文。

### 8.4 文档漂移 6 处

| 位置 | 声称 | 实际 |
| --- | --- | --- |
| `product-scope.md:53` | `internal/handlers/accounts.go` | 文件不存在 |
| `product-scope.md:84` | `theme/` 十份文件 | 9 个 |
| `product-scope.md:104`、`README.md:167`、`AGENTS.md:62`、`CONTRIBUTING.md:33`、`theme.md:125`、`design-system.md:918`、`deploy-binary.md:96` | `86 checks` | 实跑 104 |
| `api/v1.md:102`、`api.ts:25` | view 枚举 0 至 4 | `models.go:130-136` 与 `lib/views.ts` 都是 0..3 |
| `models.go:6` | 引用 `PLAN-cloud-client.md §7.4` | 该文件不在仓库 |
| `README.md:54` | 「前端产物已在其中」 | `webapp/dist/` 被 gitignore |

## 9. 共性问题

≥3 个子代理独立命中的问题，合并为单一定位。

| 编号 | 共性问题 | 命中项目 | 定位 |
| --- | --- | --- | --- |
| X-01 | 条目读取缺归属校验（IDOR） | 架构 / 代码 / 产品 / 剃刀 | `article.go:48/119/160` + `api_v1.go:584` |
| X-02 | SSRF：出站无目标地址校验 | 代码 / 产品 / 上线 | `fetcher.go:72-101`、`readability.go:61-70`、`resolver.go:98-108` |
| X-03 | `GET /api/v1/feeds` 的 2N+1 查询 | 架构 / 代码 / 复用 / 产品 | `api_v1.go:180-200` |
| X-04 | handler 层绕过 store 直连 gorm | 架构 / 代码 / 复用 | 59 处 `store.DB()` + 15 处 `h.db.` |
| X-05 | 双接口面重复实现 | 架构 / 复用 / 代码 / 剃刀 | 重复的是实现而非接口：`scopeQuery` vs `data.Entries`、`applyRead` vs `applyReadScope` |
| X-06 | 无速率限制 | 代码 / 产品 / 上线 | 全仓零命中 |
| X-07 | `RefreshAll` 空实现 | 代码 / 产品 | `organise.go:633-638` |
| X-08 | `.dockerignore` 缺失 | 代码 / 上线 | `Dockerfile:22/30` |
| X-09 | 文档漂移 | 架构 / 产品 / 剃刀 / 上线 | 并集约 12 处 |
| X-10 | 死代码 | 代码 / 上线 / 剃刀 / 复用 | 并集 13 项，见第 7.1 节 |
| X-11 | 测试缺口：9 包零测试 / 前端零测试 / 无 CI | 架构 / 代码 / 复用 / 产品 | 无 `.github` |
| X-12 | `/login` 是虚构路由 | 架构 / 代码 / 上线 / 产品 | `middleware/session.go:70` |

## 10. 冲突裁定

| 编号 | 冲突 | 各方立场 | 裁定 |
| --- | --- | --- | --- |
| K-01 | 总分严重分歧 | 代码 41/100、架构 43/100、产品 77/100 | 不比较分数，以 P0 清单为准。前两者是缺陷导向（封顶规则放大单一 CRITICAL），后者是十类加权（优点也计分）。两者不矛盾，都指向先修 X-01/X-02/X-04 |
| K-02 | handlers 分层是否被违反 | 架构/代码/复用：整层违反；产品审计：只在 `router.go:141` 一处例外 | 架构/代码/复用正确。产品审计只看到 `internal/database` 未被 import，漏了 `store.DB()` 逃生门 |
| K-03 | 兼容接口是否该删 | 剃刀：`/api/v1/settings` 应删、`GET /lists` 待证；架构/复用：双面应共享实现；产品：兼容面 Keep | 接口 Keep，实现共享。真正该删的只有 `GET /api/v1/settings`（零调用方）与 `notImplemented` |
| K-04 | 中文注释是否算缺陷 | 上线审查：不通过（1.4%）；其余五方未提及 | 规范冲突，需用户决策。仓库约定是英文注释且质量高。但 3 处「注释与实现不符」是真缺陷，与语言无关 |
| K-05 | `theme/` 的处置 | 剃刀：Defer；架构：R8 违反 3 处；复用：2 处未定义 token | 作为整体保留或整体休眠，不再分两件事维护。但 R8 的 3 处直写选择器与 2 处未定义 token 必须修 |
| K-06 | 测试数 / 验收数三个版本 | `AGENTS.md` 66 个测试；实测 67 个；`verify.mjs` 82 个 `check(` 展开为 104 项；文档写 86 项 | 以实跑为准：67 个测试函数 / 104 项验收 |
| K-07 | P0-1 的严重性 | 代码审查判 CRITICAL；产品审计判 P0 但注明「单用户可降 P2」 | 按多用户实例定级为 P0：`models.go:5-6` 写明「several people follow the same site」，且 `docs/api/v1.md:196` 自己承诺了 404 |

## 11. 修复批次

### 第 0 批：待决策（先定，后动手）

| 项 | 来源 | 影响 |
| --- | --- | --- |
| 产品定位：单人 vs 多用户 | 产品 8.5 | 决定 X-01 是 P0 还是 P2，决定是否重写隔离文档 |
| `LICENSE` 意图 | 上线 B4 | 当前文本禁止再分发，与发布冲突 |
| 注释语言约定 | 上线 检查项 3 | 决定改代码还是改清单 |

### 第 1 批：安全 P0

| 项 | 关联编号 | 位置 |
| --- | --- | --- |
| 归属校验 | X-01、C-01、P0-1、A-P1-3 | `article.go:48/119/160`、`api_v1.go:584`、`subscription.go:269-296/316-322` |
| SSRF 目标校验 | X-02、M-S1、P0-2 | `fetcher.go:72-101`、`readability.go:61-70`、`resolver.go:98-108` |
| `/api/v1` 挂 `SetupGate()` | P1-1 | `router.go:138-139` |
| 登录 / enrol 限速 | X-06、M-S2、P1-3 | `router.go:55-56,76`、`auth.go:100-126,284-318` |
| 入站 body 上限 | M-S3 | `router.go:43-48` |

### 第 2 批：构建与合规阻塞

| 项 | 关联编号 | 位置 |
| --- | --- | --- |
| `.dockerignore` | X-08、m-15、B1 | 仓库根 |
| Go 工具链 1.26.11 + 镜像固定 | B2、B3 | `go.mod`、`Dockerfile` |
| `THIRD-PARTY-NOTICES.md` | B5 | 仓库根 + `Dockerfile` |

### 第 3 批：功能正确性

| 项 | 关联编号 | 位置 |
| --- | --- | --- |
| `RefreshAll` 接线 | X-07、m-01、P1-2 | `organise.go:633-638` |
| enrol 令牌顺序 | M-R2 | `setup.go:80-105` |
| `attachFeeds` 返回 error + 事务 | M-E1、M-R4 | `organise.go:239-243,272-290` |
| `Search` 复用 `scopeQuery` | M-R3 | `api_v1.go:643-665` |
| `feedtext.ToText` 用 tokenizer | R-H1 | `feedtext.go:30,65` |
| `applyRead` 复用分块 | R-H2、m-08 | `data.go:326` |

### 第 4 批：UX

| 项 | 关联编号 | 位置 |
| --- | --- | --- |
| 阅读器错误态 | P1-4 | `Reader.tsx:93,132` |
| 设置页移动端断点 | P1-5 | `app.css:2048` |
| `feedsLoading` | P1-6 | `App.tsx:135`、`Rail.tsx:377` |
| 抽屉宽度 `min()` | 产品 8.3 | `app.css:2877` |
| 「填首页」文案 | P1-7 | `AddFeedSheet.tsx:87` |
| 列表错误加重试 | 产品 8.3 | `EntryList.tsx:101` |

### 第 5 批：架构与复用（本轮跳过）

store 下沉（X-04）、双面共享实现（X-05）、N+1（X-03）、`useColumnWidths` 改 `ResizeObserver`（R-M4）、`scripts/lib/cdp.mjs`（R-M7）。

### 第 6 批：清理与文档

| 项 | 关联编号 | 位置 |
| --- | --- | --- |
| 死代码 13 项 | X-10、Z-01～Z-12、n-01～n-04 | 见第 7.1 节 |
| `/login` 虚构路由 | X-12、M-R1、A-P2-2 | `middleware/session.go:70` |
| 文档漂移 12 处 | X-09、8.4 节 | 见第 8.4 节 |
| 剃刀 A/B 档 | 第 7.1、7.2 节 | 见左 |
| 加 CI | X-11 | `.github/workflows/` |
| 注释与文档清理 | 第 12 节 | 全仓 |

## 12. 注释与文档清理范围

| 类别 | 处置 | 示例 |
| --- | --- | --- |
| 与实现不符 | 改正 | `auth.go:41-45` 说 200 实为 401；`readability.go:190` 说供 health 端点实为零调用；`status.go:28-30` 说指向 RSSHub 实例但未使用 `cfg`；`organise.go:165` 注释错位 |
| 长篇重复 | 压缩为一句设计原因 | 各 handler 顶部多段「为什么不那样做」的推演，保留结论与约束，删去权衡过程 |
| 过时 | 删除或改写 | `models.go:6` 引用不在仓库的 `PLAN-cloud-client.md`；`compat.md:147` 描述已被删除的 501 行为 |
| 文档与源码冲突 | 以源码为准回写 | 第 8.4 节 6 处 |
| 第二事实源 | 删除 | `docs/design/tokens.md`（Z-D1） |
| 协作日志 | 删除，历史由 Git 承载 | `accent-theming.md` 的 `14.12` 起（Z-D2） |

保留：关键设计原因、约束条件、边界条件、非显然逻辑、必要用法说明。

## 13. 待决策项

1. 产品定位是单人 / 家庭自托管还是多用户团队？决定 X-01 的等级与隔离文档的写法。
2. `/admin/feeds/refresh` 是有意占位还是漏实现？若是占位，路由与按钮应一起删（R2 要求返回 404 而非假数据）。
3. `/login` 这个 302 目标是笔误还是漏建路由？
4. `RIVEN_SECURE_COOKIES` 默认 `false` 是否刻意？
5. `webapp/dist/` 不进仓库是有意的吗？`README.md:54`、`.gitignore`、`Dockerfile` 三者只有 Dockerfile 成立。
6. `theme/` 对自建前端完全无效，其维护价值需确认。
7. `AI_CHAT_ENABLED: true` 是给兼容渲染层的开关还是误设？

## 14. 未验证项

| 项 | 原因 | 影响 |
| --- | --- | --- |
| 镜像层 CVE | 本机无 docker / trivy / grype | distroless 基础镜像未评估 |
| `docker build` 端到端 | 同上 | B1 的修复效果只能静态推断 |
| 浏览器 E2E / 移动端实测 | 无 Playwright，`repo/` 未检出 | 移动端结论来自 CSS 静态阅读 |
| `go test -race` | 未运行 | 并发竞态未验证 |
| SQL 执行计划 | 未连接真实库跑 `EXPLAIN` | N+1 与全表扫描的实际代价未测 |
| 100+ 订阅源性能 | 测试库只有 1 个源 | 首屏延迟未实测 |
| `theme/` 的 DOM 契约是否匹配上游 | 本机无 `repo/` 检出 | theme 是否仍有效未知 |
| 上游渲染层实际请求清单 | 无法在仓库内取得 | 兼容面哪些端点真被调用未知 |
| `icons.mjs check` | 依赖 gitignore 的 `.iconwork/` | 生成物可复现性未验证 |
| `ScrollArea.tsx:80-82` 能否删 | 需浏览器实测 | 一处 layout thrash 待定 |
| `theme/tokens.css` 64 个未引用 token | 未逐个追查 | 清理范围待定 |


## 15. 修复执行记录（2026-12-04 同日）

本报告落盘后按第 11 节的批次顺序执行修复，第 5 批（架构与复用）按要求跳过。下列条目已关闭，验证命令与结果见各批末行。

| 批次 | 关闭的编号 | 主要改动 |
| --- | --- | --- |
| 第 1 批 | X-01、C-01、P0-1、A-P1-3、X-02、M-S1、P0-2、P1-1、X-06、M-S2、P1-3、M-S3 | 新增 `internal/netguard`（解析后校验 + 拨号二次校验）与 `internal/ratelimit`；条目与订阅读取加归属校验；`/api/v1` 挂 `SetupGate`；登录与 enrol 限速；请求体上限 256 KB（OPML 4 MB） |
| 第 2 批 | X-08、m-15、B1、B2、B3、B5 | 新增 `.dockerignore` 与 `THIRD-PARTY-NOTICES.md`；`go.mod` 加 `toolchain go1.26.11`，`govulncheck` 归零；镜像改用固定补丁版本 |
| 第 3 批 | X-07、m-01、P1-2、M-R2、M-E1、M-R4、M-R3、R-H1、R-H2、m-08 | `RefreshAll` 真正入队；enrol 先校验后消费令牌；`attachFeeds` 返回错误并进事务；`Search` 复用 `scopeQuery`；`feedtext.ToText` 改用 `x/net/html` tokenizer；`applyRead` 分块 |
| 第 4 批 | P1-4、P1-5、P1-6、P1-7、产品 8.3 的抽屉与重试 | 阅读器与列表各自有错误态与重试；设置页窄屏单列；侧栏加载态；抽屉宽度 `min()`；修正「填首页自动发现」文案 |
| 第 6 批 | X-10、Z-01～Z-12、n-01～n-04、X-12、M-R1、A-P2-2、X-09、X-11、R-H4、R-H5、A-P2-1 | 删除 12 处死代码与 `categories` 表；`/login` 改为 `/` 与 401 JSON；`check-tokens` 增加 theme 扫描；主题选择器移入 `contracts.js`；文档漂移修正；新增 CI |

跳过：第 5 批（X-04 store 下沉、X-05 双面共享实现、X-03 N+1、R-M4、R-M7）。

### 15.1 验证结果

| 命令 | 结果 |
| --- | --- |
| `go build ./cmd/hark` | 退出码 0 |
| `go vet ./...` | 无输出 |
| `go test ./...` | 7 个包 ok（新增 `netguard`、`ratelimit`，共 84 个测试函数） |
| `govulncheck ./...` | No vulnerabilities found |
| `node scripts/verify.mjs` | verified — 104 checks passed |
| `node scripts/check-tokens.mjs` | MISSING 0；THEME 全部解析 |
| `node scripts/verify-accent.mjs` | FAILS: 0 |
| `npx tsc -b` + `npx vite build` | 退出码 0 |

### 15.2 仍未关闭

第 5 批全部条目，以及第 14 节列出的未验证项（镜像层 CVE、浏览器 E2E、`go test -race`、SQL 执行计划）。
