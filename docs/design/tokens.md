# 设计 token 与视觉基线

`webapp/src/styles/tokens.css` 是自建前端唯一的取值来源。本文件把它编码的规则写成文字，用来评审新改动：样式表里能查到的，这里说明为什么；查不到依据的新取值，不应进入代码。

兼容前端用的 `theme/`（`--rv-` 前缀）是另一套，见 [theme.md](../architecture/theme.md)。两套互不继承，`--rs-` 前缀存在的目的就是不被 `--rv-` 覆盖。

## 1. 命名约定

| 段 | 含义 | 示例 |
| --- | --- | --- |
| `--rs-accent` | 文字、描边、圆点用的强调色，需在四种表面上都达 4.5:1 | `--rs-accent` |
| `--rs-accent-fill` | 填充块（主按钮、开关轨道），其上只放 `--rs-on-accent` | `--rs-accent-fill` |
| `--rs-ink-1..4` | 文字层级，数字越大越弱，四级都必须是可读文字 | `--rs-ink-3` |
| `--rs-surface` / `-2` / `-3` / `-4` | 表面层级，越大越深（深色模式相反方向但同级语义） | `--rs-surface-2` |
| `--rs-line` / `-2` / `-strong` | 发丝线；`-2` 是控件描边，`-strong` 是滚动条拇指 | `--rs-line-2` |
| `--rs-text-*` | 字号阶梯，只允许阶梯上的值 | `--rs-text-13` |
| `--rs-space-*` | 4px 网格间距 | `--rs-space-4` |
| `--rs-radius-*` | 圆角，相邻档位差 2px，嵌套不会差 1px | `--rs-radius-md` |
| `--rs-dur-*` | 三档时长，各有分工（点击反馈 / 出现 / 位移） | `--rs-dur-2` |

**规则**

1. 组件只引用语义 token，不写十六进制值。例外只允许出现在遮罩（scrim）与阴影的 rgba 中，因为它们没有独立的表面可挂靠。
2. 新增颜色前先确认现有角色能否表达；不能表达时，先在本文件登记新角色的用途与对比度依据，再加进 `tokens.css`。
3. 一处新取值如果只在单个组件里出现，优先用 `calc()` 从现有 token 推导，而不是新增常量。
4. 注释里记录取舍（为什么是这个值、被否决的值差在哪），不要只写「某处需求」。

## 2. 对比度基线

以 WCAG 2.1 计算，正文阈值 4.5:1，非文字图形 3:1。

| Token（浅色） | 值 | 白 | surface-2 | surface-3 | surface-4 |
| --- | --- | --- | --- | --- | --- |
| `--rs-ink` | `#1d1d1f` | 16.83 | 15.46 | 14.28 | 13.04 |
| `--rs-ink-2` | `#48484a` | 9.12 | 8.38 | 7.74 | 7.07 |
| `--rs-ink-3` | `#5f5f64` | 6.35 | 5.83 | 5.39 | 4.92 |
| `--rs-ink-4` | `#68686d` | 5.54 | 5.09 | 4.70 | 4.29 |
| `--rs-accent` | `#005cb8` | 6.52 | 5.98 | 5.53 | 5.05 |
| `--rs-danger-text` | `#b8000f` | 6.90 | 6.33 | 5.85 | 5.34 |

`--rs-ink-4` 是最弱的一级，用于占位符、禁用文字与说明性小字。它在 surface-4 上是 4.29，低于正文阈值——**不要在 surface-4 上放需要阅读的文字**，那一级只承载禁用态的底板。

深色模式：

| Token（深色） | 值 | surface | surface-2 | surface-3 | surface-4 |
| --- | --- | --- | --- | --- | --- |
| `--rs-ink` | `#f5f5f7` | 15.63 | 14.39 | 12.80 | 10.42 |
| `--rs-ink-2` | `#c7c7cc` | 10.10 | 9.31 | 8.28 | 6.74 |
| `--rs-ink-3` | `#a8a8ad` | 7.19 | 6.62 | 5.89 | 4.79 |
| `--rs-ink-4` | `#949499` | 5.64 | 5.19 | 4.62 | 3.76 |
| `--rs-accent` | `#6cb4ff` | 7.79 | 7.17 | 6.38 | 5.19 |

调整任何 ink 档位时，必须同时验算四个表面；只验白色是不够的，因为说明文字落在 surface-2 上的频率高于白色。

## 3. 组件状态矩阵

每个可交互元素至少要有下表的状态，缺一项即在评审中提出。

| 组件 | rest | hover | press | focus-visible | disabled | 选中/开启 |
| --- | --- | --- | --- | --- | --- | --- |
| `.btn` | surface + line-2 | surface-2 | surface-3 + 0.98 缩放 | 全局 outline | 0.45 透明度 | — |
| `.btn-primary` | accent-fill | accent-fill-hover | accent-fill-press | 全局 outline | 0.45 | — |
| `.icon-btn` | ink-3 | row-hover + ink | 0.94 缩放 | 全局 outline | 0.4 | `data-on` → accent-container |
| `.nav-item` | ink-2 | row-hover | — | 全局 outline | — | `aria-current` → row-active + 500 |
| `.view-btn` | ink-3 | row-hover + ink | — | 全局 outline | — | `aria-pressed` → accent |
| `.entry` | — | row-hover | — | 内部 button 的 outline | — | `data-active` → row-active |
| `.switch` | surface-4 | — | — | 全局 outline | 0.45 | `aria-checked` → accent-fill |

**规则的出处**

- 选中态在侧栏、列表、设置导航三处统一用灰底 `--rs-row-active`，不用强调色。强调色只用于：焦点环、未读点、主按钮填充、视图图标、开关轨道。
- 账户行的激活态是唯一例外，用 3px 左侧强调条。原因写在 `app.css` 该规则上方：它是「当前登录的账号」，属于数据属性而非导航位置。
- hover 才出现的操作（分组添加按钮、订阅源操作条）必须在 `@media (hover: none)` 下常驻，否则触屏永远无法触发。

## 4. 交互与无障碍要求

| 要求 | 判据 | 落点 |
| --- | --- | --- |
| 弹层焦点 | 打开移入、Tab 环绕、关闭归还 | `hooks/useFocusTrap.ts` |
| 弹层语义 | `role="dialog"` + `aria-modal="true"` 必须同时出现 | 四个弹层组件 |
| 视图切换 | 筛选器用 `role="group"` + `aria-pressed`，不冒充 tab | `components/Rail.tsx` |
| 触摸目标 | 绘制尺寸可以小，热区不小于 24px | `.icon-btn::before`、`.rail-search-clear` |
| 动效 | 尊重 `prefers-reduced-motion` | `app.css` 全局兜底 |
| 空列表 | 返回 `[]T{}`，不返回 null | AGENTS.md R1 |

## 5. 排版

- 阅读栏：17px / 1.75 / 680px 行宽（约 72 字符），衬线体。这是产品的主角，其余界面文字都比它安静。
- 列表行：15px / 1.4 / 600 标题，13px 摘要，11px 来源行。行高固定 112px（`--rs-row-h`），骨架屏必须用同一变量。
- 大字号收紧字距，小字号不收紧：>`--rs-text-20` 用负字距，`--rs-text-11..13` 保持 0 或略开。

## 6. 新增 token 的评审清单

1. 现有角色能否表达？不能时说明差在哪。
2. 浅色与深色两套是否都给了值？只给一套视为未完成。
3. 若承载文字，四个表面上的对比度是否都算过并写进注释？
4. 是否登记到本文件第 2 节或第 3 节？
5. 是否有组件已经硬编码了同样的值、可以顺带收敛？
