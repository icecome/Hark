# 全面审查报告（2026-12-07）

针对工作区未提交改动的一轮全量代码审查，附依据全局 `AGENTS.md` 第 14 节（界面与界面文案）的前端文案清理清单。本报告先于修复产出，是后续修复批次的依据；修复完成后按 `docs/audits/README.md` 的约定，仍然成立的结论回写到 `docs/reference/` 与 `docs/architecture/`。

## 覆盖范围与读者

- 覆盖：`internal/`（35 个 Go 文件）、`cmd/`、`webapp/src/`（46 个 tsx/ts 文件、`app.css` 5235 行）、`docs/design/`，以及 `go.mod`、`Dockerfile`、`scripts/*.mjs` 的现状核对。
- 读者：执行修复的开发者；核对某条结论是否已关闭的维护者。
- 从哪读起：先读第 2 节结论总表，再按 `C- / M- / m- / n-` 编号到第 3–7 节查证据；前端文案清单独立成第 8 节，可直接照表改。
- 不重复：上一轮报告 [2026-12-04-full-review.md](2026-12-04-full-review.md) 已关闭的条目不再复述，其现状核对见第 2.3 节。

## 1. 审查基线

| 项 | 取值 |
| --- | --- |
| 仓库 | `C:\opt\workstations\project\web\Hark` |
| 分支与提交 | `main` @ `da47a20`，工作区 15 个文件有改动（13 个 M、0 个新增） |
| 改动规模 | `git diff` 1624 行：12 个已跟踪文件 +1024 / −77；另有 1 个未跟踪文件（见第 1.1 节） |
| 后端栈 | Go 1.26.0（`toolchain go1.26.11`）、Gin 1.10、GORM 1.31、SQLite（`glebarez/sqlite` 纯 Go） |
| 前端栈 | React 19、TypeScript 5.7、Vite 6；生产依赖 react / react-dom / dompurify |
| 审查模式 | 全量代码审计（不是 diff-only）；未提交改动逐行审查 |
| 风险等级 | **高（Red）**。改动触及外部输入入口（feed 正文进入 API 与阅读器）、公开 API 响应结构、以及前端渲染管线（`sanitizeArticle`）三处高风险面 |
| 轮次 | 第 2 轮。上轮 2026-12-04，上轮为百分比制，本轮统一为 0–10 整数 + 倍数权重，**两轮总分不可直接比较** |

### 1.1 实跑命令与结果

| 命令 | 结果 | 退出码 |
| --- | --- | --- |
| `go build ./...` | 无输出 | 0 |
| `go vet ./...` | 无输出 | 0 |
| `go test ./...` | 8 个包 ok（`auth` / `feed` / `feedtext` / `fetch` / `handlers` / `icon` / `netguard` / `ratelimit` / `store`），5 个包无测试 | 0 |
| `go test ./internal/handlers/ -run "TestLead\|TestMoving\|TestProxy" -v` | 26 个用例全部 PASS | 0 |
| `go test ./internal/handlers/ -cover` | `coverage: 27.7%` | 0 |
| `gofmt -d internal/handlers/api_v1.go` | 2 处差异（第 934–935 行多余空行、第 962 行缩进多一个 Tab） | 0 |
| `gofmt -l internal/ cmd/` | **列出 51 个文件，不可作为判据**：工作区为 CRLF，`gofmt` 把每个文件的行尾都判为差异。对 `HEAD` 版本的 `api_v1.go` 同样执行，输出为空，证明差异由本次改动引入 | 0 |
| `cd webapp && npx tsc -b` | 无输出 | 0 |
| `cd webapp && npx vite build` | 74 modules transformed，`dist/assets/index-*.js 477.69 kB` | 0 |
| `node scripts/verify.mjs` | `verified — 191 checks passed` | 0 |
| `node scripts/check-tokens.mjs` | `MISSING 0`；105 referenced / 108 defined | 0 |
| `node scripts/check-tokens.mjs --strict` | `UNUSED 3`：`--hs-ease-standard`、`--hs-space-12`、`--hs-text-34`（均非本次新增） | 1 |
| `npx eslint src --max-warnings=0` | 本仓库无 ESLint 配置，报 `couldn't find an eslint.config.*` | 2 |
| `git diff --check` | 无输出，无行尾空白 | 0 |

工具拼写约定：`gofmt -l` 在 CRLF 工作区不可用，判断格式漂移必须用 `gofmt -d <文件>` 或与 `HEAD` 版本对照。

## 2. 结论总表

### 2.1 评分

SPEAR 0–10 整数制，权重为倍数。

```
(S×3) + (P×2) + (E×2) + (A×1.5) + (R×1.5)
= (5×3) + (6×2) + (6×2) + (6×1.5) + (5×1.5)
= 15 + 12 + 12 + 9 + 7.5
= 55.5 → 56/100
```

| 维度 | 权重 | 评分 | 关键发现 |
| --- | --- | --- | --- |
| 安全 | 3x | 5/10 | 正文改写产出畸形 HTML（M-S1）；`videoSrc` 直塞 iframe 且无 `sandbox`（M-S2）；`/api/` 无差别直通（m-09） |
| 性能 | 2x | 6/10 | 每条目全文扫描两遍且无缓存；420 KB 实测 38 ms，`withContent=true&limit=100` 时放大 100 倍（M-P1） |
| 错误处理 | 2x | 6/10 | 新增代码无忽略的 error；但 `proxyInlineImages` 在无闭合 `>` 时静默 `break`，失败不可观测（m-12） |
| 架构 | 1.5x | 6/10 | 前后端各写一份「图标判定」与「媒体类型判定」，无共享契约（M-A1） |
| 可靠性 | 1.5x | 5/10 | 三种输入实测改变正文语义：`alt` 含 `>` 漏改、`<script>` 被破坏、`srcset` 漏改（M-R1、M-R2） |

**裁定：🟠 SIGNIFICANT ISSUES（55–59 区间需要重大修正）**。本轮无 CRITICAL；US$要修的是 M-S1、M-R1、M-R2 三条，其余按批次处理。

> 与上轮 41/100 的同口径对照不可用（上轮使用百分比制），所以「提升 15 分」是无效结论。有效的对照是条目级：上轮 CRITICAL 1 条（C-01 跨账号读取），本轮为 0 条，第 2.3 节给出核实证据。

### 2.2 问题汇总

| 级别 | 数量 | 说明 |
| --- | --- | --- |
| 🔴 CRITICAL | 0 | — |
| 🟠 MAJOR | 7 | 安全 2、可靠性 2、性能 1、架构 1、错误处理 1 |
| 🟡 MINOR | 14 | 见第 5 节 |
| 🔵 NIT | 11 | 见第 6 节 |
| **总计** | **32** | 0 + 7 + 14 + 11 |
| ⚪ Question | 4 | 待确认，**不计入总计** |
| 🟡 前端文案清理项 | 25 | 独立清单，不属于缺陷计数，见第 8 节 |

### 2.3 上轮问题现状核对

| 上轮编号 | 本轮核对 | 证据 |
| --- | --- | --- |
| C-01 / X-01 条目跨账号读取 | **已关闭** | `api_v1.go:432-434` 的 `scopeQuery` 以 `subscriptions.user_id` JOIN 收口；`Entry` handler 已改走 `scopeQuery`（`api_v1.go:1170-1174`） |
| X-02 / M-S1 SSRF | **已关闭** | `internal/netguard` 存在且 `fetch` / `icon` / `readability` 三处拨号前调用 |
| X-08 / B1 `.dockerignore` | **已关闭** | 仓库根存在 `.dockerignore`（921 字节） |
| B2 Go 工具链 | **已关闭** | `go.mod:5` 为 `toolchain go1.26.11` |
| X-04 store 下沉、X-05 双面共享、X-03 N+1 | **仍未关闭**（第 5 批按计划跳过） | 本轮不改动，不作为新问题上报 |
| X-11 前端零测试 | **仍未关闭** | 全仓无 `*.test.tsx` / `*.spec.ts`，`package.json` 无 vitest / jest |

