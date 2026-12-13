#!/usr/bin/env node
/**
 * Fails when the frontend or the server-rendered pages declare an ordinary CSS property inline.
 *
 * Why this exists: the document's Content-Security-Policy names `style-src 'self'` with no
 * 'unsafe-inline'. React serialises a `style` prop into a `style="…"` attribute, the browser
 * refuses it under that policy, and React drops it without an error — so the one symptom of a
 * violation is an element that quietly loses its sizes or colours. That is invisible in a diff and
 * easy to reintroduce with one `style={{ width: 120 }}`.
 *
 * What is still allowed: a style prop that declares only custom properties (`--name: value`).
 * The browser treats those as declarations a stylesheet reads, not as styling in their own right,
 * which is how the accent palette, the floating panels and the scroll thumb pass their measured
 * values through a policy that forbids inline styles.
 *
 * usage: node scripts/check-inline-styles.mjs [repositoryRoot]
 */
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"

const root = process.argv[2] ?? process.cwd()
const problems = []

/** Every .ts/.tsx file under a directory, recursively. */
function sources(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...sources(path))
    else if (path.endsWith(".ts") || path.endsWith(".tsx")) out.push(path)
  }
  return out
}

/**
 * The bodies of every `style={{ … }}` in a file.
 *
 * Braces are counted rather than matched with a regular expression: an object literal can hold
 * nested calls such as `style={{ "--x": fn({ a: 1 }) }}`, and a greedy match would run past the end
 * of the prop and read the next component as part of it.
 */
function styleObjects(text) {
  const bodies = []
  const marker = "style={{"
  let at = 0
  while ((at = text.indexOf(marker, at)) >= 0) {
    let depth = 1
    let cursor = at + marker.length
    while (cursor < text.length && depth > 0) {
      if (text[cursor] === "{") depth++
      else if (text[cursor] === "}") depth--
      cursor++
    }
    bodies.push(text.slice(at + marker.length, cursor - 1))
    at = cursor
  }
  return bodies
}

for (const file of sources(join(root, "webapp", "src"))) {
  for (const body of styleObjects(readFileSync(file, "utf8"))) {
    if (/\.\.\./.test(body)) {
      problems.push(`${relative(root, file)}: a spread hides what the style prop declares`)
      continue
    }
    for (const entry of body.split(/,(?![^()]*\))/)) {
      const key = entry.split(":")[0].trim().replace(/^["']|["']$/g, "")
      if (!key) continue
      if (!key.startsWith("--")) {
        problems.push(`${relative(root, file)}: style prop declares "${key}", which the policy blocks`)
      }
    }
  }
}

// The administrator pages are Go templates, not React: they carry the same rule as an attribute.
for (const name of ["templates.go"]) {
  const text = readFileSync(join(root, "internal", "handlers", name), "utf8")
  for (const match of text.matchAll(/style="[^"]*"/g)) {
    problems.push(`internal/handlers/${name}: ${match[0]}`)
  }
}

if (problems.length > 0) {
  console.error("[inline-styles] the policy forbids these; move them into a stylesheet or a custom property:")
  for (const problem of problems) console.error("  - " + problem)
  process.exit(1)
}
console.log("[inline-styles] no style attribute declares an ordinary CSS property")
