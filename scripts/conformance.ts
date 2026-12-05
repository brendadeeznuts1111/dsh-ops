/**
 * Module conformance registry — brings the remaining self-contained Bun
 * modules to ffi-grade: four-way surface matrix + execution tiers.
 *
 *   bun run ops conformance                 all modules
 *   bun run ops conformance sqlite          one module (sqlite|test|workers)
 *   bun run ops conformance --json          machine output
 *
 * Modules covered here (bun:ffi has its own command, `ops ffi`):
 *
 *   sqlite  — bun:sqlite: open, DDL/DML with positional + named params,
 *             type round trip, prepare/iterate, transactions, serialize/
 *             deserialize round trip, pragma, SQLiteError
 *   test    — bun:test: a generated fixture run by the real `bun test`
 *             binary (matchers, mocks/spies, test.each, lifecycle, async)
 *   workers — the Worker global: spawn, structured-clone message round
 *             trip, thread identity (isMainThread/threadId), listener
 *             paths, terminate — plus the class surface vs /reference/bun/Worker
 *
 * Surfaces are pure diff (scripts/module-surface.ts); every tier is verified
 * by execution. Grounded 2026-08-28 against bun 1.4.0 (34cbb9a40b4b).
 */

import { styleText } from "node:util"
import { errorHeadline, errorMessage } from "./errors.ts"
import { TYPES_DIR } from "./types-dir.ts"
import { parseModuleDeclarations, parseReferenceModule, buildSurface, catalogCovered, type ModuleDeclarations, type ReferenceInventory, type SurfaceRow } from "./module-surface.ts"

export type Tier = { tier: string; ok: boolean; detail: string }

type Spec = {
  id: string
  /** Runtime module specifier, or null for a global (runtime record built manually). */
  module: string | null
  dts: string
  /** `declare module "…"` block to slice, or null for globals (custom typed parse). */
  dtsModule: string | null
  referenceSlug: string
  /** The symbol whose reference page this is (added to the inventory). */
  referenceSelf: string | null
  typeLevel: Set<string>
  expectedAbsent?: Set<string>
  resolveAlias?: (name: string, runtime: Record<string, unknown>) => string | null
  /** Behaviors that cannot be tiered from plain JS (documented, not verified here). */
  notes?: string[]
  buildRuntime: () => Promise<Record<string, unknown>> | Record<string, unknown>
  runTiers: () => Promise<Tier[]>
}

// --- sqlite ------------------------------------------------------------------

