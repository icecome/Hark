# 踪声前端设计系统

> 本文是 `webapp/` 自建前端的**唯一设计入口**。
>
> - 视觉取值：本文第 2–5 章
> - 结构与交互：本文第 6–8 章与 `tokens.css` / `app.css` 是实现事实；[ux-spec.md](ux-spec.md) 保留任务流、线框与交互推导背景，其中仍存在的早期提案状态说明（如长按菜单、`data-rail-fold`、旧行高推导）如与源码冲突，一律以 `tokens.css` / `app.css` 与本文为准
> - 落地与验证：本文第 9 章
> - 裁决记录：本文第 10 章
>
> 状态：**已实施**。取值与 [tokens.css](../../webapp/src/styles/tokens.css)、[app.css](../../webapp/src/styles/app.css)、[icons.tsx](../../webapp/src/components/icons.tsx)、[remix-icons.tsx](../../webapp/src/components/remix-icons.tsx) 一致。三者冲突时以源码为准并回写本文。
>
> 事实来源：`AGENTS.md`、`docs/api/v1.md`、`webapp/src/styles/tokens.css`（约 550 行）、`webapp/src/styles/app.css`（约 5790 行）、`webapp/src/components/*.tsx`。对比度数值按 WCAG 2.1 相对亮度公式实测，强调色 5 套色板的可执行断言在 `scripts/verify-accent.mjs`。

---

## 1. 设计定位与 Apple HIG 原则

### 1.1 一句话定位

**踪声像 macOS 上的阅读器：内容是一叠干净的纸，工具栏与浮层是浮在纸上的 Liquid Glass 玻璃；界面安静，只有文章和「未读」是响的。**

| 产品事实 | 设计后果 |
| --- | --- |
| 高频动作是「扫描 → 判断 → 读 → 标记」，一次会话可能扫 200 行标题只读完 3 篇 | 列表稳定行高（112px）、四级墨色、纸面不透明；阅读栏用衬线、680px 行宽与 1.75 行高 |
| 自托管、独享实例、无社交、无推荐流 | 不表演：没有大圆角卡片墙、没有彩色面板堆叠。高级感来自排版、对齐与材质层次 |
| 「未读」是唯一强信号 | 品牌色用于未读点、焦点、主按钮、开关与选中视图图标；普通选中行保持中性灰 |

### 1.2 三条不可让步的视觉原则

| # | 原则 | 可检查的判据 |
| --- | --- | --- |
| P1 | **一个视野里只有一个焦点。** 正文 > 标题 > 摘要 > 元信息，四级墨色按序使用 | 主按钮实底在一屏内只出现在主操作上；普通选中态不用品牌实底 |
| P2 | **层级用色阶、发丝线、间距和材质表达，不用阴影堆叠。** 阴影只属于「浮起来的东西」 | 三列主体之间只有 1px `--hs-line` 与拖拽分隔条；阴影只出现在分段选中块、菜单、浮层、对话框与品牌标记 |
| P3 | **文字永远是主角，装饰永远退后。** 图标默认墨色比同级文字浅一档 | 图标槽 16×16，默认 `--hs-ink-3`；Remix Icon 共用 24×24 网格与线宽，不用图标抢标题 |

### 1.3 Apple HIG 与 Liquid Glass 如何分工

| 层面 | 规则 | 落点 |
| --- | --- | --- |
| 内容与纸面 | **内容底用不透明中性色阶**，保证正文、标题、摘要的对比度可验算 | `ground`、`surface`、`surface-2`、`surface-3`（2.2） |
| 材质与浮层 | **Liquid Glass（regular 型）用于浮在内容上方的 chrome 与浮层**：桌面侧栏、列头/阅读工具栏、菜单、候选面板、对话框面板、Toast、登录卡片；内容层卡片、设置窗与 ≤1024px 模态移动抽屉不用玻璃 | `--hs-glass-*`（2.1、4.3） |
| 色彩角色 | Apple 系统色角色：`ink` 与 `fill` 分开命名，`container` 与 `on-brand-container` 成对 | 品牌色（2.3）、语义色（2.4） |
| 结构 | Apple 发丝线分隔区域、同心圆角（外容器圆角 = 内边距 + 内层圆角）、8px 网格；列头平时透明无底线，内容滚到下方才切滚动态并出现 `--hs-scroll-edge` | 圆角（4.4）、发丝线（2.7） |
| 类型 | Apple 光学字号阶梯做界面字（11–32），阅读栏用衬线（New York 栈），大字号收紧字距、小字号不收紧 | 字体系统（3） |
| 图标 | Remix Icon 单色 `currentColor`、vendored 内联 SVG、统一 24×24 网格，`-line` / `-fill` 成对表达开关态 | 图标（5.6） |
| 动效与触感 | 按压微缩放（图标 0.94、按钮 0.98）、短时长减速进入、双向过渡用 standard 曲线；尊重 `prefers-reduced-motion` | 动效（5.9） |

### 1.4 官方参考来源与版本口径

**「Apple HIG 26」不是一个独立的 PDF 规范书名。** Apple 官方 HIG 是持续更新的在线站点（自 2025-06-09 起引入 macOS 26 / iOS 26 的 Liquid Glass 材料体系，并在此后持续按日期修订）。本项目只引用 `developer.apple.com` 官方原文与技术概述，不把概念稿或第三方文章当规范；以下均为 2026-12-29 实抓的官方页面正文与 Change log：

| 官方资料 | URL | 本项目采用的要点（对应官方表述） |
| --- | --- | --- |
| HIG · Materials（Change log：2025-06-09 新增 Liquid Glass，2025-09-09 更新） | https://developer.apple.com/design/human-interface-guidelines/materials | Liquid Glass 形成「悬浮在内容层之上的独立功能层」（a distinct functional layer）；默认用 **regular** variant（模糊并调节背景亮度、配合滚动边效果保证文字可读），**clear** 仅用于照片/视频等视觉丰富背景上方；内容层优先用标准材质而非 Liquid Glass；辅助功能「降低透明度 / 增强对比度」会改变材质外观 |
| HIG · Liquid Glass 技术概述（TechnologyOverviews） | https://developer.apple.com/documentation/technologyoverviews/liquid-glass | 克制使用：「Be judicious with your use of color in controls and navigation so they stay legible」；用标准组件与可预测的操作落点 |
| Adopting Liquid Glass（Apple Developer 官方技术文章） | https://developer.apple.com/documentation/technologyoverviews/adopting-liquid-glass | 功能层与内容层明确分离；移除与系统材质冲突的自定义 bar 背景；**工具栏分组**（group items that perform similar actions）；**滚动边效果**（scroll edge effect 遮住从栏下滚过的内容以保证对比度）；**同心圆角**（concentric shapes to their containers）；列表分组标题改为标题式大小写（title-style capitalization），**不再全大写**（中文无大小写变化，英文如 `All Views`）；自定义元素必须在降低透明度/降低动态效果/增强对比度下测试 |
| HIG · Toolbars（2025-06-09、2025-12-16 更新） | https://developer.apple.com/design/human-interface-guidelines/toolbars | 相似或作用于同一区域的工具项分组排列、用固定间隔分开；同一组内不混排文字按钮与纯图标按钮；每个图标按钮都要有可访问名称 |
| HIG · Sidebars（2026-06-08 更新） | https://developer.apple.com/design/human-interface-guidelines/sidebars | 图标颜色要有明确目的（默认跟随 app 强调色；固定彩色只宜克制使用）；侧栏选择状态清晰；抽屉与窄窗自适应隐藏侧栏 |
| HIG · Typography（2025-12-16 更新） | https://developer.apple.com/design/human-interface-guidelines/typography | 光学字号字距（大字号收紧、小字号零或放宽）；分组标题用标题式大小写（title-style）而非全大写 |
| HIG · Color（2025-06-09、2025-12-16 更新） | https://developer.apple.com/design/human-interface-guidelines/color | 色彩按语义角色（前景/背景/填充分离）而非固定 hex 使用；为浅/深模式及增强对比度分别取值 |
| HIG · Buttons / Menus / Dark Mode / Accessibility | https://developer.apple.com/design/human-interface-guidelines/buttons ；https://developer.apple.com/design/human-interface-guidelines/menus ；https://developer.apple.com/design/human-interface-guidelines/dark-mode ；https://developer.apple.com/design/human-interface-guidelines/accessibility | 次要/取消按钮用中性色 quiet 样式；菜单图标克制且同组统一处理；浅深模式都需实测；图标保持字族原生比例与网格；文字对比度 ≥4.5:1、非文字控件/焦点指示 ≥3:1 |

---

## 2. 色彩系统

### 2.1 底色与材质分工

**内容区底色只允许取中性灰阶；半透明材质只用于浮在内容上方的 chrome 与浮层（regular 型），且必须通过高不透明度与模糊保证其上的文字对比度。**

原因有三条：

1. **正文对比度可验算。** 列表、阅读栏、设置卡片底是不透明的 `--hs-surface`，长文阅读与表单字段不会被背后滚动的图片或文字干扰。
2. **chrome 分侧栏与列头两档（对应 HIG regular 的 luminosity/blur 机制）。**
   - 侧栏 `.rail` 用 `--hs-glass-bg`（浅 `rgb(248 248 250 / 0.80)`、深 `rgb(40 40 42 / 0.78)`）+ `--hs-glass-filter`（浅 `blur(24px) saturate(160%)`、深 `blur(24px) saturate(130%)`）。叠在 ground / surface 上解析为浅 `#F7F7F9` / `#F9F9FB`（ink-3 **5.79 / 5.91**、ink-4 **5.29 / 5.40**、brand **6.64 / 6.78**），深 `#252527` / `#272729`（ink-3 **7.03 / 6.85**、ink-4 **6.04 / 5.89**）。
   - 列头/阅读工具栏静息用 `--hs-glass-bar-bg`（浅 72%、深 70% alpha）+ 同一 filter，**静息 `border-bottom: 1px solid transparent` 无底线**；内容滚到下方（`.pane[data-scrolled="true"] .pane-head`、`.reader[data-scrolled="true"] .reader-head`，兼容 `.is-scrolled` 类）切到 `--hs-glass-bar-scrolled`（浅 `rgb(250 250 252 / 0.86)`、深 `rgb(40 40 42 / 0.86)`）+ `--hs-scroll-edge` 柔和边影。这是 HIG 滚动边效果的网页实现：不靠永久灰线切割玻璃，也不让滚过的行字硬碰硬顶撞控件。背景色与阴影过渡 `--hs-dur-2`（180ms）。
3. **浮层更实（高 alpha regular 玻璃，不用 clear）。** 菜单、候选面板、对话框面板、登录卡使用 `--hs-glass-bg-strong`（浅 `rgb(252 252 253 / 0.88)`、深 `rgb(44 44 46 / 0.88)`）+ `--hs-glass-filter-strong`（`blur(24px) saturate(170% / 140%)`），配 `--hs-glass-edge` 1px 外描边、`--hs-glass-sheen` 顶部内高光（reduced-transparency 下为 none）与 `--hs-elevation-*` 投影。解析色浅 `#FBFBFC`–`#FCFCFD`（ink-4 **5.47–5.53**）、深 `#2A2A2C`–`#2B2B2D`（ink-4 **5.59–5.67**）。全屏设置窗 `.settings` 不用玻璃：表面为不透明 `--hs-surface`、`1px --hs-line` 描边、`--hs-elevation-2` 投影、无 sheen、无 `backdrop-filter`——既不整屏重采样背景模糊，也不让底层阅读区文字透过 88% 半透明填充显示。
4. **不用 clear 型玻璃。** HIG 规定 clear 仅适合照片、视频等视觉丰富背景上方；本项目 chrome 下方是文字列表，统一走 regular 型高 alpha 路径，并配降低透明度降级（见 4.5）。

CSP 是 `style-src 'self'`（R10b）：**所有 `backdrop-filter`、材质与颜色都写在样式表 token 与 class 中，组件不得用 `style` 声明普通 CSS 属性**；随数据变化的坐标与尺寸只能写自定义属性（如 `--ctx-x`、`--picker-w`），由样式表读取。

### 2.2 中性色阶

浅色，零饱和中性阶（`hsl(0,0%,L)`）：

| Token | HEX | HSL | 用途 |
| --- | --- | --- | --- |
| `--hs-ground` | `#F3F3F3` | 0,0,95 | 窗口底板（`body` 实际铺 `--hs-surface-2`，列间缝隙露出 `--hs-line`） |
| `--hs-surface` | `#FFFFFF` | 0,0,100 | 内容栏纸面：列表、阅读栏、卡片内字段、分段选中块 |
| `--hs-surface-2` | `#F7F7F7` | 0,0,97 | 行内凹槽：只读输入框底、源图标底、键帽底、按钮 hover |
| `--hs-surface-3` | `#F0F0F0` | 0,0,94 | 控件填充：分段控件轨道、搜索框静息底、开关关态轨道 |

深色，同样零饱和，不发蓝：

| Token | HEX | HSL | 用途 |
| --- | --- | --- | --- |
| `--hs-ground` | `#1C1C1C` | 0,0,11 | 窗口底板 |
| `--hs-surface` | `#252525` | 0,0,15 | 内容栏纸面、分段选中块 |
| `--hs-surface-2` | `#2D2D2D` | 0,0,18 | 行内凹槽：只读字段、源图标底、键帽底 |
| `--hs-surface-3` | `#333333` | 0,0,20 | 分段轨道、开关关态轨道、禁用主按钮底 |

