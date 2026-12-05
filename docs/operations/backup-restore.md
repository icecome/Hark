# 备份与恢复

踪声的全部持久状态在 `HARK_DATA_DIR` 一个目录里。本文给出完整的备份、恢复与迁移主机流程。

## 覆盖范围与读者

- 覆盖：备份单位、在线与离线备份、恢复、换主机迁移、验收判据。
- 读者：维护实例数据的人。
- 数据表结构见 [docs/architecture/data-model.md](../architecture/data-model.md)。

## 1. 备份单位

| 项目 | 说明 |
| --- | --- |
| 目录 | `HARK_DATA_DIR`；默认 `data`（相对工作目录），容器内为 `/data` |
| 主文件 | `hark.db` |
| 附属文件 | `hark.db-wal`、`hark.db-shm` |
| 为什么不只拷主文件 | WAL 模式下未提交到主文件的写入在 `hark.db-wal` 里，只拷 `hark.db` 会丢最近数据 |

目录里可能还有本地运行产生的其它文件，同样属于这一备份单元，整体拷贝即可。

## 2. 在线备份

服务不停机时的做法：先让 SQLite 把 WAL 内容合并回主文件，再拷贝。合并期间仍可能有新写入，因此拷贝出来的文件在极端情况下可能不一致。

可行做法排序：

| 方式 | 停机 | 一致性 | 适用 |
| --- | --- | --- | --- |
| 停服务后拷整个目录 | 有 | 强 | 推荐，个人与小组规模停机可接受 |
| 在线拷整个目录 | 无 | 弱 | 只在无法停机时使用，事后用 `stats` 验证 |
| 只拷 `hark.db` | 无 | 不一致 | 不使用 |

在线备份的实际成功率取决于写入频率。抓取调度每分钟扫描一次，写入并不密集，因此在线拷贝在多数时间点是可用的，但不构成保证。

## 3. 停机备份（推荐）

```bash
# 记录台账，便于事后核对
docker compose ps

docker compose stop hark
docker cp hark:/data ./backup-$(date +%Y%m%d-%H%M%S)
docker compose start hark
```

不用 Docker 时：

```bash
# 先停进程，再拷目录
cp -a ./data ./backup-$(date +%Y%m%d-%H%M%S)
```

Windows 上用 PowerShell：

```powershell
Stop-Process -Name hark -ErrorAction SilentlyContinue
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
Copy-Item -Recurse -Path .\data -Destination ".\backup-$stamp"
```

## 4. 恢复

```bash
docker compose stop hark

# 保留当前数据以便回退
mv ./data ./data-before-restore-$(date +%Y%m%d-%H%M%S)

# 还原
cp -a ./backup-20261203-101500 ./data

docker compose start hark
```

| 项目 | 说明 |
| --- | --- |
| 权限 | 容器以 `nonroot` 运行，还原后目录需可写；`cp -a` 保留原权限通常已够 |
| 版本 | 用新版本二进制打开旧数据库时，启动阶段会执行增量迁移；用旧版本打开新数据库则不保证可用 |
| 回退 | 恢复前保留旧目录，出问题时可以换回 |

## 5. 换主机迁移

```bash
# 原主机
docker compose stop hark
tar czf hark-data.tar.gz -C ~/hark data

# 传到新主机
scp hark-data.tar.gz user@newhost:~/

# 新主机
cd ~/hark
tar xzf ~/hark-data.tar.gz
docker compose pull && docker compose up -d
```

新版 `docker-compose.yml` 与旧版环境变量差异需要按 [docs/operations/configuration.md](configuration.md) 对齐后再启动。

## 6. 验收判据

| 检查项 | 命令 | 通过判据 |
| --- | --- | --- |
| 进程健康 | `docker compose ps` | `running` 且 `healthy` |
| 表行数正常 | `docker compose exec hark /hark stats` | 各表行数与备份前接近，且无 ID 格式告警 |
| 能登录 | 浏览器登录 | 登录成功，会话有效 |
| 订阅还在 | 侧边栏 | 订阅列表与备份前一致 |
| 已读状态还在 | 打开一篇文章 | 已读与收藏状态与备份前一致 |

`stats` 输出的 ID 格式告警与标记残留告警，是判断备份是否完整的辅助信号：行数对得上但 ID 格式异常，说明拷贝过程出现了内容损坏。

## 7. 保留策略建议

| 频率 | 保留 | 用途 |
| --- | --- | --- |
| 每日 | 7 份 | 误删订阅、误改配置的短期回退 |
| 每周 | 4 份 | 覆盖近一个月 |
| 每月 | 12 份 | 长期归档 |

备份文件是明文 SQLite，含账号与会话信息。存放位置需要与实例同等级的保护，不要放进公开可访问的目录。

## 8. 常见失败

| 现象 | 原因 | 处置 |
| --- | --- | --- |
| 恢复后登录态全丢 | 备份遗漏了会话相关表或目录 | 用第 6 节逐项核对 |
| 恢复后最近几小时的订阅不见 | 备份时服务在运行且漏了 WAL 文件 | 改用停机备份 |
| 启动报 `migrate` 错误 | 用旧二进制打开了新版数据库 | 换回构建该数据库的版本，或升级到新版本 |
| 启动报 `create data dir` 失败 | 目录权限不足 | 确认目录属主与容器运行用户一致 |
| 体积异常大 | WAL 文件未合并 | 停服务后拷贝；正常启动会自动合并 |