export async function runSqliteTiers(): Promise<Tier[]> {
  const tiers: Tier[] = []
  const record = (tier: string, ok: boolean, detail: string): void => {
    tiers.push({ tier, ok, detail })
  }
  const { Database, SQLiteError } = await import("bun:sqlite")
  const db = new Database(":memory:")
  try {
    // 1. open + query
    const answer = db.query("select 42 as answer").get() as { answer: number }
    record("open", answer.answer === 42, `in-memory db, select 42 → ${answer.answer}`)

    // 2. DDL/DML — positional and named parameters
    db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, v)")
    db.query("INSERT INTO t (v) VALUES ($v)").run({ $v: "hello" })
    db.query("INSERT INTO t (v) VALUES (?)").run("positional")
    const got = db.query("SELECT id, v FROM t WHERE v = ?").get("hello") as { id: number; v: string }
    record("dml", got.v === "hello" && got.id === 1, `named + positional params → ${JSON.stringify(got)}`)

    // 3. storage classes: NULL / INTEGER / REAL / TEXT / BLOB
    db.exec("CREATE TABLE types (n INTEGER, i INTEGER, r REAL, s TEXT, b BLOB)")
    db.query("INSERT INTO types VALUES (?, ?, ?, ?, ?)").run(null, -7, 2.5, "text", new Uint8Array([1, 2, 3]))
    const ty = db.query("SELECT n, i, r, s, b FROM types").get() as { n: null; i: number; r: number; s: string; b: Uint8Array }
    record("types", ty.n === null && ty.i === -7 && ty.r === 2.5 && ty.s === "text" && ty.b instanceof Uint8Array, `null/-7/2.5/text/${ty.b instanceof Uint8Array ? `blob(${ty.b.length}B)` : "✗"}`)

    // 4. prepare / all / iterate
    const stmt = db.prepare("SELECT v FROM t")
    const all = stmt.all() as Array<{ v: string }>
    const iterated = [...stmt.iterate()].length
    record("prepare", all.length === 2 && iterated === 2, `all ${all.length} · iterate ${iterated}`)

    // 5. transaction
    const tx = db.transaction((n: number) => {
      for (let i = 0; i < n; i++) db.query("INSERT INTO t (v) VALUES (?)").run(`tx${i}`)
      return n
    })
    const txResult = tx(3)
    const count = (db.query("SELECT count(*) AS c FROM t").get() as { c: number }).c
    record("transaction", txResult === 3 && count === 5, `fn ran ${txResult}× → ${count} rows`)

    // 6. serialize / deserialize round trip
    const bytes = db.serialize()
    const restored = Database.deserialize(bytes)
    const restoredCount = (restored.query("SELECT count(*) AS c FROM t").get() as { c: number }).c
    restored.close()
    record("serialize", bytes.byteLength > 0 && restoredCount === count, `${bytes.byteLength}B → ${restoredCount} rows restored`)

    // 7. exec / pragma
    db.exec("PRAGMA user_version = 7")
    const version = db.query("PRAGMA user_version").get() as { user_version: number }
    record("pragma", version.user_version === 7, `user_version = ${version.user_version}`)

    // 8. SQLiteError
    try {
      db.query("SELECT nope (").all()
      record("errors", false, "bad SQL did not throw")
    } catch (e) {
      record("errors", e instanceof SQLiteError && e.name === "SQLiteError", `${e instanceof SQLiteError ? e.code : "✗ not SQLiteError"}`)
    }
  } catch (e) {
    record("sqlite-suite", false, errorHeadline(e, "failed"))
  } finally {
    db.close()
  }
  return tiers
}

// --- test runner -------------------------------------------------------------

const TEST_FIXTURE = `
import { describe, test, expect, mock, jest, spyOn, beforeAll, afterEach } from "bun:test"

describe("dsh conformance fixture", () => {
  const order: string[] = []
  beforeAll(() => { order.push("beforeAll") })
  afterEach(() => { order.push("afterEach") })

  test("tier: matchers", () => {
    expect(1 + 1).toBe(2)
    expect({ a: { b: [1, 2] } }).toEqual({ a: { b: [1, 2] } })
    expect(() => { throw new Error("boom") }).toThrow("boom")
    expect("hello world").toMatch(/world/)
    expect([1, 2, 3]).toContain(2)
  })

  test("tier: mocks", () => {
    const fn = mock((x: number) => x * 3)
    fn(2); fn(7)
    expect(fn).toHaveBeenCalledTimes(2)
    expect(fn.mock.calls[1]![0]).toBe(7)
    const j = jest.fn(() => 1)
    j()
    expect(j).toHaveBeenCalled()
    const obj = { m: () => 5 }
    const spy = spyOn(obj, "m")
    obj.m()
    expect(spy).toHaveBeenCalledTimes(1)
    spy.mockRestore()
  })

  test("tier: async", async () => {
    const v = await Promise.resolve(42)
    expect(v).toBe(42)
  })

  test("tier: lifecycle", () => {
    expect(order[0]).toBe("beforeAll")
    expect(order).toContain("afterEach")
  })
})

test.each([1, 2, 3])("tier: parametrized %i", (n) => {
  expect(n).toBeGreaterThan(0)
})
`

