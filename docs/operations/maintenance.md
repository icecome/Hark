# 日常维护

本文说明踪声运行期的维护动作：抓取健康状况、数据修复、日志观察与容量判断。

## 覆盖范围与读者

- 覆盖：抓取调度与退避的实际行为、维护子命令的使用场景、观察指标、定期检查清单。
- 读者：维护运行中的实例的人。
- 命令参数见 [docs/reference/cli.md](../reference/cli.md)；故障处置见 [docs/operations/troubleshooting.md](troubleshooting.md)。

## 1. 抓取调度

| 项目 | 实际取值 | 位置 |
| --- | --- | --- |
| 调度粒度 | 每 1 分钟扫描一次到期源 | `internal/fetch/service.go` |
| 默认间隔 | `HARK_FETCH_INTERVAL_MINUTES`，默认 120 分钟 | `internal/config/config.go` |
| 并发 | `HARK_FETCH_CONCURRENCY`，默认 8 | 同上 |
| 单次超时 | `HARK_FETCH_TIMEOUT_SECONDS`，默认 15 秒 | 同上 |
| 抓取范围 | 遍历 `feeds` 表，不按用户 | `internal/fetch/service.go` |

抓取只遍历源表，所以用户数与抓取压力无关。10 个用户订阅同一个源，实际只抓一次。

### 1.1 失败退避

连续失败后的等待时间（分钟）：5、15、30、60、120、240、480。到达最后一档后不再增长，一直以 480 分钟为间隔重试。

设计意图：已经宕机一周的站点仍可能恢复，所以是放慢轮询而不是停止。

退避状态存在 `feeds.fail_count` 与 `feeds.next_retry_at`，进程重启不丢失。抓取成功后 `fail_count` 归零。

### 1.2 条件请求与去重

| 机制 | 行为 |
| --- | --- |
| `ETag` + `If-Modified-Since` | 未变更的源返回 304，不解析、不写库 |
| `(feed_id, guid)` 唯一索引 | 重复 GUID 冲突忽略；同一 GUID 出现在不同源里保留两行 |
| 全文提取回写 | 提取一次后写回数据库，二次打开不重复下载 |

## 2. 维护子命令

| 场景 | 命令 | 停机要求 |
| --- | --- | --- |
| 查看行数、判断是否需要修复 | `/hark stats` | 不需要 |
| 列表摘要里出现 HTML 标签 | `/hark backfill-text --dry-run` 再执行 | 建议停机 |
| 打开文章报「not found」 | `/hark backfill-ids --dry-run` 再执行 | **必须停机** |

容器内调用：

```bash
docker compose exec hark /hark stats
docker compose stop hark
docker compose run --rm hark /hark backfill-ids --dry-run
docker compose run --rm hark /hark backfill-ids
docker compose start hark
```

先跑试运行，确认影响行数之后再执行。`backfill-ids` 在单个事务里改写主键与全部外键，中途失败数据库保持原样。

## 3. 观察指标

### 3.1 抓取健康

管理员页面 `/admin/feeds` 每 30 秒自动刷新，显示每个源的最近抓取时间、最近成功时间、失败次数、下次重试时间与错误信息。

| 观察项 | 含义 | 处置 |
| --- | --- | --- |
| 大量源 `fail_count` 同时上升 | 出站网络问题或目标站集体不可达 | 先验证出站连通性，见 [troubleshooting](troubleshooting.md) |
| 单个源长期失败 | 该源已失效或改了地址 | 确认后取消订阅或更新地址 |
| `last_fetched_at` 全部停在某时刻 | 调度 goroutine 停了 | 重启进程并检查日志 |

### 3.2 数据量

```bash
docker compose exec hark /hark stats
```

| 指标 | 关注点 |
| --- | --- |
| `entries` 行数 | 达到百万级时评估清理策略与索引 |
| `entry_reads` 行数 | 与 `entries` 保持同量级属正常 |
| ID 格式告警 | 出现即说明有旧数据，安排执行 `backfill-ids` |
| 标记残留告警 | 出现即安排执行 `backfill-text` |

### 3.3 磁盘

| 文件 | 正常状态 |
| --- | --- |
| `hark.db` | 随文章数稳定增长 |
| `hark.db-wal` | 周期性回落；长期不回落说明有长事务或服务未正常关闭 |

WAL 长期不回落时的处置：停服务后确认 WAL 已合并，必要时拷贝整个目录作为备份后再重启。

## 4. 定期检查清单

| 频率 | 检查项 |
| --- | --- |
| 每周 | `/admin/feeds` 有无长期失败的源；`docker compose ps` 健康状态 |
| 每月 | 执行一次 `stats` 并记录行数；执行一次停机备份 |
| 每次升级前 | 停机备份；确认 `docs/operations/configuration.md` 的变量与当前 compose 文件一致 |
| 每次改代码后 | `go vet ./...`、`go test ./...`、`node scripts/verify.mjs` |

## 5. 日志

| 项目 | 说明 |
| --- | --- |
| 输出 | 标准输出与标准错误，由 Docker 收集 |
| 查看 | `docker compose logs -f hark` |
| 首次启动 | 日志中含一次性初始化令牌 |
| 失败信息 | 以 `hark: <错误>` 形式出现在标准错误 |

`HARK_DEBUG=true` 会打印每条 SQL，只用于排查，用完改回。

## 6. 重启与关闭

| 动作 | 命令 | 说明 |
| --- | --- | --- |
| 重启 | `docker compose restart hark` | 抓取调度重新开始 |
| 停止 | `docker compose stop hark` | 优雅关闭，等待进行中的请求结束 |
| 升级镜像 | `docker compose pull && docker compose up -d` | 使用 GHCR 上的预构建镜像 |
| 重建 | `docker compose up -d --build` | 改了代码或 Dockerfile 时 |

收到 SIGINT 或 SIGTERM 后进程优雅关闭；容器 `stop` 会发送 SIGTERM。
