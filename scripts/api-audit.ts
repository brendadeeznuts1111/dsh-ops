/**
 * Dynamic audit of the Bun API catalog against this workspace. Status is
 * computed at run time by scanning the source tree — it is documentation and
 * a portability lint in one table:
 *
 *   USED n     the API appears in n Bun-context files (scripts/, tests/)
 *   VIOLATION  the API appears in a host-loaded module (Node runtime) — the
 *              dsh-ops AGENTS.md portability rule forbids Bun.* there
 *   —          unused
 *
 *   bun run api-audit
 */

import { styleText } from "node:util"

type Row = {
  topic: string
  /** Literal needles searched in source; any hit counts. */
  needles: string[]
  /** Needles that are web-standard (or harmless guards) and never violate host portability. */
  portable?: string[]
  description: string
}

const CATALOG: Row[] = [
  { topic: "HTTP Server", needles: ["Bun.serve"], description: "one-call HTTP/WebSocket server" },
  { topic: "Shell", needles: ["$`"], description: "tagged-template shell" },
  { topic: "Bundler", needles: ["Bun.build"], description: "bundle TS/JS to disk or memory" },
  { topic: "File I/O", needles: ["Bun.file", "Bun.write", "Bun.stdin", "Bun.stdout"], description: "read/write files and stdio" },
  { topic: "Child Processes", needles: ["Bun.spawn"], description: "subprocesses, sync + async" },
  { topic: "TCP Sockets", needles: ["Bun.listen", "Bun.connect"], description: "TCP client/server" },
  { topic: "UDP Sockets", needles: ["Bun.udpSocket"], description: "UDP with multicast" },
  { topic: "WebSockets", needles: ["new WebSocket("], description: "client sockets (server via Bun.serve)" },
  { topic: "Transpiler", needles: ["Bun.Transpiler"], description: "TS/JSX → JS" },
  { topic: "Routing", needles: ["Bun.FileSystemRouter"], description: "file-system routes" },
  { topic: "Streaming HTML", needles: ["HTMLRewriter"], description: "HTML transform streams" },
  { topic: "Headless Browser", needles: ["Bun.WebView"], description: "WebKit browser automation" },
  { topic: "Hashing", needles: ["Bun.password", "Bun.hash", "Bun.CryptoHasher", "Bun.sha"], description: "password + fast hashes" },
  { topic: "CSRF Protection", needles: ["Bun.CSRF"], description: "token generate/verify" },
  { topic: "SQLite", needles: ["bun:sqlite"], description: "embedded database" },
  { topic: "SQL Client", needles: ["Bun.SQL", "Bun.sql`"], description: "Postgres/MySQL client" },
  { topic: "Redis (Valkey) Client", needles: ["Bun.RedisClient", "Bun.redis"], description: "Redis/Valkey client" },
  { topic: "FFI (Foreign Function Interface)", needles: ["bun:ffi"], description: "native library calls" },
  { topic: "DNS", needles: ["Bun.dns"], description: "lookup, prefetch, cache stats" },
  { topic: "Testing", needles: ["bun:test"], description: "test runner module" },
  { topic: "Workers", needles: ["new Worker("], description: "worker threads" },
  { topic: "Module Loaders", needles: ["Bun.plugin"], description: "runtime plugin loader" },
  { topic: "Glob", needles: ["Bun.Glob"], description: "file-pattern matching" },
  { topic: "Cookies", needles: ["Bun.Cookie"], description: "cookie parse/build" },
  { topic: "Node-API", needles: ["Node-API"], description: "native add-on surface" },
  { topic: "import.meta", needles: ["import.meta.dir", "import.meta.url", "import.meta.main", "import.meta.path"], portable: ["import.meta.url", "import.meta.main"], description: "module context (dir/url/main)" },
  { topic: "Utilities", needles: ["Bun.version", "Bun.revision", "Bun.env", "Bun.main"], description: "version, env, entry module" },
  { topic: "Sleep & Timing", needles: ["Bun.sleep"], description: "promise + sync sleep" },
  { topic: "Random & UUID", needles: ["Bun.randomUUIDv7"], description: "time-sortable UUIDv7" },
  { topic: "System & Environment", needles: ["Bun.which"], description: "PATH executable lookup" },
  { topic: "Comparison & Inspection", needles: ["Bun.inspect", "Bun.deepEquals", "Bun.deepMatch", "Bun.peek"], description: "value printing, deep compare" },
  { topic: "String & Text Processing", needles: ["Bun.stringWidth", "Bun.escapeHTML", "Bun.indexOfLine"], description: "display width, HTML escape" },
  { topic: "URL & Path Utilities", needles: ["Bun.fileURLToPath", "Bun.pathToFileURL"], description: "URL ↔ path conversion" },
  { topic: "Compression", needles: ["Bun.gzipSync", "Bun.gunzipSync", "Bun.deflateSync", "Bun.inflateSync", "Bun.zstd"], description: "gzip/deflate/zstd" },
  { topic: "Stream Processing", needles: ["Bun.readableStreamTo"], description: "stream → bytes/json/…" },
  { topic: "Memory & Buffer Management", needles: ["Bun.ArrayBufferSink", "Bun.concatArrayBuffers", "Bun.allocUnsafe"], description: "buffer concat/alloc" },
  { topic: "Module Resolution", needles: ["Bun.resolveSync"], description: "specifier → path" },
  { topic: "Parsing & Formatting", needles: ["Bun.semver", "Bun.TOML", "Bun.XML", "Bun.markdown", "Bun.color", "Bun.Image"], description: "semver, TOML, XML, md, color, image" },
  { topic: "Low-level / Internals", needles: ["Bun.mmap", "Bun.gc", "Bun.generateHeapSnapshot", "bun:jsc"], description: "memory + engine internals" },
]

