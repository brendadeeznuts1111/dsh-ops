/**
 * Fence-meta audit for Bun's docs: every code-fence info string across the
 * /docs/runtime pages, separated into structured fields and rendered with
 * Bun.inspect.table (the native table renderer found in the catalog).
 *
 *   bun run fences          census table (per language)
 *   bun run fences --json   machine-readable
 *
 * The docs' info-string grammar, reverse-engineered from the source:
 *   ```<language> [file] [flag...] [key="value"...]
 * e.g. `ts server.ts icon="/icons/typescript.svg"`, `ts terminal`,
 *      `ts expandable`, `toml bunfig.toml icon="settings"`.
 */

import { styleText } from "node:util"
import { DOC_PAGES } from "./api-coverage.ts"

export type FenceMeta = {
  language: string
  /** Bare token that looks like a filename (contains an extension). */
  file: string | undefined
  /** Semantic presentation layer: terminal / expandable / <ext> / <language>. */
  layer: string
  /** Bare tokens that are neither the language nor a file (e.g. terminal, expandable). */
  flags: string[]
  /** Flag tokens that look like editorial prose (capitalized, non-standard). */
  prose: string[]
  /** key="value" attributes (e.g. icon="/icons/typescript.svg"). */
  attrs: Record<string, string>
}

const EXT_LAYER: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  toml: "toml",
  json: "json",
  sh: "shell",
  css: "css",
  html: "html",
}

/** Structured flags the docs pipeline is known to use. Anything else is suspect. */
const KNOWN_FLAGS = new Set(["terminal", "expandable", "output", "results", "definitions", "collapse"])

/** Tokens that look like editorial prose: capitalized words outside the known-flag set. */
export function proseSuspect(flags: string[]): string[] {
  return flags.filter((flag) => !KNOWN_FLAGS.has(flag) && /^[A-Z]/.test(flag))
}

/** Separate one messy info string into typed fields + derived layer. */
export function parseInfo(info: string): FenceMeta {
  const tokens = info.split(/\s+/).filter((t) => t.length > 0)
  const [language = "", ...rest] = tokens
  const isAttr = (t: string): boolean => t.includes("=")
  const isFile = (t: string): boolean => !isAttr(t) && /\.[A-Za-z0-9]+$/.test(t)
  const file = rest.find(isFile)
  const flags = rest.filter((t) => !isAttr(t) && t !== file)
  const attrs: Record<string, string> = {}
  for (const t of rest.filter(isAttr)) {
    const eq = t.indexOf("=")
    attrs[t.slice(0, eq)] = t.slice(eq + 1).replaceAll('"', "")
  }
  // Layer precedence: explicit flag > file extension > the language itself.
  let layer = file !== undefined ? (EXT_LAYER[file.split(".").pop()?.toLowerCase() ?? ""] ?? "file") : language
  if (flags.includes("expandable")) layer = "expandable"
  if (flags.includes("terminal")) layer = "terminal"
  const prose = proseSuspect(flags)
  return { language, file, layer, flags, prose, attrs }
}

type LangStat = { language: string; fences: number; files: number; flags: string; attrs: string }

export async function collect(pages: readonly string[] = DOC_PAGES): Promise<{
  fences: Array<{ page: string; info: string; meta: FenceMeta }>
  stats: LangStat[]
}> {
  const mdPages = await Promise.all(
    pages.map(async (page) => {
      try {
        const res = await fetch(`https://bun.com/docs/runtime/${page}.md`)
        return { page, md: res.ok ? await res.text() : "" }
      } catch {
        return { page, md: "" }
      }
    }),
  )

  const fences: Array<{ page: string; info: string; meta: FenceMeta }> = []
  for (const { page, md } of mdPages) {
    for (const line of md.split("\n")) {
      const open = /^```(.+)$/.exec(line.trim())
      if (open === null) continue
      // Nested fences (```` wrapping ``` examples) leak backticks into the info string.
      const info = open[1].replace(/^`+/, "").trim()
      if (info.length === 0) continue
      fences.push({ page, info, meta: parseInfo(info) })
    }
  }

  const byLang = new Map<string, LangStat & { flagCounts: Map<string, number>; attrCounts: Map<string, number> }>()
  for (const f of fences) {
    const stat = byLang.get(f.meta.language) ?? {
      language: f.meta.language,
      fences: 0,
      files: 0,
      flags: "",
      attrs: "",
      flagCounts: new Map(),
      attrCounts: new Map(),
    }
    stat.fences++
    if (f.meta.file !== undefined) stat.files++
    for (const flag of f.meta.flags) stat.flagCounts.set(flag, (stat.flagCounts.get(flag) ?? 0) + 1)
    for (const key of Object.keys(f.meta.attrs)) stat.attrCounts.set(key, (stat.attrCounts.get(key) ?? 0) + 1)
    byLang.set(f.meta.language, stat)
  }
  const top = (m: Map<string, number>): string =>
    [...m.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k, n]) => `${k}×${n}`)
      .join(" ")
  const stats: LangStat[] = [...byLang.values()].map(({ flagCounts, attrCounts, ...rest }) => ({ ...rest, flags: top(flagCounts), attrs: top(attrCounts) })).sort((a, b) => b.fences - a.fences)
  return { fences, stats }
}

/** CLI entry: fetch the docs corpus, separate every fence, render the census. */
export async function run(): Promise<void> {
  const { fences, stats } = await collect()

  console.log(`parsed ${fences.length} fences across ${DOC_PAGES.length} docs pages — messy info strings separated:`)
  const sample = fences.find((f) => f.meta.file !== undefined && Object.keys(f.meta.attrs).length > 0)
  if (sample !== undefined) {
    console.log(`example: \`${sample.info}\` →`)
    console.log(Bun.inspect({ language: sample.meta.language, file: sample.meta.file, layer: sample.meta.layer, flags: sample.meta.flags, attrs: sample.meta.attrs }))
  }

  const proseFences = fences.filter((f) => f.meta.prose.length > 0)
  if (proseFences.length > 0) {
    console.log(styleText("yellow", `\n⚠️  PROSE_DETECTED — editorial text in machine-readable metadata (${proseFences.length} fences):`))
    for (const f of proseFences) {
      console.log(styleText("yellow", `  ⚠️  [${f.page}] \`${f.info}\` → prose tokens: ${f.meta.prose.join(", ")}`))
    }
  }

  console.log("\nper-language census:")
  console.log(
    Bun.inspect.table(
      stats.map((s) => ({ language: s.language, fences: s.fences, withFile: s.files, topFlags: s.flags, topAttrs: s.attrs })),
      ["language", "fences", "withFile", "topFlags", "topAttrs"],
      { colors: true },
    ),
  )

  // Combination census: language → layer → file → flag signature, most common first.
  const combos = new Map<string, number>()
  for (const f of fences) {
    const key = `[${f.meta.language}] layer=${f.meta.layer} · file=${f.meta.file ?? "none"} · flags=[${f.meta.flags.join(",") || "none"}]`
    combos.set(key, (combos.get(key) ?? 0) + 1)
  }
  const comboRows = [...combos.entries()]
    .map(([description, count]) => ({ description, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 15)
  console.log("\ntop fence patterns (combination census):")
  console.log(Bun.inspect.table(comboRows, ["description", "count"], { colors: true }))
}

if (import.meta.main) await run()
