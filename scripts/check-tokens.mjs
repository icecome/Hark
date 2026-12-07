#!/usr/bin/env node
/**
 * Token integrity check for webapp/src/styles.
 *
 * Why this exists: `npm run build` runs `tsc -b` then `vite build`. Neither parses CSS
 * custom properties, so a typo in `var(--hs-brand)` — or a token renamed in tokens.css but
 * not in app.css — fails silently at runtime, falling back to the inherited value or to
 * transparent. This script is the only mechanical guard against that class of mistake.
 *
 * Two directions, because a one-way check misses half the problem:
 *
 *   missing   used in a stylesheet but never defined  -> renders wrong, must fail the build
 *   unused    defined but never referenced by var()    -> dead weight, reported as a warning
 *
 * An unused token is not always a bug: tokens.css also defines values a future component is
 * expected to consume, and the dark-mode block legitimately redefines names already declared
 * in :root. So `unused` warns instead of failing, while `missing` exits non-zero.
 *
 * A declared-but-unused token has two possible meanings, and the stylesheet states which one:
 *
 *   @reserved on the declaration  a grade of the design system that no surface uses yet
 *                                 -> listed under RESERVED, never fails
 *   no marker                     a value left behind by a rename or a removed rule
 *                                 -> listed under UNUSED, fails under --strict
 *
 * The marker exists so the answer to "is this dead?" lives next to the declaration instead of
 * in the design docs, where every reader had to re-derive it.
 *
 * Usage:
 *   node scripts/check-tokens.mjs                          # scan webapp/src/styles, exit 1 on missing
 *   node scripts/check-tokens.mjs --strict                 # exit 1 on missing or unused
 *   node scripts/check-tokens.mjs --simulate <pairs.json>  # dry-run a rename in memory
 *   node scripts/check-tokens.mjs --simulate <pairs.json> --strict
 *
 * --simulate: predicts what a token migration would leave behind, without touching any file.
 * The argument is a JSON file holding an array of `[oldName, newName]` pairs (with or without
 * the leading `--`). Every reference to an old name is rewritten to its new name in memory,
 * `newName`-only removals use an empty string, and the check then runs against the projected
 * stylesheets:
 *
 *   [["--hs-accent", "--hs-brand"], ["--hs-icon-h", "--hs-control-h-sm"], ["--hs-glass", ""]]
 *
 * A pair with an empty new name means "delete the declaration and every var() that used it":
 * the reference is dropped rather than rewritten, so the report shows what would break if the
 * corresponding app.css rule were NOT edited by hand. Use it before a migration commit to see
 * which rules still need an E-section edit.
 *
 * Default behaviour (no flags) is unchanged: scan `webapp/src/styles` and report.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

const STYLES_DIR = join(process.cwd(), "webapp", "src", "styles")
const TOKENS_FILE = "tokens.css"
// The theme layer has its own namespace and its own tokens.css. It is scanned separately: a var()
// on a token the theme never declares renders as nothing, with no build error, which is how the
// theme shipped two undefined surface tokens.
const THEME_DIR = join(process.cwd(), "theme")
const THEME_TOKENS_FILE = "tokens.css"

const DECLARATION = /^\s*(--[a-z0-9-]+)\s*:/gim
const REFERENCE = /var\(\s*(--[a-z0-9-]+)/gi

/** Every `--token:` declaration in a stylesheet, including the dark block and media query. */
function declarations(source) {
  return [...source.matchAll(DECLARATION)].map((match) => match[1])
}

/** Every `var(--token)` reference in a stylesheet. */
function references(source) {
  return [...source.matchAll(REFERENCE)].map((match) => match[1])
}

/** Reads the `--simulate` argument when present; returns an empty map otherwise. */
function loadRenames(argv) {
  const index = argv.indexOf("--simulate")
  if (index === -1) return new Map()

  const path = argv[index + 1]
  if (!path) {
    console.error("check-tokens: --simulate needs a path to a JSON array of [old, new] pairs")
    process.exit(2)
  }

  const normalise = (name) => (name.startsWith("--") ? name : `--${name}`)
  let pairs
  try {
    pairs = JSON.parse(readFileSync(path, "utf8"))
  } catch (error) {
    console.error(`check-tokens: cannot read ${path}: ${error.message}`)
    process.exit(2)
  }
  if (!Array.isArray(pairs)) {
    console.error("check-tokens: --simulate expects a JSON array of [old, new] pairs")
    process.exit(2)
  }

  const renames = new Map()
  for (const pair of pairs) {
    if (!Array.isArray(pair) || pair.length !== 2) {
      console.error(`check-tokens: bad pair ${JSON.stringify(pair)}, expected [old, new]`)
      process.exit(2)
    }
    renames.set(normalise(pair[0]), pair[1] === "" ? "" : normalise(pair[1]))
  }
  return renames
}