**`--hs-surface-4` 不存在。** 四档中性色已经覆盖内容纸面、凹槽与控件轨道；玻璃材质由 `--hs-glass-*` 独立承担，不占纸面档位。`scripts/verify-accent.mjs` 与 `webapp/src/lib/accent.ts` 的纸面口径以本节四档加两个选中行解析值（浅色 `#E7E7E7` rail / `#EEEEEE` 列表，深色 `#3E3E3E` rail / `#363636` 列表，按 `surface`/`surface-2` 与 `--hs-row-selected` alpha 合成）为准。

### 2.3 品牌色：ink 与 fill 分开

默认蓝是 Apple 系统蓝方向，浅色 ink 压深以保住灰底小字对比度，fill 用更亮的蓝配白字；深色 ink 提亮、fill 保持中亮蓝并配深色字。

| 角色 | 浅色 | 深色 | 用途 | 关键实测 |
| --- | --- | --- | --- | --- |
| `--hs-accent` / `--hs-brand` | `#005A9E` | `#57AEFF` | 文字、图标、8px 未读点、焦点环、引用左边线 | surface 上 7.10 / 6.50；最紧的普通文字面 `surface-3` 上 6.23 / 5.84 |
| `--hs-accent-fill` / `--hs-brand-fill` | `#0075DB` | `#299BFF` | 主按钮填充、品牌方块、开关开态轨道 | 与 `--hs-on-brand`（`#FFFFFF` / `#0A0A0A`）：4.60 / 6.81 |
| `--hs-accent-fill-hover` / `--hs-brand-fill-hover` | `#006DC6` | `#52ABFF` | 主按钮 hover | 与 `--hs-on-brand`：5.25 / 8.13 |
| `--hs-accent-fill-press` / `--hs-brand-fill-press` | `#005FAE` | `#7ABFFF` | 主按钮 press | 与 `--hs-on-brand`：6.47 / 10.11 |
| `--hs-on-brand` | `#FFFFFF` | `#0A0A0A` | 品牌填充块上的文字/图标 | 见 fill 各行 |
| `--hs-accent-container` / `--hs-brand-container` | `#EBF5FF` | `#1F3951` | 淡品牌容器：开启态 icon-btn、文本 `::selection` | 与 `--hs-brand`：6.44 / 5.05 |
| `--hs-on-brand-container` | `var(--hs-accent)` | `var(--hs-accent)` | 品牌容器上的文字/图标 | 同 `--hs-brand` 行 |
| `--hs-accent-swatch` | `#0075DB` | `#1492FF` | 当前强调色圆点 | 仅色板指示，不承载文字 |
| `--hs-brand-soft` | `rgb(0 117 219 / 0.1)` | `rgb(41 155 255 / 0.16)` | 开启态 icon-btn hover、阅读工具按钮 press 淡底 | 不做文字底色判据 |
| `--hs-brand-ring` | `rgb(0 117 219 / 0.32)` | `rgb(41 155 255 / 0.4)` | 预留（`@reserved`，当前无 CSS 消费，保留供焦点/选中环扩展） | 不做文字底色判据 |

`--hs-brand*` 在 `tokens.css` 中是指向 `--hs-accent*` 的别名，两处写任一名称都得到同一个值；新组件优先用 `--hs-accent`（墨色）与 `--hs-accent-fill`（填充）这一对语义清晰的名字。5 套预设强调色（蓝默认、紫、红、绿、橙，顺序固定）与自定义调色盘的完整色值、推导和 9 项门槛见 [accent-theming.md](accent-theming.md) 14.2 与 `node scripts/verify-accent.mjs`。运行期 `useAppearance` 会把用户选择的 7 个角色以内联自定义属性写到 `:root`（这是允许写自定义属性的用途）。

### 2.4 语义色

语义色按**角色**使用，不把同一个值既当文字又当深底：

| Token | 浅色 | 深色 | 用途与实测 |
| --- | --- | --- | --- |
| `--hs-danger` | `#B3261E` | `#F2B8B5` | 错误文字、危险按钮文字、错误图标、错误 Toast 文字：在 surface 上 **6.54 / 8.98**，在 `surface-3` 上 **5.74 / 7.40** |
| `--hs-danger-container` | `#FCE8E6` | `#3B1F1D` | 危险按钮 hover 淡底、错误 Toast 底 |
| `--hs-warning` | `#6B4400` | `#F0C674` | 抓取失败 14px 三角图标色（也配 `title` / 可访问名） |

错误 Toast 使用 `--hs-danger-container` 底 + `--hs-danger` 字：**浅色 5.55:1，深色 8.79:1**。注意错误 Toast 用 `--hs-danger` 作文字色时，浅色在 `#FCE8E6` 上是 **5.55**（不是把 `#8C1D18` 的 7.74 混写进来）；`#8C1D18` 不是当前 token。禁止写 `.toast[data-kind="error"] { background: var(--hs-danger); color: #fff }`——深色 `--hs-danger` 是浅粉 `#F2B8B5`，白字对比度只有 **1.71**。

**没有 `--hs-success*`、`--hs-warning-container` 与 `--hs-danger-fill` token。** 成功确认（「已收藏」「已复制」）用普通玻璃 Toast 配 `IconCheck` 与普通墨色；危险确认按钮（`PromptDialog` 删除确认）用 `.btn-danger`（透明底 + `--hs-danger` 文字 + hover `--hs-danger-container`），不造实心危险按钮 token。未实现的语义不预留空壳变量（`check-tokens.mjs --strict` 会报未标注的未使用 token）。

### 2.5 文字墨色

| Token | 浅色 | 深色 | 用途 |
| --- | --- | --- | --- |
| `--hs-ink-1` | `#242424` | `#F5F5F5` | 正文、文章标题、栏目标题、分段选中文字 |
| `--hs-ink-2` | `#424242` | `#D6D6D6` | 列表标题（正文色实际由 `.entry-title` 使用 `ink-1`；该角色用于次强界面文字）、次级界面文字、键帽 |
| `--hs-ink-3` | `#616161` | `#B0B0B0` | 摘要、说明、默认图标、选中行计数 |
| `--hs-ink-4` | `#676767` | `#A3A3A3` | 来源名、相对时间、占位符、计数、私密/隐藏图标、正文链接下划线 |
| `--hs-ink-title-read` | `#4A4A4A` | `#B8B8B8` | **已读条目标题专用**（状态色，非层级色） |
| `--hs-ink-inverse` | `#FFFFFF` | `#1D1D1F` | 中性 HUD 玻璃 Toast 的文字 |

**为什么需要独立的 `--hs-ink-title-read`：** 「未读 → 已读」的墨色落差必须能被察觉，但不能破坏四档墨色的层级契约。当前 `.entry[data-read="true"] .entry-title` 同时把墨色切到 `--hs-ink-title-read`、字重从 600 降到 500；深色未读 `#F5F5F5` → 已读 `#B8B8B8` 的对比落差为 **1.82**，浅色 `#242424` → `#4A4A4A` 为 **1.75**，两套主题接近。它不替代 `ink-2`，后者仍用于次级界面文字。

**层级契约：** 两级墨色在明度顺序上必须单调递进（浅色逐级变深、深色逐级变浅），每一级在实际可落脚表面上均 ≥4.5:1；不要用「相邻对比度比值 ≥N」作通用判据——当前浅色 ink-3 / ink-4 的比值只有约 1.09，但两者都清晰可读，1.5 是错误推导。选中行与玻璃材质另按解析后的实际表面判定（2.1、2.6），例外必须显式登记。

### 2.6 对比度实测全表

默认蓝色下，5 张**内容纸面/容器**表面上的角色对比度（WCAG 2.1，单位 :1）：

| 表面 | ink-1 | ink-2 | ink-3 | ink-4 | brand | danger | warning | title-read |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 浅 ground `#F3F3F3` | 13.99 | 9.06 | 5.58 | 5.10 | 6.40 | 5.89 | 7.72 | 7.99 |
| 浅 surface `#FFFFFF` | 15.52 | 10.05 | 6.19 | 5.66 | 7.10 | 6.54 | 8.56 | 8.86 |
| 浅 surface-2 `#F7F7F7` | 14.49 | 9.38 | 5.78 | 5.28 | 6.63 | 6.10 | 7.99 | 8.27 |
| 浅 surface-3 `#F0F0F0` | 13.62 | 8.82 | 5.43 | 4.96 | 6.23 | 5.74 | 7.52 | 7.78 |
| 浅 brand-container `#EBF5FF` | 14.07 | 9.11 | 5.61 | 5.13 | 6.44 | 5.93 | 7.76 | 8.03 |
| 深 ground `#1C1C1C` | 15.63 | 11.73 | 7.86 | 6.76 | 7.23 | 9.98 | 10.58 | 8.59 |
| 深 surface `#252525` | 14.06 | 10.55 | 7.07 | 6.08 | 6.50 | 8.98 | 9.51 | 7.73 |
| 深 surface-2 `#2D2D2D` | 12.63 | 9.48 | 6.35 | 5.46 | 5.84 | 8.07 | 8.55 | 6.94 |
| 深 surface-3 `#333333` | 11.59 | 8.69 | 5.83 | 5.01 | 5.36 | 7.40 | 7.84 | 6.37 |
| 深 brand-container `#1F3951` | 10.93 | 8.20 | 5.49 | 4.72 | 5.05 | 6.98 | 7.40 | 6.01 |

普通文字全部 ≥4.5:1；最紧的组合是深色 ink-4 在深色 brand-container 上 **4.72**。Liquid Glass 材质上的解析色实测见 2.1；这些值按材质 alpha 叠在内容纸面上合成，不与「玻璃后面是任意图片」的场景混为一谈。

**选中行的最差表面必须单独判定。** `--hs-row-selected` 是 alpha，rail 与列表解析值不同：

| 表面解析 | ink-3 | ink-4 | brand | danger | warning | title-read |
| --- | --- | --- | --- | --- | --- | --- |
| 浅 rail `#E7E7E7` | 5.01 | 4.57 | 5.74 | 5.29 | 6.93 | 7.17 |
| 浅 pane `#EEEEEE` | 5.34 | 4.88 | 6.12 | 5.63 | 7.38 | 7.64 |
| 深 rail `#3E3E3E` | 4.93 | 4.24 | 4.53 | 6.26 | 6.64 | 5.39 |
| 深 pane `#363636` | — | 4.79 | — | — | — | — |

因此 rail 选中行**禁止用 ink-4**，`.nav-item[aria-current="true"] .nav-count` 必须升到 `--hs-ink-3`（4.93）；这是止损，不是「更清晰」——把底色压深后，净对比度可能反而下降。列表选中行允许 ink-4（浅 4.88 / 深 4.79）。

### 2.7 发丝线与控件描边（分离）

| Token | 浅色 | 深色 | 用途 | 判据 |
| --- | --- | --- | --- | --- |
| `--hs-line` | `rgb(0 0 0 / 0.09)` | `rgb(255 255 255 / 0.10)` | 结构分隔：列缝、正文标题下分隔、分组线、卡片内边 | 不承担控件识别 |
| `--hs-line-2` | `rgb(0 0 0 / 0.12)` | `rgb(255 255 255 / 0.16)` | 控件轮廓：普通按钮、输入框、键帽 | 控件需要边界时使用 |
| `--hs-line-strong` | `rgb(0 0 0 / 0.18)` | `rgb(255 255 255 / 0.22)` | 滚动条 thumb、更强的结构线 | 不能替代 focus ring |
| `--hs-stroke` | `#8A8A8A` | `#808080` | 需要「可被识别为控件」的 1px 描边：开关轨道、深色分段选中块 | 在相邻面上 ≥3:1；浅 `#8A8A8A` 对白 3.45，深 `#808080` 对 `#252525` 3.88、对轨道 `#333` 3.20 |
| `--hs-glass-edge` | `rgb(0 0 0 / 0.10)` | `rgb(255 255 255 / 0.14)` | Liquid Glass 浮层外描边 | 材质边界，不承担文字对比度 |

**两条不能互换：**

- `--hs-line` 回答「这里有一道结构边界」，`--hs-stroke` 回答「这是一个可操作的控件」。不能为了省事把普通按钮的 `--hs-line-2` 全部替换成 `--hs-stroke`，那会让整页变成表格。
- `--hs-focus` 保留独立名字（值 `var(--hs-brand)`）：焦点环判据是非文字图形 3:1，品牌墨色判据是文字 4.5:1。当前两项都过，所以值可以同源；将来分叉时只改一处。

### 2.8 强调色预算

品牌色只允许出现在以下语义位置：

1. 8px 未读点、5 个视图图标中的开启态、当前侧栏/设置导航项的小图标（行底仍为中性灰，只点图标一点色）；
2. 焦点环、开关开态轨道、主按钮实底、键盘/指针高亮的菜单当前项（`--hs-brand-fill` + `--hs-on-brand`）；
3. 品牌方块 `brand-mark`、开启态 icon-btn 的淡色容器（`brand-container`）与阅读工具按钮 press 淡底；
4. 正文引用左边线（`blockquote` 的 2px 边界）；
5. 文档中功能性链接（`.article-body a` **当前不用品牌色**，而是 `ink-1` 正文 + `ink-4` 下划线，见裁决 20）。