async function runBunTestTiers(): Promise<Tier[]> {
  const tmp = Bun.env.TMPDIR ?? "/tmp"
  const dir = `${tmp}/dsh-ops-conformance-${Date.now()}`
  await Bun.write(`${dir}/fixture.test.ts`, TEST_FIXTURE)
  const proc = Bun.spawnSync([process.execPath, "test", "fixture.test.ts"], {
    cwd: dir,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 60_000,
  })
  await Bun.$`rm -rf ${dir}`.quiet()
  const out = `${proc.stdout.toString()}\n${proc.stderr.toString()}`
  // Timing brackets are optional on (pass) lines, so stop the capture at a
  // newline as well as "]" — and strip any " [0.11ms]" suffix.
  const clean = (s: string) => s.replace(/\s+\[.*$/, "").trim()
  const passed = [...out.matchAll(/\(pass\)[^\n]*tier: ([^\]\n]+)/g)].map((m) => clean(m[1]!))
  const failed = [...out.matchAll(/\(fail\)[^\n]*tier: ([^\]\n]+)/g)].map((m) => clean(m[1]!))
  const expected = ["matchers", "mocks", "async", "lifecycle", "parametrized 1", "parametrized 2", "parametrized 3"]
  const missing = expected.filter((t) => !passed.some((p) => p === t || p.startsWith(t)))
  return [
    {
      tier: "bun test binary",
      ok: proc.exitCode === 0 && failed.length === 0,
      detail: `exit ${proc.exitCode} · ${passed.length} tier tests passed`,
    },
    {
      tier: "tier coverage",
      ok: missing.length === 0,
      detail: missing.length === 0 ? `all ${expected.length} tiers ran (matchers, mocks, async, lifecycle, each×3)` : `missing: ${missing.join(", ")}`,
    },
  ]
}

// --- workers -----------------------------------------------------------------

const WORKER_FIXTURE = `
let viaAddEventListener = false
self.addEventListener("message", (e) => {
  if (e.data && e.data.kind === "ping2") {
    viaAddEventListener = true
    self.postMessage({ kind: "pong2", viaAddEventListener })
  }
})
self.onmessage = (e) => {
  const d = e.data
  if (d && d.kind === "ping") {
    self.postMessage({
      kind: "pong",
      echo: d.payload,
      bunIsMainThread: typeof Bun !== "undefined" ? Bun.isMainThread : null,
    })
  }
}
`

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`${what} timed out after ${ms}ms`)), ms))])
}

async function runWorkerTiers(): Promise<Tier[]> {
  const tiers: Tier[] = []
  const record = (tier: string, ok: boolean, detail: string): void => {
    tiers.push({ tier, ok, detail })
  }
  const tmp = Bun.env.TMPDIR ?? "/tmp"
  const fixture = `${tmp}/dsh-worker-fixture-${Date.now()}.mjs`
  await Bun.write(fixture, WORKER_FIXTURE)

  const w = new Worker(fixture)
  const waitFor = (kind: string): Promise<Record<string, unknown>> =>
    withTimeout(
      new Promise((resolve) => {
        w.addEventListener("message", (e: MessageEvent) => {
          if ((e.data as { kind?: string }).kind === kind) resolve(e.data as Record<string, unknown>)
        })
      }),
      5_000,
      kind,
    )

  try {
    // 1. spawn + message round trip with structured-clone types
    const payload = { n: 42, s: "x", nested: { deep: [1, 2] }, map: new Map([["k", 1]]), set: new Set([1, 2]), buf: new Uint8Array([9, 8, 7]) }
    w.postMessage({ kind: "ping", payload })
    const pong = await waitFor("pong")
    const echo = pong.echo as typeof payload
    const roundTrip =
      echo.n === 42 &&
      echo.s === "x" &&
      JSON.stringify(echo.nested) === JSON.stringify(payload.nested) &&
      echo.map instanceof Map &&
      echo.map.get("k") === 1 &&
      echo.set instanceof Set &&
      echo.set.has(2) &&
      echo.buf instanceof Uint8Array &&
      echo.buf[0] === 9
    record("message", roundTrip, "structured clone both ways (object/Map/Set/Uint8Array)")

    // 2. thread identity — worker reports Bun.isMainThread=false; the main
    //    side's Worker#threadId (documented member) is a real thread id.
    const workerIsMain = pong.bunIsMainThread as boolean | null
    const workerThreadId = typeof (w as unknown as { threadId?: unknown }).threadId === "number" ? (w as unknown as { threadId: number }).threadId : null
    record("identity", workerIsMain === false && typeof workerThreadId === "number", `worker Bun.isMainThread=${workerIsMain} · main-side Worker#threadId=${workerThreadId}`)

    // 3. addEventListener listener path inside the worker
    w.postMessage({ kind: "ping2" })
    const pong2 = await waitFor("pong2")
    record("listeners", pong2.viaAddEventListener === true, "self.addEventListener + onmessage both live")

    // 4. class surface vs the reference page
    const proto = [...Object.getOwnPropertyNames(Worker.prototype), ...Object.getOwnPropertyNames(Worker)]
    const html = await fetch("https://bun.com/reference/bun/Worker").then((r) => r.text())
    const members = [...new Set([...html.matchAll(/href="\/reference\/bun\/Worker\/(\w+)"/g)].map((m) => m[1]!))]
    const missing = members.filter((m) => !proto.includes(m) && !(m in w))
    record("class surface", missing.length === 0, `${members.length} referenced members · missing: ${missing.length === 0 ? "none" : missing.join(", ")}`)
  } catch (e) {
    record("worker-suite", false, errorHeadline(e, "failed"))
  } finally {
    // 5. terminate
    try {
      const result = await withTimeout(Promise.resolve<unknown>(w.terminate()), 5_000, "terminate")
      const exit = typeof result === "object" && result !== null ? (result as { exitCode?: number }).exitCode : result
      tiers.push({ tier: "terminate", ok: true, detail: `terminate() resolved (exitCode ${JSON.stringify(exit)})` })
    } catch (e) {
      tiers.push({ tier: "terminate", ok: false, detail: errorMessage(e) })
    }
    await Bun.$`rm -f ${fixture}`.quiet()
  }
  return tiers
}

