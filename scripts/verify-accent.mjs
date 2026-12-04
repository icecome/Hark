#!/usr/bin/env node
/**
 * 验证强调色 7 套色板的全部对比度门槛，并支持从任意色相推导一整套 token。
 *
 * 这个脚本之所以进 scripts/ 而不是留在 .testdata/：本文的数字曾有三个来源
 * （视觉侧脚本、体验侧脚本、合并时手抄），没有单一权威，导致同一个量出现过
 * 两个值，其中一个是破线的却被写成「达标但贴线」。表会过时，脚本不会。
 *
 * 用法：
 *   node scripts/verify-accent.mjs                 输出 7 套 × 8 项全表，末尾 FAILS 计数
 *   node scripts/verify-accent.mjs --derive 207 1  从 hue=207 sat=1.0 推导一整套并验证
 *
 * 纸面口径：以 docs/design/design-system.md 2.2 的 A 套为准（目标视觉），
 * 不是 webapp/src/styles/tokens.css 的现值（B 套，旧视觉）。
 */

import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const lin = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4) }
const lum = (h) => {
  h = h.replace('#', '')
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  return 0.2126 * lin(parseInt(h.slice(0, 2), 16)) + 0.7152 * lin(parseInt(h.slice(2, 4), 16)) + 0.0722 * lin(parseInt(h.slice(4, 6), 16))
}
const CR = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }

