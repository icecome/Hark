# 数据模型与存储

本文列出踪声的全部数据表、关键索引、字段语义与迁移方式。

## 覆盖范围与读者

- 覆盖：12 张表的字段与索引、数据隔离策略、迁移流程、备份单元。
- 读者：要改表结构或排查数据问题的开发者。
- 定义位置：`internal/models/models.go`；打开与迁移：`internal/database/db.go`。

## 1. 数据库配置

| 项目 | 取值 | 位置 |
| --- | --- | --- |
| 数据库文件 | `<HARK_DATA_DIR>/hark.db` | `internal/database/db.go` |
| 隔离级别与并发 | `journal_mode=WAL`、`busy_timeout=5000`、`foreign_keys=1`、`synchronous=NORMAL` | DSN 参数 |
| 连接池 | 最大 1 个连接（SQLite 单写者） | `SetMaxOpenConns(1)` |
| 时间戳 | 一律 UTC，`NowFunc` 强制 | gorm 配置 |
| 迁移 | 启动时 `AutoMigrate(models.AllModels()...)` | `internal/database/db.go` |
| 默认事务 | 关闭（`SkipDefaultTransaction`），由服务自行分组 | gorm 配置 |

连接池压到 1 是刻意的：SQLite 无论多少连接都只有一个写者，放大池只会把锁竞争从排队变成 `database is locked` 错误。

## 2. 表清单

`AllModels()` 的返回顺序即依赖顺序，新增表时按依赖插入，不要追加到末尾之外的位置。

| 表 | 结构体 | 主键 | 作用 |
| --- | --- | --- | --- |
| `users` | `User` | `id` | 账号、角色、停用标记 |
| `auth_tokens` | `AuthToken` | `token_hash` | 一次性令牌（只用于首次初始化） |
| `sessions` | `Session` | `token_hash` | 登录会话，cookie 里只放原始令牌 |
| `feeds` | `Feed` | `id` | 抓取目标，全局共享 |
| `subscriptions` | `Subscription` | `id` | 用户与源的关联及呈现选项 |
| `entries` | `Entry` | `id` | 文章，按源共享 |
| `source_icons` | `SourceIcon` | `host` | 按发布站点缓存的图标 |
| `entry_reads` | `EntryRead` | (`user_id`,`entry_id`) | 已读状态，按用户隔离 |
| `collections` | `Collection` | (`user_id`,`entry_id`) | 收藏（星标） |
| `lists` | `List` | `id` | 用户自建的分组 |
| `list_feeds` | `ListFeed` | (`list_id`,`feed_id`) | 分组内的源 |
| `settings` | `Setting` | (`user_id`,`tab`) | 设置页数据，按 tab 存 JSON |

## 3. 关键字段与索引

### 3.1 users

| 字段 | 类型约束 | 说明 |
| --- | --- | --- |
| `id` | 主键，`size:32` | 雪花 ID 字符串 |
| `email` | 唯一索引，`size:255` | 登录名 |
| `email_verified_at` | 可空，索引 | 预留字段，M8 才使用 |
| `password_hash` | `size:255` | 空表示账号尚未完成初始化 |
| `handle` | 唯一索引，`size:60` | 账号标识，16 位小写字母与数字，创建时铸造，不可修改 |
| `role` | `size:16`，默认 `user`，索引 | `admin` 或 `user` |
| `disabled` | 默认 `false`，索引 | 停用后不能登录 |
| `last_login_at` | 可空，索引 | 最后一次密码登录成功的时间；空表示从未登录过 |

`last_login_at` 存在的理由是账号列表要回答「这个登录有没有在被使用」。从 `sessions.created_at` 推也能得到，但会话行会过期被清掉，那时答案就变成了「从未登录」——和真的没登录过混在一起。写入在登录成功的路径上，与创建会话同一个请求；写入失败只记一行日志，不让正确的密码因为一次时间戳更新失败而报错。

### 3.2 feeds

| 字段 | 类型约束 | 说明 |
| --- | --- | --- |
| `url` | 唯一索引，`size:2048` | 源地址，全局唯一决定共享 |
| `etag` | `column:etag` | 显式列名，避免 GORM 派生为 `e_tag` |
| `last_modified` | `column:last_modified` | 同上 |
| `fail_count` | 默认 0 | 连续失败次数，驱动退避 |
| `next_retry_at` | 可空，索引 | 调度器据此跳过 |
| `last_fetched_at` / `last_success_at` / `error_at` / `error_message` | — | 抓取状态页的数据来源 |
| `image` | `size:2048` | 订阅源图标地址；来自 feed 声明，或由图标探测补齐 |
| `icon_status` | `size:16`，默认空串 | 图标探测结论：`""` 未探测、`ok`、`missing`、`failed` |
| `icon_checked_at` | 可空 | 上次探测时间，决定「没有图标」何时可以再问 |
| `icon_fail_count` | 默认 0 | 图标探测的连续失败次数，与 `fail_count` 分开计数 |

`etag` 与 `last_modified` 必须显式写 `column:`，因为带大量查询用这两个名字，而 SQLite 不支持改列名。

图标状态单独成列而不复用 `image` 是否为空，是因为空串同时表示三种情况：从未探测、探测过但站点没有、探测失败。只有最后一种值得重试，混在一起会让每个没有图标的源在每轮抓取里都被重新问一次。

`icon_fail_count` 不并入 `fail_count`：抓取成功而图标失败是常见组合，共用计数器会让图标失败把源本身的抓取退避也推后。

### 3.3 entries

| 字段 | 类型约束 | 说明 |
| --- | --- | --- |
| `source_host` | `size:255`，索引 | 条目真实来源的 host，仅当与订阅 site 不同时写入 |
| `url` | `size:2048` | 条目原始地址，可能仍是聚合器的跳转地址 |