不得用于：正文段落着色、列表整行选中底、卡片装饰边、空状态大插画、Toast 常驻底（错误项只用语义 danger container）。验收时按「一屏品牌色实底不超过 1 处」检查；侧栏未读点与视图图标属于小面积状态，不计入实底预算。

---

## 3. 字体系统

### 3.1 字族

| 角色 | Token | 字族栈 | 用途 |
| --- | --- | --- | --- |
| 界面 | `--hs-font-ui` | `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI Variable Text", "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", "Noto Sans CJK SC", system-ui, sans-serif` | 按钮、输入框、列表标题、导航、元信息 |
| 阅读 | `--hs-font-read` | `"New York", "Iowan Old Style", "Charter", "Cambria", "Source Han Serif SC", "Songti SC", "Noto Serif CJK SC", Georgia, serif` | 文章标题、正文、品牌字标 |
| 等宽 | `--hs-font-mono` | `"SF Mono", "Cascadia Mono", ui-monospace, "JetBrains Mono", Consolas, monospace` | 代码块、键帽 |

系统字体栈保证 macOS 上使用 SF Pro，Windows 上退到 Segoe UI，不下载 webfont。阅读栏的 `data-type="sans"` 可把标题与正文一起切到 UI 字族；不允许「衬线标题 + 无衬线正文」的混搭。

### 3.2 字号阶梯（typography）

| Token | 值 | 角色 |
| --- | --- | --- |
| `--hs-text-11` | 11px | Caption：提示、键帽、元信息小字 |
| `--hs-text-12` | 12px | Caption 2 / Footnote：来源、时间、计数、小按钮、Toast |
| `--hs-text-13` | 13px | Footnote / Subheadline：摘要、输入框、普通按钮 |
| `--hs-text-14` | 14px | 侧栏导航行标签（`.nav-item` / `.nav-row-label`）、view 分组头标题 |
| `--hs-text-15` | 15px | 列表标题、正文小字号模式、次级标题 |
| `--hs-text-17` | 17px | Headline：栏目标题、文章正文默认、品牌字标 |
| `--hs-text-20` | 20px | Title：大字号正文模式 |
| `--hs-text-24` | 24px | Title 2：登录标题、窄屏文章标题 |
| `--hs-text-32` | 32px | Large Title：宽屏文章标题 |
| `--hs-text-34` | 34px | **`@reserved`**：大字阶梯预留档，当前无界面消费，不允许把它误列入废弃项；`check-tokens.mjs --strict` 将其归入 `RESERVED` |

字号阶梯之外的字号是错。所有组件字号必须引用 token，禁止写字面 `px`，否则 `check-tokens.mjs` 看不见。

### 3.3 行高与字距

| Token | 值 | 用途 |
| --- | --- | --- |
| `--hs-leading-tight` | 1.24 | 文章大标题（32px） |
| `--hs-leading-snug` | 1.38 | 登录说明、text area |
| `--hs-leading-normal` | 1.5 | 默认界面行高、摘要 |
| `--hs-leading-relaxed` | 1.6 | 较宽松的界面段落 |
| `--hs-leading-read` | 1.75 | 阅读正文 |
| `--hs-tracking-title` | `-0.021em` | 32px 文章标题、登录标题 |
| `--hs-tracking-heading` | `-0.014em` | 20px 以上标题 |
| `--hs-tracking-body` | `-0.003em` | 阅读正文 |
| `--hs-tracking-caps` | `0.05em` | 大写分组标题 |

组件内少量有明确理由的字距例外仍是字面量：品牌字标 `-0.008em`、栏目标题 `-0.018em`、列表标题 `-0.008em`。它们属于「光学微调」，与间距网格一样不受 8px 约束；新增例外必须写明理由。

### 3.4 中英文混排与阅读栏

- 列表标题 15px / 600 / 1.4，最多两行（`-webkit-line-clamp: 2`）；摘要 13px / 1.5（`ink-3`），最多两行；来源与时间在固定 16px 来源行（12px `ink-3`）内不换行。左侧 **32×32** 源标记（圆角 8、`surface-2` + 1px 内发丝线），与未读点列、正文列、缩略图列均落在 8px 栅格（`.entry-open` 列 `8px 32px minmax(0, 1fr)`、间距 8px），右侧可选缩略图固定 **72×48**（3:2，圆角 6）。
- 文章标题 `text-wrap: balance`，32px 标题在 680px 行宽下中文约 18 字仍可两行；窄屏降到 24px。正文 17px / 1.75 / `-0.003em`，行宽封顶 680px。
- 行高由内容带分配而不是自然撑开：`.entry-open` 最小高 112px、内边距 8px、间距 8px，网格列 `8px 36px minmax(0,1fr)`（有图加 `76px` 第四轨）；文本列为 `grid-template-rows: 16px auto minmax(0,1fr)` + `row-gap: 8px`，一行标题时把剩余空间让给摘要，不改变行高。
- 阅读字号有 S/M/L 三档（15/17/20），正文段落节奏用 `em`，保证随阅读字号线性缩放。

---

## 4. 间距与层级

### 4.1 8px 网格

| Token | 值 |
| --- | --- |
| `--hs-space-1` | 8px |
| `--hs-space-2` | 16px |
| `--hs-space-3` | 24px |
| `--hs-space-4` | 32px |
| `--hs-space-5` | 40px |
| `--hs-space-6` | 48px |
| `--hs-space-8` | 64px |

**所有 padding、margin、gap 都是 8 的倍数。** 0 是下限；1–7px 要么消失要么升到 8px。四类值例外：

1. **发丝线几何**：1px 描边、`-1px` 让两条线重合；
2. **热区扩展**：`.icon-btn::before { inset: -6px }`、`.row-more::before { inset: -10px }`；
3. **居中几何**：开关滑块的 3px 内边距、`top: 50%` 配合位移；
4. **光学微调**：未读点 `translateY(4px)`、字距、绝对定位的 `-0.5px`。

这些不是「间距可以随意取非 8 倍数」，而是它们不承担元素之间的布局间距。

### 4.2 垂直节奏与固定几何

| Token | 值 | 用途 |
| --- | --- | --- |
| `--hs-row-h` | 112px | 列表文章行最小高度 |
| `--hs-header-h` | 48px | 阅读栏顶部工具条 |
| `--hs-column-head-h` | 56px | 三栏列头统一高度（侧栏头、列表头、阅读头） |
| `--hs-control-h` | 32px | 普通按钮、输入框、图标按钮、导航行 |
| `--hs-control-h-sm` | 24px | 小按钮、分段块、键帽、行尾更多按钮绘制尺寸 |
| `--hs-sidebar-w` | 264px | 侧栏默认列宽（运行期可拖拽） |
| `--hs-list-w` | 400px | 列表默认列宽（运行期可拖拽） |
| `--hs-reader-max` | 680px | 正文最大行宽 |
| `--hs-wall-min` | 220px | 图片墙单格最小宽度 |
| `--hs-video-min` | 280px | 视频网格单格最小宽度 |
| `--hs-grid-gap` | 16px | 网格间距 |
| `--hs-grid-max` | 1440px | 网格内容最大宽度 |

三栏列头统一 56px 的理由是阅读栏头要在一行内放下 7 个 32px 控件；各栏自行定高会让顶线错位 4px。按钮与输入框统一 32px，小控件 24px，旧 26/28px 半档不再使用。

### 4.3 层级三件套：材质、描边、阴影

| 层级 | 表面 | 描边 | 阴影 | 例子 |
| --- | --- | --- | --- | --- |
| L0 内容纸面 | `--hs-surface` 等不透明中性色 | 结构用 `--hs-line`，控件用 `--hs-line-2` | 无（设置窗外窗用 `elevation-2` 表达浮起层级） | 列表、阅读栏、设置窗 `.settings` 及其内部卡片 `.settings .card` |
| L1 浮起控件 | 不透明中性面 | 需要识别时 `--hs-stroke` | `--hs-shadow-1` | 分段选中块、品牌方块 |
| L1.5a 侧栏玻璃 | `--hs-glass-bg` + `--hs-glass-filter` | 右侧 `1px --hs-line`（或列间分隔条） | 无投影 | 桌面侧栏 `.rail` |
| L1.5b 工具栏玻璃 | 静息 `--hs-glass-bar-bg`，滚动态 `--hs-glass-bar-scrolled`（均配 `glass-filter`） | 静息 `transparent` 无底线，滚动态由 `--hs-scroll-edge` 的 1px 发丝线承担 | 无投影，只有滚动态柔和边影 | 列表头 `.pane-head`、阅读头 `.reader-head` |
| L2 浮层玻璃 | `--hs-glass-bg-strong` + `--hs-glass-filter-strong` | `--hs-glass-edge` | `--hs-elevation-1` + `--hs-glass-sheen` | 菜单、候选面板、Toast、选择器 |
| L3 模态玻璃 | `--hs-glass-bg-strong` + `--hs-glass-filter-strong` | `--hs-glass-edge` | `--hs-elevation-2` + `--hs-glass-sheen` | 对话框（`.sheet-card`）、sheet |

阴影与遮罩 token：

| Token | 浅色 | 深色 | 用途 |
| --- | --- | --- | --- |
| `--hs-shadow-1` | `0 1px 2px rgb(0 0 0 / 0.06)` | `0 1px 2px rgb(0 0 0 / 0.5)` | 分段选中块、品牌方块 |
| `--hs-elevation-1` | `0 12px 32px -8px rgb(0 0 0 / 0.20), 0 2px 8px -2px rgb(0 0 0 / 0.08)` | `0 12px 32px -8px rgb(0 0 0 / 0.6), 0 2px 8px -2px rgb(0 0 0 / 0.4)` | 菜单、Toast、popover |
| `--hs-elevation-2` | `0 32px 80px -24px rgb(0 0 0 / 0.30), 0 8px 24px -12px rgb(0 0 0 / 0.12)` | `0 32px 80px -24px rgb(0 0 0 / 0.75), 0 8px 24px -12px rgb(0 0 0 / 0.5)` | 设置窗、sheet、对话框、抽屉 |
| `--hs-scroll-edge` | `0 1px 0 var(--hs-line), 0 12px 24px -18px rgb(0 0 0 / 0.18)` | `0 1px 0 var(--hs-line), 0 12px 24px -18px rgb(0 0 0 / 0.45)` | 内容滚到列头下方时的发丝线 + 柔和扩散阴影（避免硬重黑影） |
| `--hs-shadow-handle` | `0 0 0 1px rgb(0 0 0 / 0.55), 0 1px 3px rgb(0 0 0 / 0.3)` | `0 0 0 1px rgb(0 0 0 / 0.7), 0 1px 3px rgb(0 0 0 / 0.45)` | 调色盘手柄 |
| `--hs-scrim` | `rgb(0 0 0 / 0.28)` | `rgb(0 0 0 / 0.48)` | sheet 抽屉与移动侧栏抽屉的全屏遮罩（模态压暗背景、衬托玻璃浮层） |
| `--hs-scrim-line` | `rgb(255 255 255 / 0.14)` | 同左 | 图片灯箱遮罩上的发丝线 |

**移动抽屉 ≤1024px 与设置窗是例外。** 侧栏变成最上层模态抽屉后不再使用玻璃，改 `--hs-surface` 不透明面 + `--hs-elevation-2`，遮罩用 `--hs-scrim`，确保复杂背景上的可读性；桌面侧栏与列头仍保留玻璃。设置窗 `.settings` 始终为不透明 `--hs-surface`（无半透明填充、无 `backdrop-filter`），保证底层文章文字不会透过弹窗；`.settings-scrim`（设置弹窗遮罩）使用 `--hs-scrim` 且**不加全屏 `backdrop-filter: blur`**。

### 4.4 圆角

| Token | 值 | 用途 |
| --- | --- | --- |
| `--hs-radius-xs` | 4px | 分段按钮、键帽、色块圆点 |
| `--hs-radius-sm` | 6px | 按钮、输入框、导航行、缩略图 |
| `--hs-radius-md` | 8px | 品牌方块、源图标底、图片 |
| `--hs-radius-lg` | 12px | 右键菜单、候选面板、设置浮层提示 |
| `--hs-radius-xl` | 16px | 设置窗内 `.card` 字段卡片、对话框（`.sheet-card`） |
| `--hs-radius-2xl` | 28px | 设置窗外窗 `.settings`、登录卡片 |
| `--hs-radius-pill` | 999px | 开关、Toast、未读点、调色盘色点 |

圆角按容器语义取，并遵循 HIG **同心圆角（concentric）**：设置窗外窗 28px，内部卡片与窗外缘留约 12px 内缩后取 16px（视觉上 28 − 12 ≈ 16，曲率方向一致），卡片内边为发丝线 + 不透明 `surface` 底。三栏主体区域本身是直角的纸面，不包大圆角卡片；圆角只出现在控件、图片与浮层。


### 4.5 玻璃材质的无障碍与浏览器降级

所有降级集中写在 `tokens.css` 末尾与 `app.css` 末尾，**不散落到单个组件里改**：

