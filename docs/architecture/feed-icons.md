# 订阅源图标

本文说明订阅源与条目图标的来源、抓取、存储与展示：现状是什么、缺口在哪、补齐方案怎么设计、实施后实测到什么。

## 覆盖范围与读者

- 覆盖：图标从哪来、缺了怎么办、什么时候抓、存在哪、怎么发给前端、怎么验证。
- 读者：要补图标能力的前后端开发者，以及评估改动范围的维护者。
- 起点：现状部分给出当前代码的准确位置；方案部分给出可直接落地的字段、接口与流程。
- 边界：只设计本项目已有能力之上的扩展，不引入第三方图标服务。新增的 `golang.org/x/net/html` 已在间接依赖中。

## 1. 现状

### 1.1 图标来源都在 feed 内部

| 来源 | 位置 | 取值 |
| --- | --- | --- |
| RSS 2.0 `<image><url>` | `internal/feed/parse.go` 的 `channelImageURL` | RSS `<image><url>` 优先 |
| RSS 2.0 `<itunes:image href>` | 同上 | 播客封面，`<image>` 缺失时兜底 |
| Atom `<logo>` / `<icon>` | `internal/feed/parse.go` 的 `parseAtom` | `firstNonEmpty(doc.Logo, doc.Icon)` |
| JSON Feed `icon` / `favicon` | `internal/feed/parse.go` 的 `parseJSONFeed` | `firstNonEmpty(doc.Icon, doc.Favicon)` |

四者都写进 `feed.Feed.Image`，之后才是站点 HTML 探测。**`itunes:image` 是 2026-12 补上的**：播客源通常只声明它、不声明 `<image>`，缺了这一步只能拿到平台 favicon（实测喜马拉雅源拿到了 `www.ximalaya.com/favicon.ico`）。

**`<atom:link>` 曾经吃掉站点地址**：`encoding/xml` 按元素本地名匹配、不校验命名空间，所以 `Link string \`xml:"link"\`` 会同时匹配 `<link>` 与 `<atom:link>`，后出现的覆盖先出现的。Jekyll、Halo 这类生成器把 `<link>` 写在前面，`site_url` 于是变成 feed 文档自己的地址，图标探测跟着跑到那里，什么也找不到。现在用一个 `[]channelLink` 收全部 link，按命名空间与 `rel` 挑出真正的站点地址（`channelSiteURL`）。

条目图标是另一条路径，与源图标无关：`internal/handlers/api_v1.go` 的 `leadImage` 依次尝试

1. `Entry.Media` 里的第一个 `image/*`（enclosure 或 media:content）
2. 摘要里第一个**不是装饰字形**的 `<img src>`
3. 正文里第一个**不是装饰字形**的 `<img src>`
4. 正文里第一个 `<video poster>`

这是「文章配图」，不是「源图标」，两者在界面上位置也不同。

**社交视图要的是全部图片，不是一张**：`leadImages` 按同样的顺序与同样的跳过规则收集，最多 9 张（微博九宫格的上限），去重后写进 `images` / `imagesFull`。只有 `withImages=true` 的请求才带这两个字段——一条动态的九张图在文章列表里没人读，放在每页 30 条上就是纯字节。

**跳过装饰字形是 2026-12 补上的**：微博把内联卡片写成 `<span class="url-icon"><img style="width:1rem" src="…/timeline_card_small_video_default.png">`，bilibili 把表情写成 `<img alt="[妙啊]" src="…/bfs/emote/…png">`，两者都是句子里的标点而不是文章的图。只取第一个 `<img>` 时，36 条记录的缩略图位是一张 42px 的蓝色摄像机图标——在时间线的单图位置它被放大到整列宽，读起来像渲染错误。判定条件见 `isDecorativeGlyph`：`style` 含 `1rem`、`class` 含 `url-icon`/`icon-link`、或 `alt` 是方括号短名且路径含 `/emote/`。第三组必须同时看路径，因为 58 张真实配图也带 `alt="图片"`。

跳过之后这 36 条里有 32 条取到了正文里的下一张真图或视频封面，4 条落到首字占位。

**尺寸改写**（`thumbImage`）：`sinaimg.cn` 的 `/mw2000/`、`/large/`、`/woriginal/`、`/orj1080/`、`/mw1024/` 统一换成 `/mw690/`，`hdslb.com` 无尺寸后缀的追加 `@480w_1e_1c`。同一张照片 `/large/` 是 6.1MB、`/woriginal/` 1.8MB、`/mw690/` 153KB，而网格里的一格只有 260–320px。接口的 `image` 是缩略、`imageFull` 是原图，全屏查看读后者。

文章配图同样受防盗链限制，所以两个字段的结果都要过一遍 `proxyImageURL`：`sinaimg.cn`、`hdslb.com`、`doubanio.com` 三个主机按 Referer 判定，浏览器直连必然失败（weibo 的图床拒绝非 weibo 来源，bilibili 的图床拒绝阅读器自身的 origin），改写后由 `/api/v1/icon` 带着站点自己的 Referer 去取。名单与判定只有一处（`internal/icon/referer.go`），文章配图与源图标共用，不新增第二份规则。

代理的单图上限是 8MB（`internal/icon/proxy.go` 的 `maxImage`）。早先取 2MB，是按「图标都很小」定的；这个端点后来也服务文章配图，实测 159 张里有 10 张超过 2MB，超限的返回 502，界面是一个空白格。

前端另有一层降级：`EntryImage` 先发 `no-referrer`，失败再发 `origin`，两次都失败才显示占位块。代理地址只发一次——请求由服务端带着发布方的 Referer 发出，浏览器的策略对它没有影响，重试只是把已知的失败再问一遍。

### 1.2 缺失判定

`models.Feed.Image` 是 `size:2048` 的字符串，空字符串即缺失。没有任何「已知缺失」的标记，因此无法区分：

- 从来没抓过
- 抓过但站点没有
- 抓过但那次失败了

三者都是 `Image == ""`。

### 1.3 已有的回退逻辑

只有一层，在前端：