/** hex → 色相（度）。用于吸附中心：必须从实际 hex 反解，不能用设计参数。 */
function hueOf(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn
  if (d === 0) return 0
  let h
  if (mx === r) h = ((g - b) / d + (g < b ? 6 : 0))
  else if (mx === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return h * 60
}
const minOver = (fg, surfaces) => Math.min(...surfaces.map((s) => CR(fg, s)))

/** A 套纸面：浅 4 张 + 两个选中态解析值；深 4 张 + 两个选中态解析值 */
const LIGHT = ['#FFFFFF', '#F7F7F7', '#F0F0F0', '#F3F3F3', '#E7E7E7', '#EEEEEE']
const DARK = ['#252525', '#2D2D2D', '#333333', '#1C1C1C', '#3E3E3E', '#363636']

/**
 * 绑定面判定（本文最重要的一条规则）：
 *   比纸暗的 token → 最暗的纸绑定（底色越暗比值越低）
 *   比纸亮的 token → 最亮的纸绑定
 * 浅色 ink 与浅色色点比纸暗；深色 ink 与深色色点比纸亮。
 */

const PRESETS = [
  { name: '蓝', inkL: '#005A9E', inkD: '#57AEFF', fillL: '#0075DB', fillD: '#299BFF', swD: '#1492FF', cL: '#EBF5FF', cD: '#1F3951' },
  { name: '青', inkL: '#006F85', inkD: '#00BBE0', fillL: '#008099', fillD: '#29DBFF', swD: '#009DBD', cL: '#EBFCFF', cD: '#1D464E' },
  { name: '绿', inkL: '#15753D', inkD: '#22C365', fillL: '#188646', fillD: '#49DF87', swD: '#1DA556', cL: '#EEFCF4', cD: '#1B462D' },
  { name: '琥珀', inkL: '#8A5C00', inkD: '#E69900', fillL: '#9E6900', fillD: '#FFB829', swD: '#C78500', cL: '#FFF8EB', cD: '#4A3B1C' },
  { name: '红', inkL: '#A80000', inkD: '#FF8585', fillL: '#EB0000', fillD: '#FF2929', swD: '#FF5252', cL: '#FFEBEB', cD: '#511F1F' },
  { name: '紫', inkL: '#68198F', inkD: '#CE93EC', fillL: '#AB45DE', fillD: '#B152E0', swD: '#BE70E6', cL: '#F7EEFC', cD: '#411F51' },
  { name: '灰', inkL: '#545454', inkD: '#ABABAB', fillL: '#757575', fillD: '#949494', swD: '#8F8F8F', cL: '#F5F5F5', cD: '#383838' },
]

/** 每行：[标签, 取值函数, 阈值] */
const CHECKS = [
  ['ink 浅 ×6', (p) => minOver(p.inkL, LIGHT), 4.5],
  ['ink 深 ×6', (p) => minOver(p.inkD, DARK), 4.5],
  ['fill 白字', (p) => CR('#FFFFFF', p.fillL), 4.5],
  ['深字/深 fill', (p) => CR('#0A0A0A', p.fillD), 4.5],
  ['swatch 浅 ×6', (p) => minOver(p.fillL, LIGHT), 3],
  ['swatch 深 ×6', (p) => minOver(p.swD, DARK), 3],
  ['白勾', (p) => CR('#FFFFFF', p.fillL), 4.5],
  ['深勾', (p) => CR('#0A0A0A', p.swD), 4.5],
  ['ink/container', (p) => Math.min(CR(p.inkL, p.cL), CR(p.inkD, p.cD)), 4.5],
]

function table() {
  const head = ['check'.padEnd(15), ...PRESETS.map((p) => p.name.padEnd(6)), 'MIN']
  console.log(head.join('|'))
  let fails = 0
  for (const [label, fn, threshold] of CHECKS) {
    const vals = PRESETS.map(fn)
    const min = Math.min(...vals)
    const bad = vals.some((v) => v < threshold)
    if (bad) fails++
    console.log([label.padEnd(15), ...vals.map((v) => v.toFixed(2).padEnd(6)), min.toFixed(2) + (bad ? ' ← FAIL' : '')].join('|'))
  }

  // ---------------------------------------------------------------- 吸附几何
  //
  // 这三条判据此前只存在于对话里。按「输入全是代码里已有的值就必须写成断言」的
  // 标准，它们应当进脚本——色相、间隔、网格计数全是可计算量，没有「人的感知」参与。
  //
  // 死区占比那条尤其值得写：它曾被误报成「键盘 80% / 指针 0%」，
  // 真数是两者都约 80%。写进脚本后，任何人想推翻都得先改断言。
  const TOL = 6
  // 用「色度（chroma）」筛吸附中心，不用预设名、也不用饱和度。
  //
  // 为什么不用 name !== '灰'：名字是硬编码的中文串，改名就破。
  // 为什么不用 s > 0：近灰色（如 #010101）的 s 也是 1，但没有可辨的色相，不能吸附。
  // chroma = s × min(l, 1−l) 才是「这个颜色离灰色多远」的度量。
  // 判据：chroma > 0.02 才参与吸附。
  const chromaOf = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn
    if (d === 0) return 0
    const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn)
    return s * Math.min(l, 1 - l)
  }

  const centers = PRESETS
    .map((p) => ({ name: p.name, h: hueOf(p.inkL), chroma: chromaOf(p.inkL) }))
    .filter((p) => p.chroma > 0.02)        // 灰（chroma≈0）不参与吸附
    .sort((a, b) => a.h - b.h)

  const gaps = []
  for (let i = 0; i < centers.length; i++) {
    const a = centers[i], b = centers[(i + 1) % centers.length]
    let d = b.h - a.h
    if (d < 0) d += 360
    gaps.push({ pair: `${a.name}→${b.name}`, deg: d })
  }
  const arc = (d) => (d > 180 ? 360 - d : d)
  const narrow = gaps.reduce((m, g) => (arc(g.deg) < arc(m.deg) ? g : m))

  // 浮点 ε 必需，实测依据（可逐条复跑）：
  //
  //   琥珀 #8A5C00 反解 h = 40.00000000000001（不是 40）
  //   phase=2 的网格点 x=34：|34 − 40.00000000000001| = 6.000000000000007
  //   判 <= 6 → false（漏吸）；加 EPS=1e-9 后 → true
  //   影响：phase=2 下死区格点从 71 变 70
  //
  // 复跑：
  //   node -e "const h=(hex)=>{const[r,g,b]=[1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255);\
  //   const mx=Math.max(r,g,b),mn=Math.min(r,g,b),d=mx-mn;let x;if(mx===r)x=((g-b)/d+(g<b?6:0));\
  //   else if(mx===g)x=(b-r)/d+2;else x=(r-g)/d+4;return x*60};console.log(Math.abs(34-h('#8A5C00')))"
  //
  // 注意一个**容易踩错的坑**：青 #006F85 的 189.9248… 也会算出
  //   |183.924812030075 − 189.92481203007517| = 6.0000000000001705
  // 看起来同样是「浮点抖动」，但青**不在 phase=2 的网格命中点上**，所以它不触发翻面。
  // 真正的翻面点只有 x=34 / 琥珀。查这里的目的是找「哪个网格点会翻」，不是「哪个数会抖」——
  // 两者不同，抓错目标会得出错误的归因。
  const EPS = 1e-9
  const inZone = (h) => centers.some(({ h: c }) => { let d = Math.abs(h - c); if (d > 180) d = 360 - d; return d <= TOL + EPS })

  // 死区占比：断言**解析值**，不断言采样值。
  //
  // 陷阱：4° 网格起点为 0 时恰好得到 72/90 = 80.0%，与解析值巧合相等。
  // 但换个起点（phase=2°）就变成 71/90 = 78.9%——**采样值依赖网格相位，不是不变量**。
  // 若把 72 写成断言，第一个换起点的人就会红，而那并不是 bug。
  // 真正的不变量是跨度：360 − 6 段 × 2×TOL = 288°（= 80.0%）。
  const liveCenters = centers.length                       // 6（灰无相位不参与）
  const deadSpan = 360 - liveCenters * 2 * TOL
  const deadRatio = deadSpan / 360

  // 采样值只作交叉参考，不作为断言
  let gridTotal = 0, gridDead = 0
  for (let h = 0; h < 360; h += 4) { gridTotal++; if (!inZone(h)) gridDead++ }
  let scanTotal = 0, scanDead = 0
  for (let i = 0; i < 3600; i++) { scanTotal++; if (!inZone(i / 10)) scanDead++ }

  console.log()
  console.log('吸附几何（TOL=' + TOL + '°，中心取 ink 实测色相）')
  // 显示 3 位小数：最窄间隔是 15.898°，显示成 15.9 会掩盖手写值 15.9 与反解值的 0.002 差异。
  // 容差上限显示 floor 值（7），不用 7.95——「上限」是整数语义，写 7.95 会诱导人四舍五入成 8。
  console.log(`  最窄相邻间隔  ${narrow.pair} ${arc(narrow.deg).toFixed(3)}°  → 半间隔 ${(arc(narrow.deg) / 2).toFixed(3)}°，硬上限 floor = ${Math.floor(arc(narrow.deg) / 2)}°`)
  console.log(`  死区跨度(解析) ${deadSpan}° = ${(deadRatio * 100).toFixed(1)}%   ← 断言此项`)

  const geoFails = []
  // 输入来源校验：**直接比对色相值，不用任何距离比较**。
  //
  // 曾打算用「phase=2 下死区计数」间接判定——先配 phase=0 基数 72，再用 phase=2 抓输入差异。
  // 这条设计被作废，理由比「抓不到」更硬：
  //
  //   它的区分力只存在于 EPS=0 这一个**已知缺陷配置**下（手写 70 / 反解 71）；
  //   加了 EPS 修复浮点缺陷后，两者都变成 70，断言**从 71 变 70**。
  //
  //   → 一条断言在修复缺陷后改变值，说明它测的是缺陷，不是被测对象。
  //   → 用 EPS=0 去抓输入来源，等于故意保留一个缺陷当传感器。
  //
  // 替代方案：直接比对色相，不经距离。这条在任意 EPS 下结果恒定，
  // 且能给出「换上手写值会红」的反例证明（见下方 self-check）。
  const EXPECT = PRESETS.map((p) => `${p.name}:${hueOf(p.inkL).toPrecision(17)}`).join(',')
  const ACTUAL = centers
    .slice()
    .sort((a, b) => PRESETS.findIndex((p) => p.name === a.name) - PRESETS.findIndex((p) => p.name === b.name))
    .map((c) => `${c.name}:${c.h.toPrecision(17)}`)
    .join(',')
  // 灰的 chroma 不参与吸附，会被 filter 掉，所以两边都要按同一集合比对
  const expectedForCenters = PRESETS
    .filter((p) => chromaOf(p.inkL) > 0.02)
    .map((p) => `${p.name}:${hueOf(p.inkL).toPrecision(17)}`)
    .join(',')
  if (ACTUAL !== expectedForCenters) {
    geoFails.push(`吸附中心色相与 PRESETS 反解值不一致——可能用了手写值而非反解值\n      期望 ${expectedForCenters}\n      实际 ${ACTUAL}`)
  }
  const cyanC = centers.find((c) => c.name === '青')
  console.log(`  输入来源校验  色相直接比对 PRESETS 反解值（青 = ${cyanC ? cyanC.h.toPrecision(17) : '?'}）`)

  // 已知值比对：这两条曾因「排序错」「没取最短弧」而误报，靠肉眼发现。
  // 把标准答案写进断言，就不需要那个人心里有答案。
  const KNOWN_MIN_GAP = 15.898        // 青→蓝，由 ink hex 反解（手写 189.9/205.8 得 15.9）
  if (Math.abs(arc(narrow.deg) - KNOWN_MIN_GAP) > 0.05) {
    geoFails.push(`最窄间隔 ${arc(narrow.deg).toFixed(3)}° 与已知值 ${KNOWN_MIN_GAP}° 不符（检查排序与最短弧）`)
  }
  if (narrow.pair !== '青→蓝') {
    geoFails.push(`最窄间隔应是「青→蓝」，实际是「${narrow.pair}」`)
  }

  // 容差上限必须向下取整：上限的含义是「不得超过」。
  // 曾把 half = 7.949 四舍五入成 8，而 2×8 = 16 > 15.898，青蓝吸附区会重叠 0.102°。
  const halfGap = arc(narrow.deg) / 2
  const hardCap = Math.floor(halfGap)
  if (TOL > hardCap) {
    geoFails.push(`容差 ${TOL}° 超过硬上限 ${hardCap}°（floor(${halfGap.toFixed(3)}))；2×${TOL}=${TOL * 2}° vs 间隔 ${arc(narrow.deg).toFixed(3)}°，重叠 ${(TOL * 2 - arc(narrow.deg)).toFixed(3)}°`)
  }
  if (TOL * 2 >= arc(narrow.deg)) geoFails.push(`容差 2×${TOL}=${TOL * 2}° >= 最窄间隔 ${arc(narrow.deg).toFixed(1)}°（相邻吸附区会重叠）`)
  // 死区跨度回归基线：只在 TOL=6 时断言 288°。
  //
  // 注意：deadSpan 是**由 TOL 算出来的**（360 − 6×2×TOL），
  // 所以「断言 deadSpan === 288」实际只是在验证 TOL 是否仍为 6 ——
  // 它是一条有效的**回归基线**（防止有人改了 TOL 而没更新文档），
  // 但不是对公式本身的独立验证。
  if (TOL === 6 && Math.abs(deadSpan - 288) > 0.001) {
    geoFails.push(`TOL=6 时死区跨度应为 288°，实际 ${deadSpan}°`)
  }
  // A2c：参与吸附的中心数必须是 6（预设 7 套，灰的 s=0 无色相）
  // 这条防的是「7 套预设」这个太顺手的数被误用成窗口数——
  // 7*2*6=276 与正确值 288 只差 12°，看起来像舍入，人不会去查。
  if (liveCenters !== 6) geoFails.push(`参与吸附的中心数是 ${liveCenters}，应为 6（灰无色相，不参与）`)
  // 每套预设的吸附区内至少有一个 4° 落点（键盘可达）
  for (const c of centers) {
    let n = 0
    for (let h = 0; h < 360; h += 4) { let d = Math.abs(h - c.h); if (d > 180) d = 360 - d; if (d <= TOL) n++ }
    if (n === 0) geoFails.push(`${c.name} 的吸附区内没有 4° 落点（键盘不可达）`)
  }
  for (const f of geoFails) console.log(`  ← FAIL ${f}`)

  console.log(`\nFAILS: ${fails + geoFails.length}`)
  return fails + geoFails.length
}