## 3. CRITICAL 问题详情

本轮无 CRITICAL 级问题。

## 4. MAJOR 问题详情

### 4.1 安全类

| # | 文件 | 行号 | 问题 | 验证 | 置信度 |
| --- | --- | --- | --- | --- | --- |
| M-S1 | `internal/handlers/api_v1.go` | 1107-1139 | `proxyInlineImages` 逐字节切标签，对 `<script>` / `<style>` 的 raw text 不做区分，把正文里的 `<` 当标签解析并重新序列化 | 在仓库外临时包中抽取该函数编译运行：`<script>if (a<b && c>d) {}</script>` → `<script>if (a<b &&="" c="">d) {}</script>`；`<script>var s="<img src='…'>";</script>` → 序列化成双引号嵌套的 `<img src="/api/v1/icon?u=…">`，整段脚本语法失效 | 确定 |
| M-S2 | `webapp/src/lib/media.ts`、`webapp/src/components/VideoPlayer.tsx` | `media.ts:114-126`、`VideoPlayer.tsx:119-126` | 新增 `media` 分支把服务端从 feed 抽出的原始 `videoSrc` 字符串直接塞进 `<iframe src>`，且 iframe 无 `sandbox` 属性。该分支的注释写着 `embed` 臂「no feed-supplied string reaches the frame's src verbatim」，`media` 臂把这条保证作废 | 读 `media.ts:114-126`：`entry.videoKind === "livephoto" \|\| entry.live` 分支与末尾 `lowered.startsWith("http")` 分支都在返回前不校验协议；`VideoPlayer.tsx:119-126` 无 `sandbox`。Node 侧实测 `new URL("javascript:alert(1)/a.mp4", "https://local.invalid").pathname` 为 `alert(1)/a.mp4`，命中 `DIRECT_FILE`，被判成 `file` 臂 | 高 |

M-S1 的触发面说明：`<script>` 已在 `sanitizeArticle` 的 `FORBID_TAGS` 中被删除，所以这不是持久化 XSS；它的危害是**正文被静态破坏**——一个讲 JavaScript 的文章，代码块里的 `<` 与 `>` 会被改写，读者看到的是坏掉的代码。修复方向见第 9 节 P0-1。

### 4.2 可靠性 / 逻辑类

| # | 文件 | 行号 | 问题 | 验证 | 置信度 |
| --- | --- | --- | --- | --- | --- |
| M-R1 | `internal/handlers/api_v1.go` | 1114 | `strings.IndexByte(rest, '>')` 以第一个 `>` 作为标签结束，属性值内含 `>` 时切出半截标签，被 tokenizer 解析后又序列化回**原样字节**，导致该 `<img>` 的 `src` 静默漏改 | 临时包内实测：`<img alt="a > b" src="https://tvax4.sinaimg.cn/mw2000/x.jpg">` 经 `proxyInlineImages` 输出与输入**逐字节相同**，`src` 未被改写。对照组 `<img src="https://tvax4…">` 正确改为 `/api/v1/icon?u=…` | 确定 |
| M-R2 | `internal/handlers/api_v1.go` | 1122-1128、1155-1162 | `proxyInlineImages` 只改写 `img` 的 `src` 与 `video` 的 `poster` / `src`，不改写 `srcset`、`data-src`、`data-original`。懒加载图片与 `<source srcset>` 仍以读者 Referer 直连热链受保护的 CDN | 读 `proxyInlineImages` 的 `switch token.Data`（`api_v1.go:1122-1128`）只有 `img→src`、`video→poster,src` 三处；`rewriteAttr`（`:1155-1162`）只接受单一属性名。对照 `sanitize.ts:34-52` 已实现 `srcset` 的分段改写，说明该格式在真实 feed 中存在 | 高 |

### 4.3 性能类

| # | 文件 | 行号 | 问题 | 验证 | 置信度 |
| --- | --- | --- | --- | --- | --- |
| M-P1 | `internal/handlers/api_v1.go` | 656、724 | `assemble` 对每条目先跑 `movingMediaOf`（全文扫描）再在 `withContent` 时跑 `proxyInlineImages`（全文扫描），两者都无长度短路与缓存 | 临时包基准：420 KB 正文单次改写 38 ms（约 90 ns/字节）。`withContent=true` 的列表请求按 `limit` 放大，`limit=100` 时最坏 100 次全文扫描，跑在 `MaxOpenConns=1` 的 SQLite 连接上 | 高 |

### 4.4 架构类

| # | 文件 | 行号 | 问题 | 验证 | 置信度 |
| --- | --- | --- | --- | --- | --- |
| M-A1 | `internal/handlers/api_v1.go`、`webapp/src/lib/sanitize.ts` | `api_v1.go:892-906`、`sanitize.ts:106-122` | 「一张图是图标还是内容」的判定在前后端各写一份且规则不同：服务端要「尺寸 + 图标类/图标路径」双条件，前端只看类名与文件名，且**缺**服务端的 `"/icon"` 与「括号 alt + `/emote/`」两条规则。结果是服务端剔掉的图标前端照渲，B 站表情在正文里显示为破图 | 逐项比对两处实现：`sanitize.ts:107` 的 `ICON_CLASSES` 为 `{url-icon, icon-link}`，`api_v1.go:901-902` 的 `hasClass` 同两项；`sanitize.ts:110` 的 `ICON_ASSETS` 缺 `"/icon"`；服务端 `isBracketedAlt + /emote/`（`api_v1.go:905`）前端无对应实现 | 高 |

### 4.5 错误处理类

| # | 文件 | 行号 | 问题 | 验证 | 置信度 |
| --- | --- | --- | --- | --- | --- |
| M-E1 | `webapp/src/components/VideoPlayer.tsx` | 119-126 | `media` 臂的 iframe 没有 `sandbox`，`allow` 包含 `allow-same-origin` 与 `allow-scripts` 的组合语义缺失，失败时也没有可感知错误态：iframe 加载失败只显示空白，读者无从区分「没有内容」与「加载失败」 | 读 `VideoPlayer.tsx:119-126` 与 `:136-160` 的 `page` 臂，只有 `page` 臂给出「打开原文」出路 | 高 |

## 5. MINOR 问题列表

