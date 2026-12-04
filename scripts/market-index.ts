/**
 * Verify a plugin-market index the way the Discover tab does: load the
 * harness's own format-1 parser, validate the document, and print the install
 * spec every entry resolves to.
 *
 *   bun run market:index                       published Sportsdesk catalog
 *   bun run market:index <url|file>            any index source
 *   bun run market:index --json <url|file>     machine-readable result
 *
 * Piping the JSON through `bun run` needs `--silent` (bun prints its own banner
 * first): `bun run --silent market:index --json | jq .valid`.
 *
 * The parse is the host's, not a local reimplementation: `parseMarketIndex` and
 * `marketInstallTarget` are imported from the harness checkout
 * ($DSH_HARNESS_ROOT/packages/util/plugin-market-index). A missing checkout is
 * reported as unavailable, never as an empty catalog.
 *
 * Exit: 0 valid, 1 invalid document, 2 usage or parser unavailable.
 */

import { readFile } from "node:fs/promises"
import { errorMessage } from "./errors.ts"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { styleText } from "node:util"
import { HARNESS_WEB_ROOT } from "./harness-paths.ts"

const DEFAULT_INDEX_URL =
  "https://raw.githubusercontent.com/bw496915-cmyk/Sports-desk-ops/main/market/index.json"

const PARSER_ENTRY = join(HARNESS_WEB_ROOT, "packages/util/plugin-market-index/src/index.ts")

type ParsedVersion = {
  version: string
  publishTimestamp: number
  source: { type: "npm" | "git", commit?: string, path?: string }
  engines?: { dsh?: string }
}

type ParsedPlugin = { name: string, versions: ParsedVersion[] }

type ParsedIndex = { title: { en?: string }, plugins: ParsedPlugin[] }

type InstallTarget = { spec: string, registry?: string }

/** The harness parser surface this script relies on; resolved at run time from the checkout. */
type ParserModule = {
  parseMarketIndex: (value: unknown, indexUrl: string) => ParsedIndex
  marketInstallTarget: (name: string, version: ParsedVersion) => InstallTarget
}

type Report = {
  target: string
  source: "url" | "file"
  valid: boolean
  format?: 1
  title?: string
  plugins?: Array<{
    name: string
    version: string
    engines?: string
    source: string
    install: string
    pinned: boolean
  }>
  error?: { path: string, reason: string }
}

/** A validation failure carries the JSON path and rule; anything else is a transport or parser problem. */
function validationFailure(error: unknown): { path: string, reason: string } | undefined {
  if (typeof error !== "object" || error === null) return undefined
  if (!("path" in error) || !("reason" in error)) return undefined
  const { path, reason } = error
  if (typeof path !== "string" || typeof reason !== "string") return undefined
  return { path, reason }
}

async function loadParser(): Promise<ParserModule | undefined> {
  try {
    const module: unknown = await import(pathToFileURL(PARSER_ENTRY).href)
    if (typeof module !== "object" || module === null) return undefined
    const { parseMarketIndex, marketInstallTarget } = module as Partial<ParserModule>
    if (typeof parseMarketIndex !== "function" || typeof marketInstallTarget !== "function") return undefined
    return { parseMarketIndex, marketInstallTarget }
  } catch {
    return undefined
  }
}

async function readTarget(target: string): Promise<{ body: string, indexUrl: string, source: "url" | "file" }> {
  if (/^https?:\/\//u.test(target)) {
    const response = await fetch(target, { headers: { "cache-control": "no-cache" } })
    if (!response.ok) throw new Error(`${target} returned HTTP ${String(response.status)}`)
    return { body: await response.text(), indexUrl: target, source: "url" }
  }
  return { body: await readFile(target, "utf8"), indexUrl: pathToFileURL(target).href, source: "file" }
}

function describe(plugin: ParsedPlugin, line: ParsedVersion, parser: ParserModule): NonNullable<Report["plugins"]>[number] {
  const install = parser.marketInstallTarget(plugin.name, line)
  return {
    name: plugin.name,
    version: line.version,
    ...line.engines?.dsh === undefined ? {} : { engines: line.engines.dsh },
    source: line.source.type === "git"
      ? `git ${(line.source.commit ?? "").slice(0, 8)} ${line.source.path ?? "."}`.trim()
      : "npm",
    install: install.spec,
    pinned: line.source.type === "npm" || /^[0-9a-f]{40}$/u.test(line.source.commit ?? ""),
  }
}

async function inspect(target: string): Promise<Report> {
  const { body, indexUrl, source } = await readTarget(target)
  const parser = await loadParser()
  if (parser === undefined) throw new Error(`parser unavailable: ${PARSER_ENTRY} (set DSH_HARNESS_ROOT)`)

  let value: unknown
  try {
    value = JSON.parse(body)
  } catch (error) {
    return {
      target, source, valid: false,
      error: { path: "$", reason: `must be JSON: ${errorMessage(error)}` },
    }
  }

  let index: ParsedIndex
  try {
    index = parser.parseMarketIndex(value, indexUrl)
  } catch (error) {
    const failure = validationFailure(error)
    if (failure === undefined) throw error
    return { target, source, valid: false, error: failure }
  }

  return {
    target,
    source,
    valid: true,
    format: 1,
    title: index.title.en ?? "",
    plugins: index.plugins.map(plugin => {
      const [latest] = plugin.versions
      if (latest === undefined) throw new Error(`${plugin.name}: validated index carries no version`)
      return describe(plugin, latest, parser)
    }),
  }
}

function print(report: Report): void {
  if (!report.valid) {
    console.error(`${styleText("red", "INVALID")} ${report.target}`)
    console.error(`  ${report.error?.path}: ${report.error?.reason}`)
    return
  }
  const unpinned = report.plugins?.filter(plugin => !plugin.pinned) ?? []
  console.log(
    `${styleText("green", "VALID")} format ${String(report.format)} — ${report.title} — ${String(report.plugins?.length ?? 0)} plugins`,
  )
  for (const plugin of report.plugins ?? []) {
    const engines = plugin.engines === undefined ? "" : styleText("dim", `  dsh ${plugin.engines}`)
    console.log(`  ${plugin.name}@${plugin.version}${engines}`)
    console.log(`    ${styleText("dim", plugin.install)}`)
  }
  if (unpinned.length > 0) {
    console.error(`${styleText("yellow", "WARN")} ${String(unpinned.length)} entr(ies) not pinned to a 40-hex commit: ${unpinned.map(plugin => plugin.name).join(", ")}`)
  }
}

async function main(argv: string[]): Promise<number> {
  const json = argv.includes("--json")
  const positional = argv.filter(argument => !argument.startsWith("--"))
  if (positional.length > 1) {
    console.error("usage: bun run market:index [--json] [<index-url|index-file>]")
    return 2
  }
  const target = positional[0] ?? DEFAULT_INDEX_URL
  let report: Report
  try {
    report = await inspect(target)
  } catch (error) {
    console.error(`${styleText("red", "UNAVAILABLE")} ${errorMessage(error)}`)
    return 2
  }
  if (json) console.log(JSON.stringify(report, null, 2))
  else print(report)
  return report.valid ? 0 : 1
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
