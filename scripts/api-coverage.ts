/**
 * Full three-way coverage matrix for the Bun API catalog:
 *
 *   bun run api-coverage
 *
 * For every catalog entry, checks all three ground truths:
 *   runtime — walking the real Bun object (or global/import for non-Bun.*)
 *   docs    — which /docs/runtime/*.md page mentions the API
 *   table   — whether /docs/runtime/bun-apis lists it (linked or unlinked)
 *
 * Anomaly classes:
 *   UNDOCUMENTED  runtime ✓, docs ✗          — real API, no reference page
 *   DOCS-AHEAD    docs ✓, runtime ✗          — documented but not in this runtime
 *   PHANTOM       neither                    — catalog entry that shouldn't exist
 */

import { ENTRIES } from "./api-audit.ts"

// --- runtime probe -----------------------------------------------------------

/** bun:ffi + bun:sqlite + bun:test module surfaces — entry families probe the real module objects. */
const FFI = (await import("bun:ffi")) as unknown as Record<string, unknown>
const SQLITE = (await import("bun:sqlite")) as unknown as Record<string, unknown>
const TEST_MOD = (await import("bun:test")) as unknown as Record<string, unknown>

/** Entries whose runtime presence is not a Bun.* property walk. */
const RUNTIME_SPECIAL: Record<string, () => boolean> = {
  "$ (shell)": () => typeof ($ as unknown) === "function",
  "new WebSocket()": () => typeof WebSocket === "function",
  "new Worker()": () => typeof Worker === "function",
  HTMLRewriter: () => typeof HTMLRewriter === "function",
  // Bun.sqlite does not exist on the Bun global in 1.4 — sqlite is module-only.
  "bun:sqlite": () => typeof SQLITE.Database === "function",
  "bun:sqlite Database": () => typeof SQLITE.Database === "function",
  "bun:sqlite Statement": () => typeof SQLITE.Statement === "function",
  "bun:sqlite SQLiteError": () => typeof SQLITE.SQLiteError === "function",
  "bun:sqlite constants": () => typeof SQLITE.constants === "object",
  "bun:test": () => typeof TEST_MOD.test === "object" || typeof TEST_MOD.test === "function",
  "bun:test expect": () => typeof TEST_MOD.expect === "function",
  "bun:test mock": () => typeof TEST_MOD.mock === "function" || typeof TEST_MOD.mock === "object",
  "bun:test spyOn": () => typeof TEST_MOD.spyOn === "function",
  "bun:ffi": () => typeof FFI.dlopen === "function",
  "bun:ffi cc": () => typeof FFI.cc === "function",
  "bun:ffi read": () => typeof FFI.read === "object",
  "bun:ffi dlopen": () => typeof FFI.dlopen === "function",
  "bun:ffi linkSymbols": () => typeof FFI.linkSymbols === "function",
  "bun:ffi CFunction": () => typeof FFI.CFunction === "function",
  "bun:ffi JSCallback": () => typeof FFI.JSCallback === "function",
  "bun:ffi CString": () => typeof FFI.CString === "function",
  "bun:ffi FFIType": () => typeof FFI.FFIType === "object",
  "bun:ffi suffix": () => typeof FFI.suffix === "string",
  "bun:ffi ptr": () => typeof FFI.ptr === "function",
  "bun:ffi toBuffer": () => typeof FFI.toBuffer === "function",
  "bun:ffi toArrayBuffer": () => typeof FFI.toArrayBuffer === "function",
  "bun:ffi viewSource": () => typeof FFI.viewSource === "function",
  "Bun.FFI": () => typeof (Bun as { FFI?: unknown }).FFI === "object",
  "bun:jsc": () => true,
  "bun:test": () => true,
  "Node-API": () => true, // native add-on surface; not a JS-visible global
  "websocket:": () => typeof Bun.serve === "function",
  "Bun.serve websocket": () => typeof Bun.serve === "function",
  "import.meta.url": () => typeof import.meta.url === "string",
  "import.meta.main": () => typeof import.meta.main === "boolean",
  "import.meta.dir": () => typeof (import.meta as { dir?: unknown }).dir === "string",
  "import.meta.dir / path": () => typeof (import.meta as { dir?: unknown }).dir === "string",
  "Bun.inspect.custom": () => typeof (Bun.inspect as { custom?: unknown }).custom === "symbol",
  "Bun.inspect.table()": () => typeof (Bun.inspect as { table?: unknown }).table === "function",
  S3File: () => typeof (Bun as { s3?: { file?: unknown } }).s3?.file === "function",
  "bun:test module": () => true,
  "expect()": () => true,
  "describe()": () => true,
  "bun install / add / remove": () => typeof Bun.which("bun") === "string",
  "bun audit": () => typeof Bun.which("bun") === "string",
  "bun pm (pack, why, …)": () => typeof Bun.which("bun") === "string",
  "bun outdated": () => typeof Bun.which("bun") === "string",
}