| # | 文件 | 行号 | 问题 |
| --- | --- | --- | --- |
| m-01 | `internal/handlers/api_v1.go` | 934-935、962 | `gofmt` 不通过：`isSmallFixedSize` 上方多一个空行，`if !strings.HasSuffix(...)` 缩进多一个 Tab。CI 若加格式门禁会直接失败 |
| m-02 | `internal/handlers/api_v1.go` | 978-1009 | 注释声明「按 CSS 长度换算像素」，但单位表缺 `em` / `ex` / `ch`，`width: 1.5em; height: 1.5em` 的 24×24 图标被判为非字形、当作正文图片收进列表。`%`、`vw`、`calc()` 缺失与注释的说明一致，不算冲突 |
| m-03 | `internal/handlers/api_v1.go` | 927 | `isIconAsset` 的 `"/icon"` 标记是死项：函数已用 `LastIndexByte('/')` 截掉路径分隔符，该分支永不命中 |
| m-04 | `internal/handlers/api_v1.go` | 662-667 | `withImages=false` 分支走 `leadImage`，其内部用 `videoPoster` 兜底；而 `withImages=true` 分支的 poster 兜底写在分支内部，`/api/v1/entries` 默认参数（`withImages=false`）与搜索结果两条路径对「纯视频帖」给出不同的 `image` 结果 |
| m-05 | `internal/handlers/api_v1.go` | 1124-1135 | 命中热链的标签被 tokenizer 重新序列化（`<IMG SRC=` 变 `<img src=`、布尔属性变 `controls=""`），未命中的标签保持原字节，同一段 HTML 混用两种保真度 |
| m-06 | `internal/handlers/api_v1.go` | 1067-1068 | `movingMediaOf` 只读 `video` 的 `src` 与 `poster`。`data-src` 承载地址的懒加载视频、以及只写 `<source>` 子元素而无 `src` 的视频，都落进 `Kind="embed"`，与 `Live=true` 的真实分类不符 |
| m-07 | `internal/handlers/api_v1.go` | 1186-1193 | `Entry` handler 对 `entry.Content` 再跑一次 `proxyInlineImages`，而 `assemble` 已对同值内容改写一次。改写幂等（结果以 `/` 开头时 `HasPrefix(raw, "http")` 直接放行），所以是冗余计算而非缺陷，但 420 KB 正文就是 38 ms 的重复开销 |
| m-08 | `webapp/src/lib/sanitize.ts` | 71-76 | 无 `poster` 的 `<video>` 连子树一起 `remove()`，`<track>` 字幕轨与普通可控视频（很多源站的 `<video controls>` 不带 poster）一并消失 |
| m-09 | `webapp/src/lib/sanitize.ts` | 128 | `resolve` 对任何以 `/api/` 开头的值直接返回。恶意 feed 可写 `<img src="/api/v1/一些路径">`，浏览器以同源图片请求去探该路径是否存在，返回码可通过 `onload` / `onerror` 观测。读不回内容，但构成存在性探测面 |
| m-10 | `webapp/src/lib/media.ts` | 117-118 | `new URL(src, "https://local.invalid")` 对相对路径与协议相对地址（`//evil.example/x.mp4`）也命中 `DIRECT_FILE`，随后把原样相对地址交给 `<video src>`，绕开了「file 臂必须是绝对 http(s) 地址」的约定 |
| m-11 | `webapp/src/App.tsx` | 300-321 | 失效范围回落用 `navigate(..., { replace: true })` 改写地址。文件夹重命名的瞬间若 `feeds` 尚未刷新，读者会被判为「范围已删除」踢回全部文章，且 `replace` 覆盖了原历史项，后退无法恢复 |
| m-12 | `internal/handlers/api_v1.go` | 1116-1118 | 正文里出现最后一个 `<` 之后无闭合 `>` 时直接 `break` 并原样输出余下内容，不计数、不记日志。失败不可观测，线上若出现漏改只能靠肉眼发现 |
| m-13 | `webapp/src/hooks/useRoute.ts` | 62、64 | `view` 与 `folderView` 两个局部变量赋值完全相同（`isView(parsedView) ? parsedView : ALL_VIEWS`），`folderView` 是死变量 |
| m-14 | `webapp/src/components/Rail.tsx`、`webapp/src/styles/app.css` | `Rail.tsx:223-224`、`app.css:2500-2501` | 本次改动引入双空行，与同文件其它段落的单空行不一致 |

## 6. NIT 问题列表

| # | 文件 | 行号 | 问题 |
| --- | --- | --- | --- |
| n-01 | `webapp/src/App.tsx` | 283 | 注释引用了不存在的符号 `scopeFromHistory`，实际函数是 `takeHistoryScope()` |
| n-02 | `webapp/src/App.tsx` | 360 | `// eslint-disable-next-line react-hooks/exhaustive-deps` 指向本仓库不存在的 ESLint 规则，会让读者误以为依赖数组已被工具校验 |
| n-03 | `webapp/src/styles/app.css` | 2496-2499 | `.article-body img[data-live-photo="true"] { position: relative; cursor: default }` 两条声明在 `img` 上均为空操作；注释承诺的「small mark」在图里没有实现（`img` 是替换元素，放不了 `::after`） |
| n-04 | `webapp/src/components/Rail.tsx` | 510-515 | `.rail-blank` 是可 Tab 的空按钮，键盘用户会多出一次「看不见的」焦点停靠；`title` 里的「点击」对键盘用户是错误指令 |
| n-05 | `webapp/src/styles/app.css` | 618-621 | `.rail-body .scroll-view` 改为 flex 列后未给子项设 `flex-shrink: 0`，内容超高时固定区块（`.view-head`）会被压缩 |
| n-06 | `webapp/src/components/EntryList.tsx` | 432-457 | `social-live` 卡片只判断 `entry.video` 是否存在；服务端在「仅一张图且等于 poster」时会清空 `images` 但保留 `image`，此时同一画面出现在缩略图与实况卡两处。前端加 `entry.video !== entry.image` 即可 |
| n-07 | `webapp/src/lib/media.ts` | 106-111 | `mediaOf` 入参使用内联对象类型而非 `Pick<Entry, ...>`，`Entry` 字段变更时不会在此处报错 |
| n-08 | `internal/handlers/api_v1.go` | 893-897 vs 978-984 | 两处注释互相矛盾：前者说尺寸是「第二信号、单一信号不足以判定」，后者说「font units 一律视为非固定长度」。实际效果是 `em` 图标漏判 |
| n-09 | `internal/handlers/api_v1.go` | 955 | `smallest := 0.0` 用哨兵值代替三态。实测结果正确（`width:0px;height:0px` → false，`width:0px;height:1rem` → true），但依赖「0 不会被当作有效最小值」这一隐含约定 |
| n-10 | `webapp/src/components/Rail.tsx` | 513-514 | `.rail-blank` 的 `aria-label` 与 `title` 文案完全相同。`aria-label` 胜出为可访问名，`title` 是冗余 |
| n-11 | `webapp/src/api.ts`、`webapp/src/lib/sanitize.ts` | `api.ts:114-125`、`sanitize.ts:34-52` | `video` / `videoKind` / `videoSrc` / `live` 四个新增字段在 `api.ts` 注释完备，但 `docs/api/v1.md` 未登记（R9 要求接口变更同步更新文档），见 Q-04 |

## 7. 待确认问题

> 不计入问题总数。需作者或产品决策后再定性。

| # | 文件 | 行号 | 疑问 | 已查证据 |
| --- | --- | --- | --- | --- |
| Q-01 | `internal/handlers/api_v1.go` | 1093-1143 | `proxyInlineImages` 的定位是「只改图片地址」，但它实际重新序列化了整段标签。是否接受「改写后标签格式变化」这一代价，还是要求逐字节保真（只替换属性值区间）？两种做法的修复量差一个数量级 | 读函数全文；实测命中热链的标签被重新序列化、未命中的保持原字节 |
| Q-02 | `webapp/src/lib/sanitize.ts` | 71-76 | 无 `poster` 的 `<video>` 是否应该整条删除？删除让正文变干净，但也让「有字幕轨却无 poster」的视频彻底消失 | 读代码；`FORBID_TAGS` 不含 `track`，所以删除是这一行新代码造成的 |
| Q-03 | `webapp/src/App.tsx` | 280-291 | `pending` 是模块级变量，`takeHistoryScope()` 是「读一次即清空」的单次投递。同页面若同时挂两个 `ReaderShell`（HMR 或未来多实例）会互相吞值。当前全仓只有 `App.tsx:283` 一处调用，是否需要改为 `useRef` 实例内投递？ | `grep -rn takeHistoryScope webapp/src` 命中 2 处（定义 + `App.tsx:283` 调用） |
| Q-04 | `docs/api/v1.md` | 全文 | `APIEntry` 新增的 `video` / `live` / `videoKind` / `videoSrc` 四个字段未写入接口文档。是「随本轮修复一起补文档」，还是「先合代码后补」（违反 R9）？ | `grep -n "video" docs/api/v1.md` 零命中；`grep -n "Video " internal/handlers/api_v1.go:105-113` 确认字段已在响应结构中 |

