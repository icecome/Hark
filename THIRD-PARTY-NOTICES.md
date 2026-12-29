# 第三方组件与许可

本文件列出随二进制与镜像分发的第三方组件及其许可。分发镜像或二进制时随附本文件，即满足 MIT、BSD 与 Apache-2.0 的版权声明与许可全文复现义务。

## 覆盖范围与读者

- 覆盖：链入二进制的 Go 模块、前端生产依赖、内嵌图标数据。
- 读者：分发镜像或二进制的人；核对许可义务的人。
- 不覆盖：仅在构建期或测试期使用的模块（它们不随产物分发）。

## 1. 内嵌资源

| 资源 | 版本 | 许可 | 用途 |
| --- | --- | --- | --- |
| Remix Icon（SVG 路径数据） | `remixicon` 4.9.1 | Remix Icon License v1.0（见下） | 控制与导航图标字形，由 `scripts/icons.mjs` 抽取 70 个路径编译进前端包，不是字体文件，也不是运行时依赖 |

说明：
- `remixicon@4.9.1` 的 `package.json` 虽声明 `Apache-2.0`，但其随包 `License` 文件与 `README.md` 已自 2026-01 起切换为 **Remix Icon License v1.0**。本项目以随包实际许可文件为准。
- 该许可允许商业与非商业软件内置使用图标（§2.1–2.3），分发单个应用内嵌图标无需版权署名（§5）。
- **§3.3 禁止把图标用作 Logo、商标或品牌识别标记**：本项目的品牌标记 `BrandMark`（小写 h + 信号弧）是自绘字形，不使用 Remix Icon 路径；收藏星、RSS 等字形仅作功能性控件与状态标记。
- 内嵌的 70 个路径远未达到 §5「完整图标库或实质大部分」的分发规模，此处仍附上许可全文供审阅。

Remix Icon License v1.0 全文（版权所有 © 2017–2026 Remix Design）：