/**
 * Applies a rename map to one stylesheet, in memory.
 *
 * Declarations are rewritten as well as references, so a renamed token stays defined and the
 * report does not drown in false `missing` rows. An empty target drops the declaration and
 * neutralises every `var()` that consumed it, which is what a real deletion looks like.
 *
 * The rename is deliberately literal: it rewrites the NAME EVERYWHERE (declaration, reference
 * and comment) instead of trying to distinguish `var(--a)` from `--a)` by trailing characters.
 * That distinction is what made an earlier revision fail silently — with the closing `)` of a
 * reference counted as part of the name, `--hs-glass` never matched inside `var(--hs-glass)`
 * and the simulation reported 0 problems for every input. A comment is rewritten too, which is
 * harmless (the checker ignores prose) and keeps the projected file honest to read.
 */
function project(source, renames) {
  if (renames.size === 0) return source

  let next = source
  for (const [from, to] of renames) {
    const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    // `(^|[^-a-z0-9])` guards the head so `--hs-accent` cannot touch `--hs-accent-fill`; the
    // tail lookahead does the same for the other direction. `)` is not in the class, so a
    // reference matches.
    const name = new RegExp(`(^|[^-a-z0-9])${escaped}(?![a-z0-9-])`, "gi")

    if (to === "") {
      // Deletion: a `--token: value;` line goes away, and every `var(--token)` that read it is
      // rewritten to a name that will not resolve. `--hs-deleted-x` is kept out of the renamed
      // declarations on purpose, so the report shows those references as MISSING — which is
      // exactly what a hand-deleted token does to a rule nobody edited.
      next = next.replace(new RegExp(`^\\s*${escaped}\\s*:[^;]*;?[ \\t]*$`, "gim"), "")
      next = next.replace(name, "$1--hs-deleted-removed")
    } else {
      next = next.replace(name, `$1${to}`)
    }
  }
  return next
}

const renames = loadRenames(process.argv)

/**
 * Self-test for the simulation, run before any real work.
 *
 * The first revision of `project()` matched token names with a trailing `(?![a-z0-9-])` guard,
 * which treated the `)` of `var(--hs-glass)` as part of the name: the rename never fired, and
 * every simulation reported "0 problems". A checker that silently passes is worse than one that
 * fails, because the output looks like a clean bill of health.
 *
 * So the simulator is proven on a pair that MUST break before it is trusted on a real one. If
 * the canary survives, the script aborts instead of printing a report nobody can rely on.
 */
function selfTest() {
  const canary = project("a { color: var(--hs-canary); }", new Map([["--hs-canary", "--hs-gone"]]))
  if (!canary.includes("var(--hs-gone)") || canary.includes("var(--hs-canary)")) {
    console.error("check-tokens: simulator self-test failed — rename did not rewrite var(--hs-canary).")
    console.error("            A simulation that reports 0 after breaking is a false pass; aborting.")
    process.exit(2)
  }

  const drop = project(":root { --hs-canary: #000; } a { color: var(--hs-canary); }", new Map([["--hs-canary", ""]]))
  if (drop.includes("--hs-canary:") || drop.includes("var(--hs-canary)")) {
    console.error("check-tokens: simulator self-test failed — deletion left the token behind.")
    process.exit(2)
  }
}

if (renames.size > 0) selfTest()

const files = readdirSync(STYLES_DIR).filter((name) => name.endsWith(".css"))
// The icon gallery lives outside styles/ but still consumes --hs-* tokens.
const gallery = "../__icon-gallery__/gallery.css"
if (existsSync(join(STYLES_DIR, gallery))) files.push(gallery)
const raw = new Map(files.map((name) => [name, readFileSync(join(STYLES_DIR, name), "utf8")]))
const sources = new Map([...raw].map(([name, source]) => [name, project(source, renames)]))

const tokensSource = sources.get(TOKENS_FILE)
if (tokensSource === undefined) {
  console.error(`check-tokens: ${TOKENS_FILE} not found in ${STYLES_DIR}`)
  process.exit(2)
}

const defined = new Set(declarations(tokensSource))

// A token referenced by another token (e.g. --hs-rail-text: calc(var(--hs-rail-gutter) ...))
// counts as a use, so references are gathered from every file including tokens.css itself.
const used = new Map()
for (const [name, source] of sources) {
  for (const token of references(source)) {
    if (!used.has(token)) used.set(token, new Set())
    used.get(token).add(name)
  }
}

const missing = [...used.keys()].filter((token) => !defined.has(token)).sort()
const unused = [...defined].filter((token) => !used.has(token)).sort()