// --- fetch -------------------------------------------------------------------
// Verifiable-by-execution subset of the fetch changelog (v1.3.7 → v1.4.0).
// CONNECT-tunnel reuse (#37715) and TLS-option connection interning need a
// TLS mitm harness — they are not observable from plain JS and are not
// tiered here (see spec.notes).

function localUrl(server: { port: number | undefined }, path: string): string {
  if (server.port === undefined) throw new Error("server is not listening on a TCP port")
  return `http://127.0.0.1:${server.port}${path}`
}

/** Raw TCP server that records wire bytes and answers any GET. */
function rawServer(onRequest: (firstLine: string, raw: string, socket: { write: (d: string | Uint8Array) => unknown }) => void): Bun.TCPSocketListener<undefined> {
  return Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data(socket, buf) {
        const raw = new TextDecoder().decode(buf)
        onRequest(raw.split("\r\n")[0] ?? "", raw, socket)
      },
    },
  })
}

async function runFetchTiers(): Promise<Tier[]> {
  const tiers: Tier[] = []
  const record = (tier: string, ok: boolean, detail: string): void => {
    tiers.push({ tier, ok, detail })
  }

  // 1. streaming — iterate a streamed response body chunk-by-chunk. Chunks are
  //    spaced out so they keep their boundaries on the wire.
  try {
    const chunks = ["first-", "second-", "third-", "fourth"]
    const server = Bun.serve({
      port: 0,
      fetch: () =>
        new Response(
          new ReadableStream({
            async start(c) {
              for (const ch of chunks) {
                c.enqueue(new TextEncoder().encode(ch))
                await Bun.sleep(15)
              }
              c.close()
            },
          }),
        ),
    })
    const res = await fetch(localUrl(server, "/stream"))
    const parts: string[] = []
    for await (const chunk of res.body!) parts.push(new TextDecoder().decode(chunk))
    server.stop(true)
    record("streaming", parts.join("") === chunks.join("") && parts.length > 1, `${parts.length} chunks · "${parts.join("")}"`)
  } catch (e) {
    record("streaming", false, errorHeadline(e, "failed"))
  }

  // 2. backpressure canary (v1.4.0) — heuristic: while JavaScript stalls after
  //    one chunk, fetch must pause reading the socket instead of buffering the
  //    16 MB body (buffering would balloon RSS by ≈ the body size).
  try {
    const CHUNK = new Uint8Array(65536).fill(65)
    const BODY = 16 * 1024 * 1024
    const server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data(s, buf) {
          if (!new TextDecoder().decode(buf).startsWith("GET")) return
          s.write("HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nConnection: close\r\n\r\n")
          let written = 0
          for (let i = 0; i < BODY / CHUNK.length; i++) {
            const n = s.write(CHUNK)
            if (n < CHUNK.length) break
            written += CHUNK.length
          }
          s.flush()
          s.end()
        },
      },
    })
    const res = await fetch(localUrl(server, "/body"), { signal: AbortSignal.timeout(15_000) })
    const reader = res.body!.getReader()
    const first = await reader.read()
    const rssBefore = process.memoryUsage.rss()
    await Bun.sleep(700) // stall — nothing consumes the body
    const rssDelta = process.memoryUsage.rss() - rssBefore
    await reader.cancel().catch(() => {})
    server.stop(true)
    const bufferedWouldBe = BODY / (1024 * 1024)
    record("backpressure", rssDelta < BODY / 2, `rss during ${bufferedWouldBe}MB-body stall: +${(rssDelta / 1048576).toFixed(1)}MB (buffering would be ≥${bufferedWouldBe / 2}MB) — canary, heuristic`)
  } catch (e) {
    record("backpressure", false, errorHeadline(e, "failed"))
  }

  // 3. header casing preserved on the wire (v1.3.7)
  try {
    let headers = ""
    const server = rawServer((_first, raw, socket) => {
      headers = raw
        .split("\r\n")
        .slice(1)
        .filter((l) => /^content-type|x-case/i.test(l))
        .join(" | ")
      socket.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok")
    })
    await fetch(localUrl(server, "/case"), { headers: { "Content-Type": "text/plain", "X-CaSe": "v" }, signal: AbortSignal.timeout(5_000) })
    server.stop(true)
    record("header-casing", headers.includes("Content-Type") && headers.includes("X-CaSe"), headers || "no headers seen")
  } catch (e) {
    record("header-casing", false, errorHeadline(e, "failed"))
  }

  // 4. keep-alive — two sequential fetches reuse one connection
  try {
    let connections = 0
    const server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open() {
          connections++
        },
        data(s) {
          s.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: keep-alive\r\n\r\nok")
        },
      },
    })
    await fetch(localUrl(server, "/a"), { signal: AbortSignal.timeout(5_000) })
    await fetch(localUrl(server, "/b"), { signal: AbortSignal.timeout(5_000) })
    await Bun.sleep(150)
    server.stop(true)
    record("keep-alive", connections === 1, `${connections} connection(s) for 2 sequential fetches`)
  } catch (e) {
    record("keep-alive", false, errorHeadline(e, "failed"))
  }

  // 5. HTTP_PROXY is re-read at runtime (v1.3.12) — overwrite, no delete.
  const savedProxy = { HTTP_PROXY: Bun.env.HTTP_PROXY, HTTPS_PROXY: Bun.env.HTTPS_PROXY, NO_PROXY: Bun.env.NO_PROXY }
  try {
    const hits: string[] = []
    const proxy = rawServer((firstLine, _raw, socket) => {
      hits.push(firstLine)
      socket.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\npx")
    })
    const target = rawServer((_f, _r, socket) => socket.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok"))
    await fetch(localUrl(target, "/direct"), { signal: AbortSignal.timeout(5_000) })
    Bun.env.HTTP_PROXY = `http://127.0.0.1:${proxy.port}`
    await fetch("http://10.255.255.1/via-proxy", { signal: AbortSignal.timeout(5_000) }).catch(() => {})
    proxy.stop(true)
    target.stop(true)
    const absoluteForm = hits.some((h) => h.startsWith("GET http://"))
    record("proxy-env", hits.length > 0 && absoluteForm, `${hits.length} hit(s) after runtime set · absolute-form: ${absoluteForm}`)
  } catch (e) {
    record("proxy-env", false, errorHeadline(e, "failed"))
  } finally {
    if (savedProxy.HTTP_PROXY !== undefined) Bun.env.HTTP_PROXY = savedProxy.HTTP_PROXY
    if (savedProxy.HTTPS_PROXY !== undefined) Bun.env.HTTPS_PROXY = savedProxy.HTTPS_PROXY
    if (savedProxy.NO_PROXY !== undefined) Bun.env.NO_PROXY = savedProxy.NO_PROXY
  }

  // 5b. fetch.preconnect — typed nested member of the fetch namespace.
  try {
    const preconnect = (globalThis.fetch as unknown as { preconnect?: unknown }).preconnect
    record("preconnect", typeof preconnect === "function", `typeof fetch.preconnect = ${typeof preconnect}`)
  } catch (e) {
    record("preconnect", false, errorHeadline(e, "failed"))
  }

  // 6. proxy config delete latch — UPSTREAM BUG (found 2026-08-28): after
  //    `delete process.env.HTTP_PROXY` (even of an absent key), later runtime
  //    sets of HTTP_PROXY are never picked up; fetch stays proxy-less.
  try {
    delete Bun.env.HTTP_PROXY
    delete Bun.env.HTTPS_PROXY
    delete Bun.env.NO_PROXY
    const hits: string[] = []
    const proxy = rawServer((firstLine, _raw, socket) => {
      hits.push(firstLine)
      socket.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\npx")
    })
    Bun.env.HTTP_PROXY = `http://127.0.0.1:${proxy.port}`
    await fetch("http://10.255.255.1/via-proxy", { signal: AbortSignal.timeout(5_000) }).catch(() => {})
    proxy.stop(true)
    record(
      "proxy-env-delete",
      hits.length > 0,
      hits.length > 0 ? "delete-then-set re-reads correctly (upstream bug fixed)" : "delete-then-set never picks up HTTP_PROXY — upstream bug (#28614 follow-up)",
    )
  } catch (e) {
    record("proxy-env-delete", false, errorHeadline(e, "failed"))
  } finally {
    if (savedProxy.HTTP_PROXY !== undefined) Bun.env.HTTP_PROXY = savedProxy.HTTP_PROXY
    if (savedProxy.HTTPS_PROXY !== undefined) Bun.env.HTTPS_PROXY = savedProxy.HTTPS_PROXY
    if (savedProxy.NO_PROXY !== undefined) Bun.env.NO_PROXY = savedProxy.NO_PROXY
  }

  return tiers
}

