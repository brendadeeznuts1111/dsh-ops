/**
 * Docs intelligence radar — wires the fence census, content rules,
 * cross-reference validation, and time-series delta into one command.
 *
 *   bun run ops radar          full sweep + delta vs last snapshot
 *   bun run ops radar --json   machine-readable
 *
 * Layers:
 *   P0  content rules      incomplete snippets (Bun.serve without fetch, …)
 *   P0  prose detection    editorial text in fence metadata (see fence-audit)
 *   P1  cross-reference    orphaned linked APIs · hidden implementations
 *   P3  delta              link-coverage score and set changes vs last run
 *
 * Not implemented (needs a local docs clone or upstream coordination):
 *   --fix auto-patch (Tier 3E) · ghost-import contextual glue (Tier 1B)
 */

import { styleText } from "node:util"
import { DOC_PAGES } from "./api-coverage.ts"
import { parseInfo, type FenceMeta } from "./fence-audit.ts"

const SNAPSHOT = new URL("../targets/radar.json", import.meta.url)
const APIS_MD = "https://bun.com/docs/runtime/bun-apis.md"

type Fence = { page: string; info: string; meta: FenceMeta; code: string }

/** Fence extraction that keeps the code body (nested fences: closer = same length). */
function extractFences(page: string, md: string): Fence[] {
  const lines = md.split("\n")
  const fences: Fence[] = []
  let i = 0
  while (i < lines.length) {
    const open = /^(`{3,})(.*)$/.exec(lines[i])
    if (open === null) {
      i++
      continue
    }
    const fence = open[1]
    const info = open[2].replace(/^`+/, "").trim()
    const body: string[] = []
    i++
    const close = new RegExp(`^${fence}\\s*$`)
    while (i < lines.length && !close.test(lines[i])) {
      body.push(lines[i])
      i++
    }
    i++
    if (info.length > 0) fences.push({ page, info, meta: parseInfo(info), code: body.join("\n") })
  }
  return fences
}

// --- P0: content rules -------------------------------------------------------

/** Code fences are only held to rules in code languages; terminal output is exempt. */
const CODE_LANGS = new Set(["ts", "js", "tsx", "typescript", "jsx"])

const CONTENT_RULES: Array<{ api: string; check: (code: string) => string | null }> = [
  {
    api: "Bun.serve",
    // Websocket-focused examples legitimately configure websocket: without fetch.
    check: (c) => (c.includes("websocket") ? null : c.includes("fetch") ? null : "Bun.serve without a fetch handler"),
  },
  { api: "Bun.sql", check: (c) => (c.includes("await") ? null : "Bun.sql without await — queries are async") },
]
// Bun.file is intentionally lazy ("initializing it does not read the file from
// disk" — file-io.md); consumption-free examples are documented practice, so
// no content rule for it.

function contentViolations(fence: Fence): string | null {
  if (!CODE_LANGS.has(fence.meta.language)) return null
  for (const rule of CONTENT_RULES) {
    if (fence.code.includes(rule.api)) {
      const violation = rule.check(fence.code)
      if (violation !== null) return `${rule.api}: ${violation}`
    }
  }
  return null
}

// --- P1: cross-reference -----------------------------------------------------

const SKIP_LABELS = new Set(["$", "Node-API", "import.meta"])

