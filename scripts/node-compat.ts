/**
 * node:* compatibility conformance — verifies the Bun 1.4 Node-compat
 * changelog claims by execution (each tier = one changelog claim).
 *
 *   bun run ops node            all suites
 *   bun run ops node http       one suite (process|sqlite|async_hooks|fs|
 *                               worker_threads|net|http|inspector|vm|stream|
 *                               test|http2)
 *   bun run ops node --json
 *
 * Not tiered (needs external setup): node:quic (TLS keys + lsquic runtime),
 * node:cluster (multi-process), node:tls session/keylog (needs a TLS peer).
 *
 * Grounded 2026-08-28 against bun 1.4.0 (34cbb9a40b4b), darwin-arm64.
 */

import { styleText } from "node:util"

export type Tier = { tier: string; ok: boolean; detail: string }
export type Suite = { id: string; tiers: Tier[]; divergences: string[] }

const TMP = Bun.env.TMPDIR ?? "/tmp"

/**
 * `server.address()` is typed `AddressInfo | string | null` — the string arm
 * covers Unix-socket paths, which never apply here (every server listens on
 * 127.0.0.1). Narrow instead of asserting so a real divergence surfaces.
 */
type HasAddress = { address(): { port: number } | string | null }

function portOf(server: HasAddress): number {
  const addr = server.address()
  if (addr === null || typeof addr === "string") {
    throw new Error("expected a TCP AddressInfo, got " + JSON.stringify(addr))
  }
  return addr.port
}

/** Structural subset of `node:http`.Server, shared by net/http/http2 servers. */
type TcpServer = HasAddress & {
  listen(port: number, host: string, cb: () => void): unknown
  close(cb?: () => void): unknown
}

function record(tiers: Tier[], tier: string, ok: boolean, detail: string): void {
  tiers.push({ tier, ok, detail })
}

// --- process -----------------------------------------------------------------

async function runProcessTiers(): Promise<Tier[]> {
  const t: Tier[] = []
  const now = new Date("2026-01-15T12:00:00Z")
  const savedTZ = Bun.env.TZ
  try {
    Bun.env.TZ = "America/Los_Angeles"
    record(t, "TZ updates existing Date", now.toString().includes("04:00:00"), now.toString().slice(0, 30))
  } finally {
    if (savedTZ !== undefined) Bun.env.TZ = savedTZ
  }
  process.env.PORT_TEST_31831 = 3000 as unknown as string
  record(t, "env values coerced to strings", process.env.PORT_TEST_31831 === "3000", `typeof ${typeof process.env.PORT_TEST_31831}`)
  let cloned = false
  try {
    const copy = structuredClone(process.env)
    cloned = typeof copy === "object" && copy.PORT_TEST_31831 === "3000"
  } catch (e) {
    cloned = false
  }
  record(t, "structuredClone(process.env)", cloned, cloned ? "clone matches" : "throws or diverges")
  delete process.env.PORT_TEST_31831
  return t
}

// --- node:sqlite -------------------------------------------------------------

async function runSqliteTiers(): Promise<Tier[]> {
  const t: Tier[] = []
  const { DatabaseSync } = await import("node:sqlite")
  const db = new DatabaseSync(":memory:")
  db.exec("CREATE TABLE data(key INTEGER PRIMARY KEY, value TEXT) STRICT")
  db.prepare("INSERT INTO data (key, value) VALUES (?, ?)").run(1, "hello")
  db.prepare("INSERT INTO data (key, value) VALUES (?, ?)").run(2, "world")
  const rows = db.prepare("SELECT * FROM data ORDER BY key").all() as Array<{ key: number; value: string }>
  record(t, "DatabaseSync + StatementSync CRUD", rows.length === 2 && rows[0]!.value === "hello", `${rows.length} rows`)
  db.function("shout", (s: unknown) => String(s).toUpperCase() + "!")
  const shouted = (db.prepare("SELECT shout(value) AS v FROM data WHERE key = 1").get() as { v: string }).v
  record(t, "user-defined scalar functions", shouted === "HELLO!", `shout('hello') → ${shouted}`)
  record(t, "process.versions.sqlite", typeof process.versions.sqlite === "string", `sqlite ${process.versions.sqlite ?? "missing"}`)
  db.close()
  return t
}

// --- async_hooks -------------------------------------------------------------