| 索引名 | 组成 | 用途 |
| --- | --- | --- |
| `idx_entry_feed_guid` | 唯一索引 (`feed_id`,`guid`) | 去重：同一源内同一 GUID 只存一行 |
| `idx_entry_feed_pub` | (`feed_id`,`published_at`) | 按源按时间取文章 |
| `inserted_at` | 索引 | 按入库时间排序 |

`feed_id` 同时属于去重索引与时间线索引：同一个 GUID 出现在两个源里保留两行，避免站点全量源与分类源互相吞并。

`source_host` 只记录「不是这个源自己的站点」，单源站点因此全是空串。这样列表判断是否换图标只需看字段是否为空，不必把两个 URL 的 host 再算一遍——而聚合器的跳转地址里那个真实地址只有入库时解一次。

### 3.4 source_icons

按发布站点缓存的图标，主键是 host。

| 字段 | 类型约束 | 说明 |
| --- | --- | --- |
| `host` | 主键，`size:255` | 归一化后的 host，去 `www.`、小写 |
| `image` | `size:2048` | 图标地址，空表示还没有 |
| `status` | `size:16`，默认空串 | `""` 未探测、`ok`、`missing`、`failed`，语义与 `feeds.icon_status` 相同 |
| `fail_count` | 默认 0 | 连续失败次数，驱动退避 |
| `checked_at` | 可空 | 上次探测时间 |

按 host 而不是按条目或按源建表：同一个站点会出现在多个聚合器里，一个站点在一次探测之后，所有引用它的条目都直接命中。实测 902 条文章只对应 192 个 host。

### 3.5 subscriptions

唯一索引 `idx_sub_user_feed` 由 (`user_id`,`feed_id`) 组成，一个用户对一个源只能有一条订阅。

`view` 的取值沿用兼容前端的数字枚举：0 文章、1 社交、2 图片、3 视频。写入时校验 0 至 3，超出范围返回 400。

### 3.6 sessions 与 auth_tokens

两张表都以 `token_hash` 为主键，只存哈希不存原文。原始令牌只在生成时返回一次：

- `sessions.token_hash`：登录后写入，cookie `hark_session` 里放原文。
- `auth_tokens.purpose`：区分令牌用途；`expires_at` 控制有效期。

`sessions` 另有一列 `id`（雪花，唯一索引）。它是「撤销某一条登录」用的对外标识：主键是从凭据派生的哈希，把它放进 URL、前端状态或日志都不合适。这一列出现之前写入的行 `id` 为空，仍可正常鉴权、仍能被「撤销其他设备」清掉，只是没有单条撤销的入口。

## 4. 数据隔离与共享

| 数据 | 隔离维度 | 依据 |
| --- | --- | --- |
| `feeds`、`entries`、`source_icons` | 全局共享 | 抓取只遍历 `feeds`，用户数不影响抓取压力 |
| `subscriptions` | 按 `user_id` | 订阅与呈现选项属于个人 |
| `entry_reads`、`collections` | 按 `user_id` | 同一篇文章对不同用户可有不同状态 |
| `lists`、`list_feeds` | 按 `user_id` | 用户自建结构 |
| `settings` | 按 `user_id` 与 `tab` | 每个设置页一份 JSON |

10 个用户订阅同一个源时，抓取压力与 1 个用户相同。

共享的代价是共享行会比订阅先消失不了。退订与删除账号都只删自己的行，`feeds` 与 `entries` 留着，因为另一个成员可能还订着同一个源。一个源失去最后一个订阅者之后：

| 层面 | 行为 |
| --- | --- |
| 抓取 | `DueFeeds` 用 `EXISTS (SELECT 1 FROM subscriptions ...)` 过滤，零订阅者的源不再被请求 |
| 磁盘 | 行与历史文章仍在，由 `hark prune-feeds` 回收 |
| 为什么不在请求里删 | SQLite 单写者，级联删几万行会让整个实例的写入排队 |

用 `EXISTS` 而不是 `JOIN`：一个源被三个成员订阅时 `subscriptions` 里是三行，连接会让同一个源在 worker 池里排三次。

## 5. 迁移方式

增量迁移由 `AutoMigrate` 完成，规则如下：

1. 新增字段：在结构体加字段并重启，GORM 自动加列。新列必须有可空类型或有默认值，否则对已有数据的库会失败。
2. 新增表：加入 `AllModels()`，位置按依赖顺序插入。
3. 删除字段或改类型：SQLite 不支持列改名与类型收窄，必须写一次性的迁移脚本，放在子命令里执行。
4. 新增索引：写在 tag 上并重启；大表上建索引会占用写锁，建议在维护窗口执行。

迁移失败时进程不启动，错误信息形如 `migrate: ...`，排查见 [docs/operations/troubleshooting.md](../operations/troubleshooting.md)。

## 6. 备份单元

备份单位是 `HARK_DATA_DIR` 整个目录。SQLite 在 WAL 模式下把新写入放在 `hark.db-wal`，只拷 `hark.db` 会丢最近的数据。完整流程见 [docs/operations/backup-restore.md](../operations/backup-restore.md)。

## 7. 容量与观察

`stats` 子命令输出各表的行数，用于判断是否需要清理或引入索引：

```
docker compose exec hark /hark stats
```

参数说明见 [docs/reference/cli.md](../reference/cli.md)。

| 观察项 | 阈值参考 | 处置 |
| --- | --- | --- |
| `entries` 行数 | 超过百万级 | 考虑按时间清理与归档 |
| `hark.db-wal` 体积 | 持续大于数据库本体 | 检查是否有长事务；`stats` 前后对比 |
| `feeds.next_retry_at` 集中堆积 | 大量源同时进入退避 | 排查出站网络与目标站点可用性 |