1. **降低透明度 `@media (prefers-reduced-transparency: reduce)`：** 所有 `--hs-glass-*` 玻璃底改为不透明色（浅侧栏 `#F7F7F8`、列头 `#F9F9FA`、浮层 `#FAFAFB`、HUD `#242426`；深侧栏 `#28282A`、列头 `#262628`、浮层 `#2C2C2E`、HUD `#F5F5F7`），`--hs-glass-filter` / `--hs-glass-filter-strong` / `--hs-glass-sheen` 全部设为 `none`，`--hs-menu-highlight` 改为不透明中性灰（浅 `#E8E8EA`、深 `#3E3E40`）。`app.css` 另有针对 `.rail, .pane-head, .reader-head, .ctx-menu, .sheet, .settings, .toast` 的 `backdrop-filter: none` 兜底（同时含 `-webkit-backdrop-filter`），防止选择器特异度差异导致模糊重新生效。已覆盖 `:root`、`[data-theme="dark"]` 与 `@media (prefers-color-scheme: dark)` 的 `:root:not([data-theme="light"]):not([data-theme="dark"])` 三条路径。
2. **增强对比度 `@media (prefers-contrast: more)`：** `--hs-line` / `--hs-line-2` 不透明度提升，`--hs-glass-edge` 加强；`--hs-glass-bg-strong` 直接切到不透明（浅 `#FAFAFC`、深 `#2C2C2E`）让菜单与弹窗底绝对稳定；工具栏/导航图标 `.icon-btn, .ctx-icon, .nav-item .nav-icon` 字色升到 `--hs-ink-1`。
3. **不支持 `backdrop-filter` 的浏览器 `@supports not (...)`：** 玻璃 token 自动切到高不透明浅色/深色纯底（浅 `#F4F4F6`–`#F8F8FA`、深 `#252527`–`#2A2A2C`），不依赖模糊也能保证文字对比度。
4. **系统深色分支一致性：** `tokens.css` 的深色玻璃参数在 `:root[data-theme="dark"]` 与系统深色媒体查询中保持**同一组值**（78%/70%/86%/88%、`saturate(130%/140%)`），避免用户选「跟随系统」时材质与手动深色不一致。

---

## 5. 组件视觉规范

### 5.1 按钮四变体

| 变体 | 静息 | hover / press | 尺寸与字 |
| --- | --- | --- | --- |
| `.btn` | `surface` 底 + `line-2` 1px 描边 + `ink-1` 字 | hover `surface-2`；press `surface-3` + `scale(0.98)` | 高 32、左右 16、圆角 6、13px / 500 |
| `.btn-primary` | `brand-fill` 底与描边 + `on-brand` 字 | hover `brand-fill-hover`；press `brand-fill-press` | 同上 |
| `.btn-quiet` | 透明底、透明边 + `ink-2` 字 | hover `row-hover` + `ink-1` 字；press `row-selected` + `ink-1` 字（中性，不用品牌淡色染取消/次要按钮） | 同上 |
| `.btn-danger` | 透明底与边 + `danger` 字 | hover `danger-container` | 同上；危险操作不做实心红底 |
| `.btn-sm` | 继承 `.btn` 表面 | 同上 | 高 24、左右 8、12px |

主按钮禁用时降为 `surface-3` 底 + `ink-4` 字 + `line` 边，不再保留品牌实底。按钮按压只缩放 2%，图标按钮（32px）缩放 6%（`--hs-press-scale: 0.94`），避免文字 wobble。

### 5.2 输入框：Apple 填充方案

| 项 | 规格 |
| --- | --- |
| `.input` / `.select` | 高 32、左右 8、圆角 6、`surface` 底、`line-2` 1px 描边、13px 字 |
| 侧栏搜索 `.rail-search input` | 高 32、左右 32（给图标与清除键）、圆角 6、`surface-3` 填充、透明描边、13px 字 |
| placeholder | `--hs-ink-4`，4.96:1（浅 `surface-3`）/ 5.01:1（深） |
| focus | 2px `--hs-brand` outline + 0 offset；搜索框同时把底切到 `surface`、边框变 `brand` |
| readonly | 不置灰禁用，保留可聚焦与可复制；`surface-2` 底 + `ink-2` 字；focus 时 `line-2` 边且不显示品牌 outline |
| 错误文字 `.error-text` | 12px、`--hs-danger`，错误原因紧跟字段 |

### 5.3 开关

| 项 | 规格 |
| --- | --- |
| 轨道 | 40×24、1px `--hs-stroke` 描边、pill 圆角、关态 `surface-3` |
| 开态轨道 | `brand-fill` 填充（`--hs-switch-knob-on` 深色为 `#1C1C1C`，与 `--hs-on-brand` 的 `#0A0A0A` 是两条独立 token） |
| 滑块 | 16×16、pill；关态 `--hs-switch-knob-off`，开态 `--hs-switch-knob-on` |
| 滑块位置 | `top/left: 3px`；开态 `translateX(16px)` |
| 关态滑块对比 | 浅 `#676767` on `#F0F0F0` = **4.96**；深 `#A3A3A3` on `#333333` = **5.01** |
| 开态滑块对比 | 浅白 on `#0075DB` = **4.60**；深 `#1C1C1C` on `#299BFF` = **5.86**（低于按钮 `--on-brand #0A0A0A` 的 6.81，仍过 4.5；滑块 token 与 `--on-brand` 独立） |
| 禁用 | 整轨 opacity 0.45，不另造禁用色 |

用 3px 内边距做居中，不用 `top: 50% + translateY`：开态需要 `translateX(16px)`，两个 transform 会互相覆盖。`prefers-reduced-motion` 下轨道与滑块 `transition: none`。

### 5.4 分段控件（segmented）

| 项 | 浅色 | 深色 |
| --- | --- | --- |
| `.choice-row` 轨道 | `--hs-surface-3`、圆角 8（`--hs-radius-md`）、内边距与段间距均为 0 | 同左 |
| 选中块 | `--hs-surface` + `--hs-shadow-1` + **1px transparent 边**（占位防重排） | `--hs-surface` + `--hs-shadow-1` + **1px `--hs-stroke` 边** |
| 未选中文字 | `--hs-ink-3` | 同左 |
| 选中文字/图标 | `--hs-ink-1` | 同左 |
| 尺寸 | 段高 32（`--hs-control-h`）、左右 16（`--hs-space-2`）、圆角 8（`--hs-radius-md`）、13px 字 | 同左 |

**深色为什么必须加描边（E13）：** 选中块 `#252525` 与轨道 `#333333` 只差 1.28:1，深色 `--hs-shadow-1` 权重增至 0.5 后仍不足以稳定区分；`--hs-stroke #808080` 在选中面 3.88、轨道面 3.20，均过 3:1。浅色靠 `#FFFFFF` 选中块与 `#F0F0F0` 轨道的 1.14:1 加投影即可，不需要描边。

**轨道为什么没有内边距：** 8px 网格上小于 8 的布局间距只有 0；贴边段块本来就是分段控件的形状。选中块靠底色、投影与（深色）描边表达，不靠内缩。状态钩子保持 `aria-pressed` / `aria-checked` 的既有语义（互斥组可用 `role="radiogroup"` + `role="radio"` + `aria-checked`，设置页现状按组件职责二选一，不在本次重构改 DOM 契约）。

### 5.4b 工具栏分组与菜单/侧栏选中态（HIG 对齐补充）

- **工具栏分组与紧凑右对齐（HIG Toolbars：group items that perform similar actions）：** 列表头与阅读头的工具字形统一 **20px**（`.icon-btn` 外盒 32×32、`--hs-control-h`，圆角统一 **8px** `--hs-radius-md`，`.icon-btn` 静息色 `ink-3`）。列表头 `.pane-title-row` 左起为折叠侧栏按钮 + 17px/600 标题 + 紧邻的 13px `ink-3` 未读计数（`.pane-sub`），右端三个动作放进 `.pane-actions`（`margin-left: auto` 右对齐、`gap: 0` 紧凑相邻，不再把按钮平均摊开到整行造成间距忽大忽小）：刷新（`IconRefresh` = `RiRefreshLine`，`data-loading="true"` 时旋转，`prefers-reduced-motion` 下停转）、只看未读切换（线框圆点 `IconCircle` / 实心圆点 `IconDot` + 选中底 `--hs-brand-container`）、全部标为已读（固定 `IconDoneAll` = `RiCheckboxCircleLine`，不再用裸对勾 `IconCheck`）。阅读栏 `.reader-tools` 的 7 个图标按钮单层右对齐排列（外盒同为 32×32，统一 `gap: 4px`、总宽 248px，不混排文字按钮）：不加无容器/分隔线的 `.tool-group` 分组间隙——没有底板承载时，组内 0 与组间 8px 交替会让相邻墨迹间距呈 12/20px 跳变，被读成整条工具栏间距不一致。
- **侧栏分组标题去全大写（HIG Adopting Liquid Glass / Typography 的 title-style capitalization）：** `.nav-label` 不再 `text-transform: uppercase`、不加 `--hs-tracking-caps` 字距，改为 13px / 600 / `ink-4` 的标题式大小写（title-style）分组标题，去掉 CSS `uppercase` 强制转换（中文如「全部视图」「今天」原样显示，英文标签写 `All Views` / `Today` 而非全大写）。`--hs-tracking-caps` 标为 `@reserved` 保留 token。
- **侧栏与设置导航选中态（P1：一屏只有一个焦点，行底保持中性）：**
  - 设置导航行复用侧栏几何：`.settings-nav-item` 高 32、左右内边距 `--hs-plate-pad`（8px）、圆角 `--hs-radius-sm`（6px）、图标槽与标题间距 `--hs-rail-icon-gap`（8px）、14px 正文 / 400 字重，图标绘制 **16px**（与 rail 树行一致，不再比文字大一圈）；选中只把字重升到 500 并把图标切到 `--hs-accent`。
  - 普通导航行 `.nav-item[aria-current="true"]` 与设置导航 `.settings-nav-item[aria-current="page"]` 用 `--hs-row-selected` 中性灰底 + `ink-1` 字 + 字重 500，hover 也保持 `row-selected`（不再叠 `brand-container` 蓝底）。
  - 选中项的**小图标**用 `--hs-accent`（`.nav-item[aria-current="true"] .nav-icon`、`.nav-row[aria-current="true"] .nav-caret-btn`、`.settings-nav-item[aria-current="page"]` 图标），呼应 HIG Sidebars「图标颜色服务于目的、指向当前位置」。未选中行图标维持 `ink-3` 中性色，避免满屏蓝图标抢未读点。文件夹与站点行外层是 `.nav-row[aria-current="true"]`，label `.nav-row-label` 已是 `ink-1` / 500。
- **右键菜单高亮行（HIG Menus + 键盘可达性）：** `.ctx-item` 键盘/指针高亮行（`[data-active="true"]:not(:disabled)`，方向键 ↑↓ 驱动 `active` 索引）用**实色品牌底 `--hs-brand-fill` + `--hs-on-brand` 字**，图标（`.ctx-icon`）、勾号（`.ctx-check`）、快捷键（`.ctx-key`）、子菜单箭头（`.ctx-chevron`）同步切为 `on-brand`。原因：早期仅用 `--hs-row-hover` 半透明灰高亮，鼠标 hover 与键盘方向键选中的视觉线索偏弱；实色品牌板在玻璃菜单上边缘利落，白字对默认蓝 `#0075DB` 对比度 **4.60:1**，且用户自选强调色已由 `verify-accent.mjs` 保证 `brand-fill` 与 `on-brand` ≥ 4.5:1。菜单外框圆角保持 12px（内缩 4px + 行圆角 6–8px 的同心关系）。

### 5.5 徽标与状态标记

| 标记 | 形态 | 颜色 | 理由 |
| --- | --- | --- | --- |
| 未读点 | 8px 圆点，无光晕 | `--hs-brand` | 光晕把视觉直径撑到 14px，连成虚线圈抢视线 |
| 未读计数 | 12px 文字、tabular-nums、右对齐、min-width 24 | `--hs-ink-4`；选中行 `ink-3` | 三位数不撑 pill，数字成列最快 |
| 私密 | 12px `IconLock`（`RiLockLine`） | `--hs-ink-4` | 数据属性，不是警报 |
| 从时间线隐藏 | 12px `IconEyeOff`（`RiEyeOffLine`） | `--hs-ink-4` | 数据属性，不是警报 |
| **抓取失败** | **14px `IconWarning`（`RiAlertLine`）** | `--hs-warning` | 旧 5px 点与未读点、锁挤在一行，灰度下形状分不出；用三角/圆形提示字形保证「形状第一，颜色第二」 |
| 收藏 | `IconStar`：`RiStarLine` 轮廓 / `RiStarFill` 实心 | 选中时 `--hs-brand`（工具栏），否则继承文字色 | 「存在 / 不存在」状态对 |

**形状判据互斥表：** 未读 = 圆点 / 失败 = 三角 / 私密 = 锁 / 隐藏 = 划线眼。四种形状互不相同，灰度下也能区分。

**标记的垂直对齐（实现约束）：** 三个标记的绘制尺寸不同（锁 12 / 三角 14 / 眼睛 12），但必须共用同一个 **16×16 固定盒**，图标在盒内居中（`.nav-warn`、`.flagicon`、`.warnicon`）；只写 `place-items: center` 而不固定盒尺寸是不够的：11/14px 盒高不同，`center` 对齐的是盒而不是图标墨迹，三者重心会落到不同基线上。多个标记并排时用 `.flagslot { display:flex; align-items:center; gap:4px }` 包一层。

### 5.6 图标