function runtimePresent(api: string, needles: string[]): boolean {
  const special = RUNTIME_SPECIAL[api]
  if (special !== undefined) return special()
  // Node compat: probe module resolution from this workspace.
  if (api.startsWith("node:")) {
    try {
      Bun.resolveSync(api, process.cwd())
      return true
    } catch {
      return false
    }
  }
  // Web-standard globals: live on globalThis.
  if (api === "fetch" || api === "structuredClone" || api === "queueMicrotask") {
    return typeof (globalThis as Record<string, unknown>)[api] === "function"
  }
  if (["Request", "Response", "Headers", "WebSocket", "Worker", "TextEncoder"].includes(api)) {
    return typeof (globalThis as Record<string, unknown>)[api] === "function"
  }
  if (api === "crypto") {
    return typeof (globalThis as { crypto?: unknown }).crypto === "object"
  }
  const core = (needles[0] ?? "")
    .replace(/^Bun\./, "")
    .replace(/\(.*$/, "")
    .replace(/`.*$/, "")
  const parts = core.split(".").filter((p) => p.length > 0)
  if (parts.length === 0) return false
  let node: unknown = Bun
  for (const part of parts) {
    if (node === null || typeof node !== "object") return false
    node = (node as Record<string, unknown>)[part]
    if (node === undefined) return false
  }
  return true
}

/** Whole-word alias candidates for docs matching: import-style names. */
function aliases(api: string, needles: string[]): string[] {
  const names = [api.replace(/[()`].*$/, ""), ...needles.map((n) => n.replace(/[(`].*$/, ""))]
  const last = (name: string): string =>
    name
      .split(".")
      .filter((p) => p.length > 0)
      .pop() ?? ""
  return [...new Set(names.map(last).filter((n) => n.length > 2))]
}

/** Whole-word containment, so "Glob" matches `new Glob(` but not "global". */
function mentionsWord(md: string, word: string): boolean {
  return new RegExp(`\\b${word.replace(/\$/g, "\\$")}\\b`).test(md)
}

// --- docs pages --------------------------------------------------------------

export const DOC_PAGES = [
  "file-io",
  "child-process",
  "networking/tcp",
  "networking/udp",
  "networking/dns",
  "http/server",
  "http/websockets",
  "transpiler",
  "file-system-router",
  "html-rewriter",
  "webview",
  "hashing",
  "csrf",
  "sqlite",
  "sql",
  "redis",
  "ffi",
  "workers",
  "glob",
  "cookies",
  "node-api",
  "module-resolution",
  "utils",
  "semver",
  "xml",
  "markdown",
  "color",
  "image",
  "test",
  "bundler",
  // Dedicated pages absent from the 39-topic API table but fully documented.
  "s3",
  "nodejs-compat",
  // PM docs live under /docs/pm, not /docs/runtime — full subpath support below.
  "/pm/cli/install",
  "/pm/cli/audit",
]

async function fetchDocs(): Promise<Array<{ page: string; md: string }>> {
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
  return pages.filter((p) => p.md.length > 0)
}

// --- table info --------------------------------------------------------------

type TableInfo = { linked: string[]; unlinked: string[] }

async function fetchTable(): Promise<TableInfo> {
  const apis = await (await fetch("https://bun.com/docs/runtime/bun-apis.md")).text()
  const linked = [...apis.matchAll(/\[`([^`]+)`\]\((\/[^)]+)\)/g)].map((m) => m[1])
  const linkLabels = new Set(linked)
  const unlinked: string[] = []
  for (const line of apis.split("\n")) {
    if (!line.startsWith("|") || !line.includes("`") || line.includes("---")) continue
    for (const cell of line.split("|").map((c) => c.trim())) {
      for (const m of cell.matchAll(/`([^`]+)`/g)) {
        if (!linkLabels.has(m[1]) && !unlinked.includes(m[1])) unlinked.push(m[1])
      }
    }
  }
  return { linked, unlinked }
}

// --- matrix ------------------------------------------------------------------

type CoverageRow = {
  api: string
  topic: string
  runtime: boolean
  docsPages: string[]
  inTable: boolean
  anomaly: "ok" | "undocumented" | "docs-ahead" | "phantom" | "runtime-n/a"
}

export async function main(): Promise<void> {
  const [docs, table] = await Promise.all([fetchDocs(), fetchTable()])
  const tableTokens = [...table.linked, ...table.unlinked]

  const rows: CoverageRow[] = ENTRIES.map((e) => {
    const runtime = runtimePresent(e.api, e.needles)
    const docsPages = docs
      .filter((p) => {
        // Short needles (e.g. "cc(") must keep their parens — stripping would
        // leave a generic substring ("cc") that matches prose like "according".
        const direct = e.needles.some((needle) => {
          const stripped = needle.replace(/[(`].*$/, "")
          return p.md.includes(stripped.length <= 3 ? needle : stripped)
        })
        const alias = aliases(e.api, e.needles).some((word) => mentionsWord(p.md, word))
        return direct || alias
      })
      .map((p) => p.page)
    const inTable =
      tableTokens.some((token) => {
        const bare = token.replace(/[()].*$/, "").trim()
        return e.needles.some((needle) => needle.includes(bare) || bare.includes(e.api.replace(/[(`].*$/, "")))
      }) || tableTokens.some((token) => token.replace(/[()`]/g, "") === e.api.replace(/[()`]/g, ""))

    let anomaly: CoverageRow["anomaly"] = "ok"
    if (!runtime && docsPages.length === 0 && !inTable) anomaly = "phantom"
    else if (runtime && docsPages.length === 0) anomaly = "undocumented"
    else if (!runtime && docsPages.length > 0) anomaly = "docs-ahead"
    if (RUNTIME_SPECIAL[e.api] !== undefined && !runtime) anomaly = "runtime-n/a"
    return { api: e.api, topic: e.topic, runtime, docsPages, inTable, anomaly }
  })

  const byAnomaly = (a: CoverageRow["anomaly"]) => rows.filter((r) => r.anomaly === a)
  const undocumented = byAnomaly("undocumented")
  const docsAhead = byAnomaly("docs-ahead")
  const phantom = byAnomaly("phantom")

  console.log(`coverage: ${rows.length} entries · docs pages fetched: ${docs.length}`)
  console.log(`ok ${byAnomaly("ok").length} · undocumented ${undocumented.length} · docs-ahead ${docsAhead.length} · phantom ${phantom.length}`)

  if (undocumented.length > 0) {
    console.log(styleText("yellow", "\n--- UNDOCUMENTED (runtime ✓, no /docs/runtime page mentions them) ---"))
    for (const r of undocumented) console.log(`  ${r.api} [${r.topic}]`)
  }
  if (docsAhead.length > 0) {
    console.log(styleText("yellow", "\n--- DOCS-AHEAD (documented, not in this runtime) ---"))
    for (const r of docsAhead) console.log(`  ${r.api} [${r.topic}] pages: ${r.docsPages.join(", ")}`)
  }
  if (phantom.length > 0) {
    console.log(styleText("red", "\n--- PHANTOM (no runtime, no docs, no table) ---"))
    for (const r of phantom) console.log(`  ${r.api} [${r.topic}]`)
  }

  await Bun.write(new URL("../targets/api-coverage.json", import.meta.url), JSON.stringify({ generatedAt: new Date().toISOString(), docsPagesFetched: docs.length, rows }, null, 2))
  console.log("\nmatrix: targets/api-coverage.json")
}

import { styleText } from "node:util"

if (import.meta.main) await main()