| 位置 | 回退 |
| --- | --- |
| `webapp/src/components/Rail.tsx:470` `FeedMark` | `feed.image` 为空时渲染标题首字符 |
| `webapp/src/components/EntryList.tsx:180` | `entry.feedImage` 为空时渲染 `entry.feedTitle[0]` |
| `webapp/src/components/SettingsPage.tsx:728` | 同上，用 `initialOf(feed.title)` |

`initialOf` 在 `webapp/src/lib/format.ts:44`，取第一个 Unicode 字符，空串返回 `?`。样式 `.feed-mark` / `.feed-mark-text` 在 `webapp/src/styles/app.css:565`，是一个圆角方块加居中首字母。

**没有占位图资源**，回退是纯 CSS + 文本，不发任何请求。这一点在设计时要保持：回退不能变成一次网络请求。

### 1.4 抓取调度、超时与并发

| 项 | 现状 |
| --- | --- |
| 调度器 | `internal/fetch/service.go:288` `Scheduler`，启动后 10 秒首轮，之后每分钟 `tick` 一次 |
| 到期判定 | `Service.DueFeeds`（`service.go:275`）按 `last_fetched_at + interval` 与 `next_retry_at` 过滤 |
| 并发 | `Scheduler.workers`，来自 `HARK_FETCH_CONCURRENCY`，默认 8，取值 1..64 |
| 超时 | `Fetcher.client.Timeout`，来自 `HARK_FETCH_TIMEOUT_SECONDS`，默认 15 秒 |
| 手动触发 | `POST /feeds/refresh`（单源）、`POST /api/v1/refresh`（本账号全部），都走 `Scheduler.RefreshNow` |
| 失败退避 | `Service.recordFailure`（`service.go:259`），指数退避写入 `feeds.fail_count` / `next_retry_at` |

调度器只认识 `models.Feed`，一次 poll 只发一个 HTTP 请求（feed URL）。**没有任何「同一主机第二次请求」的机制**，图标抓取若要走站点 HTML，等于给每个源增加一次额外请求。

### 1.5 缓存与存储

| 层 | 现状 |
| --- | --- |
| 数据库 | `feeds.image` 存 URL 字符串，不存图片字节 |
| 内存缓存 | 只有 `internal/readability` 的正文缓存（`readability.go:127` 的 `Cache`，TTL 见 `:150`，容量在 `cmd/hark/main.go:121` 传入 1000），图标没有缓存 |
| 静态文件 | 无。项目不落盘图片，也不提供图片代理端点 |
| 更新时机 | `Poll` 成功时，若 feed 声明了新的 `Image` 就覆盖（`service.go:189`） |

### 1.6 前端展示链路

```
feeds.image (DB)
  → APIFeed.Image  (api_v1.go:38 声明，字段名 image)
  → webapp Feed.image (api.ts:26)
  → FeedMark / SettingsPage 头像
  → <img src> 直接指向站点原始地址
```

条目列表的图标走另一条：`APIFeed` 的 `FeedImage`（`api_v1.go:65`）在 `assemble` 里从 `feeds[e.FeedID].Image` 取（`api_v1.go:515`），前端 `EntryList.tsx:180` 使用。

**关键事实：浏览器直接向第三方站点请求图片。** 服务端不代理、不缓存、不改写。这意味着：

- 站点换图后前端下一次渲染就跟着变，服务端不知道
- 站点挂掉或防盗链时，浏览器拿到裂图，`<img>` 没有 `onError`，界面上是一个空方块（`alt=""` 已设，但 `alt` 为空串时不显示替代文本）
- 没有跨域问题（图片不受 CORS 限制），但有 Referer 与热链防护问题

### 1.7 实测覆盖率

在 34 个真实订阅上统计（`.testdata/final-verify/hark.db`）：

| 指标 | 数值 |
| --- | --- |
| 有图标 | 18 / 34（53%） |
| 无图标 | 16 / 34（47%） |

无图标的 16 个里，站点本身有图标的占多数。对其中 8 个站点做了 HTML 抽样：

| 站点 | HTML 里的图标声明 | `/favicon.ico` 直连 |
| --- | --- | --- |
| tuna.moe | `shortcut icon → /assets/img/favicon.png` | 404 |
| lug.ustc.edu.cn | 13 条 `apple-touch-icon` | 404 |
| boyouquan.com | `shortcut icon → /assets/favicon.ico` | — |
| blogsclub.org | `icon → /usr/themes/default/favicon.png` | — |
| blogtalk.org | `icon → /favicon.ico` | — |
| blog.icecome.com | `icon → /logo_ice_dark.svg` | 200 但 content-type 是 `text/html` |
| bedtimepoem.com | 4 条 `apple-touch-icon` / `icon` | 302 |
| haijiaoshi.com | 无 | 200 `image/x-icon` |

两个直接结论：

1. **只补 `/favicon.ico` 不够**：8 个里 2 个 404，1 个返回 HTML 冒充 ico，覆盖率提升有限。
2. **解析 HTML 的 `<link rel=icon>` 才有效**：8 个里 7 个能拿到可用地址，包括 SVG 与 apple-touch-icon。
3. 三个站点里 `rel` 属性没有引号（`rel=icon href=https://...`），正则必须容忍无引号写法。

## 2. 方案

### 2.1 设计原则

1. **不引入外部服务**。候选全部来自订阅源自身与它的站点，不发请求给任何第三方图标 API。
2. **复用现有调度**。图标抓取挂在 poll 之后，共用 worker pool、超时与退避，不新起 goroutine 池。
3. **服务端只存 URL，不存图片字节**。理由见 2.7 的取舍；存字节需要新的生命周期管理与磁盘增长模型，与本项目「一个 SQLite 文件即备份单位」的定位冲突。
4. **回退不产生请求**。前端首字母回退保持不变，新增的只是「能不能拿到更好的图」。
5. **一次失败不等于永久失败**。用状态字段区分「没试过」「试过没有」「试过失败」，失败可按退避重试。

### 2.2 候选来源与优先级

抓取顺序按「稳定性 × 成本 × 覆盖率」排，前一个拿到就停。