/**
 * Tokens declared as reserved grades rather than orphaned values.
 *
 * A scale rung (a 34px title, a 48px gap, a symmetric easing curve) can be part of the design
 * system's vocabulary before any surface uses it. Those are marked in tokens.css with
 * `@reserved` in the comment above the declaration — see the `--hs-text-34` block. They are
 * listed separately from the truly unused ones so nobody has to re-derive "is this dead?" from
 * the design docs every time the check runs, and so a real orphan is not hidden among them.
 */
const reserved = new Set(
  [...tokensSource.matchAll(/@reserved[\s\S]{0,400}?(--[a-z0-9-]+)\s*:/gi)].map((match) => match[1]),
)
const reservedUnused = unused.filter((token) => reserved.has(token))
const orphaned = unused.filter((token) => !reserved.has(token))

const line = (token, where) => `  ${token.padEnd(32)} ${where}`

if (renames.size > 0) {
  console.log(`SIMULATE  ${renames.size} rename(s) applied in memory, no file was written`)
}

if (missing.length > 0) {
  console.error(`\nMISSING  ${missing.length} token(s) referenced but not defined in ${TOKENS_FILE}:`)
  for (const token of missing) console.error(line(token, [...used.get(token)].join(", ")))
  console.error("\nA var() on an undefined token renders as transparent or inherited, with no build error.")
} else {
  console.log(`MISSING  0  every var(--hs-*) resolves to a declaration in ${TOKENS_FILE}`)
}

if (reservedUnused.length > 0) {
  console.log(`\nRESERVED  ${reservedUnused.length} token(s) declared with @reserved and not yet used:`)
  for (const token of reservedUnused) console.log(line(token, TOKENS_FILE))
}

if (orphaned.length > 0) {
  console.warn(`\nUNUSED  ${orphaned.length} token(s) defined but never referenced by var():`)
  for (const token of orphaned) console.warn(line(token, TOKENS_FILE))
} else {
  console.log("UNUSED   0")
}

console.log(`\nchecked ${files.length} stylesheet(s): ${[...used.keys()].length} referenced, ${defined.size} defined`)


// ---------------------------------------------------------------- theme layer
//
// Same question for theme/: every var(--hk-*) it references must be declared in
// theme/tokens.css. Unused declarations there are not reported, because the theme is a package
// other builds consume and a token may exist for a rule this repository does not render.
const themeFiles = readdirSync(THEME_DIR).filter((name) => name.endsWith(".css"))
const themeSources = themeFiles.map((name) => [name, readFileSync(join(THEME_DIR, name), "utf8")])
const themeTokens = themeSources.find(([name]) => name === THEME_TOKENS_FILE)
if (!themeTokens) {
  console.error(`check-tokens: ${THEME_TOKENS_FILE} not found in ${THEME_DIR}`)
  process.exit(2)
}

// Declarations are collected across the whole package: components.css declares the renderer own
// --fo-* hooks locally. Comments are stripped first, and a var() with a fallback is skipped
// because the browser has something to use when the token is absent.
const themeDefined = new Set(themeSources.flatMap(([, source]) => declarations(source)))
const themeMissing = new Map()
for (const [name, source] of themeSources) {
  // Drop /* ... */ spans. The text before the first opener is kept whole, or the first character
  // of every file would be lost.
  const code = source
    .split("/*")
    .map((part, index) => (index === 0 ? part : part.slice(part.indexOf("*/") + 2)))
    .join(" ")
  let at = code.indexOf("var(--hk-")
  while (at >= 0) {
    const open = code.indexOf("(", at)
    const close = code.indexOf(")", open)
    if (close < 0) break
    const token = code.slice(open + 1, close).trim()
    const hasFallback = code.slice(open + 1, close).includes(",")
    if (!hasFallback && token.startsWith("--hk-") && !themeDefined.has(token)) {
      if (!themeMissing.has(token)) themeMissing.set(token, new Set())
      themeMissing.get(token).add(name)
    }
    at = code.indexOf("var(--hk-", close)
  }
}
const themeMissingList = [...themeMissing.keys()].sort()

if (themeMissingList.length > 0) {
  console.error(`
THEME MISSING  ${themeMissingList.length} token(s) referenced but not defined in theme/${THEME_TOKENS_FILE}:`)
  for (const token of themeMissingList) console.error(line(token, [...themeMissing.get(token)].join(", ")))
} else {
  console.log(`THEME    every var(--hk-*) resolves to a declaration in theme/${THEME_TOKENS_FILE}`)
}

process.exit(
  missing.length > 0 ||
    themeMissingList.length > 0 ||
    // Only an undeclared, unused token fails strict mode. A @reserved grade is declared on
    // purpose and reported as RESERVED; failing on it would push the next person to delete the
    // rung instead of keeping the scale whole.
    (process.argv.includes("--strict") && orphaned.length > 0)
    ? 1
    : 0,
)