## 8. 前端文案清理清单（依据全局 `AGENTS.md` 第 14 节）

判定依据摘要：界面本身承担表达；副标题、说明段落、块级帮助文案、装饰性微文案默认不写；表单字段保留标签（`label[for]`），占位符不能替代标签；图标按钮必须有可访问名；危险或不可逆操作保留写明对象与不可逆性的后果提示；状态反馈用界面元素表达（状态样式、空态图形、骨架）。

方法的局限：文案的分段是从源码机械提取的（JSX 文本节点 + `aria-label` / `title` / `placeholder` / `alt` 等属性 + 中文字符串常量），共 103 条界面字符串、141 处中文字符串常量。**是否属于「冗余说明」需要判断，不靠正则**，因此下表逐条给出判定与理由，而不是一份自动生成的结果。

### 8.1 必须保留（不得清理）

| 类别 | 数量 | 依据 | 代表位置 |
| --- | --- | --- | --- |
| 可访问名（`aria-label` / `title` / `alt`） | 97 | 14.2「图标按钮有可访问名」「可访问性不为清爽让路」 | `Lightbox.tsx:124`、`VideoPlayer.tsx:95`、`Rail.tsx:286` |
| 表单字段标签 | 全部 `htmlFor` | 14.2「保留标签，可用 `label[for]`」 | `AddFeedSheet.tsx:117,130,141`、`AccountsPane.tsx:437,448,461` |
| 危险 / 不可逆操作的后果提示 | 8 | 14.2「删除、支付、提交永久性变更必须保留清晰的后果提示，措辞写明对象与不可逆性」 | `AccountsPane.tsx:66,91`（停用 / 删除账号）、`SettingsPage.tsx:727,820,1181`（取消订阅、删除列表） |
| 状态反馈文案（加载、空态、失败） | 全部 | 14.2「失败、空态、加载态用界面元素表达」 | `EntryList.tsx:288`（加载更多）、`SettingsPage.tsx:875,1210`（空态）、各 `toast` / `error-text` |
| 校验错误文案 | 全部 | 14.2 状态反馈 | `AccentPicker.tsx:39-41`、`EditFeedSheet.tsx:124` |

存疑而不动的两条：`Lightbox.tsx:124-125` 与 `Rail.tsx:286` 的 `title` 与 `aria-label` 文案重复（n-10 同类）。14.2 只要求「有可访问名」，没有要求两处都写。这是可清理项，但清理会牺牲鼠标悬停提示，归入 8.4 待决策，不擅自删除。

### 8.2 建议删除（说明段落类，10 处）

| # | 文件 | 行号 | 现有文案 | 判定与理由 |
| --- | --- | --- | --- | --- |
| 1 | `SettingsPage.tsx` | 95 | 「侧栏订阅列表的结构，以及每次打开时的默认状态。这些设置保存在账号中，换设备登录后依然生效。」 | `general` 分区的副标题。分区标题与各 `SwitchRow` 的 `title` 已说明一切；「保存在账号中」是可由「换设备仍生效」自行验证的实现细节，属实现约束，按 14.1 应写进代码注释而非界面 |
| 2 | `SettingsPage.tsx` | 99 | 「主题、字体与字号。这些选择只保存在当前设备，不会同步到其他设备。」 | 同上，纯枚举本分区内容，标题已覆盖 |
| 3 | `SettingsPage.tsx` | 103 | 「全部订阅源排在一张表里，文件夹是其中一列。可以逐行重命名、更换文件夹、调整视图、设为私密；勾选多行后可以批量移动或取消订阅。」 | 最长的一条，100 字。表格本身有列头、行尾有操作按钮，逐个复述操作等于把交互教一遍，违反 14.1「同一信息不在标题与说明里各写一遍」 |
| 4 | `SettingsPage.tsx` | 107 | 「列表把几个订阅源编成一组。一个订阅源可以同时属于多个列表，这是它与文件夹的区别。」 | 与第 6 条同源，属概念解释 |
| 5 | `SettingsPage.tsx` | 111 | 「OPML 是各类阅读器通用的订阅清单格式，可用于备份，也可用于从其他阅读器迁移。」 | 概念解释；`导入` / `导出` 两个按钮文案已表达用途 |
| 6 | `SettingsPage.tsx` | 115 | 「在阅读界面直接按这些键。输入框获得焦点时不生效。」 | 后半句是有价值的约束，但同屏的 `SHORTCUTS` 列表（`SettingsPage.tsx:420`）已逐行列出按键与动作；保留后半句话会更短，整体删除亦可。若保留，按 8.3 缩短 |
| 7 | `SettingsPage.tsx` | 119 | 「本实例上的全部账号。每个账号有独立的订阅与阅读状态，抓取结果共享：同一个订阅源只抓取一次，所有订阅它的人读同一份内容。」 | 实现细节（抓取共享）不该出现在设置界面；表格有 `账号` 列 |
| 8 | `SettingsPage.tsx` | 123 | 「当前账号已在哪些设备上登录。撤销后该设备下次请求即返回登录页。」 | 撤销按钮的危险提示在确认对话框里已有（`SecurityPane.tsx:79`），此处重复 |
| 9 | `SettingsPage.tsx` | 127 | 「本实例的版本与运行方式。」 | 纯枚举，标题「关于」已足够 |
| 10 | `SettingsPage.tsx` | 183 | 「这是当前账号在本实例上的身份。昵称对其他账号可见，邮箱仅管理员可见。」 | 账号表单的副标题。字段标签「昵称」「邮箱」已在，可见性差异属于字段级信息，应写在字段旁而非表头 |

删除后的连带改动：`SECTION_COPY` 的 `desc` 字段会全部为空，`SettingsPage.tsx:254` 的 `<p className="settings-pane-desc">` 需一并删除，`SettingsPage.tsx:181-184` 的三元表达式退化为 `SECTION_COPY[section]`。`app.css:3553` 的 `.settings-pane-desc` 规则随之失效，`check-tokens.mjs --strict` 不涉及（不是变量），但需确认没有其它选择器引用该 class。

### 8.3 建议重写（说明段落类，10 处）

| # | 文件 | 行号 | 现有文案 | 建议改为 | 理由 |
| --- | --- | --- | --- | --- | --- |
| 11 | `AddFeedSheet.tsx` | 142 | 「留空表示不归入文件夹。可以输入新名称，也可以从已有文件夹中选择。」 | 「留空则不归档。可输入新名称或从已有文件夹选择。」 | 缩短 14 字，信息不丢 |
| 12 | `AddFeedSheet.tsx` | 155 | 「决定该订阅源出现在哪个视图的时间线中，默认归入「文章」。」 | 「默认归入「文章」。」 | 前半句解释「视图是什么」，但控件名称已是「视图」且下方有四个具名选项 |
| 13 | `EditFeedSheet.tsx` | 198 | 「该订阅源的自定义标题。留空则使用订阅源自带的标题。」 | 「留空使用源站标题。」 | 字段标签已是「标题」，第一句重复 |
| 14 | `EditFeedSheet.tsx` | 223-226 | 「更换地址会把该订阅源指向新的地址；原订阅源下已下载的文章不会随之迁移。」/「支持以 rsshub:// 开头的路径。修改后服务端会先抓取验证，再保存。」 | 保留换址分支（有不可逆后果）；`rsshub://` 分支改为「支持 `rsshub://` 路径。」 | 换址分支说明「已有文章不迁移」是 14.2 要求的后果提示，保留；另一分支的「服务端会先抓取验证」是实现细节，删掉不影响判断 |
| 15 | `EditFeedSheet.tsx` | 240 | 「留空表示不归入文件夹。可以输入新名称，也可以从已有文件夹中选择。」 | 同第 11 条 | 与 `AddFeedSheet.tsx:142` 完全重复，两处应共用一条常量 |
| 16 | `SettingsPage.tsx` | 1281-1283 | 「还没有订阅源可以加入。」 | 保留，但改为空态图形 | 14.2 要求空态用界面元素表达；纯文字提示是本仓库唯一一处没有配套空态图形的列表空态（对照 `EntryList.tsx:707-760` 已有骨架与空态样式） |
| 17 | `Rail.tsx` | 480-482 | 「还没有订阅源。可用右上角的加号添加，或在设置中导入 OPML。」 | 「还没有订阅源」 + 一个「添加订阅」按钮 | 把操作写成句子，读者要去寻找；直接给可点的按钮 |
| 18 | `Rail.tsx` | 488-490 | 「没有符合当前筛选条件的订阅源。」/「该视图下还没有订阅源。」 | 保留文案，改为空态样式 + 一句切换视图的可点指示 | 两句都是合法空态，属于状态反馈，应保留；只是不该以纯文本 `hint` 呈现 |
| 19 | `SettingsPage.tsx` | 115 | （见 8.2 第 6 条） | 「输入框内不生效。」 | 只保留约束，删掉复述 |
| 20 | `SettingsPage.tsx` | 183 | （见 8.2 第 10 条） | 「邮箱仅管理员可见。」 | 只保留无法从字段标签推出的差异 |