/** Modules the DeepSeek Harness host loads under Node — Bun.* is forbidden here. */
const HOST_LOADED = new Set(["plugin.ts", "watch.ts", "deliver.ts", "fs.ts", "rpc.ts", "presentation.ts", "inbox.ts"])

export type AuditStatus = "used" | "violation" | "unused"

export type AuditRow = {
  topic: string
  api: string
  description: string
  status: AuditStatus
  /** Bun-context files using the API (empty for unused/violation rows). */
  files: string[]
  /** Host-loaded files using a non-portable needle: "needle @ file". */
  violations: string[]
}

/**
 * Pure classification over an already-read file map: repo-relative name →
 * content. Host-loaded matches win over Bun-context matches, and
 * `portable` needles (web-standard forms) never violate.
 */
export function classify(files: ReadonlyMap<string, string>, catalog: readonly Row[] = CATALOG): AuditRow[] {
  return catalog.map((row) => {
    const portable = new Set(row.portable ?? [])
    const bunFiles: string[] = []
    const violations: string[] = []
    for (const [name, content] of files) {
      const base = name.split("/").pop() ?? name
      const isHost = HOST_LOADED.has(base)
      for (const needle of row.needles) {
        if (!content.includes(needle)) continue
        if (isHost && !portable.has(needle)) violations.push(`${needle} @ ${name}`)
        else if (!bunFiles.includes(name)) bunFiles.push(name)
      }
    }
    return {
      topic: row.topic,
      api: row.needles[0],
      description: row.description,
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

function pad(cell: string, width: number): string {
  return cell + " ".repeat(Math.max(0, width - Bun.stringWidth(cell)))
}

export function renderTable(rows: readonly AuditRow[]): string {
  const statusOf = (row: AuditRow): string =>
    row.status === "violation"
      ? styleText("red", "VIOLATION")
      : row.status === "used"
        ? styleText("green", `USED ${row.files.length}`)
        : styleText("dim", "—")
  const topicW = Math.max(...rows.map((r) => Bun.stringWidth(r.topic)), "TOPIC".length)
  const apiW = Math.max(...rows.map((r) => Bun.stringWidth(r.api)), "API".length)
  const statusW = Math.max(...rows.map((r) => Bun.stringWidth(statusOf(r))), "STATUS".length)
  const header = [
    styleText("bold", pad("TOPIC", topicW)),
    styleText("bold", pad("API", apiW)),
    styleText("bold", pad("DESCRIPTION", 34)),
    styleText("bold", "STATUS"),
  ].join("  ")
  const body = rows
    .map((row) =>
      [
        pad(row.topic, topicW),
        pad(row.api, apiW),
        pad(row.description, 34),
        pad(statusOf(row), statusW) + (row.status === "violation" ? ` ${row.violations.join(", ")}` : ""),
      ].join("  "),
    )
    .join("\n")
  return `${header}\n${body}`
}

const files = await scanWorkspace()
const rows = classify(files)

const used = rows.filter((r) => r.status === "used").length
const unused = rows.filter((r) => r.status === "unused").length
const violations = rows.filter((r) => r.status === "violation")

console.log(renderTable(rows))
console.log(styleText(
  violations.length === 0 ? "green" : "red",
  `${used} used · ${unused} unused · ${violations.length} portability violations`,
))
for (const v of violations) console.error(`violation: ${v.api} in ${v.violations.join(", ")}`)
process.exit(violations.length === 0 ? 0 : 1)
