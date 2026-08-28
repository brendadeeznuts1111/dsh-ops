/**
 * Dynamic audit of the Bun API catalog against this workspace — one entry per
 * API from the official bun-apis table (39 topics). Status is computed at run
 * time by scanning the source tree; it is documentation and a portability lint
 * in one table:
 *
 *   USED n     the API appears in n Bun-context files (scripts/, tests/)
 *   VIOLATION  the API appears in a host-loaded module (Node runtime) — the
 *              dsh-ops AGENTS.md portability rule forbids Bun.* there
 *   —          unused
 *
 *   bun run api-audit        human table
 *   bun run api-audit --json machine-readable
 *
 * Deviations from the official count (documented, not oversights):
 * - `Bun.serve` is listed once (HTTP Server); the WebSockets topic's second
 *   entry is the `websocket` serve config, not a second Bun.serve.
 * - `Bun.readableStreamTo*()` umbrella is dropped; the five named exports are
 *   individual entries.
 * - `import.meta` splits into standard members (url/main — portable) and
 *   Bun-only members (dir/path — violation lane), because they have opposite
 *   portability.
 * - Grounding (mechanically verified against the raw .md sources, see
 *   scripts/docs-drift.ts): 61 table entries link into /docs/runtime, 27 do
 *   not (bun:jsc links into /reference; new WebSocket() is a web standard).
 *   The unlinked set: Bun.stdin/stdout/stderr, Bun.sha, Bun.sql tagged,
 *   Bun.redis, Bun.dns.prefetch, Bun.dns.getCacheStats, Bun.deepMatch,
 *   Bun.indexOfLine, the four zstd* helpers, the five named
 *   readableStreamTo* exports, the memory trio, Bun.mmap, Bun.gc, and
 *   Bun.generateHeapSnapshot. utils.md documents 28 sections — the zstd and
 *   readableStreamTo* families are fully documented there (unlinked ≠
 *   undocumented), while sha, deepMatch, indexOfLine, and the memory/low-level
 *   trios have no utils.md section. The table additionally omits five
 *   documented APIs (openInEditor, stripANSI, wrapAnsi, readableStreamToText,
 *   readableStreamToArrayBuffer) — curated subset in both directions.
 */

import { styleText } from "node:util"

export type ApiEntry = {
  topic: string
  api: string
  needles: string[]
  /** Web-standard members: never violate host portability. */
  portable?: boolean
}

type Topic = { topic: string; entries: ApiEntry[] }

function entry(topic: string, api: string, needles: string[], portable?: boolean): ApiEntry {
  return { topic, api, needles, portable }
}

function topic(topic: string, entries: ApiEntry[]): Topic {
  return { topic, entries }
}