### 8.4 占位符：不属 14.1 清理范围，但需统一

14.2 明确「占位符不能替代标签」。下列字段均已有关联的 `label[for]`，占位符是补充提示而非唯一标识，**不删**。但其中 4 处把说明写进了占位符，输入后即消失，读者无从回看，建议移到字段旁的 `hint` 或用 `aria-describedby`：

| # | 文件 | 行号 | 现有占位符 | 建议 |
| --- | --- | --- | --- | --- |
| 21 | `AccountsPane.tsx` | 442 | 「可留空，默认使用邮箱前缀」 | 移到 `hint` 或 `aria-describedby` |
| 22 | `AccountsPane.tsx` | 496、516 | 「留空则不修改」 | 同上 |
| 23 | `AddFeedSheet.tsx` | 136 | 「留空则使用订阅源自带的标题」 | 同上 |
| 24 | `AddFeedSheet.tsx` | 147、`EditFeedSheet.tsx` | 245 | 「例如：技术、设计」 | 纯示例，可保留，但两处重复，建议共用常量 |
| 25 | `SettingsPage.tsx` | 1266 | 「例如：每周精读」 | 纯示例，保留 |

不动的占位符：`AddFeedSheet.tsx:124`、`EditFeedSheet.tsx:233`（`https://example.com/feed.xml`）、`Rail.tsx:264`（「搜索文章」）、`SignIn.tsx:66,80` — 均为格式示例或搜索框提示，符合 14.2。

### 8.5 不清理的三处及理由

| 位置 | 内容 | 理由 |
| --- | --- | --- |
| `webapp/src/__icon-gallery__/main.tsx:204-207` | 「下面是仓库里真实的图标组件……上半部分是壳层的合成图……」 | 这是开发用的图标画廊，不是产品界面；`vite.config.ts` 与 `index.html` 均未将其作为入口。按 14.1 的适用面（产品界面）不处理 |
| `SecurityPane.tsx:79`、`AccountsPane.tsx:66,91`、`SettingsPage.tsx:727,820,1181` | 停用 / 删除 / 取消订阅的确认文案 | 14.2 要求「写明对象与不可逆性」，这些措辞已做到（「会立即退出登录」「会删除该账号的订阅、阅读记录……」「已下载的文章会保留」），**是本仓库文案里写得最合规的一类**，作为正面样本保留 |
| 各 `toast` 成功提示（`App.tsx:697,714,730`、`SettingsPage.tsx:643,751` 等） | 「已标记 N 篇为已读」「已刷新，新增 N 篇」 | 14.2 状态反馈，属于「需要时可感知的状态变化」，不是说明文案 |

### 8.6 文案清理的执行顺序

依据 14.4「先删冗余标签与说明文案，清晰度下降时再调布局，布局仍不足时最后改按钮文案」：

1. 删除 8.2 的 10 处 `SECTION_COPY.desc` 与 `SettingsPage.tsx:254` 的渲染节点，同时删除 `app.css:3553` 的 `.settings-pane-desc` 规则。
2. 按 8.3 重写 14、19、20 三条，保留其中的不可逆后果提示。
3. 8.4 的 21–23 三条占位符移到 `hint`，用 `aria-describedby` 关联，不破坏 14.2 的「占位符不能替代标签」。
4. 8.3 的 16–18 三条空态改为空态样式 + 可点按钮，这一步会动到 `app.css`，属于布局层，排在最后。
5. 每步完成后跑 `cd webapp && npx tsc -b` 与 `npx vite build`，退出码必须为 0。

**不做的取舍说明**：8.2 与 8.3 之间没有对「哪些是说明段落」的机械判据，本清单的判定是逐条人工读上下文后给出的。若维护者对某条判定有异议，以维护者为准；本清单的作用是把「改哪些」的讨论成本从「翻 46 个 tsx」降到「看一张表」。

## 9. 未验证项声明

| 维度 / 范围 | 未验证原因 |
| --- | --- |
| 真实浏览器中的 `sanitizeArticle` 行为 | 本机 Node 环境无 `DOMParser`，也未安装 jsdom。video → img 替换、`isInlineIcon` 删除的实际效果来自逐行读码，不是运行时观测 |
| iframe 内 `javascript:` 伪协议的实际执行效果 | 未在真机浏览器实测。容器侧无 Playwright（`scripts/inspect.mjs` 依赖 `repo/` 下的 Playwright，本轮未检出该目录） |
| `.rail-body .scroll-view` 改为 flex 列的视觉回归 | 未做 3 视口 × 2 主题的截图比对。「子项被压扁」是 CSS 规范推导，未在长内容实测库上观察 |
| `/api/` 直通的实际危害面 | 未构造恶意 feed 做端到端复现，只做静态链路推演。`netguard` 是否覆盖 `/api/v1/icon` 的 `u=` 参数，只读了调用点未逐行核实现 |
| 浏览器 E2E 与移动端 | 同「未验证 iframe」，无可用 Playwright 环境 |
| `go test -race` | 未运行。并发竞态未验证 |
| SQL 执行计划 | 未连真实库跑 `EXPLAIN`，M-P1 的实测数字来自临时包基准而非生产等价负载 |
| 镜像层 CVE 与 `docker build` | 本机无 docker / trivy / grype |
| ESLint 规则级检查 | 本仓库无 ESLint 配置（`docs/design/design-system.md:961` 明确不新增），hooks 依赖、无用 import 一类问题**没有工具证据**，只靠 `tsc -b` 的 `noUnusedLocals` 与人工读码 |
| 上轮 m-01～m-15、n-01～n-04 的逐条现状 | 本轮只核对了第 2.3 节列出的高等级条目，MINOR / NIT 未逐条复查 |
| `webapp/src/__icon-gallery__/` 是否仍有维护价值 | 目录未被任何构建入口引用，是否删除待维护者确认，本轮不动 |

## 10. 做得好的地方