```
Remix Icon License v1.0
Version 1.0 – January 2026
Copyright (c) 2017–2026 Remix Design

   This License governs the use of the Remix Icon library, including all icons,
   SVG files, font files, and related assets (collectively, the "Icons").

1. Grant of License

   Subject to the terms and conditions of this License, Remix Design grants you
   a worldwide, royalty-free, non-exclusive license to use, copy, modify,
   merge, and distribute the Icons, as permitted below.

2. Permitted Uses

   You are permitted to:

   2.1 Commercial and Non-Commercial Use
       Use the Icons in personal, commercial, and client projects, including
       but not limited to:
       - Websites, web applications, and mobile applications
       - Software products and SaaS platforms
       - User interface designs, design systems, and UI kits
       - Presentations, documentation, and marketing materials
       - Physical or digital products where the Icons are decorative or
       functional elements

   2.2 Modification and Derivative Works
       - Modify, adapt, or customize the Icons
       - Change colors, sizes, stroke styles, or other visual attributes
       to fit your project needs

   2.3 Distribution as Part of a Larger Work
       Include the Icons (modified or unmodified) as part of a larger product,
       provided that:
       - The Icons are functional or decorative components of the product, and
       - The Icons are not marketed or sold as the primary value of the product

   2.4 Attribution (Optional)
       Attribution to Remix Icon is appreciated but not required.
       Suggested attribution:
       "Icons by Remix Icon (https://remixicon.com)"

3. Restrictions

   3.1 Prohibited: Standalone Icon Sales
       You may NOT:
       - Sell, sublicense, or distribute the Icons as a standalone product
       - Package the Icons as an independent icon pack, icon library, or
       icon font for sale
       - Offer the Icons as a downloadable asset collection where the Icons
       themselves constitute the primary product value

       Clarification:
       A product is considered a prohibited standalone icon sale if:
       - The Icons are the primary advertised feature, or
       - Removing the Icons would eliminate the core value of the product

       Examples:
       - Prohibited: "Premium Icon Pack – 2,000+ Icons for $29"
       - Prohibited: "Extended Remix Icon Library (Paid)"
       - Permitted: Website or app templates that include Icons as UI elements
       - Permitted: Design systems or UI kits where Icons are a minor component

   3.2 Prohibited: Competing Icon Libraries
       You may NOT use the Icons to create, distribute, or sell a competing
       icon library or icon set, even if the Icons are modified with only
       minor or superficial changes (such as color, size, stroke width,
       corner radius, or layout).

   3.3 Prohibited: Logo, Trademark, and Brand Identity Use
       You may NOT use the Icons, whether modified or unmodified, as:
       - A logo, trademark, or brand identifier
       - The primary visual identity of a company, product, or service

       This includes, but is not limited to:
       - Creating a logo by applying simple modifications such as color changes,
       rotation, combination, or layout
       - Using an Icon as a brand mark, app icon, or identity symbol where the
       Icon itself represents the brand

       Rationale:
       Remix Icon is designed for functional and informational use. Using the
       Icons as brand identifiers may impair their recognizability and neutrality
       in other functional contexts.

4. Brand Icons and Trademarks

   Some Icons represent third-party brands or services.

   4.1 Permitted Use of Brand Icons
       You may use brand icons solely to represent or link to the corresponding
       brand, product, or service.
       Examples:
       - Using a GitHub icon to link to a GitHub repository
       - Displaying social media icons in a website footer

   4.2 Prohibited Use of Brand Icons
       You may NOT:
       - Use brand icons as your own logo or trademark
       - Modify brand icons to create a new brand identity
       - Use brand icons in a way that implies endorsement or affiliation
       by the brand owner
       - Use brand icons for purposes unrelated to the represented brand

   4.3 Trademark Responsibility
       All brand icons are subject to the trademark rights of their respective
       owners. This License does not grant any trademark rights.
       Users are responsible for ensuring that their use of brand icons complies
       with applicable trademark laws.

5. Copyright and License Notice

   When distributing the complete Icon library or substantial portions thereof:

   - You must retain existing copyright notices in source files
   - You should include a copy of this License or a link to it

   For individual use of Icons within projects (e.g., compiled apps, websites,
   presentations), no copyright notice is required.

6. No Trademark Rights

   This License does not grant permission to use:

   - The "Remix Icon" name, logo, or trademarks
   - Any trademarks represented by brand icons

   You may refer to Remix Icon by name solely for attribution purposes.

7. Disclaimer of Warranty

   THE ICONS ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
   IMPLIED, INCLUDING BUT NOT LIMITED TO WARRANTIES OF MERCHANTABILITY,
   FITNESS FOR A PARTICULAR PURPOSE, AND NON-INFRINGEMENT.

8. Limitation of Liability

   IN NO EVENT SHALL REMIX DESIGN BE LIABLE FOR ANY CLAIM, DAMAGES, OR OTHER
   LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT, OR OTHERWISE, ARISING
   FROM, OUT OF, OR IN CONNECTION WITH THE ICONS OR THEIR USE.

9. License Compatibility

   You may integrate the Icons into projects under permissive licenses
   (such as MIT, BSD, or Apache 2.0), provided that:

   - The Icons themselves remain governed by this License
   - The restrictions in Section 3 continue to apply

   This License may be incompatible with licenses that require unrestricted
   redistribution of assets as standalone products or mandatory application
   of strong copyleft or share-alike terms.

10. Termination

   Your rights under this License terminate automatically if you breach its
   terms.

   Upon termination:

   - You must cease any distribution that violates this License
   - You may continue to use the Icons in projects already distributed
   prior to termination
   - End users who received such projects are not affected

11. License Versioning

   Remix Design may publish revised versions of this License.

   You may choose to use the Icons under:

   - The version of this License under which you received them, or
   - Any later version published by Remix Design

   Once chosen, that version may be used indefinitely.

How to Apply This License

   Include the following notice in your documentation when appropriate:

   "This project uses icons from Remix Icon (https://remixicon.com),
   licensed under the Remix Icon License v1.0."

   When distributing the complete Icon library or substantial portions of it,
   include a copy of this License.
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
