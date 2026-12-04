# 主题层结构

本文说明 `theme/` 目录的设计：契约机制、模块划分、注入顺序与验证方式。主题层只影响兼容前端（由 `RIVEN_WEB_DIR` 指定的外部产物），对自建前端（`webapp/`）不生效。

## 覆盖范围与读者

- 覆盖：契约与自检、模块职责、注入顺序、样式分层、验证命令。
- 读者：要改渲染层外观的开发者。
- 前置阅读：[docs/architecture/frontends.md](frontends.md)。

## 1. 设计原则

主题层与渲染层构建产物物理隔离，只做三件事：

1. 用 CSS 重新绑定变量与布局，不改渲染层组件源码。
2. 用 JavaScript 给结构节点打标记，让 CSS 有稳定的选择器可用。
3. 升级渲染层时，主题层不需要跟着改，除非契约自检报告失败。

注入由服务端完成：返回 `index.html` 时把主题文件追加进 `<head>` 与 `<body>` 末尾。因此主题目录可以整体替换，删掉文件就回到渲染层原样。

## 2. 契约机制

`theme/contracts.js` 是整个主题层唯一的 DOM 依赖来源。规则：

| 规则 | 说明 |
| --- | --- |
| 每个查询只声明一次 | 其他模块通过 `select()` 读取，不在别处写选择器 |
| 优先使用渲染层有意发布的信号 | ID、ARIA 属性、语义元素优于几何测量 |
| 每条契约带 `fallback` | 主选择器失效时尝试第二路径 |
| 无 fallback 必须写理由 | 保持可追溯 |
| 契约版本号 | `R.CONTRACT_VERSION`，仅当条目含义变化时递增 |

标记前缀统一为 `rv`，写入的 DOM 属性形如 `data-rv-col`、`data-rv-shell`、`data-rv-split`、`data-rv-spacer`。

教训来源：项目早期用盒模型尺寸判断「哪一栏是哪一栏」，产生过三次独立缺陷。契约里因此明确要求优先用渲染层发布的信号，而非宽度或 DOM 深度。

### 自检

渲染层结构变化后，在浏览器控制台执行：

```js
Riven.check()
```

逐条报告每个契约是否解析成功，以及命中主选择器还是 fallback。某项失败时，对应样式失效就是该条契约的问题，不需要猜。

## 3. 模块划分

| 文件 | 职责 | 依赖 |
| --- | --- | --- |
| `contracts.js` | DOM 契约声明、`select()`、`Riven.check()` | 无 |
| `layout.js` | 列识别（只读契约）：三栏转动到卡片布局所需的结构信号 | `contracts` |
| `nav.js` | 选中行标记、品牌标记 | `contracts` |
| `session.js` | 登录表单默认态、登出后清理本地库 | `contracts` |
| `content.js` | 产品名替换、发现页裁剪 | `contracts` |
| `theme.js` | 统一调度：一个 `MutationObserver` 驱动全部模块 | 以上全部 |

`theme.js` 是唯一启动观察器的模块。观察器只注册一次，各模块在回调中被调用，避免出现多个观察器互相触发。

## 4. 样式分层

| 文件 | 职责 | 允许写什么 |
| --- | --- | --- |
| `tokens.css` | 设计令牌：色彩、阴影、尺寸、圆角、层级 | 只写自定义属性，不写选择器规则 |
| `layout.css` | 结构：画布、卡片、分割线、阅读区 | 只写布局与间距 |
| `components.css` | 组件：按钮、输入、导航、列表卡片、对话框 | 只写组件外观 |

改配色时只改 `tokens.css`。改结构时只改 `layout.css`。文件中不得出现跨层引用：`layout.css` 不定义颜色值，`components.css` 不定义画布尺寸。

### 4.1 设计系统来源

| 层 | 来源 | 实现要点 |
| --- | --- | --- |
| 色彩 | Material Design 3 | 完整 tonal palette；surface tint 按层级叠加 |
| 布局 | Apple HIG 与 Liquid Glass 的取舍 | 列头毛玻璃 + 镜面高光；胶囊控件 |
| 阴影 | Fluent 2 | 四级 elevation，双层柔和投影 + inset 顶部高光 |
| 卡片 | 卡片式布局 | 每条文章独立卡片，由 `a::before` 伪元素绘制 |

卡片用伪元素而不是包裹节点，是为了避开虚拟列表的行高测量：插入真实包裹元素会改变行高，触发重排与滚动位置跳动。

### 4.2 强调色跟随设置

渲染层把用户选择的强调色写到 `document.documentElement` 的 `--fo-a`（HSL 三元组）。主题层直接绑定：

```css
--rv-primary: hsl(var(--fo-a, 250 100% 32%));
```

改强调色时，`--rv-accent`、surface tint、选中态一起变化，不需要额外同步。

### 4.3 与渲染层变量的衔接

渲染层用自己的变量画背景，例如 `--fo-item-active`、`--fo-background`、`--fo-sidebar`。某些工具类展开后带 `!important`。

主题层的做法是把这些变量重新绑定到设计系统的角色，而不是与 `!important` 竞争。重绑定集中在 `components.css` 末尾。

## 5. 注入顺序

由 `internal/handlers/router.go` 决定，顺序固定：

```
样式：tokens.css → layout.css → components.css
脚本：contracts.js → layout.js → nav.js → session.js → content.js → theme.js
```

样式必须先于脚本，否则首帧无令牌可用。脚本按依赖顺序，`theme.js` 必须最后。

请求验证：

```bash
curl -s http://127.0.0.1:8080/ | grep -o '/theme/[a-z]*\.\(css\|js\)'
```

预期输出按上述顺序列出十个文件。

## 6. 验证

| 检查 | 命令或位置 | 判据 |
| --- | --- | --- |
| 主题文件可访问 | `node scripts/verify.mjs` 中的主题相关检查 | 十个文件全部返回 200 |
| 注入顺序正确 | `curl -s http://127.0.0.1:8080/ \| grep '/theme/'` | 顺序与第 5 节一致 |
| 契约全部命中 | 浏览器控制台 `Riven.check()` | 每条报告 ok |
| 列宽 | 1680 px 视口下测量 | 三栏宽度符合当前设计（256 / 450 / 940） |

`verify.mjs` 的 86 项检查中包含主题文件的可访问性与注入顺序，改动注入逻辑后必须重跑。

## 7. 修改主题的正确顺序

1. 先跑 `Riven.check()`，确认当前契约全部命中。
2. 需要新结构信号时，先在 `contracts.js` 增加一条契约并写 `fallback` 与理由。
3. 在对应模块里通过 `select()` 使用新契约，不直接写选择器。
4. 样式改动落在对应层的文件里。
5. 重跑 `node scripts/verify.mjs` 与 `Riven.check()`。
6. 更新本文的模块表或分层表（若职责有变）。

## 8. 已知限制

| 限制 | 说明 |
| --- | --- |
| 只对兼容前端生效 | 自建前端使用自己的 `webapp/src/styles/tokens.css` |
| 依赖服务端注入 | 直接用浏览器打开兼容前端的 `index.html` 文件不会带主题，必须经服务端 |
| 契约会随渲染层漂移 | 渲染层组件重构后需重跑自检并更新 `contracts.js` |
| primitives 组件替换未开始 | 属于原规划 M5 的剩余部分，状态见 [docs/requirements/product-scope.md](../requirements/product-scope.md) |