/** Whether an API-table label appears anywhere in the docs fence corpus. */
function usedInFences(label: string, corpus: string): boolean {
  if (SKIP_LABELS.has(label) || label.length <= 1) return true
  const needle = label.includes("readableStreamTo") ? "readableStreamTo" : label.replace(/[()`].*$/, "").trim()
  if (needle.length <= 1) return true
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  if (new RegExp(`\\b${escaped}`).test(corpus)) return true
  // Import-style demonstration: `import { RedisClient } from "bun"` — an
  // uppercase last segment is distinctive enough to count.
  const last = needle.split(".").pop() ?? ""
  if (/^[A-Z]/.test(last) && last.length >= 4) {
    return new RegExp(`\\b${last}\\b`).test(corpus)
  }
  return false
}

/** Bun.* tokens used inside fences, e.g. Bun.stripANSI. */
function fenceApiTokens(corpus: string): string[] {
  return [...new Set([...corpus.matchAll(/\bBun\.[A-Za-z_]\w+/g)].map((m) => m[0]))].sort()
}

// --- main --------------------------------------------------------------------

export async function run(args: string[] = []): Promise<void> {
  const json = args.includes("--json")

  const pages = await Promise.all(
    DOC_PAGES.map(async (page) => {
      try {
        const res = await fetch(`https://bun.com/docs/runtime/${page}.md`)
        return { page, md: res.ok ? await res.text() : "" }
      } catch {
        return { page, md: "" }
      }
    }),
  )
  const apisMd = await (await fetch(APIS_MD)).text()

  const fences = pages.flatMap((p) => extractFences(p.page, p.md))
  const corpus = fences.map((f) => `${f.info}\n${f.code}`).join("\n")

  // table linkage
  const linked = [...apisMd.matchAll(/\[`([^`]+)`\]\((\/[^)]+)\)/g)].map((m) => m[1])
  const linkLabels = new Set(linked)
  const unlinked: string[] = []
  for (const line of apisMd.split("\n")) {
    if (!line.startsWith("|") || !line.includes("`") || line.includes("---")) continue
    for (const cell of line.split("|").map((c) => c.trim())) {
      for (const m of cell.matchAll(/`([^`]+)`/g)) {
        if (!linkLabels.has(m[1]) && !unlinked.includes(m[1])) unlinked.push(m[1])
      }
    }
  }
  const linkCoverage = linked.length / (linked.length + unlinked.length)

  // P0: prose + content rules + syntax validation
  const proseFences = fences.filter((f) => f.meta.prose.length > 0)
  const violations: Array<{ page: string; info: string; violation: string }> = []
  for (const fence of fences) {
    const violation = contentViolations(fence)
    if (violation !== null) violations.push({ page: fence.page, info: fence.info, violation })
  }

  // Syntax validation: every code-language fence must transpile. Doc snippets
  // use `...` as an omission placeholder — normalized before parsing.
  const TRANSPILE: Record<string, "ts" | "tsx" | "js" | "jsx"> = {
    ts: "ts",
    typescript: "ts",
    tsx: "tsx",
    js: "js",
    jsx: "jsx",
  }
  const broken: Array<{ page: string; info: string; error: string }> = []
  for (const fence of fences) {
    const loader = TRANSPILE[fence.meta.language]
    if (loader === undefined) continue
    const code = fence.code.replace(/^[ \t]*\.\.\.[ \t]*$/gm, "null").replace(/\{\s*\.\.\.\s*\}/g, "{}")
    try {
      new Bun.Transpiler({ loader }).transformSync(code)
    } catch (error) {
      broken.push({ page: fence.page, info: fence.info, error: String(error).split("\n")[0] })
    }
  }

  // P1: cross-reference
  const orphaned = linked.filter((label) => !usedInFences(label, corpus))
  const tableTokens = new Set([...linked, ...unlinked].map((t) => t.replace(/[()`*].*$/, "").trim()))
  const hidden = fenceApiTokens(corpus).filter((token) => ![...tableTokens].some((t) => token === t || token.startsWith(`${t}.`) || t.startsWith(`${token}.`)))

  // P3: delta vs snapshot
  const stored = (await Bun.file(SNAPSHOT)
    .json()
    .catch(() => null)) as null | {
    fetchedAt: string
    linkCoverage: number
    prose: string[]
    orphaned: string[]
    hidden: string[]
    contentViolations: string[]
    fenceCount: number
  }

  const current = {
    fetchedAt: new Date().toISOString(),
    linkCoverage,
    prose: proseFences.map((f) => `${f.page} :: ${f.info}`),
    orphaned,
    hidden,
    contentViolations: violations.map((v) => `${v.page} :: ${v.violation}`),
    brokenSyntax: broken.map((b) => `${b.page} :: ${b.info} :: ${b.error}`),
    fenceCount: fences.length,
  }
  await Bun.write(SNAPSHOT, JSON.stringify(current, null, 2))

  const pct = (n: number): string => `${(n * 100).toFixed(1)}%`

  if (json) {
    console.log(
      JSON.stringify(
        {
          ...current,
          deltas:
            stored === null
              ? null
              : {
                  newProse: current.prose.filter((p) => !stored.prose.includes(p)),
                  resolvedProse: stored.prose.filter((p) => !current.prose.includes(p)),
                  linkCoverageDelta: current.linkCoverage - stored.linkCoverage,
                },
        },
        null,
        2,
      ),
    )
    return
  }

  console.log(`radar: ${fences.length} fences across ${pages.filter((p) => p.md.length > 0).length} pages`)

  if (broken.length > 0) {
    console.log(styleText("red", `\n💥 broken examples — fail Bun.Transpiler parsing (${broken.length}):`))
    for (const b of broken) console.log(styleText("red", `  💥 [${b.page}] \`${b.info}\` → ${b.error.slice(0, 120)}`))
  } else {
    console.log(styleText("green", "\n✅ syntax validation: every code fence transpiles"))
  }

  if (violations.length > 0) {
    console.log(styleText("red", `\n🚨 content-rule violations (${violations.length}):`))
    for (const v of violations) console.log(styleText("red", `  🚨 [${v.page}] ${v.info} → ${v.violation}`))
  } else {
    console.log(styleText("green", "\n✅ content rules: no incomplete snippets"))
  }

  if (proseFences.length > 0) {
    console.log(styleText("yellow", `\n⚠️  prose in metadata (${proseFences.length}):`))
    for (const f of proseFences) console.log(`  ⚠️  [${f.page}] \`${f.info}\` → ${f.meta.prose.join(", ")}`)
    if (stored !== null) {
      const newProse = current.prose.filter((p) => !stored.prose.includes(p))
      const resolved = stored.prose.filter((p) => !current.prose.includes(p))
      for (const p of newProse) console.log(styleText("red", `  🚨 NEW since last run: ${p}`))
      for (const p of resolved) console.log(styleText("green", `  ✅ resolved since last run: ${p}`))
    }
  }

  console.log(`\ncross-reference (${linked.length} linked / ${unlinked.length} unlinked):`)
  if (orphaned.length > 0) {
    console.log(`  📄 orphaned — linked but never demonstrated in any fence:`)
    for (const label of orphaned) console.log(`      ${label}`)
  } else {
    console.log("  ✅ every linked API is demonstrated somewhere")
  }
  if (hidden.length > 0) {
    console.log(`  🫥 hidden — used in fences but absent from the API table:`)
    for (const token of hidden) console.log(`      ${token}`)
  } else {
    console.log("  ✅ no hidden implementations")
  }

  if (stored !== null) {
    console.log(`\ndelta vs ${stored.fetchedAt}:`)
    console.log(`  link coverage ${pct(stored.linkCoverage)} → ${pct(linkCoverage)} (${linkCoverage >= stored.linkCoverage ? "+" : ""}${pct(linkCoverage - stored.linkCoverage)})`)
    console.log(`  fences ${stored.fenceCount} → ${fences.length}`)
  }
  console.log(`snapshot: ${SNAPSHOT.pathname}`)
}

if (import.meta.main) await run()