// --- registry ----------------------------------------------------------------

type WorkersTyped = { values: Map<string, string>; nested: Map<string, Set<string>>; types: Set<string> }

/** Worker + fetch are globals (declare var/function in globals.d.ts), not module blocks. */
function parseGlobalDeclarations(md: string, name: string): WorkersTyped {
  const values = new Map<string, string>()
  const nested = new Map<string, Set<string>>()
  const line = md.split("\n").find((l) => new RegExp(`^declare (var|function) ${name}:?`).test(l))
  if (line !== undefined) values.set(name, line.startsWith("declare var") ? "var" : "function")
  // Nested namespace members: declare namespace <name> { export function … }
  const nsMembers = new Set<string>()
  let inNs = false
  for (const l of md.split("\n")) {
    if (new RegExp(`^declare namespace ${name} \\{`).test(l)) {
      inNs = true
      continue
    }
    if (inNs && /^\}/.test(l)) {
      inNs = false
      continue
    }
    const member = /^  export (function|const|var|class) (\w+)/.exec(l)
    if (inNs && member !== null) nsMembers.add(member[2]!)
  }
  if (nsMembers.size > 0) nested.set(name, nsMembers)
  return { values, nested, types: new Set() }
}

export const SPECS: Spec[] = [
  {
    id: "sqlite",
    module: "bun:sqlite",
    dts: "sqlite.d.ts",
    dtsModule: "bun:sqlite",
    referenceSlug: "sqlite",
    referenceSelf: null,
    typeLevel: new Set(["__esModule"]),
    expectedAbsent: new Set(["native"]),
    resolveAlias: (name, runtime) => {
      if (name === "default" && runtime.default === runtime.Database) return "compat re-export of Database (CommonJS default)"
      if (name === "__esModule") return "module marker (expected)"
      return null
    },
    buildRuntime: async () => (await import("bun:sqlite")) as unknown as Record<string, unknown>,
    runTiers: runSqliteTiers,
  },
  {
    id: "test",
    module: "bun:test",
    dts: "test.d.ts",
    dtsModule: "bun:test",
    referenceSlug: "test",
    referenceSelf: null,
    typeLevel: new Set(["JestMock", "__internal"]),
    buildRuntime: async () => (await import("bun:test")) as unknown as Record<string, unknown>,
    runTiers: runBunTestTiers,
  },
  {
    id: "workers",
    module: null,
    dts: "globals.d.ts",
    dtsModule: null,
    referenceSlug: "Worker",
    referenceSelf: "Worker",
    typeLevel: new Set(),
    buildRuntime: () => ({ Worker: globalThis.Worker }),
    runTiers: runWorkerTiers,
  },
  {
    id: "fetch",
    module: null,
    dts: "globals.d.ts",
    dtsModule: null,
    referenceSlug: "fetch",
    referenceSelf: "fetch",
    typeLevel: new Set(),
    notes: ["CONNECT-tunnel reuse through HTTPS proxies (#37715) needs a TLS mitm harness — not tiered", "custom-TLS-options connection interning (v1.3.10) needs a TLS mitm harness — not tiered"],
    buildRuntime: () => ({ fetch: globalThis.fetch }),
    runTiers: runFetchTiers,
  },
]

