# 命令行参考

`hark` 二进制有三种运行方式：正常服务、容器探活、维护子命令。本文列出每种方式的参数与行为。

## 覆盖范围与读者

- 覆盖：服务模式、`-health` 探针、七个维护子命令、退出码约定。
- 读者：要运维或排查数据问题的维护者。
- 定义位置：`cmd/hark/main.go`、`cmd/hark/subcommands.go`。

## 1. 运行方式判定

启动时按参数判断，顺序固定：

| 第一个参数 | 行为 |
| --- | --- |
| `-health` | 执行自探活，返回退出码后退出 |
| 不以 `-` 开头且匹配已注册子命令 | 执行维护命令，操作数据库后退出 |
| 其他（含无参数） | 启动 HTTP 服务 |

维护子命令与正常服务互斥：子命令跑完即退出，不启动监听。

## 2. 正常服务

```bash
./hark
```

全部行为由环境变量决定，见 [docs/operations/configuration.md](../operations/configuration.md)。

| 行为 | 说明 |
| --- | --- |
| 监听 | `HARK_ADDR`，默认 `:8080` |
| 首次启动 | 创建 `admin@example.com`，生成一次性令牌并打印到日志 |
| 抓取调度 | 启动后立即进入调度循环 |
| 关闭 | 收到 SIGINT 或 SIGTERM 后优雅关闭 |

## 3. -health 探针

```bash
./hark -health
```

| 项目 | 说明 |
| --- | --- |
| 作用 | 向本机监听端口发一个请求，判断服务是否可达 |
| 地址来源 | 读 `HARK_ADDR`；为 `:8080` 这类不可拨号形式时，提取端口并用回环地址替换 |
| 是否触碰数据库 | 否 |
| 退出码 | 0 表示健康，非 0 表示不可达 |

放在二进制内部实现而非容器里的 shell 脚本，是因为运行镜像是 distroless：没有 curl、没有 wget、没有 shell。

`docker-compose.yml` 的 healthcheck 直接调用它：

```yaml
healthcheck:
  test: ["CMD", "/hark", "-health"]
  interval: 30s
  timeout: 5s
  retries: 3
  start_period: 10s
```

因为探针不碰数据库，迁移慢不会变成重启循环。

## 4. backfill-text

```bash
./hark backfill-text [--dry-run]
```

| 参数 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `--dry-run` | 布尔 | false | 只统计将要改写的行数，不写库 |

作用：把 `entries.description` 里仍是 HTML 片段的内容转成纯文本。列表视图把 `description` 当 Markdown 渲染，存 HTML 片段会显示出字面标签。新写入的行在入库时已经清理，这个命令用于清理此前的数据。

| 项目 | 说明 |
| --- | --- |
| 影响范围 | 只改 `description`，不动 `content` 与 `readability_content` |
| 事务 | 逐行更新，不是单个大事务 |
| 前置条件 | 建议先停服务，避免与抓取写入并发 |
| 输出 | `backfill-text: rewrote N of M entries`，试运行输出 `would be rewritten` |

## 4b. backfill-media

```bash
./hark backfill-media [--dry-run]
```

| 参数 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `--dry-run` | 布尔 | false | 只统计将要改写的行数，不写库 |

作用：把正文内嵌的 `<img>` 写进 `entries.media`。微博、B 站一类源的 enclosure 与 media:content 都是空的，配图只存在于 `content:encoded` 里。解析器现在在入库时读这些图，但这个命令用于回填此前写入的行。

| 项目 | 说明 |
| --- | --- |
| 影响范围 | 只改 `media`，不动 `content` |
| 提取规则 | 与解析器共用 `feed.BodyImages` / `feed.MergeMedia`，跳过表情与内联卡片、去重、上限 9 张 |
| 幂等 | 重复执行不会重复写入；第二次试运行应为 0 |
| 前置条件 | 建议先停服务，避免与抓取写入并发 |
| 输出 | `backfill-media: N of M entries gained body pictures`，试运行输出 `would gain` |

## 5. backfill-ids