| 优先级 | 候选 | 适用条件 | 请求成本 | 稳定性 | 覆盖率（实测 8 站点） |
| --- | --- | --- | --- | --- | --- |
| P0 | feed 自带 `Image` | RSS `<image>` / Atom `<logo>`\|`<icon>` / JSON Feed `icon`\|`favicon` | 0（已随 poll 拿到） | 高，发布者主动声明 | 53%（34 源实测） |
| P1 | 站点 HTML 的 `<link rel="icon">` 族 | `site_url` 可访问且返回 HTML | 1 次请求 + 解析 | 高，是站点自己的声明 | 7/8 |
| P2 | 站点 HTML 的 `<link rel="apple-touch-icon">` | 同上，且 P1 没有 | 0（同一次 HTML 请求） | 高，尺寸更适合作方形头像 | 2/8（lug、bedtimepoem） |
| P2.5 | 站点 HTML 的 `<meta property="og:image">` | P1、P2 都没有 | 0（同一次 HTML 请求） | 中，常是宽幅卡片图而非方图 | 样本里 1/8（blogtalk 的 og:image 实际被注释掉，见 2.13） |
| P3 | web app manifest 的 `icons[0]` | 以上都没有，且 HTML 声明了 `<link rel="manifest">` | +1 次请求（JSON） | 中，manifest 常被遗漏或 404 | 0/8（样本里没有站点声明） |
| P4 | `https://<host>/favicon.ico` | 以上都没有 | 1 次请求 | 低，404 与「HTML 冒充 ico」都常见 | 1/8 |

**为什么不把 P4 放前面**：`/favicon.ico` 是历史约定，很多站点保留一个 16×16 的模糊图，甚至重定向到首页 HTML。实测 `blog.icecome.com/favicon.ico` 返回 `200 text/html`，直接存进库会得到一个永远加载失败的 `<img>`。

**优先级依据的实测数据**：只做 P4，34 源里能补上的约 1/8（4 个左右）；做 P1+P2，8 个抽样站点里能补 7 个，预期整体覆盖率从 53% 提到 80% 以上。

**同一优先级内的多候选怎么选**（HTML 里常有 13 条 apple-touch-icon）：

| 规则 | 说明 |
| --- | --- |
| 优先 `sizes` 含 `180x180` 或最大的 | 方形头像的最优尺寸 |
| 其次 `type` 为 `image/png` | 比 ico 更适合缩放 |
| 再次按 `sizes` 降序 | 避免选到 16×16 |
| 都没有 `sizes` 时取文档顺序第一条 | 与浏览器行为一致 |

### 2.3 触发时机

| 场景 | 触发方式 | 是否复用调度 | 说明 |
| --- | --- | --- | --- |
| 新增订阅 | `Subscribe` 成功后 | 否（同步，一次） | 此时已抓过 feed，`Image` 有值就直接用；为空才发起 P1 探测。**上限一次请求**，不阻塞订阅返回——放进 `Subscribe` 返回之后的异步任务 |
| 定时抓取 | `Poll` 成功后 | 是 | 只在 `Image == ""` 且 `icon_status` 允许时尝试，复用当前 worker |
| 手动刷新单源 | `POST /feeds/refresh` | 是 | 同上，借 `Poll` 顺带 |
| 手动刷新全部 | `POST /api/v1/refresh` | 是 | 同上 |
| 首次展示 | 前端读到 `image == ""` | 否 | **不触发抓取**。前端只做首字母回退，避免「打开一次页面就打一次站点」 |
| 后台补齐 | 启动后一次性扫描 | 是 | 见下 |

**后台补齐**：`Scheduler.Start` 的首轮 tick 之前插入一次「图标补齐」扫描，条件是 `image = '' AND icon_status IN ('', 'missing')`，按 `last_fetched_at` 升序取前 N 条（N = `workers * 2`），投进同一个 worker pool。这样一份从旧版本升级上来的数据库会在几分钟内自动补齐，不需要用户手动操作。

注意默认值是空字符串而不是 `NULL`：GORM 的 `default:''` 让新列在既有行上是空串，查询里必须按 `''` 写。

**为什么首次展示不触发**：图标是装饰，不是数据。让一次页面渲染触发对任意站点的请求，等于把服务端变成一个可被前端驱动的请求发起器；而且同一源会被多个用户、多个标签页反复触发。后台补齐 + 定时抓取已经覆盖了「迟早会有」的需求。

### 2.4 抓取与解析

新增 `internal/icon` 包，只做一件事：给定一个站点 URL，返回图标 URL 或「没有」。

```go
package icon

// Resolver finds a site's icon by reading its HTML.
type Resolver struct {
    client *http.Client
}

// Result 是一次解析的结果。
type Result struct {
    URL    string // 绝对地址；空表示没找到
    Source string // "link-icon" / "apple-touch-icon" / "manifest" / "favicon-ico"
}

func (r *Resolver) Resolve(ctx context.Context, siteURL string) (Result, error)
```

**请求方式**

| 项 | 取值 | 理由 |
| --- | --- | --- |
| 方法 | `GET` | 站点普遍不接受 HEAD 返回完整头 |
| UA | 与 `internal/readability` 一致（`readability.go:28` 的浏览器 UA） | 部分站点对未知 UA 返回精简页面 |
| 超时 | 复用 `HARK_FETCH_TIMEOUT_SECONDS`，默认 15 秒 | 与 feed 抓取同一预算，运维只需理解一个旋钮 |
| 大小上限 | 2 MB（`maxHTML` 同款 `io.LimitReader`） | 只需读 `<head>`，超限即截断 |
| 重定向 | 跟随，上限 10 跳 | 与 `Fetcher.CheckRedirect` 一致 |
| 压缩 | 默认接受 gzip | `http.Transport` 默认行为 |

**内容类型校验**（HTML 阶段）

只接受 `text/html` 与 `application/xhtml+xml`。其他类型直接返回「没有」，不解析。理由：`site_url` 有时指向 XML 或 JSON（例如 `blogtalk.org/feed.xml?sort=latest` 被误当成站点地址），把 XML 当 HTML 解析只会浪费时间。

**解析**

用 `golang.org/x/net/html`（已在 `go.sum` 的间接依赖里，经 `go-shiori` 引入；提升为直接依赖需要显式写进 `go.mod`）。理由：正则处理 HTML 属性是已知的脆弱做法，而 `x/net/html` 是标准库同源实现，无 CGO，体积可控。