1. **SSRF 收口完整**：`internal/netguard` 在 `fetch` / `icon` / `readability` 三处拨号前调用，不在单一入口依赖调用方自觉。
2. **归属校验统一到一处**：`scopeQuery`（`api_v1.go:432-434`）作为唯一收口，`Entry` handler 也改走它，上轮 C-01 的四处散落写法没有复辟。
3. **改写幂等**：`proxyInlineURL` 对已改写（以 `/` 开头）的地址直接放行，`proxyInlineImages(proxyInlineImages(x)) == proxyInlineImages(x)` 实测成立，第二次改写不会产生双层代理。
4. **新增测试是「钉住缺陷」而非「钉住实现」**：`TestLeadImageKeepsPictureSizedInRem`、`TestLeadImageGlyphClassIsAWholeName` 两个用例的注释直接写明「旧的子串写法把 10rem / 21rem 的图从列表里删掉了」「`link-icon` 与 `icon-link-card` 是别的类名」，读者能看出为什么要这样测。
5. **`/r/` 前缀的选型有据**：`useRoute.ts:12-19` 的注释说明 `/feed`、`/list` 已被 API 前缀占用，dev 服务器会代理、服务端会回 JSON，所以范围路径统一在 `/r/` 下。这是先查约束再定方案，不是拍脑袋。
6. **文件夹名走查询参数的理由写清了**：`useRoute.ts:21-26` 指出 OPML 导入会写出 `Articles/博客` 这种含斜杠的分类，路径里的 `%2F` 会被服务端或代理提前解码。这类「看起来多余、实际必需」的取舍，注释里给了可复核的原因。
7. **不可逆操作的文案是正面样本**：`AccountsPane.tsx:91`「将删除该账号的订阅、阅读记录、列表与设置。订阅源本身会保留：可能还有其他账号在订阅。」——写明了对象、不可逆性与例外，符合 `AGENTS.md` 14.2。

## 11. 改进建议（按优先级）

### P0 — 立即修复（本轮阻塞项）

| # | 行动项 | 文件 | 关联问题 | 前置条件 |
| --- | --- | --- | --- | --- |
| 1 | `proxyInlineImages` 改为整段 tokenizer，遇 `script` / `style` 起始标签时用 `z.Next()` 走到对应 `EndTagToken`，文本用 `z.Raw()` 原样写回；其余标签只替换属性值区间，不重新序列化整段 | `internal/handlers/api_v1.go:1093-1143` | M-S1、M-R1、m-05 | 需编译 + 需运行测试 |
| 2 | `mediaOf` 返回前校验协议：`new URL(src, location.origin).protocol` 不在 `http:` / `https:` 即回落 `playbackOf(entry.url)`；`VideoPlayer` 的 `media` 臂加 `sandbox` 并补失败态 | `webapp/src/lib/media.ts:114-126`、`webapp/src/components/VideoPlayer.tsx:119-126` | M-S2、M-E1、m-10 | 需运行构建 |

### P1 — 本周修复

| # | 行动项 | 文件 | 关联问题 | 前置条件 |
| --- | --- | --- | --- | --- |
| 3 | `rewriteAttr` 扩展：补 `srcset`（按逗号拆、每段首空白前取 URL）与 `data-src` / `data-original` | `internal/handlers/api_v1.go:1155-1162` | M-R2 | 需编译 + 需运行测试 |
| 4 | 前端 `isInlineIcon` 补齐服务端三条规则（含 `"/icon"` 与「括号 alt + `/emote/`」），并抽共享 fixture 对拍 | `webapp/src/lib/sanitize.ts:104-122` | M-A1 | 可静态验证 |
| 5 | `isSmallFixedSize` 支持 `em`（按 16px）与 `ex` / `ch`，或改注释说明「只认绝对单位」，二选一并消除 n-08 的注释冲突 | `internal/handlers/api_v1.go:978-1009` | m-02、n-08 | 需运行测试 |
| 6 | 修 `gofmt`：删 `api_v1.go:934-935` 多余空行，修第 962 行缩进 | `internal/handlers/api_v1.go` | m-01 | 可静态验证 |
| 7 | `withImages` 两条路径共用同一 `lead` 兜底逻辑 | `internal/handlers/api_v1.go:662-667` | m-04 | 需编译 + 需运行测试 |
| 8 | 无 `poster` 的 `<video>` 改为转成外链占位而非连子树删除 | `webapp/src/lib/sanitize.ts:71-76` | m-08 | 需运行构建 |
| 9 | 失效范围回落的 `navigate` 去掉 `replace`，或先与 `refreshSidebar` 结果对齐再判定 | `webapp/src/App.tsx:300-321` | m-11 | 需运行构建 |

### P2 — 架构与复用

| # | 行动项 | 文件 | 关联问题 | 前置条件 |
| --- | --- | --- | --- | --- |
| 10 | 全文改写在入库时一次性完成并落库，读取路径只做一次 | `internal/handlers/api_v1.go:656,724` | M-P1、m-07 | 需产品决策（会改变存量数据的存储格式，需一次性回填） |
| 11 | 把「图标判定」与「媒体类型判定」抽成前后端共享的契约（后端为准，前端引用同一份规则表） | `internal/handlers/api_v1.go`、`webapp/src/lib/sanitize.ts`、`webapp/src/lib/media.ts` | M-A1 | 需编译 |
| 12 | `sanitize.ts:128` 的 `/api/` 直通收窄到 `/api/v1/icon?` 前缀 | `webapp/src/lib/sanitize.ts:128` | m-09 | 需运行构建 |
| 13 | `movingMediaOf` 补 `data-src` 与 `<source>` 子元素的读取 | `internal/handlers/api_v1.go:1067-1068` | m-06 | 需运行测试 |

### P3 — 渐进改进

| # | 行动项 | 文件 | 关联问题 | 前置条件 |
| --- | --- | --- | --- | --- |
| 14 | 删 `isIconAsset` 的死项 `"/icon"` | `internal/handlers/api_v1.go:927` | m-03 | 可静态验证 |
| 15 | `proxyInlineImages` 在无闭合 `>` 时计数并写日志 | `internal/handlers/api_v1.go:1116-1118` | m-12 | 需编译 |
| 16 | 删 `useRoute.ts:64` 的 `folderView` 死变量 | `webapp/src/hooks/useRoute.ts:62-64` | m-13 | 可静态验证 |
| 17 | 删本次引入的双空行 | `webapp/src/components/Rail.tsx:223-224`、`webapp/src/styles/app.css:2500-2501` | m-14 | 可静态验证 |
| 18 | 修注释：`scopeFromHistory` 改 `takeHistoryScope`；删不存在的 eslint 指令；删 `img` 上的空操作 CSS | `webapp/src/App.tsx:283,360`、`webapp/src/styles/app.css:2496-2499` | n-01、n-02、n-03 | 可静态验证 |
| 19 | `.rail-blank` 加 `tabIndex={-1}`，`title` 去掉「点击」 | `webapp/src/components/Rail.tsx:510-515` | n-04、n-10 | 可静态验证 |
| 20 | `.rail-body .scroll-view > *` 加 `flex-shrink: 0` | `webapp/src/styles/app.css:618-621` | n-05 | 可静态验证 |
| 21 | `social-live` 卡片加 `entry.video !== entry.image` 条件 | `webapp/src/components/EntryList.tsx:432-457` | n-06 | 可静态验证 |
| 22 | `mediaOf` 入参改为 `Pick<Entry, ...>` | `webapp/src/lib/media.ts:106-111` | n-07 | 可静态验证 |
| 23 | `smallest` 哨兵改为 `*float64` 或 `(value, ok)` 二值 | `internal/handlers/api_v1.go:955` | n-09 | 可静态验证 |
| 24 | 在 `docs/api/v1.md` 登记 `video` / `live` / `videoKind` / `videoSrc` 四个字段 | `docs/api/v1.md` | n-11、Q-04 | 可静态验证 |
| 25 | 按第 8 节清单执行前端文案清理，顺序见 8.6 | 5 个 tsx + `app.css` | 文案 1–25 | 需运行构建 |

## 12. 覆盖率校验

