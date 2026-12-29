# 第三方组件与许可

本文件列出随二进制与镜像分发的第三方组件及其许可。分发镜像或二进制时随附本文件，即满足 MIT、BSD 与 Apache-2.0 的版权声明与许可全文复现义务。

## 覆盖范围与读者

- 覆盖：链入二进制的 Go 模块、前端生产依赖、内嵌图标数据。
- 读者：分发镜像或二进制的人；核对许可义务的人。
- 不覆盖：仅在构建期或测试期使用的模块（它们不随产物分发）。

## 1. 内嵌资源

| 资源 | 版本 | 许可 | 用途 |
| --- | --- | --- | --- |
| SF Symbols（路径数据） | `sf-symbols-lib` 2.0.1 | MIT | 图标字形，以 SVG path 编译进前端包，不是字体文件 |
| 系统字体 | 无 | 不随产物分发 | 界面使用操作系统自带字族，仓库内不含字体文件 |

`sf-symbols-lib` 的 MIT 许可全文：

```
MIT License

Copyright (c) 2026 Frank Gregor (@LAYERED)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 2. Go 依赖

`go list -deps ./cmd/hark` 中出现的模块，共 32 个。许可取自各模块自带的 LICENSE 文件。

| 模块 | 版本 | 许可 |
| --- | --- | --- |
| `github.com/andybalholm/cascadia` | v1.3.3 | BSD-2-Clause |
| `github.com/araddon/dateparse` | v0.0.0-20210429162001-6b43995a97de | MIT |
| `github.com/dustin/go-humanize` | v1.0.1 | MIT |
| `github.com/gabriel-vasile/mimetype` | v1.4.3 | MIT |
| `github.com/gin-contrib/sse` | v0.1.0 | MIT |
| `github.com/gin-gonic/gin` | v1.10.0 | MIT |
| `github.com/glebarez/go-sqlite` | v1.21.2 | BSD-3-Clause |
| `github.com/glebarez/sqlite` | v1.11.0 | MIT |
| `github.com/go-playground/locales` | v0.14.1 | MIT |
| `github.com/go-playground/universal-translator` | v0.18.1 | MIT |
| `github.com/go-playground/validator/v10` | v10.20.0 | MIT |
| `github.com/go-shiori/dom` | v0.0.0-20230515143342-73569d674e1c | MIT |
| `github.com/go-shiori/go-readability` | v0.0.0-20251205110129-5db1dc9836f0 | MIT |
| `github.com/gogs/chardet` | v0.0.0-20211120154057-b7413eaefb8f | MIT |
| `github.com/jinzhu/inflection` | v1.0.0 | MIT |
| `github.com/jinzhu/now` | v1.1.5 | MIT |
| `github.com/leodido/go-urn` | v1.4.0 | MIT |
| `github.com/mattn/go-isatty` | v0.0.20 | MIT |
| `github.com/pelletier/go-toml/v2` | v2.2.2 | MIT |
| `github.com/remyoudompheng/bigfft` | v0.0.0-20230129092748-24d4a6f8daec | BSD-3-Clause |
| `github.com/ugorji/go/codec` | v1.2.12 | MIT |
| `golang.org/x/crypto` | v0.60.0 | BSD-3-Clause |
| `golang.org/x/net` | v0.64.0 | BSD-3-Clause |
| `golang.org/x/sys` | v0.50.0 | BSD-3-Clause |
| `golang.org/x/text` | v0.44.0 | BSD-3-Clause |
| `google.golang.org/protobuf` | v1.34.1 | BSD-3-Clause |
| `gopkg.in/yaml.v3` | v3.0.1 | MIT AND Apache-2.0 |
| `gorm.io/gorm` | v1.31.2 | MIT |
| `modernc.org/libc` | v1.22.5 | BSD-3-Clause |
| `modernc.org/mathutil` | v1.5.0 | BSD-3-Clause |
| `modernc.org/memory` | v1.5.0 | BSD-3-Clause |
| `modernc.org/sqlite` | v1.23.1 | BSD-3-Clause |

## 3. 前端生产依赖

`webapp/package-lock.json` 中 `dev: false` 的条目，共 5 个包。

| 包 | 版本 | 许可 |
| --- | --- | --- |
| `@types/trusted-types` | 2.0.7 | MIT |
| `dompurify` | 3.5.0 | (MPL-2.0 OR Apache-2.0) |
| `react` | 19.3.1 | MIT |
| `react-dom` | 19.3.1 | MIT |
| `scheduler` | 0.28.0 | MIT |

`dompurify` 采用 `(MPL-2.0 OR Apache-2.0)` 双许可，本项目按 **Apache-2.0** 分支使用。

## 4. 维护方式

新增依赖后重新生成本文件：

```bash
go list -deps ./cmd/hark
node -e "const l=require('./webapp/package-lock.json');for(const[k,v]of Object.entries(l.packages))if(k&&!v.dev)console.log(k,v.version,v.license)"
```
