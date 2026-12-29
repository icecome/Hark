/**
 * Entry for the icon gallery build. Not part of the app bundle — `scripts/icon-gallery.mjs` points
 * esbuild at this file, mounts the real icon components and writes one static page.
 *
 * Why a build rather than hand-written markup: the gallery has to render the components this repo
 * actually ships, including the star's filled state and each symbol's own viewBox. A hand-written
 * sheet of <path> tags would prove nothing about what the app renders.
 *
 * It also composites a mock of the shell — rail, list, reader bar, context menu — because a glyph
 * judged alone and a glyph sitting next to a 13px label are two different judgements.
 */
import { createRoot } from "react-dom/client"
import * as Icons from "../components/icons"
import "../styles/tokens.css"
import "../styles/app.css"
import "./gallery.css"

const REGISTRY = Icons as unknown as Record<string, React.ComponentType<Icons.StateIconProps>>

function icon(name: string, size: number, filled = false) {
  const Component = REGISTRY[name]
  if (!Component) throw new Error(`unknown icon export: ${name}`)
  return <Component size={size} filled={filled} />
}

const ALL = Object.entries(Icons)
  .filter(([name, value]) => name.startsWith("Icon") && typeof value === "function")
  .map(([name]) => name)

const SIZES = [13, 16, 20, 28]

const NAV = [
  { icon: "IconStar", label: "收藏", active: true, count: 12 },
  { icon: "IconInbox", label: "收件箱", active: false, count: 34 },
  { icon: "IconFolder", label: "技术", active: false, count: 3 },
  { icon: "IconFolderOpen", label: "设计", active: false, count: 8 },
  { icon: "IconRss", label: "订阅源", active: false, count: 0 },
  { icon: "IconLayers", label: "列表", active: false, count: 0 },
  { icon: "IconSettings", label: "设置", active: false, count: 0 },
]

const VIEWS = [
  { icon: "IconLayers", label: "全部" },
  { icon: "IconArticle", label: "文章" },
  { icon: "IconSocial", label: "社交" },
  { icon: "IconImage", label: "图片" },
  { icon: "IconVideo", label: "视频" },
]

const ENTRIES = [
  { title: "新的图标体系落地了", sub: "一套单色、统一 24x24 网格的 Remix Icon 图标集", unread: true, starred: false },
  { title: "Remix Icon 的两种状态", sub: "线框与实心共用同一轮廓", unread: true, starred: true },
  { title: "已读与未读一眼可分", sub: "实心点表示未读，空心环表示已读", unread: false, starred: false },
]

const MENU = [
  { icon: "IconOpenInBrowser", label: "在浏览器打开", chevron: false },
  { icon: "IconCopy", label: "复制链接", chevron: false },
  { icon: "IconLink", label: "复制原文链接", chevron: false },
  { icon: "IconPlaylistAdd", label: "加入播放列表", chevron: false },
  { icon: "IconTrash", label: "删除", chevron: false, danger: true },
]

function Shell() {
  return (
    <div className="shell">
      <section className="rail">
        <div className="rail-brand">
          <span className="brand-mark">{icon("IconRss", 20)}</span>
          <span className="brand-text">Hark</span>
          <span className="brand-actions">
            {icon("IconPlus", 13)}
            {icon("IconLayers", 15)}
          </span>
        </div>

        <div className="rail-search">
          <span className="rail-search-icon">{icon("IconSearch", 14)}</span>
          <span className="rail-search-ph">搜索订阅与文章</span>
          <span className="rail-search-x">{icon("IconX", 12)}</span>
        </div>

        <div className="view-row">
          {VIEWS.map((view, index) => (
            <div className="view-btn" data-selected={index === 0} key={view.label}>
              {icon(view.icon, 20)}
              <span className="view-btn-label">{view.label}</span>
            </div>
          ))}
        </div>

        <ul className="nav">
          {NAV.map((item) => (
            <li className="nav-item" data-current={item.active} key={item.label}>
              <span className="nav-icon">{icon(item.icon, 16)}</span>
              <span className="nav-text">{item.label}</span>
              {item.count > 0 && <span className="nav-count">{item.count}</span>}
            </li>
          ))}
        </ul>
      </section>

      <section className="list">
        <div className="list-head">
          <strong className="list-title">文章</strong>
          <div className="toolbar">
            <span className="icon-btn">{icon("IconRefresh", 16)}</span>
            <span className="icon-btn">{icon("IconMarkRead", 16)}</span>
            <span className="icon-btn" data-on="true">
              {icon("IconDot", 15)}
            </span>
            <span className="icon-btn" data-on="true">
              {icon("IconDoneAll", 16)}
            </span>
            <span className="icon-btn">{icon("IconMore", 16)}</span>
          </div>
        </div>
        <ul className="entries">
          {ENTRIES.map((entry) => (
            <li className="entry" data-unread={entry.unread} key={entry.title}>
              <span className="entry-dot">{icon(entry.unread ? "IconDot" : "IconCircle", 15)}</span>
              <span className="entry-main">
                <span className="entry-title">{entry.title}</span>
                <span className="entry-sub">{entry.sub}</span>
              </span>
              <span className="entry-star">{icon("IconStar", 14, entry.starred)}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="reader">
        <div className="reader-bar">
          <span className="icon-btn">{icon("IconArrowLeft", 16)}</span>
          <span className="reader-title">新的图标体系落地了</span>
          <span className="icon-btn">{icon("IconStar", 16)}</span>
          <span className="icon-btn">{icon("IconText", 16)}</span>
          <span className="icon-btn">{icon("IconOpenInBrowser", 16)}</span>
          <span className="icon-btn">{icon("IconMarkRead", 16)}</span>
          <span className="icon-btn">{icon("IconShare", 16)}</span>
        </div>
        <p className="reader-body">
          细笔画在灰底上保持开放的字形；实心态在同一轮廓上填满。选择状态不改变形状，只改变重量，所以切换时布局不会跳动。
        </p>
        <div className="ctx">
          {MENU.map((item) => (
            <div className="ctx-item" data-danger={item.danger} key={item.label}>
              <span className="ctx-icon">{icon(item.icon, 14)}</span>
              <span className="ctx-label">{item.label}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

function Sheet() {
  return (
    <table>
      <thead>
        <tr>
          <th />
          {SIZES.map((size) => (
            <th key={size}>{size}</th>
          ))}
          <th>16 态</th>
          <th>20 态</th>
        </tr>
      </thead>
      <tbody>
        {ALL.map((name) => (
          <tr key={name}>
            <th scope="row">
              <code>{name}</code>
            </th>
            {SIZES.map((size) => (
              <td className="cell" key={size}>
                <span className="plate">{icon(name, size)}</span>
                <span className="px">{size}</span>
              </td>
            ))}
            <td className="cell">
              <span className="plate" data-on="true">
                {icon(name, 16)}
              </span>
              <span className="px">16</span>
            </td>
            <td className="cell">
              <span className="plate" data-on="true">
                {icon(name, 20)}
              </span>
              <span className="px">20</span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

createRoot(document.getElementById("root")!).render(
  <div className="page">
    <header className="page-head">
      <h1>图标画廊</h1>
      <p className="note">
        下面是仓库里真实的图标组件（<code>webapp/src/components/icons.tsx</code>），不是手抄的 SVG。
        上半部分是壳层的合成图，下半部分是逐个尺寸的对照表。
      </p>
    </header>
    <Shell />
    <Sheet />
  </div>,
)