| 指标 | 数值 |
| --- | --- |
| 总问题数 | 32 |
| 行动项总数 | 25（P0 2 + P1 7 + P2 4 + P3 12） |
| 已覆盖问题数 | 32 |
| 延期处理问题 | 无（Q-01～Q-04 为待确认项，不算延期） |
| 待确认问题（不计入总数） | Q-01、Q-02、Q-03、Q-04 |
| 文案清理项 | 25（8.2 删除 10 + 8.3 重写 10 + 8.4 调整 5），其中 3 条（8.5）明确不处理 |
| 覆盖率 | 32/32 = 100% |

逐项核对：C 0 条；M-S1→P0-1，M-S2→P0-2，M-R1→P0-1，M-R2→P1-3，M-P1→P2-10，M-A1→P1-4 与 P2-11，M-E1→P0-2；m-01→P1-6，m-02→P1-5，m-03→P3-14，m-04→P1-7，m-05→P0-1，m-06→P2-13，m-07→P2-10，m-08→P1-8，m-09→P2-12，m-10→P0-2，m-11→P1-9，m-12→P3-15，m-13→P3-16，m-14→P3-17；n-01～n-03→P3-18，n-04→P3-19，n-05→P3-20，n-06→P3-21，n-07→P3-22，n-08→P1-5，n-09→P3-23，n-10→P3-19，n-11→P3-24。文案 1–25→P3-25。

## 13. 修复批次建议

| 批次 | 内容 | 关闭编号 | 验证门禁 |
| --- | --- | --- | --- |
| 第 1 批 | 正文改写保真（整段 tokenizer + 属性值区间替换 + 补 `srcset` 等属性） | M-S1、M-R1、M-R2、m-05、m-12 | `go test ./internal/handlers/` 全绿；新增用例覆盖 `alt="a > b"`、`<script>if(a<b)`、`srcset` 三种输入 |
| 第 2 批 | 播放器协议白名单与 iframe 隔离 | M-S2、M-E1、m-10 | `npx tsc -b` + `npx vite build` 退出码 0 |
| 第 3 批 | 图标判定对齐 + 单位表 + `gofmt` + `withImages` 兜底 | M-A1、m-01、m-02、m-04、n-08 | `gofmt -d` 无输出；前后端 fixture 对拍一致 |
| 第 4 批 | 前端文案清理（第 8 节，按 8.6 顺序） | 文案 1–25 | 逐步 `tsc -b` + `vite build`；8.6 第 1 步完成后需确认 `.settings-pane-desc` 无残留引用 |
| 第 5 批 | 架构类（入库改写、共享契约、`/api/` 收窄） | M-P1、m-07、m-09、m-06 | 需先定产品决策（Q-04 与第 10 项的前置条件） |

第 1 批与第 4 批互不依赖，可并行。

## 14. 待决策项

1. Q-01：`proxyInlineImages` 是否接受「改写后标签格式变化」，还是要求逐字节保真？这决定第 1 批的工作量。
2. Q-02：无 `poster` 的 `<video>` 整条删除，还是转成外链占位？
3. Q-03：`pending` 是否改为 `useRef` 实例内投递？
4. Q-04：`docs/api/v1.md` 的四个新字段是随本轮修复补，还是先合代码后补（违反 R9）？
5. 第 10 项（入库时改写并落库）会改变存量数据的存储格式，需要一次性回填脚本与停机窗口，是否纳入本轮？
6. `webapp/src/__icon-gallery__/` 是否仍有维护价值？它没有被任何构建入口引用。

## 15. 与上轮报告的关系

本报告不取代 [2026-12-04-full-review.md](2026-12-04-full-review.md)。上轮报告已按第 11 节的批次完成第 1、2、3、4、6 批修复，第 5 批（store 下沉、双面共享实现、N+1）按计划跳过。本报告第 2.3 节核对了上轮高等级条目的现状，发现的 32 条问题均为本轮新编号，未复用上轮已关闭或已延期的编号。

评分口径：上轮使用百分比制（41/100），本轮使用 0–10 整数 + 倍数权重（56/100）。两者**不可比较**，本报告第 2.1 节未做跨轮差值结论。

## 16. 修复执行记录（2026-12-07 同日）

本报告落盘后按第 13 节批次执行修复。用户在第 0 号决策上选定「整段 tokenizer + 只替换属性值区间」（Q-01 的逐字节保真路线），并指定五批全做。

### 16.1 已关闭

| 批次 | 关闭编号 | 主要改动 |
| --- | --- | --- |
| 第 1 批 | M-S1、M-R1、M-R2、m-05、m-12 | 新增 `internal/handlers/inlineproxy.go`：`proxyInlineImages` 改为整段 tokenizer 取边界、只替换属性值区间；`raw text`（`script`/`style`）不再被当作标记；补 `srcset` 分段改写与 `data-src` / `data-original`；`source` / `image` 标签一并纳入。`api_v1.go` 中旧的按 `>` 切分实现与 `rewriteAttr` 删除 |
| 第 2 批 | M-S2、M-E1、m-10 | `mediaOf` 新增 `playableAddress`：非 http(s) 一律回落 `playbackOf(entry.url)`；入参收窄为 `Pick<Entry, …>`；`media` 臂 iframe 加 `sandbox`，并补「在源站打开」出路与 `.video-stage-link` 样式 |
| 第 3 批 | M-A1、m-01、m-02、m-04、n-08 | 前端 `isInlineIcon` 补齐服务端三条规则（含 `"/icon"` 与「括号 alt + `/emote/`」），`hasClass` 改为整词匹配；`cssPixels` 单位表补 `em` / `ex` / `ch` 并改写与实现冲突的注释；`gofmt` 两处漂移修正；`assemble` 的 poster 兜底移出 `withImages` 分支，两条路径共用 |
| 第 4 批 | 文案 1–25、m-13、m-14、n-01～n-06、n-10 | 见 16.2 |
| 第 5 批 | m-06、m-09 | `movingMediaOf` 补 `data-src` 与子元素 `<source>`（并排除先于 `video` 出现的无关 `source`）；`resolve` 的直通前缀从 `/api/` 收窄到 `/api/v1/icon?` |

### 16.2 前端文案清理的执行明细

| 项 | 处数 | 结果 |
| --- | --- | --- |
| 8.2 删除说明段落 | 10 | `SECTION_COPY` 的 `desc` 字段整体删除，`SettingsPage.tsx` 的 `<p className="settings-pane-desc">` 与其样式规则一并删除；`role` 分叉的三元表达式随之退化，保留 `role` 用于 `AccountsPane` |
| 8.3 重写 | 10 | 文件夹提示抽成 `FOLDER_HINT`（`CategoryPicker.tsx` 导出，两处引用）；标题提示改为「留空使用源站标题。」；换址提示保留不可逆后果（「换址后已下载的文章不会迁移。」）；视图提示改为「默认归入「文章」。」；两处空态改为 `.rail-empty` 状态块带可点按钮；按钮文案「查看全部视图」 |
| 8.4 占位符调整 | 5 | 「可留空，默认使用邮箱前缀」「留空则使用订阅源自带的标题」移入 `hint` 并用 `aria-describedby` 关联；密码字段的「留空则不修改」删除（`row-sub` 已说明），创建态的「至少 8 个字符」并入 `row-sub`；文件夹示例抽成 `FOLDER_PLACEHOLDER` |
| 8.5 不处理 | 3 | 图标画廊（非产品界面）、危险操作确认文案（合规正面样本）、`toast` 状态反馈 |

### 16.3 第一轮修复后仍未关闭的 5 项（已于同日第二次修复中全部关闭）

第一轮结束时下列 5 项未动。用户随后要求「重新审查未完成的 5 项，按最优推荐方案实施修复」，本节记录那一次修复的结论。