解析只需遍历到 `</head>` 为止，不读 body。

```go
// 伪代码：只处理 <link>，其余节点跳过
for {
    tok, err := tokenizer.Next()
    if err != nil || tok == html.ErrorToken { break }
    if tok != html.StartTagToken && tok != html.SelfClosingTagToken { continue }
    name, hasAttr := tokenizer.TagName()
    if string(name) != "link" || !hasAttr { continue }
    var rel, href, sizes, typ string
    for {
        k, v, more := tokenizer.TagName()
        // 读 rel / href / sizes / type
    }
    // 归一化 rel 为小写集合，判断是否含 icon / apple-touch-icon / manifest
}
```

**相对 URL 处理**：所有 `href` 用 `siteURL` 作为 base 做 `url.Parse` + `ResolveReference`。`base` 取最终重定向后的 URL（`res.Request.URL`），不是用户填的原始地址——站点常把 `http` 重定向到 `https`。

**协议白名单**：只接受 `http` 与 `https`。`data:` URI 直接丢弃（体积不可控、无法跨源缓存），`//host/path` 这种协议相对地址按当前协议补全。

**manifest 阶段**：只有在 P1、P2 都没命中时才读。取 `icons` 数组，按 2.2 的尺寸规则选一个，`src` 同样是相对 URL。

**失败与重试边界**

| 情况 | 结果 |
| --- | --- |
| 站点 4xx / 5xx | `icon_status = 'failed'`，进入退避 |
| 超时 / DNS 失败 | `icon_status = 'failed'`，进入退避 |
| 返回非 HTML | `icon_status = 'missing'`，**不重试** |
| HTML 里没有任何图标声明，且 `/favicon.ico` 也拿不到 | `icon_status = 'missing'`，**不重试** |
| HTML 里有声明但图片地址 4xx | `icon_status = 'failed'`，进入退避 |
| 图片地址返回非 `image/*` | 当作没找到，试下一个候选；全都不行则 `missing` |

**区分 `failed` 与 `missing` 是这套设计的核心**：`missing` 是「这个站点就是没有」，再试一百次也没有；`failed` 是「这次没拿到」，可能是网络抖动。前者不重试，后者按指数退避重试，上限 5 次后转 `missing`。

**重试边界**：最多 5 次，退避序列复用 `internal/fetch/service.go:26` 的 `backoffDelay`（分钟级指数退避）。5 次后状态转 `missing`，除非用户手动触发刷新。

### 2.5 存储与缓存

**只存 URL，不存字节。** 需要新增三个字段。

```go
// models.Feed 追加
// IconStatus 记录图标探测的结论，与 Image 是否为空区分开：
//   ""      从未探测（旧数据、或刚订阅）
//   "ok"    Image 有值
//   "missing" 探测过，站点没有图标
//   "failed"  探测过，这次失败，可重试
IconStatus string `gorm:"size:16;not null;default:''"`
// IconCheckedAt 是最后一次探测的时间，用于「多久之后再试」的判断。
IconCheckedAt *time.Time
// IconFailCount 驱动图标探测的退避，与 feeds.fail_count（抓取退避）分开计数：
// 抓取成功但图标失败是常见情况，共用一个计数会让抓取退避被图标失败带偏。
IconFailCount int `gorm:"not null;default:0"`
```

| 项 | 决策 | 理由 |
| --- | --- | --- |
| 存放位置 | 数据库 URL 字段 | 与现有 `feeds.image` 一致，不引入文件存储 |
| 是否下载图片 | 否 | 见 2.5 末尾的取舍对比 |
| 关联方式 | 挂在 `feeds` 行上 | 图标属于源，不属于条目；条目的 `FeedImage` 已经在 API 层从 feed 取 |
| 更新策略 | 探测成功后覆盖 `Image`；`Image` 非空时不再探测 | 发布者声明优先，站点的 `<link rel=icon>` 只在 feed 没声明时兜底 |
| 失效策略 | 无 TTL | URL 会变，但浏览器每次渲染都重新请求，服务端不需要知道内容变化。若站点换图但 URL 不变，前端刷新页面即可 |
| 默认图标 | 前端首字母回退，不落库 | 已有实现，不改 |
| 缓存周期 | 探测结果本身缓存 30 天（`IconCheckedAt` + 30d 之后才重新探测 `missing`） | 避免每次后台补齐都扫一遍没有图标的源 |

**为什么不缓存图片字节**（这是本方案最重要的一条取舍）：

| 维度 | 只存 URL（本方案） | 存字节并自建代理 |
| --- | --- | --- |
| 磁盘增长 | 0 | 每源 5–50 KB，1000 源约 5–50 MB，且需处理孤儿文件 |
| 备份单位 | 仍是单个 `.db` 文件 | 数据库与图片目录要一起备份，破坏现有「一个文件即备份单位」 |
| 隐私 | 浏览器直连站点，服务端不代理，不暴露实例出口 IP | 服务端成为所有图标的抓取方，实例 IP 对每个订阅站点可见 |
| 热链/防盗链 | 由浏览器带 Referer，多数站点放行 | 服务端需伪造 Referer，且仍然会被拒 |
| 站点挂掉 | 图裂，前端 `onError` 回退首字母 | 有本地副本，仍可用 |
| 实现量 | 一个解析器 + 三个字段 | 还要：代理端点、磁盘配额、GC、并发下载限流、MIME 嗅探 |

选「只存 URL」，因为它保持了部署单元的简单性，且与现有 `feeds.image` 的行为完全一致——现有实现本来就是浏览器直连。若将来要离线可用，再单独立项做字节缓存，那时需要同时决定磁盘配额与 GC 策略。

### 2.6 接口与前端集成

**模型改动**（`internal/models/models.go`）：`Feed` 加三个字段（`IconStatus`、`IconCheckedAt`、`IconFailCount`），见 2.5。`AllModels()` 不需要改（`Feed` 已在列表里），`AutoMigrate` 会自动加列。

**接口改动**：**不需要新增端点**。