- **图标族：Remix Icon。** vendored 源为 `remixicon@4.9.1`（随包 `License` 为 **Remix Icon License v1.0**，全文见 `THIRD-PARTY-NOTICES.md`），由 `scripts/icons.mjs` 生成 [remix-icons.tsx](../../webapp/src/components/remix-icons.tsx) 的 **70 个 glyph**；[icons.tsx](../../webapp/src/components/icons.tsx) 对外导出 **54 个 `Icon*`** 语义组件，调用方不直接引用 `Ri*`。
- **统一 24×24 网格。** Remix Icon 全部字形原生绘制在同一 `viewBox="0 0 24 24"` 网格与统一线宽上；`createGlyph` 直接渲染该 `viewBox`、以 `currentColor` 填充，不再按紧裁框二次缩放或平移到合成画布。因此同尺寸下的字形线密度、留白与相对大小天然一致，缩放只改外层宽高。
- **许可约束与品牌边界：** Remix Icon License v1.0 §3.3 禁止把图标用作 Logo、商标或品牌标识，因此 `BrandMark` 与 `webapp/public/hark.svg` 保持自绘，不使用任何 `Ri*` 字形；RSS 与收藏星等仅作功能性控件或状态标记。npm `package.json` 声明的 `Apache-2.0` 与包内 `License` 不一致，以随包 `License` 文件为准。
- **选中/开启态切实心、非选中态切线框（`filled` 成对字形）。** 承载 `aria-pressed="true"` 或 `aria-current` 的**状态开关**支持 `filled` 属性，选中态渲染 `Fill` 实心字形并配 `--hs-brand` 色与 `--hs-brand-container` 底，非选中态渲染线框字形与 `ink-3` 色：收藏 `RiStarLine`/`RiStarFill`、只看未读 `RiCircleLine`/`RiCircleFill`、侧栏 5 个视图按钮（全部 `IconLayers` = `RiStackLine`/`RiStackFill`、文章 `IconArticle` = `RiFileTextLine`/`RiFileTextFill`、社交 `RiChat3Line`/`RiChat3Fill`、图片 `RiImageLine`/`RiImageFill`、视频 `RiVideoLine`/`RiVideoFill`）、设置页左侧导航项（通用 `RiSettings3Line`/`RiSettings3Fill`、外观 `RiSunLine`/`RiSunFill`、订阅源 `RiInboxLine`/`RiInboxFill`、列表 `RiStackLine`/`RiStackFill`、导入导出 `RiArrowUpDownLine`/`RiArrowUpDownFill`、快捷键 `RiKeyboardLine`/`RiKeyboardFill`、账号 `RiUserLine`/`RiUserFill`、登录 `RiLockLine`/`RiLockFill`、关于 `RiInformationLine`/`RiInformationFill`）。**纯一次性动作不切形状**：全部标为已读固定 `RiCheckboxCircleLine`（`IconDoneAll`）、刷新固定 `RiRefreshLine`（裸双箭头，不带圆环外框，避免在小尺寸下挤成一团）、提取全文固定 `RiAlignLeft`（`IconText`，左对齐正文行）。已读/未读动作图标统一用 `RiMailOpenLine`（`IconMarkRead`）与 `RiMailLine`（`IconMarkUnread`），二者同为 24×24 网格信封。阅读栏工具栏的字形分工：**阅读原文固定用指南针 `RiCompass3Line`（`IconOpenInBrowser`）**，不用方框+右上箭头的 `RiExternalLinkLine`；**分享固定用托盘上箭头 `RiShare2Line`（`IconShare`）**，不用与外链几乎同形的 `RiShareBoxLine`——三者在 20px 下的轮廓分别是「圆圈指针 / 托盘箭头 / 文档」，不再出现两个「方框+箭头」撞形。复制链接用直链 `RiLink`（`IconLink`），不用旋转 45° 的双环 `RiLinksLine`（斜环在 20px 下重心偏右下、显得比邻图标宽）。复制标题用 `RiTextBlock`（`IconTitle`）：字母 `T`（文本/标题）叠在复制双页上，同时表达「复制」与「文字」；不用 `RiFontSize2`（大小 T 读起来像「调整字号」，没有复制语义），也不用 `RiClipboardLine`（剪贴板偏「粘贴」）或纯双页 `RiFileCopyLine`（与「复制链接/复制内容」区分不开文字属性）。
- **尺寸阶梯：** 11（徽标）/ 12（caret、清除）/ 14（密集控件、表格、行内失败与状态标记）/ 16（rail 树行、设置导航、菜单项）/ 20（全部顶栏工具按钮、视图行、品牌内嵌字形）/ 24（空状态插画）。工具栏不再混用 16px 与 20px；设置导航与 rail 树行同处列表场景，统一 16px。
- **默认尺寸：** `IconWarning` 默认 14px；其余 `Icon*` 默认 16px。`IconDot = RiCircleFill`、`IconCircle = RiCircleLine`。
- **禁止项：** 不手写 SVG 路径、不引图标 webfont、不做光学左偏移、不在运行时下载包，也不把 `Ri*` 字形用于品牌标识。静态预览可以直接从 `remix-icons.tsx` 抽 `<symbol>`，见 `scripts/icons-preview.mjs`。
- **生成方式：** `node scripts/icons.mjs fetch`（经 `npm pack remixicon@4.9.1` 下载源到 `.iconwork/remixicon`）→ `node scripts/icons.mjs build`（重建）→ `node scripts/icons.mjs check`（核对 manifest）。当前检查输出 `remix-icons.tsx matches manifest (70 glyphs)`。

### 5.7 品牌标记

产品标记是一个小写 **h**，肩部画成一道弧；它是产品身份，不使用 Remix Icon 字形（许可 §3.3 亦禁止）。

- **字形即名字，弧即功能。** 字母来自 "hark"，弧来自「信号到达」：阅读器是信号变成可读文字的地方。
- **构造（512 网格，58 描边，圆头）：** 竖笔 `M172 112V400`；肩部 `M172 244a84 84 0 0 1 168 0v156`。几何在 [BrandMark.tsx](../../webapp/src/components/BrandMark.tsx) 与 `webapp/public/hark.svg` 各一份，必须同步。
- **颜色不进路径。** `BrandMark` 用 `currentColor`，侧栏品牌方块是 **32×32**（`--hs-control-h`，与行高、搜索框、按钮同高）、圆角 8（`--hs-radius-md`）、`brand-fill` 底 + 顶部内高光 `inset 0 1px 0 rgb(255 255 255 / 0.2)`，内嵌字形 20px（`<BrandMark size={20} />`），描边走 `--hs-on-brand`（浅白、深近黑）。右侧 `+` 按钮为标准 32×32 `.icon-btn` + 20px `IconPlus`，左右贴齐 `--hs-rail-gutter`（16px）栅格。`public/hark.svg` 用于 favicon 与应用图标。
- **字标：** `--hs-font-read` 20px / 600 / `-0.008em`；这是壳层唯一用衬线的界面文字，提前告诉用户「这是一个阅读产品」。

### 5.8 候选面板（combobox）

文件夹字段的候选列表是浮层语言里唯一一个「跟着输入框走」的成员。

| 项 | 规格 |
| --- | --- |
| 触发 | 点输入框、点尾部 caret、输入任意字符 |
| 位置 | 默认贴在字段下方 4px，宽度与字段一致；下方空间不足且比上方小则翻到上方 |
| 表面 | `glass-bg-strong` + `glass-filter-strong` + 1px `glass-edge` + `elevation-1, glass-sheen`，圆角 12，内边距 8 |
| 行 | 高 32、水平内边距 8、13px 字；与右键菜单同一套行高 |
| 高亮 | `--hs-menu-highlight`（浅黑 7%、深白 10%）底，比中性 `row-hover` 略深一档以区分手指/方向键位置；跟指针与方向键走，刚打开时没有高亮行 |
| 分组 | 末行「不归入文件夹」之前一条 `--hs-line` 分隔线 |
| 新建项 | 首行「新建「X」」，`--hs-brand` 墨色——它会产生一个新值，不是选中已有值 |
| 层级 | `z-index: 80`，高于编辑对话框（70） |
| 键盘 | ↑↓ 走行、Enter 取值（**不提交表单**）、Esc 只关面板、Tab 关面板并正常移交焦点 |
| 无障碍 | 输入框 `role="combobox"` + `aria-expanded` + `aria-controls` + `aria-activedescendant`；面板 `role="listbox"`，行 `role="option"` 且 `tabIndex=-1` |

**为什么不用原生 `<datalist>`：** 平台候选列表的宽度、字号、行高、圆角与浮层语言不一致。**为什么面板不能滚动即关：** 它挂在字段上，字段滚动时跟着走，重算位置比关掉更符合「正在选文件夹」的意图。

### 5.9 动效

| Token | 值 | 用途 |
| --- | --- | --- |
| `--hs-dur-1` | 100ms | hover 底色、颜色、按钮 press、caret 旋转 |
| `--hs-dur-2` | 180ms | 菜单展开、滚动边、开关滑块 |
| `--hs-dur-3` | 280ms | 移动抽屉的位移动画；浮层/对话框/Toast 进入改用 `--hs-dur-2` 淡入 |
| `--hs-ease-standard` | `cubic-bezier(0.2, 0, 0, 1)` | 双向状态变化：`transition:` |
| `--hs-ease-enter` | `cubic-bezier(0.05, 0.7, 0.1, 1)` | 单向进入：`animation:` |
| `--hs-press-scale` | 0.94 | 32px 图标按钮按压 |
| `--hs-press-scale-btn` | 0.98 | 文字按钮按压 |

**曲线按方向分工：** `animation:` 用 `--hs-ease-enter`，进入元素减速；`transition:` 用 `--hs-ease-standard`，离开加速、回来减速。旧的 `--hs-ease-out`、`--hs-ease-spring`、`--hs-ease-std`、`--hs-ease-exit` 均已删除，不留别名。

列头玻璃从 `glass-bar-bg` 切到 `glass-bar-scrolled` 的 `background-color` 与 `box-shadow` 过渡也走 `--hs-dur-2`（180ms），属于「滚动边反馈」，只改不透明度与柔和阴影，不动布局。

**带 `backdrop-filter` 或大面积表面的入场只用 `fade-in`（opacity）。** 菜单/候选面板/对话框/设置窗/sheet/Toast 不再叠 `scale` 或 `translateX/Y`：位移与缩放会让浏览器在每一帧重采样背景模糊与字形栅格化，这正是生产环境里展开、点击与弹窗发顿的来源。`.settings-content` 切换设置分区时不播任何入场动画（页面切换本就不该动），只更新内容；`.settings` 使用不透明 `surface` 底，同样不需要 `backdrop-filter`，也不会透出底层文字。骨架扫光从动画 `background-position` 改为 `::after` 伪元素的 `transform: translateX(...)`，留在合成层上，不触发整块重绘。

**该动：** 菜单/对话框/抽屉（淡入）、开关滑块、分段选中块、caret、Toast（淡入）、骨架扫光（transform）、未读点显隐、列头滚动边不透明度、移动抽屉位移。
**不该动：** 列表行进出、计数跳动、正文、设置分区/页面切换、任何 `width/height/top/left` 过渡。列表与阅读滚动只更新缓存的几何与 `transform`，不在滚动热路径读取布局。

`prefers-reduced-motion` 下：

- `.skeleton { animation: none !important; opacity: 0.7 }`，`.skeleton::after { animation: none !important; display: none }`——不能只把 `animation-duration` 压到 0.001ms，那会让无限 shimmer 变成高频闪烁；保留静态中性渐变，不清成透明；
- `.btn:active`、`.icon-btn:active` 清除 transform；
- 开关、调色盘手柄等局部过渡 `transition: none`；
- 全局 `animation-duration` / `transition-duration` 收到 0.001ms 并限制 iteration count。

`prefers-reduced-motion` 只负责「少动」，不负责「去透明」；「去透明」独立由 `prefers-reduced-transparency` 处理（4.5），两者可同时开启且互不覆盖。

## 6. 信息架构与布局

> 完整线框与流程图见 [ux-spec.md](ux-spec.md) 第 2–3 节。本章只留终值与结论。

### 6.1 三栏各回答什么问题

| 栏 | 回答 | 不出 |
| --- | --- | --- |
| 侧栏（玻璃） | 「我在看哪一批文章？」——范围 | 文章标题 |
| 列表（纸面） | 「这一批里有哪些、哪些还没读？」——候选集 | 正文 |
| 阅读栏（纸面） | 「这一篇说了什么？」——内容 | 下一篇是什么 |

### 6.2 为什么是三栏

- **不是单栏列表 + 详情：** 核心动作是 `j/k` 连跳，单栏每次都发生视图替换、丢失列表位置。
- **不是标签页：** 视图切换筛选的是同一份条目集合；视图按钮行用 `role="group"` + `aria-pressed`。
- **社交 / 图片 / 视频是两栏：** 这三个视图的内容列本身就是要看的东西，第三栏会把它压回列表宽，于是换模式却看不出来。外壳收成「侧栏 + 内容列」，文章在内容列内打开（`.app[data-shell="two"]`）。文章与收藏仍是三栏。
- **社交视图是单列时间线：** 一条动态是「文字 + 若干张图」，按瀑布流打成窄列会让读者比较卡片高度而不是内容。动态列宽封顶 680px 居中；格与格之间只有一条发丝线，没有卡片容器。
- **图片墙只放有图的条目：** 没有配图的格子会读作缺口。图片墙与视频格宽只受 `--hs-wall-min` / `--hs-video-min` 与 `--hs-grid-max` 约束。
- **代价：** 1024px 以下必然牺牲一栏，所以断点的职责是「决定牺牲哪栏、怎么找回」。