export const TOPICS: Topic[] = [
  topic("HTTP Server", [entry("HTTP Server", "Bun.serve", ["Bun.serve"])]),
  topic("Shell", [entry("Shell", "$ (shell)", ["$`"])]),
  topic("Bundler", [entry("Bundler", "Bun.build", ["Bun.build"])]),
  topic("File I/O", [
    entry("File I/O", "Bun.file", ["Bun.file"]),
    entry("File I/O", "Bun.write", ["Bun.write"]),
    entry("File I/O", "Bun.stdin", ["Bun.stdin"]),
    entry("File I/O", "Bun.stdout", ["Bun.stdout"]),
    entry("File I/O", "Bun.stderr", ["Bun.stderr"]),
  ]),
  topic("Child Processes", [
    entry("Child Processes", "Bun.spawn", ["Bun.spawn("]),
    entry("Child Processes", "Bun.spawnSync", ["Bun.spawnSync"]),
    entry("Child Processes", "Bun.Terminal (PTY)", ["Bun.Terminal"]),
  ]),
  topic("TCP Sockets", [
    entry("TCP Sockets", "Bun.listen", ["Bun.listen"]),
    entry("TCP Sockets", "Bun.connect", ["Bun.connect"]),
  ]),
  topic("UDP Sockets", [entry("UDP Sockets", "Bun.udpSocket", ["Bun.udpSocket"])]),
  topic("WebSockets", [
    entry("WebSockets", "new WebSocket()", ["new WebSocket("]),
    entry("WebSockets", "Bun.serve websocket", ["websocket:"]),
  ]),
  topic("Transpiler", [entry("Transpiler", "Bun.Transpiler", ["Bun.Transpiler"])]),
  topic("Routing", [entry("Routing", "Bun.FileSystemRouter", ["Bun.FileSystemRouter"])]),
  topic("Streaming HTML", [entry("Streaming HTML", "HTMLRewriter", ["HTMLRewriter"])]),
  topic("Headless Browser", [entry("Headless Browser", "Bun.WebView", ["Bun.WebView"])]),
  topic("Hashing", [
    entry("Hashing", "Bun.password", ["Bun.password"]),
    entry("Hashing", "Bun.hash", ["Bun.hash("]),
    entry("Hashing", "Bun.CryptoHasher", ["Bun.CryptoHasher"]),
    entry("Hashing", "Bun.sha", ["Bun.sha("]),
    // Typed hash-algorithm constants (bun.d.ts): SHA-2 family + SHA-1/MD.
    entry("Hashing", "SHA-2 constants", ["Bun.SHA224", "Bun.SHA256", "Bun.SHA384", "Bun.SHA512", "Bun.SHA512_256"]),
    entry("Hashing", "SHA-1 / MD constants", ["Bun.SHA1", "Bun.MD4", "Bun.MD5"]),
  ]),
  topic("CSRF Protection", [
    entry("CSRF Protection", "Bun.CSRF.generate", ["Bun.CSRF.generate"]),
    entry("CSRF Protection", "Bun.CSRF.verify", ["Bun.CSRF.verify"]),
  ]),
  topic("SQLite", [
    entry("SQLite", "bun:sqlite", ["bun:sqlite"]),
    entry("SQLite", "bun:sqlite Database", ["new Database("]),
    entry("SQLite", "bun:sqlite Statement", ["Statement"]),
    entry("SQLite", "bun:sqlite SQLiteError", ["SQLiteError"]),
    entry("SQLite", "bun:sqlite constants", ["SQLITE_"]),
  ]),
  topic("SQL Client", [
    entry("SQL Client", "Bun.SQL", ["Bun.SQL"]),
    entry("SQL Client", "Bun.sql (tagged)", ["Bun.sql`"]),
    entry("SQL Client", "Bun.postgres", ["Bun.postgres"]),
  ]),
  topic("Redis (Valkey) Client", [
    entry("Redis (Valkey) Client", "Bun.RedisClient", ["Bun.RedisClient"]),
    entry("Redis (Valkey) Client", "Bun.redis", ["Bun.redis"]),
  ]),
  topic("FFI (Foreign Function Interface)", [
    entry("FFI (Foreign Function Interface)", "bun:ffi", ["bun:ffi"]),
    entry("FFI (Foreign Function Interface)", "Bun.FFI", ["Bun.FFI"]),
    entry("FFI (Foreign Function Interface)", "bun:ffi dlopen", ["dlopen"]),
    entry("FFI (Foreign Function Interface)", "bun:ffi linkSymbols", ["linkSymbols"]),
    entry("FFI (Foreign Function Interface)", "bun:ffi CFunction", ["CFunction"]),
    entry("FFI (Foreign Function Interface)", "bun:ffi JSCallback", ["JSCallback"]),
    entry("FFI (Foreign Function Interface)", "bun:ffi CString", ["CString"]),
    entry("FFI (Foreign Function Interface)", "bun:ffi FFIType", ["FFIType"]),
    entry("FFI (Foreign Function Interface)", "bun:ffi suffix", ["suffix"]),
    entry("FFI (Foreign Function Interface)", "bun:ffi ptr", ["ptr("]),
    entry("FFI (Foreign Function Interface)", "bun:ffi toBuffer", ["toBuffer"]),
    entry("FFI (Foreign Function Interface)", "bun:ffi toArrayBuffer", ["toArrayBuffer"]),
    entry("FFI (Foreign Function Interface)", "bun:ffi viewSource", ["viewSource"]),
    entry("FFI (Foreign Function Interface)", "bun:ffi cc", ["cc("]),
    entry("FFI (Foreign Function Interface)", "bun:ffi read", ["read.i8"]),
  ]),
  topic("DNS", [
    entry("DNS", "Bun.dns.lookup", ["Bun.dns.lookup"]),
    entry("DNS", "Bun.dns.prefetch", ["Bun.dns.prefetch"]),
    entry("DNS", "Bun.dns.getCacheStats", ["Bun.dns.getCacheStats"]),
  ]),
  topic("Testing", [
    entry("Testing", "bun:test", ["bun:test"]),
    entry("Testing", "bun:test expect", ["expect("]),
    entry("Testing", "bun:test mock", ["mock("]),
    entry("Testing", "bun:test spyOn", ["spyOn("]),
  ]),
  topic("Workers", [
    entry("Workers", "new Worker()", ["new Worker("]),
    entry("Workers", "Bun.isMainThread", ["Bun.isMainThread"]),
  ]),
  topic("Module Loaders", [entry("Module Loaders", "Bun.plugin", ["Bun.plugin"])]),
  topic("Glob", [entry("Glob", "Bun.Glob", ["Bun.Glob"])]),
  topic("Cookies", [
    entry("Cookies", "Bun.Cookie", ["Bun.Cookie."]),
    entry("Cookies", "Bun.CookieMap", ["Bun.CookieMap"]),
  ]),
  topic("Node-API", [entry("Node-API", "Node-API", ["Node-API"])]),
  topic("import.meta", [
    entry("import.meta", "import.meta.url", ["import.meta.url"], true),
    entry("import.meta", "import.meta.main", ["import.meta.main"], true),
    entry("import.meta", "import.meta.dir / path", ["import.meta.dir", "import.meta.path"]),
  ]),
  topic("Utilities", [
    entry("Utilities", "Bun.version", ["Bun.version"]),
    entry("Utilities", "Bun.revision", ["Bun.revision"]),
    entry("Utilities", "Bun.env", ["Bun.env"]),
    entry("Utilities", "Bun.main", ["Bun.main"]),
    // Documented on /docs/runtime/utils but absent from the API table.
    entry("Utilities", "Bun.openInEditor()", ["Bun.openInEditor"]),
    entry("Utilities", "Bun.stripANSI()", ["Bun.stripANSI"]),
    entry("Utilities", "Bun.wrapAnsi()", ["Bun.wrapAnsi"]),
  ]),
  topic("Sleep & Timing", [
    entry("Sleep & Timing", "Bun.cron()", ["Bun.cron("]),
    entry("Sleep & Timing", "Bun.sleep()", ["Bun.sleep("]),
    entry("Sleep & Timing", "Bun.sleepSync()", ["Bun.sleepSync"]),
    entry("Sleep & Timing", "Bun.nanoseconds()", ["Bun.nanoseconds"]),
  ]),
  topic("Random & UUID", [
    entry("Random & UUID", "Bun.randomUUIDv7()", ["Bun.randomUUIDv7"]),
    entry("Random & UUID", "Bun.randomUUIDv5()", ["Bun.randomUUIDv5"]),
  ]),
  topic("System & Environment", [
    entry("System & Environment", "Bun.which()", ["Bun.which"]),
    entry("System & Environment", "Bun.argv", ["Bun.argv"]),
    entry("System & Environment", "Bun.secrets", ["Bun.secrets"]),
    entry("System & Environment", "Bun.enableANSIColors", ["Bun.enableANSIColors"]),
    entry("System & Environment", "Bun.isStandaloneExecutable", ["Bun.isStandaloneExecutable"]),
    entry("System & Environment", "Bun.embeddedFiles", ["Bun.embeddedFiles"]),
  ]),
  topic("Comparison & Inspection", [
    entry("Comparison & Inspection", "Bun.peek()", ["Bun.peek"]),
    entry("Comparison & Inspection", "Bun.deepEquals()", ["Bun.deepEquals"]),
    entry("Comparison & Inspection", "Bun.deepMatch", ["Bun.deepMatch"]),
    entry("Comparison & Inspection", "Bun.inspect()", ["Bun.inspect("]),
    // Per-member: utils.md documents custom and table as their own sections.
    entry("Comparison & Inspection", "Bun.inspect.custom", ["Bun.inspect.custom"]),
    entry("Comparison & Inspection", "Bun.inspect.table()", ["Bun.inspect.table"]),
  ]),
  topic("String & Text Processing", [
    entry("String & Text Processing", "Bun.escapeHTML()", ["Bun.escapeHTML"]),
    entry("String & Text Processing", "Bun.stringWidth()", ["Bun.stringWidth"]),
    entry("String & Text Processing", "Bun.sliceAnsi()", ["Bun.sliceAnsi"]),
    entry("String & Text Processing", "Bun.indexOfLine", ["Bun.indexOfLine"]),
  ]),
  topic("URL & Path Utilities", [
    entry("URL & Path Utilities", "Bun.fileURLToPath()", ["Bun.fileURLToPath"]),
    entry("URL & Path Utilities", "Bun.pathToFileURL()", ["Bun.pathToFileURL"]),
  ]),
  topic("Compression", [
    entry("Compression", "Bun.Archive (tar)", ["Bun.Archive"]),
    entry("Compression", "Bun.gzipSync()", ["Bun.gzipSync"]),
    entry("Compression", "Bun.gunzipSync()", ["Bun.gunzipSync"]),
    entry("Compression", "Bun.deflateSync()", ["Bun.deflateSync"]),
    entry("Compression", "Bun.inflateSync()", ["Bun.inflateSync"]),
    entry("Compression", "Bun.zstdCompressSync()", ["Bun.zstdCompressSync"]),
    entry("Compression", "Bun.zstdDecompressSync()", ["Bun.zstdDecompressSync"]),
    entry("Compression", "Bun.zstdCompress()", ["Bun.zstdCompress("]),
    entry("Compression", "Bun.zstdDecompress()", ["Bun.zstdDecompress("]),
  ]),
  topic("Stream Processing", [
    entry("Stream Processing", "Bun.readableStreamToBytes()", ["Bun.readableStreamToBytes"]),
    entry("Stream Processing", "Bun.readableStreamToBlob()", ["Bun.readableStreamToBlob"]),
    entry("Stream Processing", "Bun.readableStreamToFormData()", ["Bun.readableStreamToFormData"]),
    entry("Stream Processing", "Bun.readableStreamToJSON()", ["Bun.readableStreamToJSON"]),
    entry("Stream Processing", "Bun.readableStreamToArray()", ["Bun.readableStreamToArray"]),
    // Documented on /docs/runtime/utils but absent from the API table.
    entry("Stream Processing", "Bun.readableStreamToText()", ["Bun.readableStreamToText"]),
    entry("Stream Processing", "Bun.readableStreamToArrayBuffer()", ["Bun.readableStreamToArrayBuffer"]),
  ]),
  topic("Memory & Buffer Management", [
    entry("Memory & Buffer Management", "Bun.ArrayBufferSink", ["Bun.ArrayBufferSink"]),
    entry("Memory & Buffer Management", "Bun.allocUnsafe", ["Bun.allocUnsafe"]),
    entry("Memory & Buffer Management", "Bun.concatArrayBuffers", ["Bun.concatArrayBuffers"]),
  ]),
  topic("Module Resolution", [entry("Module Resolution", "Bun.resolveSync()", ["Bun.resolveSync"])]),
  topic("Parsing & Formatting", [
    entry("Parsing & Formatting", "Bun.semver", ["Bun.semver"]),
    entry("Parsing & Formatting", "Bun.TOML.parse", ["Bun.TOML"]),
    entry("Parsing & Formatting", "Bun.YAML.parse", ["Bun.YAML"]),
    entry("Parsing & Formatting", "Bun.JSON5.parse", ["Bun.JSON5"]),
    entry("Parsing & Formatting", "Bun.JSONC.parse", ["Bun.JSONC"]),
    entry("Parsing & Formatting", "Bun.JSONL.parse", ["Bun.JSONL"]),
    entry("Parsing & Formatting", "Bun.XML", ["Bun.XML"]),
    // Per-member: the runtime exposes four; /docs/runtime/markdown documents
    // three — .ansi exists at runtime but is only shown as a render() example.
    entry("Parsing & Formatting", "Bun.markdown.html()", ["Bun.markdown.html"]),
    entry("Parsing & Formatting", "Bun.markdown.ansi()", ["Bun.markdown.ansi"]),
    entry("Parsing & Formatting", "Bun.markdown.react()", ["Bun.markdown.react"]),
    entry("Parsing & Formatting", "Bun.markdown.render()", ["Bun.markdown.render"]),
    entry("Parsing & Formatting", "Bun.color", ["Bun.color("]),
    entry("Parsing & Formatting", "Bun.Image", ["Bun.Image"]),
  ]),
  topic("Low-level / Internals", [
    entry("Low-level / Internals", "Bun.mmap", ["Bun.mmap"]),
    entry("Low-level / Internals", "Bun.gc", ["Bun.gc"]),
    entry("Low-level / Internals", "Bun.shrink", ["Bun.shrink"]),
    entry("Low-level / Internals", "Bun.unsafe", ["Bun.unsafe"]),
    entry("Low-level / Internals", "Bun.generateHeapSnapshot", ["Bun.generateHeapSnapshot"]),
    entry("Low-level / Internals", "bun:jsc", ["bun:jsc"]),
  ]),
  // Beyond the official 39 topics: fully documented on its own page but
  // absent from the API table (see the upstream issue draft).
  topic("S3 (File Storage)", [
    entry("S3 (File Storage)", "Bun.s3", ["Bun.s3"]),
    entry("S3 (File Storage)", "Bun.S3Client", ["Bun.S3Client"]),
    entry("S3 (File Storage)", "S3File", ["S3File"]),
  ]),
  topic("Globals (web standards)", [
    entry("Globals (web standards)", "fetch", ["fetch("]),
    entry("Globals (web standards)", "Request", ["new Request("]),
    entry("Globals (web standards)", "Response", ["new Response("]),
    entry("Globals (web standards)", "Headers", ["new Headers("]),
    entry("Globals (web standards)", "WebSocket", ["new WebSocket("]),
    entry("Globals (web standards)", "Worker", ["new Worker("]),
    entry("Globals (web standards)", "crypto", ["crypto.subtle", "crypto.randomUUID"]),
    entry("Globals (web standards)", "TextEncoder", ["new TextEncoder"]),
    entry("Globals (web standards)", "structuredClone", ["structuredClone("]),
    entry("Globals (web standards)", "queueMicrotask", ["queueMicrotask("]),
  ]),
  topic("Node Compatibility", [
    entry("Node Compatibility", "node:fs", ["node:fs"]),
    entry("Node Compatibility", "node:crypto", ["node:crypto"]),
    entry("Node Compatibility", "node:path", ["node:path"]),
    entry("Node Compatibility", "node:util", ["node:util"]),
    entry("Node Compatibility", "node:os", ["node:os"]),
    entry("Node Compatibility", "node:zlib", ["node:zlib"]),
    entry("Node Compatibility", "node:http", ["node:http"]),
    entry("Node Compatibility", "node:stream", ["node:stream"]),
    entry("Node Compatibility", "node:events", ["node:events"]),
    entry("Node Compatibility", "node:child_process", ["node:child_process"]),
    entry("Node Compatibility", "node:vm", ["node:vm"]),
  ]),
  topic("Testing", [
    entry("Testing", "bun:test module", ["bun:test"]),
    entry("Testing", "expect()", ["expect("]),
    entry("Testing", "describe()", ["describe("]),
  ]),
  topic("Package Management", [
    entry("Package Management", "bun install / add / remove", ["bun install"]),
    entry("Package Management", "bun audit", ["bun audit"]),
    entry("Package Management", "bun pm (pack, why, …)", ["bun pm "]),
    entry("Package Management", "bun outdated", ["bun outdated"]),
  ]),
]