| 现状 | 是否改动 |
| --- | --- |
| `APIFeed.Image`（`api_v1.go:38`） | 不改。字段语义不变，只是填充率提高 |
| `APIEntry.FeedImage`（`api_v1.go:65`） | 不改 |
| `POST /api/v1/refresh` | 不改。图标补齐挂在 poll 上，刷新全部时顺带 |
| `POST /feeds/refresh` | 不改 |
| 新增 `GET /api/v1/feeds/:id/icon` 之类 | **不加**。服务端不代理图片，没有可返回的内容 |

**可选：暴露探测状态给设置页**。如果希望用户能看到「这个源试过但没有图标」，在 `APIFeed` 加一个只读字段：

```go
// IconStatus 让设置页区分「没有图标」与「还没试过」。
IconStatus string `json:"iconStatus,omitempty"`
```

前端在设置页的订阅行里显示「未找到图标」而不是空白。这是可选改动，不影响主流程。

**前端改动**：只加一处防御。当前 `<img>` 没有 `onError`，站点挂掉时是裂图而不是回退。改成：

```tsx
// Rail.tsx FeedMark
const [broken, setBroken] = useState(false)
if (feed.image && !broken) {
  return <img className="feed-mark" src={feed.image} alt="" loading="lazy"
              onError={() => setBroken(true)} />
}
return <span className="feed-mark feed-mark-text" aria-hidden>{initialOf(feed.title)}</span>
```

`EntryList.tsx` 与 `SettingsPage.tsx` 同理。三处逻辑相同，可以抽一个 `FeedAvatar` 组件（`webapp/src/components/FeedAvatar.tsx`），避免三份 `onError` 状态。

**为什么需要这个改动**：服务端不代理图片，意味着「URL 有效」与「图片能加载」是两件事。站点下线、防盗链、DNS 变化都会让已有 URL 失效，而 `feeds.image` 非空时服务端不会再探测。`onError` 是唯一能在前端兜住这种情况的手段。

**`assemble` 不需要改**：`APIEntry.FeedImage` 已经是一次 `WHERE id IN (...)` 的批量查询（`api_v1.go:472` 起），新增的图标字段不影响它——它读的仍是 `feeds.image`，只是这一列现在填充得更满。

**配置项**：新增两个环境变量，落在 `internal/config/config.go` 的默认值、`Load`、`Validate` 三处。

| 变量 | 默认 | 取值 | 作用 |
| --- | --- | --- | --- |
| `HARK_ICON_FETCH_ENABLED` | `true` | 布尔 | 关掉后完全不做图标探测，用于出站请求敏感的环境 |
| `HARK_ICON_RETRY_DAYS` | `30` | 整数，≥1 | `missing` 状态多少天后重新探测 |

超时与并发不新增变量：复用 `HARK_FETCH_TIMEOUT_SECONDS` 与 `HARK_FETCH_CONCURRENCY`。理由：图标探测与 feed 抓取争的是同一个出站预算，拆成两套旋钮只会让运维困惑。

### 2.7 数据流

```
┌─ Subscribe（新增订阅）
│    POST /subscriptions
│      → fetch.Service.Subscribe
│          → Fetcher.Fetch（1 次请求，拿到 feed）
│          → feeds.image 有值？ 是 → icon_status = ok，结束
│                             否 → 投递图标任务
│
├─ Poll（定时 / 手动刷新）
│    Scheduler.tick / RefreshNow
│      → Service.Poll
│          → Fetcher.Fetch（条件请求）
│          → feeds.image 有值？ 是 → 结束（发布者声明优先）
│                             否 → icon_status 允许？ → 投递图标任务
│
└─ 后台补齐（启动后一次）
     Scheduler.Start
       → 扫描 image='' AND icon_status IN ('', 'missing')
       → 按 last_fetched_at 升序取 workers*2 条
       → 投递图标任务

图标任务（同一 worker pool，一次一条）
  → icon.Resolver.Resolve(ctx, feeds.site_url)
      → GET site_url（HTML，2 MB 上限，15 s 超时）
      → 非 text/html → missing
      → 解析 <link rel=icon>     命中 → 绝对化 → 校验图片头 → 写 feeds.image
      → 解析 <link rel=apple-touch-icon>  同上
      → 解析 <link rel=manifest> → GET manifest → icons[0]  同上
      → GET <host>/favicon.ico → 校验 Content-Type 是 image/* → 写
      → 全都没命中 → missing
      → 网络/5xx → failed，fail_count++，按退避排下一次

写库
  feeds.image = 绝对 URL
  feeds.icon_status = ok | missing | failed
  feeds.icon_checked_at = now
  feeds.icon_fail_count = 0（成功）或 +1（失败）

读库
  GET /api/v1/feeds → APIFeed.Image
  GET /api/v1/entries → APIEntry.FeedImage

前端
  <img src={image} onError={() => 回退首字母} />
```

### 2.8 失败处理与可观测性

| 情况 | 处理 | 日志 |
| --- | --- | --- |
| 站点没有图标 | `icon_status = missing`，30 天后才重试 | `log.Printf("icon: %s: none declared", host)`，只在第一次记录 |
| 超时 / 网络错误 | `icon_status = failed`，退避重试，5 次后转 missing | `log.Printf("icon: %s: %v", host, err)` |
| 图片地址返回非 `image/*` | 试下一个候选；全不行则 missing | 同上，带 content-type |
| 同一源重复触发 | `iconDue` 按 `icon_status` 与 `icon_checked_at` 判断，同一结论在窗口内不会重复发起 | 不记录 |
| 站点重定向到别的主机 | 以最终 URL 为 base 解析相对路径 | 不记录 |
| 服务被关闭（`HARK_ICON_FETCH_ENABLED=false`） | 完全不探测，`icon_status` 保持空 | 启动时 `log.Printf("icon: probing disabled")` |

**可观测性**：`./hark stats` 增加图标统计，与现有「表格计数 + 警告」的风格一致。下面是一次真实导入后的输出：

```
  feeds          34
  icon ok        11
  icon missing    2
  icon failed     3
  icon unprobed  18
```

`icon unprobed` 只在还有从未探测的行时出现：刚升级完、后台补齐尚未跑完时会有，跑完后消失。

实现位置：`cmd/hark/subcommands.go` 的 `stats`，在表计数循环之后按 `icon_status` 分组统计。与现有的 `withMarkup` 警告并列，不改变既有输出。