### 6.3 侧栏顺序与理由

| 序 | 区块 | 理由 |
| --- | --- | --- |
| 1 | 品牌行（含 `+`） | 定位锚点 + 高频「加源」入口，`flex-shrink: 0` |
| 2 | 搜索框 | 搜索接口不接受 `feedId`，范围是全部订阅，必须先于它过滤的内容 |
| 3 | 视图行 | 作用于聚合时间线，是阅读会话的全局筛选 |
| 4 | 收藏 | 唯一「不是订阅」的已保存视图，跨源 |
| 5 | 列表 | 用户自定义编排组 |
| 6 | 订阅树 | 最大可变长集合，放滚动区中段；文件夹默认折叠，caret 展开源。区块标题用标题式大小写文字（「全部视图」等），不由 CSS 转成全大写 |
| 7 | 账号行 | 身份信息常驻底部，与品牌行构成头尾 |

**侧栏左轴：** `--hs-rail-gutter`（16px）是外侧几何留白，`--hs-plate-pad`（8px）是行板内边距，`--hs-rail-slot`（16px）是图标槽，`--hs-rail-icon-gap`（8px）是图标间距。滚动内容盒实际 `padding` 为 `gutter - plate-pad`（8px），行板自身占满剩余宽度，因此行板左缘距侧栏 8px、图标盒左缘距侧栏 16px（正落在 `gutter` 上），普通导航行标签左缘 = 8（内容盒）+ 8（行板）+ 16（槽）+ 8（间距）= **40px**。所有左边缘由 `--hs-rail-*` / `--hs-plate-pad` 推导，不各自手写。

### 6.4 响应式区间

| 区间 | `grid-template-columns` | 分隔条 | 侧栏与壳层 |
| --- | --- | --- | --- |
| ≥1280 | `sidebar | auto | list | auto | 1fr` | 两条都在 | 三栏全显 |
| 1025–1279 | 同上，列宽由 `fitColumns` 收窄（1180–1025 文章标题降到 24） | 两条都在 | 保留三栏，不藏侧栏 |
| 769–1024 | `list | auto | minmax(0,1fr)`；`data-shell="two"` 为 `minmax(0,1fr)` | 只剩列表与阅读间一条 | rail 变抽屉：宽 `min(264px, calc(100vw - 72px))`，不透明 `surface` + `elevation-2` |
| ≤768 | `1fr`（列表与阅读交替） | 全部隐藏 | 返回靠返回按钮 |

断点只有 **1024** 与 **768**。抽屉宽度取 `min(264px, 100vw - 72px)` 而不是 `84vw`：320px 屏上 `84vw` 为 268px，仍取 264，遮罩只剩 56px，不够关闭热区；减固定值后遮罩恒有 72px。

### 6.5 触摸目标的两条数值

| 数值 | 含义 | 适用 |
| --- | --- | --- |
| **44×44** | 优先值，来自 Apple HIG 44pt | 独立图标按钮绘制 32 + `::before inset: -6px` 扩到 44；行尾「更多」绘制 24 + `inset: -10px` 扩到 44 |
| **28** | 行内桌面判据下限（WCAG 2.2 SC 2.5.8 24 + 4px 余量） | 桌面行内元素，热区受行高约束 |

桌面导航行高 32，相邻行中心距就是行高，伪元素扩到 44×44 只是优先热区，不能把它当成相邻行之间互不重力的保证（重叠区按 DOM 顺序命中）；触屏由 `@media (pointer: coarse)` 把文章行 `.row-more` 常驻、给 `.entry-open` 右内边距让位（`space-5` = 40px），不把鼠标悬停当唯一入口。订阅树的行尾按钮已移除（会压住右对齐的未读计数），树行操作走右键/菜单键与既有的长按入口。

---

## 7. 状态反馈

### 7.1 反馈映射（摘要）

| 动作 | 接口 | 乐观更新 | 成功文案 | 失败回退 |
| --- | --- | --- | --- | --- |
| 收藏 / 取消 | `POST/DELETE /api/v1/entries/:id/star` | 是 | Toast「已收藏」 | 回滚星标 |
| 标记已读 / 未读 | `POST/DELETE .../read` | 是 | 无（静默） | 回退未读点 |
| 全部已读 | 批量接口 | 否 | Toast「已标记 N 篇为已读」 | 内联错误条 |
| 添加订阅 | 订阅接口 | 否 | Toast「订阅成功」 | 表单内联错误 |
| 提取全文 | 详情接口 | 否 | 无 Toast；正文替换 | 正文上方内联错误 |
| 复制 / 分享 | 本地动作 | — | Toast「已复制…」；无 `navigator.share` 时退回复制 | Toast「复制失败：浏览器未授予剪贴板权限」 |
| 列表加载失败 | `GET /entries` | — | — | 列表顶部内联错误条 |

### 7.2 Toast 与内联错误的边界

| 用 Toast | 用内联错误 |
| --- | --- |
| 动作已完成、无需用户决策 | 需要用户在当前上下文修正 |
| 信息 2.6s、错误 5.2s 自动消失 | 一直显示到重试成功 |
| 例：已收藏、订阅成功 | 例：列表加载失败、全文提取失败、表单校验 |

**Toast 的外观（已落地）：**

- 普通 Toast（`data-kind="info"`）：**HUD 玻璃** `--hs-glass-hud-bg` + `glass-filter-strong` + pill 圆角 + `elevation-1, glass-sheen` + `--hs-ink-inverse` 字。浅色下是深玻璃（`rgb(36 36 38 / 0.84)`，白字在其不透明基底 `#242426` 上约 **15.5:1**，叠在浅色纸面上按 84% alpha 合成后实测仍约 **9.27:1**），深色下是浅玻璃（`rgb(245 245 247 / 0.86)`，`#1d1d1f` 字合成后约 **11.81:1**）。降低透明度开启时 HUD 直接切不透明 `#242426` / `#F5F5F7`。HUD 使用反色玻璃是 Apple 的通知惯例，区别于内容纸面，不做装饰。
- 错误 Toast（`data-kind="error"`）：`--hs-danger-container` 底 + `--hs-danger` 字，对比度 **5.55（浅）/ 8.79（深）**；与 info 保持同一几何（pad 8/16、gap 8、max-width 460、12px 字、16px 图标），只换语义色对。
- 位置与无障碍：全局单栈，居中于阅读栏或内容栏（默认 `left: calc(var(--hs-sidebar-w) + var(--hs-list-w) + 2px); right: 0`；App 把外壳状态镜像到根节点 `:root[data-shell="two"]`，两栏时栈改为 `left: calc(var(--hs-sidebar-w) + 1px)`，避免用 `:has()` 扫描整份文档），底部 `space-3`（24px）；容器 `aria-live="polite"`，错误项自身 `role="alert"`。

### 7.3 四类状态

| 状态 | 落点 |
| --- | --- |
| 空 | 20px RSS 图标（`ink-4`）+ 15px/600 标题（`ink-2`）+ 12px 说明（`ink-4`），容器 `.center-state` 居中、最大说明宽 320px，不画大插画 |
| 加载 | `.skeleton` 静态渐变 `surface-2 → surface-3 → surface-2`，`::after` 伪元素做 1.4s 中性扫光（仅 `transform: translateX`），形状与真实行一致，容器 `aria-hidden`、外层 `aria-busy` |
| 错误 | 内联错误条 + 重试按钮；表单错误用 `.error-text` |
| 部分失败（某源抓取失败） | 行内 14px 三角警示（`--hs-warning`）+ 可访问说明，行底色与高度不变 |

---

## 8. 可达性

| 项 | 规格 |
| --- | --- |
| 焦点环 | 全局 `:focus-visible { outline: 2px solid var(--hs-focus); outline-offset: 2px; border-radius: var(--hs-radius-sm) }`；滚动区内的行级元素用 `outline-offset: -2px`，防首末行被裁掉 |
| 拖拽分隔条 | `.col-divider-line` 绝对定位、静息透明，`:hover` 与 `:focus-visible` 同时变成 2px `--hs-brand`；键盘用户有同等线索且不产生列位移 |
| 键盘顺序 | 品牌 → 搜索 → 视图 → 收藏 → 列表头 → 列表 → 文件夹/订阅树 → 账号；与视觉顺序一致 |
| 菜单键盘 | 面板 `tabIndex=-1` + 方向键 + Home/End + Esc + Enter；`Tab` 不外溢；关闭后焦点归还触发元素 |
| 强制色模式 | `@media (forced-colors: active)` 下调色盘渐变区补 `1px solid var(--hs-line-2)`，不依赖纯色差识别 |
| `prefers-reduced-motion` | 见 5.9 |
| `prefers-reduced-transparency` | 见 4.5：玻璃 token 全部切不透明、`backdrop-filter` 强制 `none`、菜单高亮改不透明灰；深色显式与跟随系统两条路径均覆盖 |
| `prefers-contrast: more` | 见 4.5：结构线与玻璃描边加深、浮层玻璃底切不透明、工具栏/导航图标升至 `ink-1` |
| `backdrop-filter` 缺失降级 | 见 4.5：`@supports not` 下玻璃 token 切高不透明纯色 |
| 颜色不是唯一线索 | 见 5.5 形状互斥表与 2.3 的 `container` / `on-brand-container` 配对 |
| CSP 约束 | 所有样式来自 `app.css` 与 `tokens.css`；组件只写自定义属性 `style`，由 `node scripts/check-inline-styles.mjs` 门禁 |

### 8.1 文章行尾「更多」按钮（已落地）

文章等对象的操作很多挂在 `onContextMenu` 上。触屏没有右键，`s/r/b` 快捷键在手机上也不存在，因此文章行保留行尾入口；**订阅源、分类、列表所在的侧栏树行已移除行尾按钮**——它绝对定位在行尾，会压住右对齐的未读计数；树行操作仍由右键/菜单键与既有长按入口承担：

- 组件类名为 `.row-more`，仅由 `EntryList` 的文章行渲染；绘制尺寸 **24×24**、绝对定位 `top: 50%; right: var(--hs-plate-pad); transform: translateY(-50%)`、圆角 6、`ink-3` 色；`::before { content: ""; position: absolute; inset: -10px }` 把热区扩到 **44×44**。
- **可见性用 `opacity` 而不是 `display`：** `.row-more` 基础态 `display: grid; opacity: 0; pointer-events: none`（保留可 Tab 聚焦性且不挡鼠标点行尾文字），在 `.entry:hover`、`.row-more:hover`、`.row-more:focus-visible` 时切为 `opacity: 1; pointer-events: auto`；`@media (pointer: coarse)` 下始终 `opacity: 1; pointer-events: auto`。若写成 `display: none` 再靠 `:focus-visible` 切回，元素进不了 Tab 序列，规则就是死代码。
- 触屏让位：`@media (pointer: coarse)` 下 `.entry-open` 右内边距改为 `var(--hs-space-5)`（40px），长标题不钻到按钮下面（文章行恒有 `.row-more`，不再用 `:has()` 判断）。
- 键盘：`Tab` 直达 `.row-more`（聚焦即显），`Enter` / `Space` 触发按钮 `onMore` 打开与右键相同的菜单；菜单键盘导航由 `.ctx-menu` 面板统一处理。侧栏树行不再有 `.row-more`，右键与菜单键仍打开同一套菜单。

---

## 9. 落地与验证

本章是已实施设计的**工程约束与门禁**，不再记录未执行的三批迁移。

### 9.1 落地范围与唯一前端

- 自建前端只有 `webapp/`，构建先跑 `tsc -b` 再跑 `vite build`，输出到 `webapp/dist`（R7：不手改构建产物）。
- 服务端只从 `HARK_APP_DIR` 读 `index.html`（R4）；缺失时返回 503 说明页，不回退到其他目录。
- 兼容前端与主题目录已删除：`theme/`、`HARK_WEB_DIR`、`HARK_THEME_DIR`、`/theme/*` 均不存在。**兼容 API 保留**：根级 Folo 形状接口与第三方客户端契约不动；`/sync/state` 与 `/sync/delta` 仍故意返回 JSON 404（R2、R3），使客户端退回全量刷新。
- 路由统一在 `internal/handlers/router.go` 注册；改路由、环境变量或脚本时同步更新 `docs/reference/` 与相关文档（R9）。

### 9.2 品牌别名与兼容 token 现状

`tokens.css` 里仍保留一组**有意维护的品牌别名**，把 `--hs-accent*` 映射给历史类名消费；它们都有实际引用，不是死 token：

| 主 token（推荐新代码使用） | 别名 token | 被消费的位置 |
| --- | --- | --- |
| `--hs-accent` | `--hs-brand` | 未读点、链接与引用边界、焦点、选中字色 |
| `--hs-accent-fill` | `--hs-brand-fill` | `.btn-primary`、`.brand-mark`、`.switch` 开态 |
| `--hs-accent-fill-hover` | `--hs-brand-fill-hover` | `.btn-primary:hover` |
| `--hs-accent-fill-press` | `--hs-brand-fill-press` | `.btn-primary:active` |
| `--hs-accent-container` | `--hs-brand-container` | `.icon-btn[aria-pressed=true]`、`::selection` |

