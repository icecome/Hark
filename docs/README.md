# 踪声文档中心

本文是文档体系的入口。写明覆盖范围、读者、目录约定、命名规则与各类文档的适用场景。

## 覆盖范围与读者

| 读者 | 从这里开始读 |
| --- | --- |
| 首次接触项目、想跑起来 | 仓库根 [README](../README.md) → [docs/operations/deploy-docker.md](operations/deploy-docker.md) |
| 要改 Go 后端的开发者 | [docs/architecture/modules.md](architecture/modules.md) → [docs/architecture/data-model.md](architecture/data-model.md) |
| 要改自建前端的开发者 | [docs/api/v1.md](api/v1.md) → [docs/architecture/frontends.md](architecture/frontends.md) |
| 要对接兼容前端（旧界面） | [docs/api/compat.md](api/compat.md) |
| 遇到故障、需要排查 | [docs/operations/troubleshooting.md](operations/troubleshooting.md) |
| AI 编码代理 | 仓库根 [AGENTS.md](../AGENTS.md)，本目录只补充细节 |

## 目录结构

```
docs/
├── README.md                 本文件：文档中心入口与约定
├── governance/               文档体系自身的规则
│   └── doc-conventions.md    目录约定、命名规则、文档类型、编写与维护规范
├── requirements/             面向使用者的产品定义
│   └── product-scope.md      项目定位、功能边界、里程碑状态
├── architecture/             系统如何构成
│   ├── modules.md            后端模块职责、依赖方向、扩展方式
│   ├── data-model.md         数据表、索引、迁移方式
│   ├── frontends.md          两套前端（自建 webapp 与兼容前端）的并存与切换
│   ├── feed-icons.md         订阅源图标的来源、抓取、存储与展示
│   └── theme.md              主题层的契约、模块与注入顺序
├── api/                      接口契约
│   ├── v1.md                 自建前端的稳定接口 /api/v1/*
│   └── compat.md             兼容前端期望的接口形状与兼容点
├── operations/               部署与运维
│   ├── deploy-docker.md      Docker 部署、反向代理、首次初始化
│   ├── deploy-binary.md      不用 Docker 的编译与直接运行
│   ├── configuration.md      全部环境变量、默认值、取值约束
│   ├── backup-restore.md     数据库备份、恢复、迁移主机
│   ├── maintenance.md        维护子命令、抓取调度、容量观察
│   └── troubleshooting.md    故障现象 → 判据 → 处置，含错误信息速查表
├── reference/                编号化的事实参考
│   ├── routes.md             全部注册路由的清单与所属域
│   ├── cli.md                二进制子命令与参数
│   ├── scripts.md            scripts/ 下每个脚本的用途、用法、前置条件
│   └── naming.md             命名约定：模块路径、环境变量、cookie、主题前缀
├── design/                   视觉规范与图示素材
│   ├── design-system.md      **设计系统入口**：色彩、字体、间距、组件、IA、迁移、裁决记录
│   ├── accent-theming.md     强调色可更换规范：7 套色板实测、推导算法、调色板组件与交互
│   ├── ux-spec.md            体验规范全文：站点地图、线框、交互流程、无障碍、48 条验收
│   ├── account-management.md 账号管理：角色模型、权限矩阵、接口与落地批次
│   ├── account-preview.html  账号 / 安全 / 账号管理三个分区的可切换预览
│   └── design-system-preview.html  可切换主题与视口的视觉预览
├── audits/                   一次性审查的结论与修复依据
│   ├── README.md             审查报告索引与新增规范
│   └── 2026-12-04-full-review.md  六项专项审查与第 0–6 批修复计划
```

## 文档类型与适用场景

| 类型 | 回答的问题 | 判断标准 | 存放位置 |
| --- | --- | --- | --- |
| 需求 / 范围 | 这个项目做什么、不做什么 | 与代码版本无关，长期有效 | `docs/requirements/` |
| 架构 | 系统由哪些部件构成、部件如何交互、依赖方向 | 改动它需要评审 | `docs/architecture/` |
| 接口契约 | 输入输出是什么、字段含义、错误码 | 字段名是硬约束 | `docs/api/` |
| 操作手册 | 怎么部署、怎么配置、怎么备份 | 有前置条件与预期结果 | `docs/operations/` |
| 事实参考 | 路由、命令、脚本、命名这类可枚举清单 | 从源码可机械核对 | `docs/reference/` |
| 治理 | 文档本身怎么组织与维护 | 只随文档体系变化 | `docs/governance/` |

## 命名与格式约定

完整规则见 [docs/governance/doc-conventions.md](governance/doc-conventions.md)，要点如下。

| 对象 | 规则 | 示例 |
| --- | --- | --- |
| 目录名 | 小写英文、复数名词、按用途划分 | `operations/`、`reference/` |
| 文件名 | 小写字母、数字与连字符（kebab-case），扩展名 `.md` | `deploy-docker.md` |
| 索引文件 | 每个目录的入口统一叫 `README.md` | `docs/README.md` |
| 归档文件 | 加年月前缀，便于按时间排序 | `2026-11-plan-cloud-client.md` |
| 文件名内不放版本号 | 版本由 Git 管理 | 用 `v1.md` 表示接口代际，不用 `v1.2.3.md` |

## 权威顺序

同一事实在多处出现时，按以下顺序取：

1. 源码（`internal/`、`cmd/`、`webapp/src/`、`theme/`）
2. `docs/reference/` 与 `docs/api/`（可从源码机械核对）
3. `docs/architecture/`、`docs/operations/`
4. 仓库根 `README.md` 与 `README.deploy.md`（面向首次接触者的导览）

文档与源码冲突时以源码为准，并在当次改动中回写文档。

## 维护

| 触发事件 | 需要更新的文档 |
| --- | --- |
| 新增或修改路由 | `docs/reference/routes.md`、`docs/api/v1.md` 或 `docs/api/compat.md` |
| 新增环境变量 | `docs/operations/configuration.md` |
| 新增子命令 | `docs/reference/cli.md` |
| 新增或修改脚本 | `docs/reference/scripts.md` |
| 数据表或索引变化 | `docs/architecture/data-model.md` |
| 新增模块目录 | `docs/architecture/modules.md` 与仓库根 `AGENTS.md` 的目录表 |
| 事故修复 | `docs/operations/troubleshooting.md` 增加一条现象与处置 |

新增文档时先在本文件的目录结构中登记，再创建文件；不要创建未登记的游离文档。