/* ---------------------------------------------------------------- 推导 */

function hsl2hex(h, s, l) {
  const k = (n) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  const to = (x) => Math.round(255 * x).toString(16).padStart(2, '0')
  return '#' + to(f(0)) + to(f(8)) + to(f(4))
}

/**
 * 在 L 上扫描，返回满足 pred 的极值。dir='max' 取最亮，'min' 取最暗。
 *
 * `margin` 是留给窗口参数漂移的余量：判据写成 `threshold + margin` 而不是 `threshold`。
 * 不加余量会推出「刚好压线」的值，任何一个 token 微调就会破线——
 * 这正是预设表用 3.31–3.80（而不是 3.00）的原因，推导必须与之一致。
 */
function scan(h, s, pred, dir, steps = 1000, hi = 0.98) {
  let found = null
  for (let i = 0; i <= steps; i++) {
    const L = (i / steps) * hi
    const hex = hsl2hex(h, s, L)
    if (pred(hex)) { if (dir === 'min') return { hex, L }; found = { hex, L } }
  }
  return found
}

/**
 * 以锚点明度为起点，若判据不满足则沿最近方向微调。
 *
 * 为什么不是「求极值」：预设的 6 套色都不是极值，而是「锚点 + 必要调整」——
 * 琥珀 ink `#8A5C00` 是 L33，不是「满足 4.5 的最亮 L」（那个是 `#9d5600`，余量仅 0.01）。
 * 若推导用极值，用户从色谱取到琥珀色相会得到与预设**不同**的颜色，
 * 而这会被当成 bug 报上来。推导必须与预设同构。
 */