旧的不兼容 token（`--hs-accent-ring`、`--hs-accent-soft`、`--hs-ink`、 `--hs-row-active`、`--hs-rail-bg`、`--hs-surface-4`、`--hs-icon-h`、 `--hs-ease-out`、`--hs-ease-spring`、`--hs-ease-std` 等）均已删除，不得回加。组件也不许为「省事」直接写 hex 或 `rgb(...)`（除 glass 材质 token 自身的 alpha 定义与 swatch 预设色外）。

### 9.3 token 清理与 `@reserved` 机制

`node scripts/check-tokens.mjs` 核对样式表中 `var(--hs-*)` 的定义与引用；提交时使用 `--strict`。当前实测口径：检查 4 个样式表，127 个被引用、130 个被定义，保留 3 个待用档位（`--hs-text-34`、`--hs-brand-ring`、`--hs-tracking-caps`），**未标注的 UNUSED 为 0**。

待用档位在 `tokens.css` 对应声明上方写 `@reserved`，脚本据此归入 `RESERVED` 而不是 `UNUSED`（见 3.2）。新增待用 token 必须同时满足「已有明确未来用途」与「注释写明用途与 `@reserved`」；零引用的语义空壳（如已删除的 `--hs-success*`）直接删除，不能靠 `@reserved` 藏住。运行时由 JS 动态写入的自定义属性（`--ctx-*`、`--picker-*`、`--spectrum-*`、`--hue-*`、`--plane-*`、`--thumb-*`、`--draft-color`）必须在 `:root` 预先声明默认值，让 `var()` 引用可解析；组件侧坐标与尺寸只通过这些自定义属性传给 CSS。

### 9.4 关键 CSS 规则约束（E1–E15 + 白名单）

这些条目现在记录**必须保留的实现规则**，编号供代码注释与回归排查交叉引用：

| # | 选择器 / 位置 | 必须保持的规则 |
| --- | --- | --- |
| E1 | `.rail` | 桌面使用 `background-color: var(--hs-glass-bg)`（0.80 / 0.78）+ `backdrop-filter: var(--hs-glass-filter)`（含 `-webkit-` 前缀），无 sheen；只有 ≤1024px 抽屉才改不透明 `surface` |
| E2 | `.rail-search input` | 静息用 `--hs-surface-3` 填充；它是玻璃侧栏上的凹槽，不用 `row-hover` 透明叠层当底 |
| E3 | `.rail-search input:focus` | 底色切 `surface`、`border-color: var(--hs-brand)`，并保留 `outline: 2px solid var(--hs-brand)`，不用 `box-shadow` 焦点环替代 outline |
| E4 | `.pane-head`、`.reader-head` | 高 `--hs-column-head-h`（56px），静息 `glass-bar-bg` + `glass-filter`，`border-bottom: 1px solid transparent`；滚动态由 `.pane[data-scrolled="true"] .pane-head`、`.reader[data-scrolled="true"] .reader-head`（`ScrollArea` 直接写在列容器上，兼容 `.is-scrolled`）切 `glass-bar-scrolled`（86%）并加 `--hs-scroll-edge`；不用 `:has()` 扫描整列 |
| E5 | `.col-divider-line`、`.col-divider:hover` / `:focus-visible` | 分隔条宽恒 2px、绝对定位 `right: -0.5px`，hover 与 `:focus-visible` 只改背景色为 `--hs-brand`，不改宽度或 flex 占位，保证相邻列零像素位移且键盘焦点可见 |
| E6 | `.entry-dot` | 8px 圆点、`--hs-brand`、无光晕，`translateY(4px)` 光学对齐；已读只把背景变透明，8px 栅格列保留不塌缩 |
| E7 | `.entry[data-read="true"] .entry-title` | `color: var(--hs-ink-title-read); font-weight: 500`；不能退化成与摘要同级的 `ink-2` |
| E8 | `.signin`、`.signin-card` | `.signin` 背景为 `ground` + `radial-gradient(..., var(--hs-brand-soft), transparent 70%)` 极淡品牌光晕；登录卡用 28px 圆角 + `glass-bg-strong` + `glass-filter-strong` + `glass-edge` + `elevation-2, glass-sheen`，光晕不承担控件对比度 |
| E9 | `.article-body a` | `color: var(--hs-ink-1); text-decoration: underline; text-decoration-color: var(--hs-ink-4); text-underline-offset: 2px`；正文链接靠下划线而非品牌彩字识别 |
| E10 | `::selection` | `background: var(--hs-brand-container); color: var(--hs-ink-1)`，不用高饱和大色块 |
| E11 | `prefers-reduced-motion` | `.skeleton` 与 `.skeleton::after` 必须 `animation: none !important`，保留静态渐变；`.skeleton` 降为 `opacity: 0.7`；不要 `background-image: none`（见 5.9） |
| E12 | `.switch` | 40×24、1px `--hs-stroke` 轨道边、`surface-3` 关态底；关态滑块用 `--hs-switch-knob-off`，保证 5:1 左右对比 |
| E13 | `.choice-row button[aria-pressed="true"]` | 选中块 `surface` + `shadow-1` + 透明 1px 边；`:root[data-theme="dark"]` 与系统深色媒体查询下把 border-color 切到 `var(--hs-stroke)` |
| E14 | `.rail-search-clear` | 保留 32px 外盒与伪元素扩热区，视觉圆点不撑出搜索框；触控目标满足 24px 下限 |
| E15 | `.icon-btn` | 绘制 32×32（`--hs-control-h`）、圆角 8（`--hs-radius-md`）、`ink-3`，顶栏字形统一 20px；`::before { inset: -6px }` 扩热区到 44×44；开启态 `[aria-pressed="true"]` 用 `brand-container` 底 + `brand` 字，hover 用 `brand-soft`；press 非禁用态为 `row-selected` 底 + `ink-1` 字 + `scale(0.94)`（阅读工具栏内 press 为 `brand-soft` + `brand`） |
| **白名单** | `.skeleton` | 允许唯一中性渐变：三色点 HSL 饱和度均为 0 且相邻明度差 ≤ 8%（`surface-2 → surface-3 → surface-2`，浅 97→94→97、深 18→20→18）；`::after` 扫光层也只用 `transparent` 与中性 `--hs-surface`。判据可判定新渐变是否合格，不靠「骨架屏例外」枚举 |

### 9.5 `::selection` 的已知弱点

`--hs-brand-container`（浅 `#EBF5FF` / 深 `#1F3951`）作为文本选区底，对白纸面的亮度差约为 **1.10:1**（深对 `surface` 约 **1.29:1**），低于常见选中高亮的 1.5。这是已知弱点。

不为它临时造高饱和选区色：任何新色值都需要自己的对比度与品牌预算依据；`::selection` 是系统反馈而非区域底色，不宜为它打破角色语义。不得把「选区形状可辨认」当作通过理由——形状由选中的字数决定，不携带选中状态信息。若将来提升，需单独立项专用高亮色，不反向改深 `brand-container`（它同时承担开启态容器）。

### 9.6 不做什么

1. 不引入 CSS-in-JS 或组件库（Radix / shadcn / MUI）。
2. 不在 React `style` 中写普通 CSS 属性（R10b）；只用自定义属性传几何值。
3. 不引入运行时图标包、图标 webfont 或手写 SVG 路径；图标只从 `scripts/icons.mjs` 的 Remix Icon manifest 生成。
4. 不恢复兼容前端、主题目录或 `HARK_WEB_DIR` / `HARK_THEME_DIR`；前端只有 `HARK_APP_DIR`。
5. 不把 `/sync/state`、`/sync/delta`「修好」成 200（R3），不把未知 API 路由回落成 HTML 200（R2）。
6. 不修改 `webapp/dist`（R7），不手改 `web/`。
7. 不为阅读区加装饰性背景大图、彩色卡片或大面积品牌色。
8. 不新增前端测试框架或 ESLint 配置（仓库当前无 lint 脚本；`npm run build` 不是唯一验证）。

### 9.7 验证

前端或设计令牌改动后必须依次通过：

| # | 命令 | 期望 |
| --- | --- | --- |
| 1 | `cd webapp && npm run build` | `tsc -b` 与 `vite build` 退出码 0 |
| 2 | `node scripts/check-tokens.mjs --strict` | `MISSING 0`、未标注 `UNUSED 0`（RESERVED 3：`--hs-text-34`、`--hs-brand-ring`、`--hs-tracking-caps`） |
| 3 | `node scripts/check-inline-styles.mjs` | `no style attribute declares an ordinary CSS property` |
| 4 | `node scripts/check-icon-rules.mjs` | `icon rules ok` |
| 5 | `node scripts/icons.mjs check` | `remix-icons.tsx matches manifest (70 glyphs)` |
| 6 | `node scripts/verify-accent.mjs` | 末尾 `FAILS: 0` |
| 7 | `go vet ./...` 与 `go test ./...` | 9 个测试包全部通过 |
| 8 | `go build -o dist/hark.exe ./cmd/hark && node scripts/verify.mjs` | `verified — 182 checks passed`（自带本地假源，不访问外网） |

前端样式改动除上表外，还应人工或脚本核对三项渲染表现：① 列头滚动前后背景在 `glass-bar-bg` 与 `glass-bar-scrolled` 之间切换；② 模拟 `prefers-reduced-transparency: reduce` 时 `.rail` 计算样式 `backdrop-filter` 为 `none` 且背景为不透明色；③ 菜单方向键高亮行的 `.ctx-icon` / `.ctx-key` 与文字同为 `on-brand`。

手测矩阵：3 视口（1440 / 1100 / 390）× 2 主题 × 5 流程，外加 5 套强调色切换与 `prefers-reduced-motion`。视觉检查可用 `node scripts/design-fixtures.mjs` 起本地假数据实例配合浏览器截图，或直接打开 `design-system-preview.html` 与 `account-preview.html`。

**`scripts/check-tokens.mjs` 的已知盲区：** 它检查 token 的定义与引用，**不覆盖选择器误删、误改，也不判断对比度**。删掉整条 `.entry-dot` 规则，`--hs-brand` 仍被别处引用，脚本照样通过。因此第 9.7 节的其他检查、构建、端到端与手测矩阵缺一不可。

---

## 10. 裁决记录

以下是当前生效的裁决，覆盖早期未落地稿的相反结论（尤其是 rail 去玻璃、Material 图标、`theme/` 保留项）：