**为什么不做 Prometheus 指标**：项目没有指标端点，也不引入依赖。`stats` 子命令是现有的运维观察入口，加三行与既有风格一致。

### 2.9 改动清单

| 层 | 文件 | 改动 | 类型 |
| --- | --- | --- | --- |
| 模型 | `internal/models/models.go` | `Feed` 加 `IconStatus`、`IconCheckedAt`、`IconFailCount` | 必做 |
| 新包 | `internal/icon/resolver.go` | `Resolver`：HTML → 图标 URL | 必做 |
| 新包 | `internal/icon/resolver_test.go` | 表驱动测试，见第 3 节 | 必做 |
| 抓取 | `internal/fetch/service.go` | `Poll` 成功后按条件投递图标任务；`Service` 加 `icons *icon.Resolver` 字段；`isEndpointNotSite` 拦住聚合器端点 | 必做 |
| 抓取 | `internal/fetch/service.go` | `Scheduler` 加 `backfillIcons()`，在 `Start` 的首轮前调用 | 必做 |
| 抓取 | `internal/fetch/service.go` | `Subscribe` 返回后异步触发一次（不阻塞响应） | 必做 |
| 配置 | `internal/config/config.go` | `IconFetchEnabled`、`IconRetryDays` 两个字段 + 默认值 + `Load` + `Validate` | 必做 |
| 装配 | `cmd/hark/main.go` | 构造 `icon.NewResolver(cfg.FetchTimeout)` 并注入 `fetch.Service` | 必做 |
| 接口 | `internal/handlers/api_v1.go` | `APIFeed` 加 `IconStatus`（可选字段） | 可选 |
| 前端 | `webapp/src/components/FeedAvatar.tsx` | 新增：`<img>` + `onError` 回退 | 必做 |
| 前端 | `webapp/src/components/Rail.tsx`、`EntryList.tsx`、`SettingsPage.tsx` | 改用 `FeedAvatar` | 必做 |
| 前端 | `webapp/src/styles/app.css` | 无改动，复用 `.feed-mark` | — |
| 运维 | `cmd/hark/subcommands.go` | `stats` 加三行图标统计 | 必做 |
| 依赖 | `go.mod` | `golang.org/x/net` 从 indirect 提升为直接依赖 | 必做 |
| 文档 | `docs/operations/configuration.md` | 两个新环境变量 | 必做 |
| 文档 | `docs/architecture/data-model.md` | `feeds` 三个新列 | 必做 |
| 文档 | `docs/architecture/modules.md` | 新增 `internal/icon` 包与依赖方向 | 必做 |
| 文档 | `docs/reference/cli.md` | `stats` 新增输出 | 必做 |

**依赖方向**（`internal/icon` 的位置）：

```
fetch → icon        icon 只做网络与解析，不认识 models 与 store
fetch → feed
```

`icon` 不依赖 `models`、`store`、`handlers`，保持与 `readability` 同层。

### 2.10 测试计划

**单元测试**（`internal/icon/resolver_test.go`）

用 `httptest.Server` 构造站点，不访问外网。

实施时共 22 个用例，覆盖设计里列的每一条，另加「声明在 `<body>` 之后要被忽略」与「声明存在但 404 时继续尝试下一个候选」两种真实形状。

| 用例 | 输入 | 期望 |
| --- | --- | --- |
| 标准 `<link rel="icon" href="/favicon.png">` | HTML | 返回绝对 URL |
| 无引号属性 `rel=icon href=/a.png` | HTML | 返回绝对 URL |
| 13 条 apple-touch-icon | HTML | 选 `180x180` 或最大尺寸 |
| 相对路径 `../img/i.png` | HTML | 相对 base 正确解析 |
| 协议相对 `//cdn/x.png` | HTML | 补全为 `https://cdn/x.png` |
| `<link rel="manifest" href="/m.json">` | HTML + JSON | 从 manifest 取 `icons[0]` |
| 只有 `<link rel="stylesheet">` | HTML | 回退到 `/favicon.ico` |
| HTML 里没有任何声明，`/favicon.ico` 404 | — | 返回空 + `missing` |
| `/favicon.ico` 返回 `text/html` | — | 当作没有 |
| 站点 500 | — | 返回错误（`failed`） |
| 站点超时 | — | 返回错误（`failed`） |
| `data:image/png;base64,...` | HTML | 丢弃 |
| 站点重定向到 https | 302 | 以最终 URL 解析相对路径 |

**集成测试**（`scripts/verify.mjs` 追加 5 项）

现有的 `startFeedServer` 已经能返回自定义 RSS。加两条路由：`/site` 返回带 `<link rel="icon">` 的 HTML 与 `/icon.png`，`/noicon` 返回没有任何声明的 HTML；再让测试 feed 的 `<link>` 指向 `/site`，另加一个 `feed2.xml` 指向 `/noicon`。然后：

```js
check("the probe records that it succeeded", ...)             // iconStatus === "ok"
check("a feed with no declared image gets one from its site", ...)
check("the compatible feed shape carries the same icon URL", ...)
check("a site with no icon is recorded as missing", ...)      // iconStatus === "missing"
check("a missing icon leaves the image empty", ...)
```

探测是异步的（订阅不能等第二次网络往返），所以断言用 `waitFor` 轮询，而不是假设它已经完成。

**真实源抽样验证**

对 34 个真实订阅执行一次后台补齐，统计：

| 判据 | 通过标准 |
| --- | --- |
| 覆盖率提升 | 从 53% 提升到 ≥ 75%（实测 85%） |
| 无新增错误 | `go vet`、`go test`、`verify.mjs` 全绿 |
| 无裂图 | 抽样 10 个新补的 URL，`curl -I` 的 `Content-Type` 都是 `image/*` |
| 探测耗时 | 34 源的补齐在 5 分钟内完成（实测 16 个待补源 12 秒完成） |
| 退避正确 | 对 3 个不可达站点，`icon_fail_count` 递增且 `icon_status = failed` |

真实数据上的实测结果（34 个订阅，其中 16 个缺图标）：