function anchor(h, s, at, predicate) {
  const first = hsl2hex(h, s, at)
  if (predicate(first)) return { hex: first, L: at }
  for (let d = 0.002; d <= 0.4; d += 0.002) {
    const lo = hsl2hex(h, s, Math.max(0, at - d))
    if (predicate(lo)) return { hex: lo, L: Math.max(0, at - d) }
    const up = hsl2hex(h, s, Math.min(1, at + d))
    if (predicate(up)) return { hex: up, L: Math.min(1, at + d) }
  }
  return null
}

/** 解析「最暗满足」：与 scan(min) 相同，但判据用带余量的阈值 */
function darkest(h, s, pred) { return scan(h, s, pred, 'min') }

/**
 * 余量：判据阈值之上再留这么多。
 *
 * 为什么必须要：不留余量时推导会停在「刚好过线」的值，与定稿的取舍不一致——
 * 定稿的紫 fill 是 `#B152E0`（4.86，余量 0.36），而 L58 的 `#AD49DF` 是 4.52（余量 0.02），
 * 定稿正是因为它余量太小才上抬到 L60。若推导只用裸阈值 4.5，会停在 4.52，
 * 于是「用户从色谱取到紫的色相」得到的按钮色与预设紫不同——会被当成 bug 报上来。
 *
 * 同一个阈值余量必须贯穿全部 5 个角色，否则同一份脚本里会有两套标准。
 */
