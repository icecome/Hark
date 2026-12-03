# 脚本参考

`scripts/` 下每个脚本的用途、用法与前置条件。全部为 Node.js 脚本，在仓库根目录执行。

## 覆盖范围与读者

- 覆盖：五个脚本的职责、参数、依赖、输出判据。
- 读者：要构建前端、跑验收、或排查界面问题的开发者。
- 相关：命令行为见 [docs/reference/cli.md](cli.md)，部署流程见 [docs/operations/deploy-docker.md](../operations/deploy-docker.md)。

## 1. 总览

| 脚本 | 用途 | 依赖 | 需要网络 |
| --- | --- | --- | --- |
| `verify.mjs` | 端到端验收，82 项检查 | 已构建的二进制 | 否 |
| `update-web.mjs` | 用渲染层构建产物刷新 `web/` | 该渲染层仓库的检出 | 可选 |
| `brand.mjs` | 改写 `web/index.html` 的品牌元数据 | 无 | 否 |
| `sw-passthrough.mjs` | 让渲染层的 Service Worker 放行 API 请求 | 无 | 否 |
| `inspect.mjs` | 用真实浏览器测量界面结构 | 检出目录中的 Playwright | 是（本机服务） |

## 2. verify.mjs

```bash
node scripts/verify.mjs
```

| 项目 | 说明 |
| --- | --- |
| 作用 | 起真实进程与本地假源，用 HTTP 驱动整个产品 |
| 二进制路径 | 默认 `dist/riven.exe`，可用 `RIVEN_BIN` 覆盖 |
| 服务端口 | 默认 8094，可用 `RIVEN_TEST_PORT` 覆盖 |
| 假源端口 | 默认 4456，可用 `RIVEN_FEED_PORT` 覆盖 |
| 数据目录 | 一次性临时目录，跑完不保留 |
| 网络 | 不需要，假源是本机 HTTP 服务 |

覆盖范围：首次启动、初始化流程、兼容接口端点、订阅真实假源、增量轮询、已读状态、分类、分组、OPML、全文提取、管理员页面、主题文件可访问性、品牌替换、账号隔离。

输出：每项打印 `ok` 或 `FAIL`，最后打印 `verified — N checks passed`。

为什么对着真实进程断言：这套检查抓到的都是集成缺陷，例如 GORM 派生出不同的列名、端点被挂在它本应绕过的门禁内部、OPML 的 outline 名与函数名冲突。用 mock 的 handler 测不出这类问题。

新增功能时优先在这里加一项检查，而不是另起测试脚本。

## 3. update-web.mjs

```bash
node scripts/update-web.mjs           # 从已有的构建输出复制
node scripts/update-web.mjs --build   # 先跑 vite build 再复制
```

| 参数 | 说明 |
| --- | --- |
| 无参数 | 从 `repo/apps/desktop/out/web` 复制到 `web/` |
| `--build` | 先执行构建，再复制 |

| 项目 | 说明 |
| --- | --- |
| 前置条件 | 仓库根存在 `repo/` 检出；不存在时脚本退出并提示 `web/` 已就绪无需运行 |
| 代价 | 重建需要完整的约 400 MB 单仓与多分钟安装，因此不放进镜像构建 |
| 副作用 | 复制完成后自动执行 `brand.mjs` |

`web/` 已在本机构建完成，日常部署不需要运行此脚本。

## 4. brand.mjs

```bash
node scripts/brand.mjs
```

| 项目 | 说明 |
| --- | --- |
| 作用 | 把渲染层构建产物里的外部品牌元数据改成本项目需要的形态 |
| 修改对象 | `web/index.html` |
| 幂等性 | 是，重复运行得到相同结果 |
| 调用方 | `update-web.mjs` 在复制后自动调用 |

改写内容：

| 项目 | 处理 |
| --- | --- |
| 标题与描述 | 替换为自托管实例的名称与说明 |
| canonical 链接 | 删除指向外部的链接 |
| App Store 推广横幅 | 删除 |
| 社交账号信息 | 删除 |
| 结构化数据 | 去掉外部产品信息 |
| `robots` | 改为 `noindex`，私有实例不应被索引 |

生产构建会把 `<head>` 压成一行且去掉属性间的空格（形如 `<meta name="author"content="...">`），因此脚本中的每个模式都允许标签内零空白。

## 5. sw-passthrough.mjs

```bash
node scripts/sw-passthrough.mjs
```

| 项目 | 说明 |
| --- | --- |
| 作用 | 让渲染层的 Service Worker 把 API 请求直接放行到网络 |
| 修改对象 | `web/sw.js` |
| 幂等性 | 是，已存在的保护会被替换而不是叠加 |
| 调用方 | `update-web.mjs` 流程的一部分 |

问题背景：构建产物的 workbox 路由匹配器没有排除 API。一次被缓存的 `get-session` 会活过它的 cookie：读者退出、cookie 被删除、页面重载，worker 仍从缓存返回旧的已登录响应，账号退不出去。

做法：worker 的路由表是压缩过的，直接改写很脆弱。脚本改为在最前面插入第二个 `fetch` 监听器。监听器按注册顺序执行，所以它先看到请求，对 API 路径直接发普通网络请求，其余请求原样放行。

## 6. inspect.mjs

```bash
node scripts/inspect.mjs                      # 布局报告
node scripts/inspect.mjs --route /discover    # 指定页面
node scripts/inspect.mjs --sel ".some-el"     # 单个选择器的详情
```

| 参数或环境变量 | 默认 | 说明 |
| --- | --- | --- |
| `--route` | `/` | 要测量的页面路径 |
| `--sel` | 空 | 只报告该选择器的详情 |
| `RIVEN_ORIGIN` | `http://127.0.0.1:8088` | 目标实例地址 |
| `RIVEN_EMAIL` | `demo@localhost` | 登录邮箱 |
| `RIVEN_PASSWORD` | `Demo12345!` | 登录密码 |
| `PLAYWRIGHT_HOME` | `<仓库根>/repo` | 用于解析 Playwright 的目录 |

| 项目 | 说明 |
| --- | --- |
| 前置条件 | 实例已运行；`repo/` 中存在 Playwright（它只装在该检出里） |
| 输出 | 盒模型尺寸、位置、计算后的 `display`、是否存在主题标记 |
| 用途 | 主题层的每条布局规则都依赖必须先测量、不能假设的结构 |

这个脚本存在的原因：项目早期靠猜渲染层的 DOM，产生了多次错误修复。现在所有布局判断都先测量再改。

## 7. 脚本清单的维护

新增脚本时：

1. 文件头写注释块，说明它解决的问题、为什么不放在别处、如何重复运行。
2. 在本文第 1 节总览表登记。
3. 若有参数，在对应小节列出参数表。
4. 若被其他脚本调用，在「调用方」一行写清。

删除脚本时同步从本文删除，并检查 [docs/README.md](../README.md) 与仓库根 `README.md` 是否有引用。