export const ENTRIES: ApiEntry[] = TOPICS.flatMap((t) => t.entries)

/** Modules the DeepSeek Harness host loads under Node — Bun.* is forbidden here. */
const HOST_LOADED = new Set(["plugin.ts", "watch.ts", "deliver.ts", "fs.ts", "rpc.ts", "presentation.ts", "inbox.ts"])

export type AuditStatus = "used" | "violation" | "unused"

export type AuditRow = {
  topic: string
  api: string
  status: AuditStatus
  /** Bun-context files using the API (empty for unused/violation rows). */
  files: string[]
  /** Host-loaded files using the API: "file". */
  violations: string[]
}

/**
 * Pure classification over an already-read file map: repo-relative name →
 * content. Host-loaded matches win over Bun-context matches; portable entries
 * (web-standard members) never violate.
 */
export function classify(files: ReadonlyMap<string, string>, entries: readonly ApiEntry[] = ENTRIES): AuditRow[] {
  return entries.map((e) => {
    const bunFiles: string[] = []
    const violations: string[] = []
    for (const [name, content] of files) {
      const base = name.split("/").pop() ?? name
      const isHost = HOST_LOADED.has(base)
      let matchedViolation = false
      let matched = false
      for (const needle of e.needles) {
        if (!content.includes(needle)) continue
        matched = true
        // Portability rule: only Bun-only needles violate in host-loaded
        // modules. Web standards (fetch, import.meta.url) and node: imports
        // are the portable choices there.
        const bunOnly = needle.startsWith("Bun.") || needle.startsWith("import.meta.dir") || needle.startsWith("import.meta.path")
        if (isHost && bunOnly && e.portable !== true) matchedViolation = true
      }
      if (!matched) continue
      if (matchedViolation) violations.push(name)
      else bunFiles.push(name)
    }
    return {
      topic: e.topic,
      api: e.api,
      status: violations.length > 0 ? "violation" : bunFiles.length > 0 ? "used" : "unused",
      files: bunFiles,
      violations,
    }
  })
}