const MARGIN = 0.05

/** 余量低于此值即在输出里标 THIN —— 让「贴线」从看不见变成看得见 */
const THIN = 0.1

function derive(h, s) {
  // ink 浅：L33 锚点（定稿多套落在这附近），只在窗口不允许时下压
  const inkL = anchor(h, s, 0.33, (x) => minOver(x, LIGHT) >= 4.5 + MARGIN)
  // ink 深：L58 锚点 + 按需调整（深色下"最暗可达"会推到谷底，不是定稿做法）
  const inkD = anchor(h, s, 0.58, (x) => minOver(x, DARK) >= 4.5 + MARGIN)
  // fill 浅：L42 锚点 + 按需调整
  const fillL = anchor(h, s, 0.42, (x) => CR('#FFFFFF', x) >= 4.5 + MARGIN)
  // fill 深：L58 锚点 + 按需调整。余量与其余角色一致（见 MARGIN 注释）
  const fillD = anchor(h, s, 0.58, (x) => CR('#0A0A0A', x) >= 4.5 + MARGIN)
  // 色点深：**锚点 + 按需调整**，不用 darkest。
  // 用 darkest 会取「对暗纸刚好 3.05」的值，余量只剩 0.05–0.07，
  // 而预设的深色色点余量是 0.31–0.45。同一个色相推出一个贴线值送进自定义路径，
  // 正是「贴线合格不会报错、只会在参数一漂时静默破线」。
  const swD = anchor(h, s, 0.60, (x) => minOver(x, DARK) >= 3 + MARGIN && CR('#0A0A0A', x) >= 4.5 + MARGIN)
  return { inkL, inkD, fillL, fillD, swD }
}

/* ---------------------------------------------------------------- main */