| 编号 | 第一轮的状态 | 第二次修复后的结果 |
| --- | --- | --- |
| M-P1、m-07 | 判定「入库改写不划算」而未动 | **已关闭**。重新实测：237 KB 含图正文上 `movingMediaOf` 0.40 ms、`leadImages` + `proxyInlineImages` 合计约 3.36 ms，`movingMediaOf` 只占 12%，合并进同一次遍历不划算，放弃。真正的重复在 `Entry` handler：`assemble` 已改写正文，handler 又对同一列同值内容改写一次。新增 `itemContent` 复用装配结果，仅在两份内容不同（`assemble` 回落到提取全文）时才重新改写。新增 2 个用例锁住两条分支 |
| 第 11 项 共享图标契约 | 只对齐了规则，未抽契约 | **已关闭（以可校验替代跨层抽取）**。跨层抽取需要后端下发规则表或前端构建期引入 Go 侧代码，代价高于收益。改为：服务端清单抽成命名变量 `iconAssetMarkers`，两侧注释互指；新增 `scripts/check-icon-rules.mjs` 逐项比对两份清单，不一致则非零退出。反向用例验证过它确实会失败（删除前端 `timeline_card` 后退出码 1）。顺带修掉服务端 `"/icon"` 死项，并为前端补上 `isBracketedAlt` 的 ≤8 字符上限 |
| Q-02 无 `poster` 的 `<video>` | 未动，整条删除 | **已关闭**。改为区分两种情况：有 `poster` 仍替换为静帧；无 `poster` 时若元素可播放（自身有 `src` 或有 `<source src>` 子元素）则保留并补 `controls` / `preload`，地址按图片同样规则绝对化；两者都没有的残片才删除。这样源站自己的可控视频与其 `<track>` 字幕不再被连带删除 |
| Q-03 `pending` 模块级单例 | 未动 | **已关闭**。`pending` 从模块变量改为 `useRoute` 内的 `useRef`，`takeHistoryScope` 由自由函数改为 hook 返回值。两个挂载的 router 不再互相覆盖对方的历史遍历记录；`App.tsx` 的调用点与 effects 依赖数组同步更新 |
| Q-04 `docs/api/v1.md` | 未登记新字段，R9 未闭合 | **已关闭**。在 `items[]` 字段表补 `video` / `live` / `videoKind` / `videoSrc` 四行，含取值、「不进 `images`」的理由、以及「客户端必须先校验 http(s) 协议」的约束；详情响应示例同步补上这四个字段 |

新增脚本已按 R9 登记进 [docs/reference/scripts.md](../reference/scripts.md) 的总览表。

### 16.4 验证结果

| 命令 | 结果 |
| --- | --- |
| `go build ./...` | 退出码 0 |
| `go vet ./...` | 无输出 |
| `go test ./...` | 9 个包 ok |
| `go test ./internal/handlers/ -run "TestProxyInline" -v` | 8 个用例全部 PASS（新增 6 个） |
| `go test ./internal/handlers/ -run "TestMoving" -v` | 5 个用例全部 PASS（新增 2 个） |
| `gofmt -d internal/handlers/{api_v1,inlineproxy,leadimage_test}.go` | 无输出 |
| `cd webapp && npx tsc -b` | 退出码 0 |
| `cd webapp && npx vite build` | 74 modules transformed，`built in 953 ms` |
| `node scripts/verify.mjs` | `verified — 191 checks passed` |
| `node scripts/check-tokens.mjs` | `MISSING 0`；105 referenced / 108 defined；THEME 全部解析 |
| `node scripts/check-tokens.mjs --strict` | `UNUSED 0`、`RESERVED 3`；退出码 0。三者核实后确认是设计系统登记的待用档位（见 16.5），已加 `@reserved` 标注而非删除 |
| `node scripts/check-icon-rules.mjs` | `icon rules  ok — 4 marker(s) identical on both sides`；反向用例（删掉前端 `timeline_card`）退出码 1 |
| `go test ./internal/handlers/ -run "TestItemContent" -v` | 2 个用例全部 PASS（本第二轮新增） |

新增的回归用例锁定的三条原缺陷：

1. `TestProxyInlineImagesHandlesAngleBracketInAttribute` —— `alt="a > b"` 时图片仍被改写，alt 逐字节不变。
2. `TestProxyInlineImagesLeavesRawTextAlone` —— `<script>if (a<b && c>d)</script>` 原样保留，且其后的图片仍被改写。
3. `TestProxyInlineImagesKeepsUntouchedSpelling` —— 无需改写的标签（`<IMG SRC="…">`）保持原拼写，不再被重新序列化。

### 16.5 本轮验证的局限

- `sanitizeArticle` 与 `mediaOf` 的运行时行为未在真实浏览器观测（本机无 `DOMParser`、无 Playwright），结论来自类型检查与逐行读码。
- `sandbox` 对具体源站播放器的实际影响未实测：`allow-scripts allow-same-origin` 的组合对跨源 frame 是有效隔离，但若某个播放器依赖顶层导航，会出现加载失败。新增的「在源站打开」出路是这个情形下的退路，不是修复。
- `.rail-empty` 与 flex `flex-shrink` 改动的视觉回归未做多视口截图比对。

### 16.6 三个「未用 token」的核实与处置

`check-tokens.mjs --strict` 曾报告 `UNUSED 3`：`--hs-ease-standard`、`--hs-space-12`、`--hs-text-34`。核实后**判定不删**，理由与处置如下。

核实方式：在 `webapp/src`、`theme/`、`scripts/` 三个目录下逐 token 搜索，排除 `tokens.css` 的定义行后引用数为 0；`webapp/dist/` 构建产物里出现的三处是定义被原样打进产物，不是使用（该目录已被 `.gitignore` 覆盖，不入库）。

不删的依据是设计文档已经登记过它们：

| Token | 设计文档登记 | 用途 |
| --- | --- | --- |
| `--hs-text-34` | design-system.md:406 | 字号阶梯档位，标注「仅『关于』页产品名」，对应 Large Title |
| `--hs-space-12` | design-system.md:446 | 间距档位，标注「空状态上下留白」，补齐 40px 以上的 4px 网格 |
| `--hs-ease-standard` | design-system.md:696 | 对称缓动曲线，与 `--hs-ease-enter` 成对 |

design-system.md 的「保留（已定义待用）」一节已明确写过「登记为待用档位，不许混进废弃项」。`--hs-text-14` 同在该清单里，如今已被大量使用，说明这套阶梯是会被逐步消费的——删掉待用档位，下次要用时还得重新加回并同步改三处文档。

同时修掉一处真缺陷：`--hs-ease-standard` 上方的注释写的是 `cubic-bezier(0.05, 0.7, 0.1, 1)`，而该 token 的值是 `cubic-bezier(0.2, 0, 0, 1)`。注释与值不符，且两条曲线的说明文字被挤在同一段里。已拆开：`--hs-ease-enter` 独占 decelerate 的说明，`--hs-ease-standard` 附自己的对称曲线说明。

处置：三者保留，并在 `tokens.css` 各自声明上方加 `@reserved` 标注，说明「这是设计系统的档位，不是删剩的值」。`check-tokens.mjs` 随之区分两类：

- `RESERVED` —— 带 `@reserved` 且当前未被引用，只列出，不影响退出码
- `UNUSED` —— 未标注且未被引用，`--strict` 下退出码 1

反向用例验证过分类没有失效：临时给 `tokens.css` 追加一个不带标记的 `--hs-zzz-orphan`，`--strict` 退出码 1 并把它列进 `UNUSED`；还原后退出码回到 0。

这样处理解决了这次被问到的根因——「未用」在报告里是个需要人回头翻文档才能解释的状态。现在它在机械检查里自带分类，下次跑 `--strict` 不会再有人问第二遍。