| # | 争议 | 当前结论 | 依据 |
| --- | --- | --- | --- |
| 1 | 玻璃材质还是全不透明 | **chrome 与浮层用 Liquid Glass，内容纸面保持不透明** | macOS 26 材质用于层级分离；内容对比度仍按不透明纸面可验算 |
| 2 | 底色色值 | `ground #F3F3F3` / `surface #FFFFFF` / `surface-2 #F7F7F7` / `surface-3 #F0F0F0`，深色 `#1C1C1C / #252525 / #2D2D2D / #333333` | 中性无偏蓝；被 `verify-accent.mjs` 绑定 |
| 3 | 侧栏导航行高 32 还是 28 | **32（`--hs-control-h`）** | 落 8px 网格，与图标按钮同档；coarse 下更多按钮热区 44 |
| 4 | 移动抽屉宽度 | **`min(264px, 100vw - 72px)`** | 320px 屏上 `84vw` 会让遮罩只剩 56px |
| 5 | `--hs-accent` 与 `--hs-brand` | **保留同源别名，不硬切删 `brand`** | `brand*` 在组件与样式表中仍有大量语义引用，别名保证改一处主题色全生效 |
| 6 | `ink-4` 能否用在选中行 | **rail 禁止，列表可用** | rail 解析值上 ink-4 为 4.57（浅）/ 4.24（深），列表为 4.88 / 4.79 |
| 7 | 已读标题用 `ink-2` 还是专用 token | **`--hs-ink-title-read`** | 未读 → 已读对比落差浅 1.75 / 深 1.82，并配合 600→500 字重 |
| 8 | 抓取失败用 5px 红点还是三角字形 | **14px 三角字形（`RiAlertLine`）+ `--hs-warning`** | 5px 点与 8px 未读点、12px 锁同行时灰度下分不出；形状第一、颜色第二，不改成行背景或行高 |
| 9 | 触屏行内热区是否必须 44 | **独立按钮伪元素扩到 44；密集桌面行内按行高与 WCAG 24px 下限判** | 相邻行中心距有限，重叠热区归属无法定义 |
| 10 | 响应式断点 | **1024 与 768** | 1025–1279 通过收窄列宽保住三栏；≤1024 侧栏变抽屉；≤768 列表与阅读交替 |
| 11 | 行尾「更多」按钮 | **仅文章行保留（coarse 常驻、fine 下 hover 与 `:focus-visible` 显示）；订阅树行已移除** | 树行按钮会与右对齐的未读计数重叠，操作仍可经右键/菜单键与长按到达；文章行用 `opacity` 而非 `display` 隐藏以保留 Tab 序列，不可见时 `pointer-events:none`；24×24 + `inset:-10px` 扩到 44×44 |
| 12 | `::selection` 用专用高亮还是 `brand-container` | **`--hs-brand-container`** | 1.10 / 1.29 的弱对比登记为已知弱点（9.5），不新造无依据色值 |
| 13 | `.skeleton` 的 `linear-gradient` | **白名单允许，仅限中性低明度差渐变；扫光用 `::after` 的 `transform` 而不是 `background-position`** | 目的是禁彩色底与装饰，不是禁手段；`transform` 留在合成层，`reduced-motion` 停动画保留底 |
| 14 | 深色分段选中块 | **加 1px `--hs-stroke` 描边** | 选中块与轨道只差 1.28:1；`#808080` 在两面上分别 3.88 / 3.20 |
| 15 | 零引用语义 token（`--hs-success*` 等） | **删除** | 成功提示用普通 HUD Toast + `IconCheck`，不养空壳变量 |
| 16 | 品牌标记是否换成图标库字形 | **不换** | `BrandMark` 的 h + 信号弧是产品身份，不是工具栏图标；保留 512 网格 58 描边，亦符合 Remix Icon License v1.0 §3.3 |
| 17 | 图标来源与状态字形 | **Remix Icon（`remixicon@4.9.1`，Remix Icon License v1.0），70 glyph / 54 Icon；原生 24×24 网格直接渲染、不二次缩放；`-line` / `-fill` 成对，选中/开启切 Fill 实心、非选中切线框；一次性动作固定字形；阅读原文用指南针、分享用托盘箭头以区分外链方框** | 统一网格与线宽消除紧裁 viewBox 造成的字形大小不一；避免状态只靠颜色表达，同时保持动作图标稳定且轮廓互不撞形 |
| 18 | 分隔条加粗方式 | **绝对定位恒 2px，只切背景色** | `:hover` 与 `:focus-visible` 共用焦点线索，不产生亚像素重排 |
| 19 | 登录页品牌表达 | **`.signin` 保留 `brand-soft` 淡径向光晕，卡片用 Liquid Glass** | 光晕不承担对比度；登录卡 28px 圆角 + glass strong |
| 20 | 正文链接是否用品牌色 | **不用，正文墨色 + `ink-4` 下划线** | 品牌色保持未读与主行动语义；链接靠下划线识别（判据是有下划线，不是字色不同） |
| 21 | 缓动曲线命名 | **`--hs-ease-enter`（animation）与 `--hs-ease-standard`（transition）两个名字都保留** | 进入减速、双向对称缓动；`ease-out` / `ease-spring` 已删 |
| 22 | 错误 Toast 配色 | **`danger-container` 底 + `danger` 字** | 浅 5.55 / 深 8.79，修复旧实现 `danger` 底白字在深色仅 1.71 的缺陷 |
| 23 | 深色开关关态滑块 | **`--hs-switch-knob-off: #A3A3A3`** | 在 `#333` 轨道上 5.01:1；描边只界定轨道，替代不了滑块对比 |
| 24 | 兼容前端与主题层是否保留 | **删除，只留 `HARK_APP_DIR`** | 一套前端降低样式漂移；兼容接口保留，`/sync/*` 仍 404 |
| 25 | 列头静息材质与滚动边效果 | **静息 `glass-bar-bg`（72%/70%）无底线，滚动后切 `glass-bar-scrolled`（86%）+ 柔和 `--hs-scroll-edge`** | HIG Adopting Liquid Glass 的 scroll edge effect：只在内容真的滚到栏下方时增强遮挡与边缘分离，避免永久灰线或文字硬切 |
| 26 | Liquid Glass 是否区分 regular / clear | **全站统一 regular 型（高 alpha + blur/saturate），不用 clear** | 官方 HIG Materials：clear 仅用于照片/视频等丰富背景上方，文字栏与侧栏应选 regular 保住可读性 |
| 27 | 列表头按钮排布与字形尺寸 | **标题与未读计数紧邻靠左，`.pane-actions` 三按钮 `margin-left:auto` 紧凑右对齐；顶栏工具字形统一 20px、按钮圆角统一 8px、搜索框圆角同步 8px** | 修复标题与计数之间被按钮挤开、按钮间距忽大忽小以及 16px/20px 混用问题 |
| 28 | 列表缩略图与源标记尺寸 | **源标记 32×32、缩略图 72×48，`.entry-open` 列 `8px 32px minmax(0,1fr)`（间距 8px）** | 全部几何落在 8px 网格，替代 36px / 76×60 的非整倍数尺寸 |
| 27 | 侧栏与设置导航选中态样式 | **中性 `row-selected` 灰底 + `ink-1` 字，仅当前小图标用 `accent` 色** | 品牌色预算只给「位置」一点提示，避免蓝底按钮化；未选中图标保持 `ink-3` 中性 |
| 28 | 右键菜单高亮行样式 | **键盘/指针激活行用 `--hs-brand-fill` 实底 + `--hs-on-brand` 字与图标（4.60:1）** | 半透明灰高亮在玻璃底上辨识度弱；实色品牌板边缘清晰，自定义强调色已由 `verify-accent.mjs` 约束白字对比 ≥4.5 |
| 29 | 侧栏分组标题大小写与字距 | **标题式大小写（13px/600/ink-4），去掉 CSS `uppercase` 与 `--hs-tracking-caps`（标 `@reserved`）** | HIG Adopting Liquid Glass / Typography：列表与侧栏分组标题使用 title-style capitalization，不再全大写 |
| 30 | 设置窗与对话框圆角及卡片嵌套 | **设置窗外 28px（`radius-2xl`）/ 内卡 16px（`radius-xl`）+ 不透明 `surface` 底；`.sheet-card` 16px；菜单 12px** | 同心圆角原则（外曲率 = 内缩 + 内曲率方向一致）；内容层表单卡片保持不透明纸面，不套玻璃 |
| 31 | 降低透明度 / 增强对比度 / 无 backdrop-filter 支持 | **三项全部落地，集中在 tokens.css 与 app.css 末尾统一切换** | 原「无降低透明度专用降级」缺口已关闭；覆盖显式深色、跟随系统深色及 `backdrop-filter` 类选择器兜底 |
| 32 | 生产环境展开/点击/弹窗/加载卡顿 | **大表面与带模糊的浮层入场只淡入（`fade-in`），不加 scale/translate；`.settings` 去掉 `backdrop-filter` 并改用不透明 `--hs-surface` 底（禁止底层文字透出）；`--hs-glass-filter-strong` 降到 `blur(24px)`；骨架扫光改 `transform`；滚动用缓存几何 + rAF 合并，列头改用容器 `data-scrolled`，toast 用根节点 `data-shell` 而非 `:has()`** | 避免每帧重采样背景模糊、重绘整块骨架与滚动时同步回流；保留 Apple 玻璃材质与减少动态/减少透明度降级 |
| 33 | 设置导航图标与行几何 | **图标 16px，与 rail 树行同档；行几何复用 rail token（8px 内边距/间距、6px 圆角、14px/400 字重）** | 原先 20px 图标比 13px 标签大一圈，且间距/圆角与侧栏不成套 |
| 34 | 侧栏树行是否保留行尾「更多」按钮 | **移除，仅文章行保留** | 按钮叠在右对齐未读计数上且与悬停态冲突；树行操作仍可经右键/菜单键与长按到达 |

---

## 11. 已知缺口

| # | 缺口 | 状态与约束 |
| --- | --- | --- |
| 1 | `::selection` 对比度只有约 1.10 / 1.29 | 已知弱点，见 9.5；不为它改深 `brand-container` |
| 2 | `check-tokens.mjs` 不覆盖选择器误删与对比度 | 已知盲区，需靠第 9.7 节完整门禁与手测矩阵补 |
| 3 | ~~没有 `prefers-reduced-transparency` / `prefers-contrast` 专用降级~~（已解决，2026-12-29） | 已在 `tokens.css` 与 `app.css` 落地 `prefers-reduced-transparency`、`prefers-contrast: more` 及 `@supports not (backdrop-filter)` 降级，覆盖显式/系统深色分支与元素级模糊兜底（见 4.5）；`verify-accent.mjs` 断言的是不透明纸面，不重复校验玻璃 alpha |
| 4 | `--hs-text-34` 已定义但无界面消费 | 有意的 `@reserved` 档位，不算缺陷，也不允许当孤儿 token 删除 |
| 5 | 系统深色选择器存在两套写法 | `tokens.css` 深色变量写在 `:root[data-theme="dark"]` 与 `@media (prefers-color-scheme: dark)` 的 `:root:not([data-theme="light"]):not([data-theme="dark"])`；app.css 中需要覆盖深色组件色的规则（如 E13）也必须同时覆盖这两条路径 |
| 6 | 默认值方向曾把文档示例值误当默认 | `hidePrivate` 默认 `false`、`hideReadFeeds` 默认 `true`，以 `DefaultPreferences()` 与 `webapp/src/api.ts` 为准；文档示例非默认时必须显式标注 |

---

## 12. 默认值的方向该由什么决定

> **默认值的方向由「隐藏的内容是否还会回来」决定：**
> **隐藏已消费内容（已读）默认开**——读过的文章随时能通过「显示全部」找回，误开的代价是一次多余点击；
> **隐藏未消费内容（私密）默认关**——被静默排除的订阅不会自己回来，用户会当成 bug。

新增任何偏好项时按此判断。**文档纪律：** `docs/api/v1.md` 示例 JSON 的默认值必须与 `DefaultPreferences()` 一致；示例与默认值不同时，必须显式标注「示例值，非默认值」。

---

## 13. 判据怎么写

### 13.1 判据优先写在效果层，不写在实现层

| 错误写法（实现层） | 正确写法（效果层） | 为什么 |
| --- | --- | --- |
| 「分隔条加粗必须用 outline」 | 「hover 与键盘聚焦时邻列零像素位移，键盘焦点可见」 | 绝对定位固定 2px 宽度同样是合格实现，且不会被 0.5px 在 1x 屏消失坑到 |
| 「所有按钮都用 44px 绘制盒」 | 「独立图标按钮指针热区达到 44×44，绘制板不撑乱 32px 工具行」 | 热区与绘制盒分离正是伪元素存在的原因 |

### 13.2 推导三步，顺序不能换

| 步 | 检查什么 | 漏掉它会怎样 |
| --- | --- | --- |
| ① **公式适用性** | WCAG 对比度公式、alpha 合成顺序是否适用于该色值 | 拿 alpha 值直接算对比度，算出没意义的数 |
| ② **代入具体数值** | 代入的是哪个主题、哪张表面、选中还是静息 | 把深色 `#F2B8B5` 的数值配到白字上，得出 1.71 却还写成「达标」 |
| ③ **值域检查** | 对比度 ≥ 1、比例在合理区间、透明合成后颜色确实与主题相符 | 出现不可能的数却写进表格 |

### 13.3 判据必答「反面是什么」

写判据时强制自问：**如果这条被满足，但结果仍然不对，会是什么情况？**

实例：判据「深色分段选中块有阴影」——满足后仍可能错，因为深色的投影在 `#252525` 与 `#333` 之间几乎看不见。补上「并在深色加 `--hs-stroke` 描边」才完整。反面必须是项目里真实发生过的情形，不拿假想场景无限加门槛。

### 13.4 不要为显得严谨而编公式

不同断点下几何关系不同。例如桌面 32px 行内与触屏 44px 行内不共享同一个「图标占行高百分比」公式；硬套一个线性公式会得到非整数或偏离目标尺寸的数。两档比例不同时，分别给两档具体值，再用一条能回答「反面」的效果判据兜底。

### 13.5 「看起来验过」比「明显没验」危险

四位小数、公式片段与整表格式都会提高可信度。引用数值时**原样贴脚本输出，并标明它对应的表面和主题**；计算脚本跑过一次不代表「每个数都配对了正确的表面」——取数配错时，贴完整脚本同样会输出错配结论。尤其警惕「数字正好落在希望它通过的临界点上」的结论，必须回查输入色值。

### 13.6 判据必须在最差的那个表面上成立

文字色要在最深的可落脚表面（对浅色通常是 `surface-3` 或 rail 选中行，对深色是 rail 选中行或 `brand-container`）上测，而不是只测白底；控件描边要在轨道与选中块两面都过 3:1（如 `--hs-stroke` 在 `#808080` 对 `#333` 是 3.20，仍过但余量不大）。**改任何一个色值后必须重算所有依赖它的表格与禁令**，不能只改一处描述。

---

## 附录 A：文档与脚本关系

| 文档 / 脚本 | 内容 |
| --- | --- |
| 本文件 | 设计系统唯一入口；冲突时以 `tokens.css`、`app.css` 源码事实为准并回写 |
| [accent-theming.md](accent-theming.md) | 强调色可更换（主文第 14 章定位）：5 套色板实测值、推导算法、调色盘 + HEX 组件与交互 |
| [ux-spec.md](ux-spec.md) | 体验规范全文：任务、站点地图、线框、流程、组件行为与验收；行业惯例对照（含 Material 字样）仅作说明 |
| [account-management.md](account-management.md) | 账号管理：角色模型、权限矩阵、接口、落地批次 |
| [account-preview.html](account-preview.html) | 账号与登录两个分区的可切换预览 |
| [design-system-preview.html](design-system-preview.html) | 可切换主题与视口的视觉预览（token 与 Remix Icon 精灵均对齐源码） |
| `scripts/check-tokens.mjs` | token 完整性门禁（`--strict` 要求未使用 token 显式标 `@reserved`） |
| `scripts/check-inline-styles.mjs` | CSP `style-src 'self'` 门禁：禁止 `style` 声明普通 CSS 属性 |
| `scripts/icons.mjs`、`scripts/icons-preview.mjs` | Remix Icon 生成、manifest 校验与全量字形对照页 |
| `scripts/verify-accent.mjs` | 5 套强调色色板在本文 2.2 纸面口径上的对比度门槛断言（`FAILS` 必须为 0） |