```bash
./hark backfill-ids [--dry-run]
```

| 参数 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `--dry-run` | 布尔 | false | 只统计，不写库 |

作用：把十六进制 ID 替换为雪花 ID。

背景：客户端对收到的每个 ID 都过一遍 `isBizId` 校验，只接受 13 至 19 位十进制数字且高位时间戳合理的字符串。早期写入的行带十六进制 ID，结果文章列表能渲染，但点开任何一篇都报「not found」。

| 项目 | 说明 |
| --- | --- |
| 影响范围 | 改写 `users`、`feeds`、`entries`、`lists` 的主键，以及指向它们的外键 |
| 事务 | 单个事务，失败则数据库保持原样 |
| 前置条件 | **必须停服务后执行** |
| 输出 | 改写条数与失败原因 |

## 6. icon-reset

```bash
./hark icon-reset [--dry-run] [--all]
```

| 参数 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `--dry-run` | 布尔 | false | 只统计将要重置的行数，不写库 |
| `--all` | 布尔 | false | 连已有图标的源一起重置（会清空 `image`，下一次探测重新填） |

作用：清掉图标探测结论，让下一次抓取重新判定。

需要它的场景有两类：

- 探测能力变了。`missing` 结论会保留 `HARK_ICON_RETRY_DAYS`（默认 30 天），站点新发布的 `og:image` 或播客封面不会被立刻发现。
- `site_url` 存错了。旧版本把 `<atom:link rel="self">` 当成站点地址，改正解析器之后，已存的行不会自己更新。

| 项目 | 说明 |
| --- | --- |
| 影响范围 | `feeds` 的 `icon_status`、`icon_checked_at`、`icon_fail_count`，以及 `etag`、`last_modified` |
| 为什么清 ETag | 304 会跳过元数据写入，不清就永远拿不到修正后的 `site_url` |
| 前置条件 | 建议先停服务；探测本身由调度器在恢复后完成 |
| 输出 | `icon-reset: N feeds will be re-probed on the next poll` |

## 7. backfill-source-host

```bash
./hark backfill-source-host [--dry-run]
```

| 参数 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `--dry-run` | 布尔 | false | 只统计将要改写的行数，不写库 |

作用：为已有条目补写 `source_host`。

这个字段在入库时写入，所以升级前存下的行全是空串，它们的订阅图标一律用源自己的图标。补写之后，聚合源的每条文章才能显示它真正来自哪个站点。条目一旦入库就不会再抓一次，因此不能靠重新抓取补齐。

| 项目 | 说明 |
| --- | --- |
| 影响范围 | 只改 `entries.source_host` |
| 前置条件 | 建议先停服务 |
| 输出 | `backfill-source-host: rewrote N of M entries`，试运行输出 `would be rewritten` |

## 8. prune-feeds

```bash
./hark prune-feeds [--dry-run]
```

| 参数 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `--dry-run` | 布尔 | false | 只报告会删多少，不写库 |

作用：删除没有任何订阅者的订阅源，连同它的全部文章。

订阅源是共享行。退订与删除账号都只动自己的行，因为另一个成员可能还订着同一个源；剩下的那一行连同历史文章没有任何请求能到达，调度器也已经跳过它（`DueFeeds` 按订阅者过滤），这个命令回收的是磁盘。

不放进删除账号的请求里，是因为 SQLite 只有一个写者：在一个请求里级联删除几万行文章会挂住整个实例的写入。与 `backfill-*` 系列同一形状——显式、可中断、可预演。

| 项目 | 说明 |
| --- | --- |
| 影响范围 | 删 `feeds` 与其 `entries`；不动 `source_icons`（按站点缓存，可能被别的源共用） |
| 前置条件 | 停服务。它删的行正是抓取在写的行 |
| 分批 | 每 50 个源一个事务，避免长时间持有写锁 |
| 输出 | `prune-feeds: deleted N feeds and M entries`；试运行输出 `would be deleted`；没有孤儿时输出 `no orphan feeds` |

## 9. backfill-account-keys