async function scanWorkspace(): Promise<Map<string, string>> {
  const files = new Map<string, string>()
  const glob = new Bun.Glob("**/*.ts")
  const root = new URL("..", import.meta.url).pathname
  for await (const rel of glob.scan({ cwd: root, dot: false })) {
    if (rel.includes("node_modules") || rel.startsWith("coverage")) continue
    // The audit's own catalog literals would self-match every needle.
    if (rel === "scripts/api-audit.ts") continue
    files.set(rel, await Bun.file(`${root}${rel}`).text())
  }
  return files
}

/** CLI entry: runs the audit and prints the table (or --json). */
export async function run(argv: string[]): Promise<number> {
  const files = await scanWorkspace()
  const rows = classify(files)

  const used = rows.filter((r) => r.status === "used").length
  const unused = rows.filter((r) => r.status === "unused").length
  const violationRows = rows.filter((r) => r.status === "violation")
  const topics = new Set(rows.map((r) => r.topic))
  const passed = violationRows.length === 0

  // Scoped report rendered through the native inspect pipeline:
  // console.log(report) → summary + Bun.inspect.table body.
  const report = {
    scope: {
      entries: rows.length,
      topics: topics.size,
      filesScanned: files.size,
      hostLoadedModulesChecked: HOST_LOADED.size,
      groundTruths: ["runtime", "bun-types declarations", "docs table", "docs pages"],
    },
    used,
    unused,
    violations: violationRows.length,
    passed,
    rows,
    [Bun.inspect.custom](): string {
      const table = Bun.inspect.table(
        rows.map((r) => ({
          topic: r.topic,
          api: r.api,
          status: r.status,
          usage: r.files.length > 0 ? r.files.join(", ") : r.violations.join(", "),
        })),
        ["topic", "api", "status", "usage"],
        { colors: true },
      )
      const summary = styleText(
        passed ? "green" : "red",
        `${used} used · ${unused} unused · ${violationRows.length} violations · ${rows.length} entries · ${topics.size} topics · ${files.size} files scanned`,
      )
      return `${summary}\n\n${table}`
    },
  }

  if (argv.includes("--json")) {
    const { [Bun.inspect.custom]: _omit, ...serializable } = report
    console.log(JSON.stringify(serializable, null, 2))
  } else {
    console.log(report)
  }
  for (const v of violationRows) console.error(`violation: ${v.api} in ${v.violations.join(", ")}`)
  return passed ? 0 : 1
}

if (import.meta.main) process.exit(await run(process.argv.slice(2)))