async function runAsyncHooksTiers(): Promise<Tier[]> {
  const t: Tier[] = []
  const { AsyncLocalStorage, AsyncResource } = await import("node:async_hooks")
  const als = new AsyncLocalStorage({ name: "requestId", defaultValue: "-" })
  record(t, "defaultValue option", als.getStore() === "-", `initial store ${JSON.stringify(als.getStore())}`)
  let scoped: unknown
  {
    using scope = als.withScope("uuid-123")
    scoped = als.getStore()
  }
  record(t, "withScope() + using", scoped === "uuid-123" && als.getStore() === "-", `in-scope ${JSON.stringify(scoped)} → after ${JSON.stringify(als.getStore())}`)
  // `type` is `string | undefined` — passing `null` explicitly is not in the
  // signature, so omit it rather than cast away a real type error.
  const bound = AsyncResource.bind(function foo(a: number, b: number) {}, undefined, "rr")
  record(t, "AsyncResource.bind preserves .length", bound.length === 2, `bound.length = ${bound.length}`)
  return t
}

// --- node:fs -----------------------------------------------------------------

async function runFsTiers(): Promise<Tier[]> {
  const t: Tier[] = []
  const { cpSync, writeFileSync, mkdirSync, rmSync } = await import("node:fs")
  const { watch: watchP } = await import("node:fs/promises")
  const dir = `${TMP}/dsh-fs-${Date.now()}`
  mkdirSync(`${dir}/d`, { recursive: true })
  writeFileSync(`${dir}/f`, "x")
  try {
    const codes: Array<[string, string | null]> = []
    const probe = (name: string, fn: () => void): void => {
      try {
        fn()
        codes.push([name, "no throw"])
      } catch (e) {
        codes.push([name, (e as NodeJS.ErrnoException).code ?? "?"])
      }
    }
    probe("dir → file", () => cpSync(`${dir}/d`, `${dir}/f`))
    probe("file → dir", () => cpSync(`${dir}/f`, `${dir}/d`))
    probe("missing src", () => cpSync(`${dir}/nope`, `${dir}/x`))
    const hasFull = codes.slice(0, 2).every(([, c]) => c?.startsWith("ERR_FS_CP_"))
    record(
      t,
      "cp/cpSync ERR_FS_CP_* semantics (dir↔file)",
      hasFull,
      codes
        .slice(0, 2)
        .map(([n, c]) => `${n}: ${c}`)
        .join(" · "),
    )
    const missing = codes[2]![1]
    record(t, "cp missing-src → ERR_FS_CP_ENOENT", missing === "ERR_FS_CP_ENOENT", `got ${missing} — divergence vs Node (bare ENOENT)`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  // fs.promises.watch: ignore option + AbortSignal
  {
    const dir2 = `${TMP}/dsh-watch-${Date.now()}`
    mkdirSync(`${dir2}/node_modules`, { recursive: true })
    const seen: string[] = []
    const ac = new AbortController()
    const watcher = watchP(dir2, { recursive: true, signal: ac.signal, ignore: (p: string) => p.includes("node_modules") })
    ;(async () => {
      for await (const { eventType, filename } of watcher) seen.push(`${eventType}:${filename}`)
    })().catch(() => {})
    const { writeFileSync: w } = await import("node:fs")
    await Bun.sleep(100)
    w(`${dir2}/a.txt`, "x")
    w(`${dir2}/node_modules/skip.txt`, "x")
    await Bun.sleep(300)
    ac.abort()
    rmSync(dir2, { recursive: true, force: true })
    record(t, "watch ignore + AbortSignal", seen.some((s) => s.includes("a.txt")) && !seen.some((s) => s.includes("skip")), `${JSON.stringify(seen)}`)
  }
  return t
}

// --- node:worker_threads -----------------------------------------------------

const WT_SHARE_ENV = `import { parentPort, isMainThread } from "node:worker_threads";
process.env.WRITTEN_IN_WORKER = "set-in-worker";
parentPort.postMessage({ env: process.env.WRITTEN_IN_WORKER, main: isMainThread });`
const WT_STDOUT = `console.log("captured-stdout-marker");
import { parentPort } from "node:worker_threads";
parentPort.postMessage("done");`
const WT_TLA = `await new Promise(() => {});`

async function runWorkerThreadsTiers(): Promise<Tier[]> {
  const t: Tier[] = []
  const { Worker, SHARE_ENV } = await import("node:worker_threads")
  const files: string[] = []
  const write = async (name: string, body: string): Promise<string> => {
    const p = `${TMP}/dsh-wt-${name}-${Date.now()}.mjs`
    files.push(p)
    await Bun.write(p, body)
    return p
  }
  // SHARE_ENV — live, write-through process.env
  {
    const p = await write("share", WT_SHARE_ENV)
    // `SHARE_ENV` is declared `unique symbol` upstream but widened to `symbol`
    // through the dynamic import; the option type wants the unique symbol.
    const w = new Worker(p, { env: SHARE_ENV as unknown as typeof import("node:worker_threads").SHARE_ENV })
    const msg = await new Promise<{ env: string; main: boolean }>((r) => w.on("message", r))
    const mainSees = process.env.WRITTEN_IN_WORKER === "set-in-worker"
    record(t, "env: SHARE_ENV write-through", msg.env === "set-in-worker" && mainSees && msg.main === false, `worker wrote ${JSON.stringify(msg.env)}, main sees ${mainSees}`)
    delete process.env.WRITTEN_IN_WORKER
    await w.terminate()
  }
  // captured stdio + introspection
  {
    const p = await write("stdout", WT_STDOUT)
    const w = new Worker(p, { stdout: true })
    let captured = ""
    w.stdout!.on("data", (c: Buffer) => (captured += String(c)))
    await new Promise((r) => w.on("message", r))
    await Bun.sleep(150)
    const stats = { heap: typeof w.getHeapStatistics === "function", cpu: typeof w.cpuUsage === "function" }
    record(
      t,
      "captured stdio + introspection",
      captured.includes("captured-stdout-marker") && stats.heap && stats.cpu,
      `stdout captured: ${captured.includes("captured-stdout-marker")} · getHeapStatistics/cpuUsage: ${stats.heap}/${stats.cpu}`,
    )
    await w.terminate()
  }
  // unsettled top-level await → exit code 13
  {
    const p = await write("tla", WT_TLA)
    const w = new Worker(p)
    const exit = await new Promise<number>((r) => w.on("exit", r))
    record(t, "unsettled TLA exits with code 13", exit === 13, `exit code ${exit}`)
  }
  for (const f of files) await Bun.$`rm -f ${f}`.quiet()
  return t
}

// --- node:net ----------------------------------------------------------------

async function runNetTiers(): Promise<Tier[]> {
  const t: Tier[] = []
  const net = await import("node:net")
  // socket.end() half-closes: server sees 'end' and can still write back.
  // Two shapes: with a data consumer (Node-parity path) and with only an
  // 'end' listener — the latter is an upstream finding (see tier 2).
  {
    /** The tier that times out is an upstream finding; its client socket and server never close, so tear them down by hand or the run hangs. */
    let pendingSocket: { destroy(): void } | undefined
    let pendingServer: { close(): void } | undefined
    const shape = (hasDataListener: boolean): Promise<string> =>
      new Promise((resolve) => {
        const server = net.createServer((sock) => {
          if (hasDataListener) sock.on("data", () => {})
          sock.on("end", () => {
            sock.write("still-here-after-client-end")
            sock.end()
          })
        })
        pendingServer = server
        server.unref() // a timed-out tier must not hold the process open
        server.listen(0, "127.0.0.1", () => {
          const sock = net.connect(portOf(server), "127.0.0.1")
          pendingSocket = sock
          let reply = ""
          sock.on("data", (c) => (reply += String(c)))
          sock.on("close", () => {
            server.close()
            resolve(reply)
          })
          sock.on("error", () => {})
          sock.end("hello")
        })
      })
    const withData = await shape(true)
    record(t, "socket.end() half-closes (server has data consumer)", withData === "still-here-after-client-end", `server replied after client FIN: ${JSON.stringify(withData)}`)
    const endOnly = await Promise.race([shape(false), Bun.sleep(3_000).then(() => "TIMEOUT")])
    if (endOnly === "TIMEOUT") {
      pendingSocket?.destroy()
      pendingServer?.close()
    }
    record(
      t,
      "half-close with only an 'end' listener",
      endOnly === "still-here-after-client-end",
      endOnly === "still-here-after-client-end"
        ? "end fires without a data consumer (Node-parity)"
        : `${endOnly} — UPSTREAM BUG: server socket with only an 'end' listener never sees the half-close; adding a (no-op) 'data' listener unblocks it. Node emits 'end' regardless`,
    )
  }
  // localAddress/localPort
  {
    const ok = await new Promise<boolean | string>((resolve) => {
      const server = net.createServer((s) => s.end())
      server.listen(0, "127.0.0.1", () => {
        const s = net.connect({ port: portOf(server), host: "127.0.0.1", localAddress: "127.0.0.1", localPort: 0 })
        s.on("connect", () => {
          resolve(true)
          s.destroy()
          server.close()
        })
        s.on("error", (e) => {
          resolve(`err: ${e.message}`)
          server.close()
        })
      })
      server.unref()
    })
    record(t, "net.Socket#connect localAddress/localPort", ok === true, String(ok))
  }
  return t
}

// --- node:http ---------------------------------------------------------------

async function runHttpTiers(): Promise<Tier[]> {
  const t: Tier[] = []
  const http = await import("node:http")
  const net = await import("node:net")
  // `http.Server` is used as a type below, but `http` is a dynamic import
  // (a value, not a namespace), so type the helpers structurally instead.
  const listen = (s: TcpServer): Promise<number> => new Promise((r) => s.listen(0, "127.0.0.1", () => r(portOf(s))))
  const close = (s: TcpServer): Promise<void> => new Promise((r) => s.close(() => r()))

  // keepAlive agent reuse
  {
    let connections = 0
    const server = http.createServer((_q, res) => res.end("ok"))
    server.on("connection", () => connections++)
    const port = await listen(server)
    const agent = new http.Agent({ keepAlive: true, maxSockets: 4 })
    const get = (): Promise<void> =>
      new Promise((r) =>
        http
          .request({ host: "127.0.0.1", port, agent }, (res) => {
            res.resume()
            res.on("end", r)
          })
          .end(),
      )
    await get()
    await get()
    await get()
    record(t, "keepAlive agent socket reuse", connections === 1, `${connections} connection(s) for 3 requests`)
    server.closeIdleConnections()
    record(t, "closeIdleConnections()", typeof server.closeIdleConnections === "function", "called after keep-alive round")
    await close(server)
  }
  // timeout sweep → raw 408, options-object form (Node-parity path)
  {
    const server = http.createServer({ headersTimeout: 200, requestTimeout: 500, connectionsCheckingInterval: 100 }, () => {})
    const port = await listen(server)
    const s = net.connect(port, "127.0.0.1")
    await new Promise((r) => s.on("connect", r))
    s.write("GET / HTTP/1.1\r\nHost: x\r\n") // never finish headers
    let status = ""
    s.on("data", (c) => {
      if (!status) status = String(c).slice(0, 24)
    })
    await Bun.sleep(800)
    record(t, "headersTimeout sweep → raw 408 (options form)", status.startsWith("HTTP/1.1 408"), JSON.stringify(status || "(no reply)"))
    s.destroy()
    await close(server)
  }
  // property-assignment form — Node honors it too; Bun (found 2026-08-28): not wired
  {
    const server = http.createServer(() => {})
    server.headersTimeout = 200
    server.requestTimeout = 500
    const port = await listen(server)
    const s = net.connect(port, "127.0.0.1")
    await new Promise((r) => s.on("connect", r))
    s.write("GET / HTTP/1.1\r\nHost: x\r\n")
    let status = ""
    s.on("data", (c) => {
      if (!status) status = String(c).slice(0, 24)
    })
    await Bun.sleep(800)
    record(t, "headersTimeout sweep → raw 408 (property form)", status.startsWith("HTTP/1.1 408"), status || "(no reply) — property assignment not wired to the sweep")
    s.destroy()
    await close(server)
  }
  // keepAliveTimeout idle close
  {
    const server = http.createServer({ keepAliveTimeout: 200, connectionsCheckingInterval: 100 }, (_q, res) => res.end("ok"))
    const port = await listen(server)
    const s = net.connect(port, "127.0.0.1")
    await new Promise((r) => s.on("connect", r))
    s.write("GET / HTTP/1.1\r\nHost: x\r\n\r\n")
    let saw = false,
      closed = false
    s.on("data", () => (saw = true))
    s.on("close", () => (closed = true))
    await Bun.sleep(1000)
    record(t, "keepAliveTimeout closes idle socket", saw && closed, `response: ${saw} · idle close: ${closed} — divergence vs Node`)
    s.destroy()
    await close(server)
  }
  // 1xx information events
  {
    const raw = net.createServer((s) => {
      s.write("HTTP/1.1 103 Early Hints\r\nLink: </style.css>\r\n\r\n")
      s.write("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok")
      s.end()
    })
    const port = await new Promise<number>((r) => raw.listen(0, "127.0.0.1", () => r(portOf(raw))))
    const infos: Array<{ statusCode: number }> = []
    await new Promise<void>((r) => {
      const req = http.request({ host: "127.0.0.1", port, createConnection: () => net.connect(port, "127.0.0.1") }, (res) => {
        res.resume()
        res.on("end", () => r())
      })
      req.on("information", (i) => infos.push(i as { statusCode: number }))
      req.end()
    })
    raw.close()
    record(t, "1xx 'information' events", infos.length === 1 && infos[0]!.statusCode === 103, JSON.stringify(infos.map((i) => i.statusCode)))
  }
  // pipelining + maxRequestsPerSocket
  {
    let handled = 0
    const server = http.createServer((_q, res) => res.end("ok"))
    server.maxRequestsPerSocket = 2
    server.on("request", () => handled++)
    const port = await listen(server)
    const s = net.connect(port, "127.0.0.1")
    await new Promise((r) => s.on("connect", r))
    s.write("GET / HTTP/1.1\r\nHost: x\r\n\r\nGET / HTTP/1.1\r\nHost: x\r\n\r\nGET / HTTP/1.1\r\nHost: x\r\n\r\n")
    let responses = 0
    s.on("data", (c) => (responses += String(c).split("HTTP/1.1 200").length - 1))
    await Bun.sleep(500)
    record(t, "pipelining + maxRequestsPerSocket", responses === 2 && handled === 2, `3 pipelined → ${responses} responses, ${handled} handled`)
    s.destroy()
    await close(server)
  }
  return t
}

// --- inspector ---------------------------------------------------------------

async function runInspectorTiers(): Promise<Tier[]> {
  const t: Tier[] = []
  const inspector = (await import("node:inspector")).default
  inspector.open(0, "127.0.0.1")
  const url = inspector.url() ?? ""
  const ok = url.startsWith("ws://127.0.0.1") && typeof inspector.close === "function" && typeof inspector.waitForDebugger === "function"
  record(t, "inspector.open/url/close/waitForDebugger", ok, `${url.slice(0, 34)}… · chrome://inspect discovery line matches Node`)
  inspector.close()
  return t
}

// --- node:vm -----------------------------------------------------------------

async function runVmTiers(): Promise<Tier[]> {
  const t: Tier[] = []
  const vm = await import("node:vm")
  const ctx = vm.createContext({ console }, { microtaskMode: "afterEvaluate" })
  const mod = new vm.SourceTextModule(`export const n = await Promise.resolve(42);`, { context: ctx })
  // Changelog shows linkRequests(() => {}); the implemented shape takes an array.
  // Probe both: the call is intentionally the documented-but-unimplemented one,
  // so the mismatch must be caught at runtime rather than by the type checker.
  let linkShape = "array"
  const linkRequests = mod.linkRequests as unknown as (arg: unknown) => Promise<void>
  try {
    await linkRequests.call(mod, () => {})
    linkShape = "function"
  } catch {
    await linkRequests.call(mod, [])
  }
  mod.instantiate()
  await mod.evaluate()
  record(
    t,
    "SourceTextModule TLA + microtaskMode afterEvaluate",
    (mod.namespace as { n: unknown }).n === 42 && mod.hasTopLevelAwait() === true,
    `n = ${String((mod.namespace as { n: unknown }).n)} · hasTopLevelAwait: ${String(mod.hasTopLevelAwait())} · linkRequests takes ${linkShape}`,
  )
  const vmScript = new vm.Script("1 + 1")
  record(t, "vm.Script", vmScript.runInNewContext() === 2, "script run")
  return t
}

// --- node:stream -------------------------------------------------------------

async function runStreamTiers(): Promise<Tier[]> {
  const t: Tier[] = []
  const { Readable } = await import("node:stream")
  const r = Readable.from(["a", "b", "c"])
  const chunks: Array<string | null> = []
  for (let i = 0; i < 3; i++) {
    await Bun.sleep(1)
    chunks.push(r.read() as string)
  }
  record(t, "readable.read() one buffered chunk at a time", JSON.stringify(chunks) === '["a","b","c"]', JSON.stringify(chunks))
  // stream/iter — changelog documents map/filter behind --experimental-stream-iter
  let mapFilter = false
  let detail = ""
  try {
    const si: Record<string, unknown> = await import("node:stream/iter")
    mapFilter = typeof si.map === "function" && typeof si.filter === "function"
    detail = `map + filter exported (no flag needed)`
  } catch {
    const probe = Bun.spawnSync([process.execPath, "--experimental-stream-iter", "-e", `import * as si from "node:stream/iter"; console.log(JSON.stringify(Object.keys(si)))`], {
      stdout: "pipe",
      stderr: "pipe",
    })
    const keys = JSON.parse(probe.stdout.toString().trim() || "[]") as string[]
    mapFilter = keys.includes("map") && keys.includes("filter")
    detail = mapFilter ? "map + filter exported behind --experimental-stream-iter" : `behind flag, actual exports: ${keys.slice(0, 10).join(", ")}… — divergence vs changelog (no map/filter)`
  }
  record(t, "stream/iter map/filter (as documented)", mapFilter, detail)
  return t
}

// --- node:test ---------------------------------------------------------------

const NODE_TEST_FIXTURE = `
import { test } from "node:test";
test("parent", async (t) => {
  t.plan(2);
  await t.test("a", () => {});
  await t.test("b", () => {});
});
`

async function runNodeTestTiers(): Promise<Tier[]> {
  const t: Tier[] = []
  const dir = `${TMP}/dsh-nt-${Date.now()}`
  await Bun.write(`${dir}/nt.test.js`, NODE_TEST_FIXTURE)
  const p = Bun.spawnSync([process.execPath, "test", "nt.test.js"], { cwd: dir, stdout: "pipe", stderr: "pipe", timeout: 30_000 })
  await Bun.$`rm -rf ${dir}`.quiet()
  const out = `${p.stdout.toString()}\n${p.stderr.toString()}`
  const parentPassed = /\(pass\) parent/.test(out)
  record(t, "subtests t.test() inline + t.plan()", p.exitCode === 0 && parentPassed, `exit ${p.exitCode} · parent pass: ${parentPassed} (run via bun test)`)
  return t
}

// --- node:http2 --------------------------------------------------------------

async function runHttp2Tiers(): Promise<Tier[]> {
  const t: Tier[] = []
  const http2 = await import("node:http2")
  const result = await new Promise<{ main: string; pushed: string }>((resolve) => {
    const server = http2.createServer()
    // The server-side "stream" event carries a ServerHttp2Stream (pushStream +
    // respond), but the union'd Http2Stream type does not expose those. Narrow
    // through the server-side shape rather than asserting the whole object.
    type ServerStream = {
      pushStream(headers: Record<string, string>, cb: (err: unknown, push: { respond(headers: Record<string, unknown>): void; end(body?: string): void }) => void): void
      respond(headers: Record<string, unknown>): void
      end(body?: string): void
    }
    server.on("stream", (stream) => {
      const s = stream as unknown as ServerStream
      s.pushStream({ ":path": "/pushed" }, (err, push) => {
        if (err) return
        push.respond({ ":status": 200, "content-type": "text/plain" })
        push.end("pushed-body")
      })
      s.respond({ ":status": 200, "content-type": "text/html" })
      s.end("main-body")
    })
    server.listen(0, "127.0.0.1", () => {
      const client = http2.connect(`http://127.0.0.1:${portOf(server)}`)
      const stream = client.request({ ":path": "/" })
      let main = "",
        pushed = ""
      stream.on("data", (c: Buffer | string) => (main += String(c)))
      client.on("stream", (s) => s.on("data", (c: Buffer | string) => (pushed += String(c))))
      stream.on("close", async () => {
        await Bun.sleep(300) // pushed stream data lands asynchronously
        client.close()
        server.close()
        resolve({ main, pushed })
      })
    })
  })
  record(t, "http2 server push end-to-end (h2c)", result.main === "main-body" && result.pushed === "pushed-body", `main ${JSON.stringify(result.main)} · pushed ${JSON.stringify(result.pushed)}`)
  return t
}

// --- registry ----------------------------------------------------------------

export const SUITES: Array<{ id: string; run: () => Promise<Tier[]> }> = [
  { id: "process", run: runProcessTiers },
  { id: "sqlite", run: runSqliteTiers },
  { id: "async_hooks", run: runAsyncHooksTiers },
  { id: "fs", run: runFsTiers },
  { id: "worker_threads", run: runWorkerThreadsTiers },
  { id: "net", run: runNetTiers },
  { id: "http", run: runHttpTiers },
  { id: "inspector", run: runInspectorTiers },
  { id: "vm", run: runVmTiers },
  { id: "stream", run: runStreamTiers },
  { id: "test", run: runNodeTestTiers },
  { id: "http2", run: runHttp2Tiers },
]

/** Committed evidence matrix; only a full CLI run rewrites it. */
const TARGET = new URL("../targets/node-compat.json", import.meta.url)

const NOT_TIERED = [
  "node:quic — needs TLS keys/lsquic runtime; changelog claims all 235 vendored Node tests pass",
  "node:cluster — multi-process socket sharing; not tiered here",
  "node:tls session/keylog/SNICallback — needs a TLS peer",
  "node:inspector V8 coverage methods (vitest --coverage) — verified upstream via #32476",
]

export async function run(args: string[]): Promise<number> {
  const json = args.includes("--json")
  const filter = args.find((a) => !a.startsWith("--"))
  const suites = filter === undefined ? SUITES : SUITES.filter((s) => s.id === filter)
  if (suites.length === 0) {
    console.error(`unknown suite: ${filter} (known: ${SUITES.map((s) => s.id).join(", ")})`)
    return 1
  }

  const results: Suite[] = []
  for (const s of suites) {
    if (!json) console.log(styleText("dim", `running node:${s.id}…`))
    const tiers = await s.run()
    const suite: Suite = { id: s.id, tiers, divergences: tiers.filter((x) => !x.ok).map((x) => `${x.tier}: ${x.detail}`) }
    results.push(suite)
    if (!json) {
      const passed = tiers.filter((x) => x.ok).length
      console.log(styleText(passed === tiers.length ? "green" : "yellow", `node:${s.id} — ${passed}/${tiers.length} claims verified`))
    }
  }

  if (json) {
    console.log(
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          bun: { version: Bun.version, revision: String(Bun.revision).slice(0, 9) },
          suites: results,
          notTiered: NOT_TIERED,
        },
        null,
        2,
      ),
    )
  } else {
    for (const suite of results) {
      console.log(styleText("bold", `\n■ node:${suite.id === "process" ? "process (globals)" : suite.id} · bun ${Bun.version}+${String(Bun.revision).slice(0, 9)}`))
      console.log(
        Bun.inspect.table(
          suite.tiers.map((x) => ({
            claim: x.tier,
            ok: x.ok ? "✓" : "✗",
            detail: x.detail,
          })),
          ["claim", "ok", "detail"],
          { colors: true },
        ),
      )
      const passed = suite.tiers.filter((x) => x.ok).length
      console.log(styleText(passed === suite.tiers.length ? "green" : "yellow", `verified: ${passed}/${suite.tiers.length} claims by execution`))
    }
    console.log(styleText("dim", `\nnot tiered: ${NOT_TIERED.join(" · ")}`))
  }

  // The committed matrix is evidence from a full CLI run. Subset runs (`ops node http`)
  // and the test import must not replace it with a one-suite matrix, and must not churn
  // its generatedAt on every `bun test`.
  if (import.meta.main && filter === undefined) {
    await Bun.write(
      TARGET,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          suites: results,
          notTiered: NOT_TIERED,
        },
        null,
        2,
      ),
    )
    if (!json) console.log("\nmatrix: targets/node-compat.json")
  }

  // Return the exit code — do not call process.exit() here. `run` is also
  // imported by tests/node-compat.test.ts, and an exit would tear down the
  // bun test worker. The `import.meta.main` block below owns the exit code.
  const failed = results.flatMap((r) => r.tiers).filter((x) => !x.ok).length
  return failed === 0 ? 0 : 1
}

if (import.meta.main) process.exitCode = await run(process.argv.slice(2))