export type ModuleReport = {
  module: string
  reference: { counts: Record<string, number>; mismatches: string[] }
  runtimeExports: string[]
  typedValueSymbols: string[]
  undocumented: string[]
  absentValueSymbols: string[]
  matrix: SurfaceRow[]
  tiers: Tier[]
  notes?: string[]
}

function parseTypedFor(spec: Spec, md: string): ModuleDeclarations {
  return spec.dtsModule !== null ? parseModuleDeclarations(md, spec.dtsModule) : parseGlobalDeclarations(md, spec.referenceSelf ?? spec.id)
}

export async function runModule(spec: Spec): Promise<ModuleReport> {
  const [html, dts] = await Promise.all([fetch(`https://bun.com/reference/bun/${spec.referenceSlug}`).then((r) => r.text()), Bun.file(`${TYPES_DIR}/${spec.dts}`).text()])
  const { inventory, counts, mismatches } = parseReferenceModule(html, spec.referenceSlug)
  if (spec.referenceSelf !== null) inventory.set("Self", [spec.referenceSelf])
  const runtime = await spec.buildRuntime()
  const typed = parseTypedFor(spec, dts)
  // Class/global pages list instance members (Worker#postMessage…) — not
  // module-level exports; they are validated by the class-surface tier.
  const selfValue = spec.referenceSelf !== null ? runtime[spec.referenceSelf] : undefined
  const instanceMembers =
    typeof selfValue === "function"
      ? new Set(
          ((): string[] => {
            // Walk the full prototype chain (Worker inherits EventTarget members).
            const names: string[] = []
            let proto: object | null = (selfValue as { prototype?: object }).prototype ?? null
            while (proto !== null && proto !== undefined && proto !== Object.prototype) {
              names.push(...Object.getOwnPropertyNames(proto))
              proto = Object.getPrototypeOf(proto)
            }
            names.push(...Object.getOwnPropertyNames(selfValue))
            return names
          })(),
        )
      : undefined
  const matrix = buildSurface({
    reference: inventory,
    runtime,
    typed,
    catalog: catalogCovered,
    typeLevel: spec.typeLevel,
    expectedAbsent: spec.expectedAbsent,
    instanceMembers,
    resolveAlias: spec.resolveAlias,
  })
  const tiers = await spec.runTiers()
  return {
    module: spec.module ?? spec.id,
    reference: { counts, mismatches },
    runtimeExports: Object.keys(runtime).sort(),
    typedValueSymbols: [...typed.values.keys()].sort(),
    undocumented: matrix.filter((r) => r.runtime !== null && r.types === null && r.state.startsWith("runtime export")).map((r) => r.symbol),
    absentValueSymbols: matrix.filter((r) => r.state.startsWith("declared + referenced but absent")).map((r) => r.symbol),
    matrix,
    tiers,
    notes: spec.notes,
  }
}