| 指标 | 数值 |
| --- | --- |
| 补全 | 11 |
| 站点确实没有 | 2 |
| 失败（域名不存在、本地假源已停、豆瓣 404） | 3 |
| 覆盖率 | 53% → 85% |
| 耗时 | 12 秒（worker 8，单源最多 2 次请求） |
| 抓到的来源分布 | `link-icon` 8、`favicon-ico` 3 |

失败的 3 个都是测试环境里的死地址（`jf.example.com` 不存在、`127.0.0.1:4492` 已停），不是解析器的问题；它们在库里是 `failed`，会按退避重试，符合设计。

**回归测试**

| 检查 | 命令 |
| --- | --- |
| 编译 | `go build ./...` |
| 静态检查 | `go vet ./...` |
| 单元测试 | `go test ./...` |
| 端到端 | `node scripts/verify.mjs` |
| 前端类型 | `cd webapp && npx tsc -b` |
| 前端构建 | `cd webapp && npm run build` |

### 2.11 风险与取舍

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 每源多一次 HTTP 请求 | 34 源多 34 次请求；1000 源多约 1000 次 | 只在 `image` 为空时触发；`missing` 30 天内不重试；后台补齐限流为 `workers*2` |
| 站点反爬 | 部分站点对非浏览器 UA 返回精简页 | 复用 `readability` 的浏览器 UA（已实测有效） |
| 图片地址后续失效 | 前端裂图 | `onError` 回退首字母；服务端不重探（`image` 非空） |
| 新增依赖 `x/net/html` | 二进制体积增加约 200 KB | 已在间接依赖里，非新增供应链风险 |
| 探测阻塞抓取 | 图标任务与 feed 抓取抢 worker | 图标任务排在 `Poll` 之后、同一 pool，不会插队到 feed 之前；`missing` 不重试降低长期占用 |
| 存 URL 而非字节，站点挂掉后无图 | 离线不可用 | 明确取舍，见 2.5 对比表；将来单独立项 |
| `site_url` 可能是 RSSHub 地址 | 探测的是 RSSHub 而不是原始站点 | `feeds.site_url` 对 RSSHub 源是实例地址，探测会失败 → `missing`，不影响功能。可以在探测前判断 host 是否等于 `HARK_RSSHUB`，是则跳过 |

**最后一个风险的处理，以及实测中发现的第二个形状**：34 个源里有 3 个的 `site_url` 是 RSSHub 实例地址。对这些源探测只会拿到实例自己的图标，写进库里就是错的，所以加了前置判断：

```go
// RSSHub 的 site_url 是实例地址，不是原始站点。探测它会拿到实例图标，写进库里就是错的。
if h.rsshub != "" && strings.HasPrefix(siteURL, h.rsshub) {
    return Result{}, nil  // 标记 missing，不探测
}
```

实施后拿 34 个真实订阅跑了一遍，发现同一个错误还有第二种形状：订阅指向第三方聚合器的某个路由（例如 `https://rsshub.rssforever.com/coolapk/tuwen`），feed 没有声明 `<link>`，于是 `site_url` 落到了聚合器域名上。它不是**配置的**实例，所以上面那条判断放行，结果库里写进了聚合器的 favicon。判断方法是比对 feed 地址与 site 地址：

| feed 地址 | site 地址 | 结论 |
| --- | --- | --- |
| `https://blog.example.com/feed.xml` | `https://blog.example.com` | 正常，站点就是发布者 |
| `https://blog.example.com/` | `https://blog.example.com` | 正常 |
| `https://rsshub.example.com/coolapk/tuwen` | `https://rsshub.example.com` | 异常，site 是 feed 端点的源站 |

规则：**同主机 + feed 路径不像 feed 文档**（既不是 `/`、`/feed`、`/rss.xml` 这类，也不以 `.xml`/`.rss`/`.atom`/`.json` 结尾）时判为端点，不探测。在真实数据上，这条规则跳过了 12 个聚合器源，且没有误伤任何一个正确补全的源。

**规则之外补上的两个形状**（2026-12）：

| 形状 | 实例 | 现在的处理 |
| --- | --- | --- |
| site 地址就是 feed 文档本身 | BlogsClub 的 `<link>https://www.blogsclub.org/feed.xml</link>` | `samePath` 比对 feed 与 site 的路径，相等即判为端点、不探测。上面那条「路径像 feed 文档就放行」的规则恰好放过了它 |
| site 是转述服务的落地页 | anyfeeder 指向 `weixin.sogou.com` 搜索页、`wechat2rss.xlab.app` | `isRelayHost` 按固定 host 表判定，命中即 `missing`。之前这里会拿到搜狗验证码页的图标并记成 `ok` |

转述服务的判定用固定表而不是推断，理由如实记下：转述路由和真实站点页面在 URL 形状上没有区别，能识别的只有品牌。表在 `internal/fetch/service.go` 的 `relayHosts`，新增一家就加一行。

**仍未覆盖的一类**：feed 在 `https://rss.diffbot.com/rss?url=…`，site 在同主机。`/rss` 是合法的 feed 文档名，按路径规则会放行，把它判成端点会误伤真正的 `/rss` 源。当前接受这个误差。

### 2.12 防盗链图床（2026-12）

微博、豆瓣、B 站的图床按 Referer 白名单拒绝请求，而「浏览器直连图片」这条设计的前提在这里不成立：reader 自己的 origin 永远不在白名单里。

实测三种行为（Chrome UA）：

| 图床 | 无 Referer | 本站 Referer | 发布者 Referer |
| --- | --- | --- | --- |
| `sinaimg.cn`（微博头像） | 403 | 403 | 200 |
| `hdslb.com`（B 站头像） | 200 | 403 | 200 |
| `doubanio.com`（豆瓣头像） | 418（仍带图片字节） | 200 | 200 |

处理分两层：

1. **探测时**：`internal/icon/referer.go` 的 `RefererFor` 给这三家补上发布者 Referer，`isImage` 的 HEAD/GET 探测因此能正确判定。不补的话这些 URL 会被判「不是图片」而丢弃。
2. **展示时**：新增 `GET /api/v1/icon?u=<encoded>`，由服务端取图后转发。`proxyImageURL` 在 `APIFeed.Image`、`APIEntry.FeedImage` 与兼容接口的 `FeedDTO.Image` 三处把白名单地址改写成这个代理地址，其他地址原样返回。

