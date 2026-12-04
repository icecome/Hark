# 贡献指南

## 先确认方向

改动以下内容前，先提一个 Issue 说明动机与影响面，等维护者确认后再动手：

| 类型 | 例子 |
| --- | --- |
| 接口契约变更 | 改 `/api/v1/*` 的字段名或类型 |
| 数据表结构变更 | 加表、改主键、改索引 |
| 部署形态变更 | 换运行镜像、改端口、改卷布局 |
| 新增外部依赖 | 引入新的 Go 模块或 npm 包 |

不需要事先确认：修 Bug、补测试、改文档、改注释、格式调整。

## 提交前必须通过的检查

```bash
go build -o dist/riven.exe ./cmd/riven
go vet ./...
go test ./...
node scripts/verify.mjs
```

自建前端有改动时追加：

```bash
cd webapp && npm run build
```

`npm run build` 内含 `tsc -b`，类型不通过就中断。不要通过放宽 `tsconfig.json` 的严格度让构建通过。

判据：以上命令退出码全为 0，且 `verify.mjs` 输出 `verified — 86 checks passed`。

## 提交规范

一次提交只做一件事。修复、构建配置、文档、格式调整分开提交，提交信息首行用 `type: 简述`：

| 类型 | 用途 |
| --- | --- |
| `fix` | 修复缺陷 |
| `feat` | 新增能力 |
| `refactor` | 不改变行为的重构 |
| `docs` | 文档 |
| `build` | 构建脚本与依赖 |
| `chore` | 杂项 |
| `test` | 测试 |

```bash
git status --porcelain
git diff --cached --stat
```

暂存区里不能出现构建产物（`dist/`、`web/`、`webapp/dist/`）、运行时数据（`data/`、`.demo/`、`.testdata/`、`*.db`）与凭据。

## 代码要求

| 层面 | 要求 |
| --- | --- |
| 依赖方向 | 单向：`handlers → middleware → auth → store → models → database`。禁止反向 import |
| 空集合 | 返回空数组，不返回 `null`（渲染层会因此白屏） |
| 未实现端点 | 返回 JSON 404，不回落 HTML 页面 |
| 错误处理 | 包装用 `fmt.Errorf("上下文: %w", err)`，不丢弃错误 |
| 资源释放 | 文件、连接、锁配对释放 |
| 注释 | 只写约束、不变量、绕行原因；不解释字面行为；不写 emoji |
| 前端 | 异步调用必须有错误处理并驱动界面状态，不只 `console.error` |

完整的规则、坑位与扩展落点见 [AGENTS.md](../AGENTS.md)。

## 文档要求

代码改动必须同步回写受影响的文档，对应关系见 [docs/README.md](docs/README.md) 的维护映射表。新增文档先登记到 `docs/README.md` 的目录结构，再创建文件。

文档写作遵循 [docs/governance/doc-conventions.md](docs/governance/doc-conventions.md)。

## 提问与反馈

Bug 报告请包含：复现步骤、预期结果、实际结果、`docker compose logs --tail=200 riven` 的输出片段、版本或提交号。

故障排查可先对照 [docs/operations/troubleshooting.md](docs/operations/troubleshooting.md) 的错误信息速查表，能解决的不必再提 Issue。