// --- CLI ---------------------------------------------------------------------

export async function run(args: string[]): Promise<number> {
  const json = args.includes("--json")
  const filter = args.find((a) => !a.startsWith("--"))
  const specs = filter === undefined ? SPECS : SPECS.filter((s) => s.id === filter || s.module === filter)
  if (specs.length === 0) {
    console.error(`unknown module: ${filter} (known: ${SPECS.map((s) => s.id).join(", ")})`)
    return 1
  }

  const reports: ModuleReport[] = []
  for (const spec of specs) reports.push(await runModule(spec))

  if (json) {
    console.log(
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          bun: { version: Bun.version, revision: String(Bun.revision).slice(0, 9) },
          modules: reports,
        },
        null,
        2,
      ),
    )
  } else {
    for (const r of reports) {
      console.log(styleText("bold", `\n■ ${r.module} · bun ${Bun.version}+${String(Bun.revision).slice(0, 9)}`))
      console.log(
        `reference page: ${Object.entries(r.reference.counts)
          .map(([k, v]) => `${k} ${v}`)
          .join(" · ")}` + (r.reference.mismatches.length > 0 ? styleText("yellow", ` · MISMATCH: ${r.reference.mismatches.join("; ")}`) : ""),
      )
      console.log(`typed value symbols: ${r.typedValueSymbols.length} · runtime exports: ${r.runtimeExports.length}`)
      console.log(
        Bun.inspect.table(
          r.matrix.map((row) => ({
            symbol: row.symbol,
            types: row.types ?? "—",
            runtime: row.runtime ?? "—",
            reference: row.reference ? "✓" : "✗",
            catalog: row.catalog ? "✓" : "—",
            state: row.state,
          })),
          ["symbol", "types", "runtime", "reference", "catalog", "state"],
          { colors: true },
        ),
      )
      console.log(
        Bun.inspect.table(
          r.tiers.map((t) => ({ tier: t.tier, ok: t.ok ? "✓" : "✗", detail: t.detail })),
          ["tier", "ok", "detail"],
          { colors: true },
        ),
      )
      console.log(styleText(r.undocumented.length === 0 ? "green" : "yellow", `undocumented runtime exports: ${r.undocumented.length === 0 ? "none" : r.undocumented.join(", ")}`))
      console.log(
        styleText(
          r.absentValueSymbols.length === 0 ? "green" : "red",
          `declared-but-absent value symbols: ${r.absentValueSymbols.length === 0 ? "none — the module matches its types" : r.absentValueSymbols.join(", ")}`,
        ),
      )
      const passed = r.tiers.filter((t) => t.ok).length
      console.log(styleText(passed === r.tiers.length ? "green" : "red", `conformance: ${passed}/${r.tiers.length} tiers verified by execution`))
      for (const note of r.notes ?? []) console.log(styleText("dim", `  note: ${note}`))
    }
  }

  await Bun.write(
    new URL("../targets/conformance.json", import.meta.url),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        modules: reports,
      },
      null,
      2,
    ),
  )
  if (!json) console.log("\nmatrix: targets/conformance.json")

  const failedTiers = reports.flatMap((r) => r.tiers).filter((t) => !t.ok).length
  const absent = reports.flatMap((r) => r.absentValueSymbols).length
  return failedTiers === 0 && absent === 0 ? 0 : 1
}

if (import.meta.main) process.exitCode = await run(process.argv.slice(2))
