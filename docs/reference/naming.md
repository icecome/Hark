# 命名约定

本项目对所有对外可见的名称有一致规则。新增代码、配置、文档时照此命名，不引入新的同义写法。

## 覆盖范围与读者

- 覆盖：命名前缀表、代码内命名规则、注释中保留外部标记的理由。
- 读者：提交代码或配置的开发者。

## 1. 对外名称总表

| 对象 | 规则 | 示例 |
| --- | --- | --- |
| 中文名 | `踪声` | 界面文案、文档正文 |
| 英文名 | `hark` | 代码标识符、环境变量、路径 |
| Go 模块路径 | `github.com/hark/hark` | `import "github.com/hark/hark/internal/store"` |
| 二进制名 | `hark` | `dist/hark.exe`、镜像内 `/hark` |
| 环境变量 | `HARK_` 前缀 + 大写下划线 | `HARK_DATA_DIR` |
| 数据库文件 | `data/hark.db` | 位于 `HARK_DATA_DIR` 下 |
| 会话 cookie | `hark_session` | HttpOnly |
| 主题 CSS 变量 | `--hk-` 前缀 | `--hk-primary` |
| 主题 DOM 属性 | `data-hk-` 前缀 | `data-hk-col`、`data-hk-shell` |
| 主题 JS 全局对象 | `window.Hark` | `Hark.check()` |
| 自建前端 CSS 变量 | `--hs-` 前缀（hark studio） | `--hs-accent`，与主题层命名空间分开 |
| 容器名 | `hark` | `docker-compose.yml` 的 `container_name` |
| 镜像名 | `hark:latest` | `docker-compose.yml` 的 `image` |
| 数据卷挂载点 | `/data` | 容器内路径 |
| 前端产物挂载点 | `/app`（自建）、`/web`（渲染层）、`/theme` | 容器内路径 |

## 2. Go 代码命名

| 对象 | 规则 | 示例 | 反例 |
| --- | --- | --- | --- |
| 包名 | 小写单词，与目录同名 | `feedtext`、`readability` | `feedText`、`feed_utils` |
| 导出类型 | 大写驼峰，名词短语 | `APIServer`、`FetchService` | `Tools`、`Helper` |
| 导出函数 | 大写驼峰，动宾结构 | `NewAPIServer`、`Open` | `DoIt`、`Process` |
| 构造函数 | `New` 加类型名 | `NewAccounts` | `CreateAccounts` |
| 处理函数 | 与端点语义一致的名词 | `Feeds`、`Entries`、`MarkRead` | `FeedsHandler1` |
| 错误变量 | 小写 `err`；包装用 `%w` | `fmt.Errorf("migrate: %w", err)` | 丢弃错误 |
| 上下文键 | 包内私有常量，值带命名空间前缀 | `contextUserKey = "hark.user"` | 各处理函数里散落的裸字符串 |

不使用的写法：包级 `init()` 做副作用、`*_utils` 形式的包、用缩写词做类型名（如 `Svc`、`Mgr`）。

## 3. 风格与格式约定（title 与界面文字）

| 对象 | 规则 | 示例 |
| --- | --- | --- |
| HTTP 响应字段 | 小驼峰 | `publishedAt`、`feedTitle`、`isPrivate` |
| 兼容接口字段 | 保持渲染层期望的写法，不做统一 | `view`、`feeds`、`entries` |
| CSS 类名（webapp） | 小写连字符 | `.sidebar-rail` |
| CSS 变量（webapp） | `--` 前缀，与主题层不共用命名空间 | `--app-surface` |
| 环境变量 | 全大写，单词间单下划线 | `HARK_FETCH_INTERVAL_MINUTES` |

两套接口的字段风格不同是刻意的：`/api/v1` 由本项目定义，用完整拼写；兼容接口由渲染层决定，不能改。

## 4. 注释中保留外部标记的规则

代码中仍会出现 `rsshub://` 这类外部定义的标记。保留规则：

| 场景 | 是否保留外部名 | 原因 |
| --- | --- | --- |
| 说明接口为什么是这个形状 | 保留 | 契约由已有渲染层决定，删掉解释后人不知道为何不能改 |
| 说明 `rsshub://` 前缀 | 保留 | 该前缀是外部定义的标记，不是本项目发明 |
| 说明 `view` 字段含义 | 保留 | 语义来自兼容渲染层的数据模型 |
| 描述本项目自身能力 | 不保留 | 直接用踪声的表述 |
| 用户可见的界面文案 | 不保留 | 品牌写在本项目的 `webapp/index.html` 里，随源码维护 |

判断标准只有一条：删掉这个名字后，读者是否还能明白为什么要这样写。不能，就保留。

## 5. 文档命名

| 对象 | 规则 |
| --- | --- |
| 文件名 | 小写字母、数字、连字符，`.md` 结尾 |
| 目录名 | 小写英文复数名词 |
| 归档文件 | 年月前缀加原文件名 |
| 截图 | kebab-case 英文描述内容 |

完整规则见 [docs/governance/doc-conventions.md](../governance/doc-conventions.md)。

## 6. 新增名称的检查清单

- [ ] 前缀是否与第 1 节总表一致
- [ ] 是否与已有名称冲突（先在仓库内全文搜索）
- [ ] 是否已有等价命名可以复用
- [ ] 环境变量是否在 `internal/config/config.go` 的 `Load` 与 `Validate` 都有处理
- [ ] 是否已登记到本文或对应参考文档