const argv = process.argv.slice(2)
if (argv[0] === '--derive') {
  const h = Number(argv[1]), s = Number(argv[2])
  if (!Number.isFinite(h) || !Number.isFinite(s)) {
    console.error('usage: node scripts/verify-accent.mjs --derive <hue 0-360> <sat 0-1>')
    process.exit(2)
  }

  // 表头打版本标识：让「输出」天然携带版本，报缺口时不必额外算哈希。
  // 一条没人执行的严格规则比一条能执行的宽松规则更糟——
  // 六项报缺格式里 sha256 那一项成本太高，多半会被漏掉，
  // 不如让脚本自己把指纹写进输出，做到「附带版本」不需要额外动作。
  //
  // 同时打关键常量（MARGIN / THIN）：同一份脚本改常量后输出会变，
  // 但 mtime 不会告诉你改了什么。把常量打进表头 = 输出自带参数指纹。
  const selfSrc = readFileSync(fileURLToPath(import.meta.url))
  const fingerprint = createHash('sha256').update(selfSrc).digest('hex').slice(0, 12)
  console.log(`# verify-accent.mjs  sha256:${fingerprint}  MARGIN=${MARGIN} THIN=${THIN}  7 套 × 9 项`)
  console.log(`# --derive hue=${h} sat=${s}`)
  console.log()

  // 吸附中心必须用 ink 实测色相，不是登记参数——蓝是唯一手钉 hex 的，
  // 参数 h208 与实际 h205.8 差 2.2°，直接决定容差上限（8° 而非 9°）。
  console.log('# 吸附中心色相（从 ink hex 反解，勿用设计参数）')
  console.log('# ' + PRESETS.map((p) => `${p.name} ${hueOf(p.inkL).toFixed(1)}`).join(' · '))
  console.log()

  const d = derive(h, s)

  // 每个角色各自的绑定判据与门槛，用来算余量。
  // 余量必须打印出来：一个「过线但贴线」的值不会报错，
  // 只会在某个 token 微调后静默破线——把它标 THIN 是唯一让人看见的办法。
  //
  // 注意 anchor() 与 darkest() 的实际余量分布不同：
  //   anchor 类有锚点兜底，实际余量常远大于 MARGIN（如 inkL 蓝 +1.11）
  //   darkest 类必然贴到门槛上（如 swD 蓝 +0.07）
  // 所以阈值统一 ≠ 实际余量统一，必须逐格打印才能看出哪一格最薄。
  const measure = {
    inkL: (x) => minOver(x, LIGHT),
    inkD: (x) => minOver(x, DARK),
    fillL: (x) => CR('#FFFFFF', x),
    fillD: (x) => CR('#0A0A0A', x),
    swD: (x) => minOver(x, DARK),
  }
  const threshold = { inkL: 4.5, inkD: 4.5, fillL: 4.5, fillD: 4.5, swD: 3 }

  const thin = []
  for (const [k, v] of Object.entries(d)) {
    if (!v) { console.log(`${k.padEnd(6)} 无解（该色相 + 饱和度下无可达值）`); continue }
    const value = measure[k](v.hex)
    const margin = value - threshold[k]
    const isThin = margin < THIN
    if (isThin) thin.push(k)
    console.log(`${k.padEnd(6)} ${v.hex}  L=${v.L.toFixed(3)}  min ${value.toFixed(2)} (${margin >= 0 ? '+' : ''}${margin.toFixed(2)})${isThin ? '  THIN' : ''}`)
  }
  if (thin.length) console.log(`\n⚠ ${thin.join(' / ')} 余量 < ${THIN}，用于正式路径前应手动上抬一档。`)
  console.log()
  console.log('→ 本表是「算法基线」，不是预设表的复现。')
  console.log('  给定色相，按统一规则能到哪，就是这里的结果。')
  console.log('  7 套预设是「算法基线 + 逐套人工取舍」的成品——例如 inkD 的锚点统一取 0.58，')
  console.log('  而预设实际落在 0.44（青/绿/琥珀，色相天花板所限）到 0.76（红/紫，压暗会发闷）之间。')
  console.log('  所以两表在「是否合规」上一致（推导值全部达标），在「取舍」上不必一致。')
  console.log('  预设表以无参数运行本脚本为准：node scripts/verify-accent.mjs')
  console.log('  若你需要与某个预设完全一致的色值，直接用预设表（设置面板上点那个色点），不要用本表推导。')
  console.log(`  本表的余量门槛是 ${MARGIN}，与预设的取舍一致。`)
} else {
  process.exit(table() > 0 ? 1 : 0)
}