```bash
./hark backfill-account-keys [--dry-run]
```

| 参数 | 类型 | 默认 | 说明 |
| --- | --- | --- | --- |
| `--dry-run` | 布尔 | false | 只报告会改多少行，不写库 |

作用：把 `users.handle` 列里旧的「邮箱前缀派生值」替换成账号标识（16 位小写字母与数字）。

该列过去是从邮箱本地部分派生的展示用 handle，现在是账号创建时铸造的标识，不可修改、不参与登录。老库里的行仍是旧值，界面上会显示成邮箱前缀，与「铸造的标识」这个语义不符。

判定方式是形状：符合 `^[0-9a-z]{16}$` 的行视为已迁移，其余（包括空串、旧的大写 base32 形式）重写。这个判据只看形状，不看来源——一个恰好是 16 位小写字母数字的旧 handle 会被当成已迁移，实际影响是它继续留在库里，无害。

| 项目 | 说明 |
| --- | --- |
| 影响范围 | 只改 `users.handle`，不动昵称、邮箱、密码与会话 |
| 前置条件 | 停服务。设置页正显示这一列，半迁移的表会同时出现两种值 |
| 输出 | `backfill-account-keys: rewrote N of M accounts`；试运行输出 `would rewrite` |

## 10. stats

```bash
./hark stats
```

无参数。

输出内容：

| 部分 | 说明 |
| --- | --- |
| 数据库路径 | 实际打开的路径与源数量，例如 `data/hark.db (19 feeds)` |
| 行数统计 | `users`、`feeds`、`entries`、`subscriptions`、`entry_reads`、`collections`、`lists` 七张表 |
| 图标探测统计 | `icon ok`、`icon missing`、`icon failed` 三类计数；存在从未探测的行时额外一行 `icon unprobed` |
| ID 格式告警 | 存在不符合雪花格式的 ID 时提示运行 `backfill-ids` |
| 标记残留告警 | `description` 中含标签或转义标签的行数，提示运行 `backfill-text` |

用途：修复后的冒烟检查，以及判断是否需要清理或建索引。

## 11. 在容器内执行

镜像没有 shell，子命令的调用方式是让容器直接运行二进制：

```bash
docker compose exec hark /hark stats
docker compose exec hark /hark backfill-text --dry-run
```

需要写库的命令先停服务：

```bash
docker compose stop hark
docker compose run --rm hark /hark backfill-ids
docker compose run --rm hark /hark backfill-account-keys
docker compose start hark
```

`--data-dir` 不是二进制参数：数据目录来自 `HARK_DATA_DIR` 环境变量，镜像里已设为 `/data`。

### 在宿主机上跑子命令

数据目录默认是相对于当前工作目录的 `data/`，所以在仓库根执行命令就能命中服务正在用的库：

```bash
./hark icon-reset
# database: data/hark.db (19 feeds)
```

每条维护命令的第一行都会打印它实际打开的路径与源数量。路径和预期不符时，多半是从别的目录执行的；用 `HARK_DATA_DIR` 指过去即可：

```bash
HARK_DATA_DIR=./data ./hark icon-reset
```

服务本身也必须用同一个 `HARK_DATA_DIR`（或从同一个目录启动），否则改的是一个库、跑的是另一个。容器里这个变量由镜像设为 `/data`，与仓库里的 `data/` 无关。

## 12. 退出码

| 退出码 | 含义 |
| --- | --- |
| 0 | 正常退出或探活成功 |
| 非 0 | 配置校验失败、数据库打开失败、子命令执行失败、探活不可达 |

失败信息以 `hark: <错误>` 形式打印到标准错误。配置校验失败的常见原因见 [docs/operations/troubleshooting.md](../operations/troubleshooting.md)。

## 13. 本地调试可执行文件的构建

```bash
go build -o dist/hark.exe ./cmd/hark
```

注意 `dist/` 不入版本控制。构建产物约 28 MB（含调试符号）；容器内的构建加了 `-trimpath -ldflags="-s -w"`，体积更小。