**为什么必须是白名单**：`NeedsProxy` 只对表内 host 返回真，端点对表外地址一律 400。不加这层，一个已登录账号就能把它当通用图片代理去访问任意地址，绕过 `netguard` 的意图。响应带 `Cache-Control: public, max-age=86400`，与其余接口的 `no-store` 相反：图标变化极少，每次渲染重新取图比裂图更糟。

**代价**：这三家的图标现在由服务端取，实例出口 IP 对图床可见。范围仅限白名单，不是全量图标。

### 2.13 聚合源的条目图标（2026-12）

聚合源（博友圈、BlogTalk、BlogFinder）一个源里有几十到上百个不同站点：实测 BlogFinder 186 条来自 106 个 host，博友圈-最新 107 条来自 89 个。把聚合站自己的 logo 重复画在每一行上，等于没告诉读者任何东西。

**做法是服务端按 host 抓取并缓存。**

| 层 | 内容 |
| --- | --- |
| 数据 | `entries.source_host` 记录条目真实来源的 host，仅当与订阅 site 不同时写入；`source_icons` 表按 host 缓存图标 |
| 写入时机 | `storeEntriesTx` 入库时算出 host；`Poll` 成功后把该源下还没有图标的 host 投进队列 |
| 抓取 | `Service.drainSourceQueue` 串行探测，一次一个 host，不占用 poll worker |
| 接口 | `APIEntry.sourceImage` 与 `sourceHost`，一次 `WHERE host IN (...)` 批量读取 |
| 前端 | `sourceImage || feedImage`，没有额外回退层 |

**为什么不用前端派生**：先做过一版「host 哈希出色相 + 首字母」的方块。实测观感不好 —— 一列彩色字母方块和旁边的真实图标混在一起，比统一用聚合站 logo 更乱。抓真图标是唯一能让聚合源列表看起来正常的方式。

请求量按 host 计，不按条目计。实测 19 个订阅、902 条文章、373 条来自别处、192 个不同 host，首次全量探测约 3 分钟（串行，每 host 最多 3 次请求），之后是零成本读取。

**实测覆盖率**（真实数据副本）：

| 指标 | 数值 |
| --- | --- |
| 不同 host | 192 |
| 解析成功 | 166（86%） |
| 站点确实没有 | 9 |
| 失败（域名过期、连接超时、404） | 17 |
| 有源站图标的条目 | 328 / 902（36%） |

剩下 36% 里大部分条目来自单源站点，本来就该用订阅图标，不算缺口。

**仍然抓不到的两类**，如实记录：

| 站点 | 情况 |
| --- | --- |
| blogtalk.org（博友圈-最新） | 页面声明 `<link rel="icon" href="/favicon.ico">` 但该路径返回 404 JSON；唯一可用的 `logo-small.png` 写在 HTML 注释里，解析器按设计不读注释 |
| plink.anyfeeder.com | 落地页无任何图标声明，`/favicon.ico` 返回 404 |

两者都记 `missing`，界面上退订阅图标，再退首字母。

**没有「本站默认图标」这一档**，本轮按约定不做；`webapp/` 下也没有 `public/favicon.ico`，`/favicon.ico` 请求走 `NoRoute` 的静态资源分支返回 404。

## 3. 验收标准

| # | 判据 | 验证方式 |
| --- | --- | --- |
| 1 | 34 源覆盖率从 53% 提升到 ≥ 75%（实测 85%） | `stats` 子命令统计 `icon ok` 数量 |
| 2 | 后台补齐跑完后，每个源都有明确状态 | `SELECT icon_status, COUNT(*) FROM feeds GROUP BY icon_status` 只有 `ok` / `missing` / `failed` 三类，没有空串（刚启动、补齐未完成时允许有） |
| 3 | 失败可重试、缺失不重试 | 构造 500 站点与无图标站点，观察 `icon_fail_count` 与 `icon_checked_at` |
| 4 | 探测不阻塞订阅返回 | `POST /subscriptions` 的响应时间与改动前无显著差异（±20%） |
| 5 | RSSHub 源不被探测 | 该源 `icon_status = missing`，且日志里没有对实例的请求 |
| 6 | 前端裂图回退 | 把 `feeds.image` 改成不可达地址，刷新页面看到首字母而非裂图 |
| 7 | 现有检查全绿 | `go build`、`go vet`、`go test`、`verify.mjs`、`tsc -b`、`npm run build` |

2026-12 这一轮补充的判据：

| # | 判据 | 验证方式 |
| --- | --- | --- |
| 8 | `<atom:link rel="self">` 不再覆盖站点地址 | `go test ./internal/feed/` 的 `TestParseRSSKeepsTheSiteLink*` |
| 9 | 播客封面从 `itunes:image` 取到 | `TestParseRSSReadsPodcastCover`、`verify.mjs` 的「the podcast cover is read from itunes:image」 |
| 10 | 只有 `og:image` 的站点能补上图标 | `TestResolveFallsBackToOpenGraph`、`verify.mjs` 的「a site with only a social card supplies the icon」 |
| 11 | site 等于 feed 文档时改用 feed 自身 origin 探测 | `TestIconTargetFallsBackToTheFeedOrigin`、`verify.mjs` 的「a site link pointing at the feed document still gets the site icon」 |
| 12 | 转述服务页面不被直接探测 | `TestIconSkipsRelayHosts`、`TestIconProbeDoesNotProbeARelayPage` |
| 13 | 代理端点只服务白名单 | `TestIconProxyRefusesUnlistedHosts`、`verify.mjs` 的三条代理断言 |
| 14 | 探测时补上防盗链 Referer | `TestIsImageSendsRefererForProtectedHosts`、`TestFetchImageSendsRefererAndStreams` |
| 15 | 聚合源的条目带源站 host 与图标 | `TestEntriesRecordThePublishingHost`、`TestSourceIconCacheIsSharedAcrossFeeds`、`verify.mjs` 的两条 aggregated 断言 |
| 16 | 单源源不写源站 host | `TestSingleSiteFeedRecordsNoSourceHost`、`verify.mjs` 的「a single-site feed records no source host」 |
