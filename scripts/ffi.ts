/**
 * bun:ffi — full conformance suite + four-way surface matrix.
 *
 *   bun run ops ffi          human report
 *   bun run ops ffi --json   machine output
 *
 * Layers (mirrors the /reference/bun/ffi page inventory — Functions 8,
 * Classes 1, Interfaces 6, Types 6, Variables 3, Enums 1, Namespaces 1):
 *
 *   surface     — reference page × bun:ffi runtime exports × bun-types
 *                 ffi.d.ts declarations × our api-audit catalog
 *   global      — the hidden Bun.FFI global alias vs the module
 *   conformance — dlopen, cstring, memory round trip, TinyCC cc,
 *                 JSCallback native→JS trampoline, viewSource,
 *                 suffix/FFIType — verified by execution
 *
 * Grounded 2026-08-28 against bun 1.4.0 (34cbb9a40b4b), darwin-arm64.
 */

import { styleText } from "node:util"
import { errorHeadline } from "./errors.ts"
import { TYPES_DIR } from "./types-dir.ts"
import { parseModuleDeclarations, parseReferenceModule, buildSurface, catalogCovered } from "./module-surface.ts"

// Back-compat exports (tests import the ffi-flavored names).
export const parseFfiDeclarations = (md: string) => parseModuleDeclarations(md, "bun:ffi")
export const parseReferencePage = (html: string) => parseReferenceModule(html, "ffi")
export { buildSurface, catalogCovered }

// --- conformance ------------------------------------------------------------

export type Tier = { tier: string; ok: boolean; detail: string }

function sqlitePath(): string {
  const libSuffix = process.platform === "darwin" ? "dylib" : "so"
  const candidates = process.platform === "darwin" ? ["/usr/lib/libsqlite3.dylib", `libsqlite3.${libSuffix}`] : ["libsqlite3.so.0", "libsqlite3.so", "libsqlite3"]
  return candidates[0]!
}

export async function runConformance(): Promise<Tier[]> {
  const tiers: Tier[] = []
  const record = (tier: string, ok: boolean, detail: string): void => {
    tiers.push({ tier, ok, detail })
  }
  const ffi = await import("bun:ffi")
  const { dlopen, FFIType, ptr, toBuffer, toArrayBuffer, CString, read, suffix, cc, JSCallback, viewSource } = ffi

  // 1. dlopen — open a real system library and call two C functions.
  try {
    const lib = dlopen(sqlitePath(), {
      sqlite3_libversion: { returns: FFIType.cstring, args: [] },
      sqlite3_libversion_number: { returns: FFIType.int, args: [] },
    })
    const version = lib.symbols.sqlite3_libversion()
    const number = lib.symbols.sqlite3_libversion_number()
    const ok = typeof version === "string" && version.length > 0 && typeof number === "number"
    record("dlopen", ok, `sqlite3 ${version} (libversion_number ${number})`)
  } catch (e) {
    record("dlopen", false, errorHeadline(e, "failed"))
  }

  // 2. cstring — 1.4 decodes cstring returns to plain strings; CString class
  //    wraps a raw NUL-terminated pointer (and no longer exposes .ptr).
  try {
    const raw = Buffer.from("dsh-ffi-ok\0", "utf8")
    const cs = new CString(ptr(raw))
    record("cstring", cs.toString() === "dsh-ffi-ok" && cs.length === 10, `CString("${cs.toString()}") length ${cs.length} · cstring return = plain string`)
  } catch (e) {
    record("cstring", false, errorHeadline(e, "failed"))
  }

  // 3. memory — ptr/toBuffer/toArrayBuffer/read round trip on a real Buffer.
  try {
    const buf = Buffer.alloc(16)
    buf.writeInt32LE(42, 0)
    const p = ptr(buf)
    const view = toBuffer(p, 0, 16)
    const ab = toArrayBuffer(p, 0, 16)
    const ok = read.i32(p) === 42 && view[0] === buf[0] && view.length === 16 && new Uint8Array(ab)[0] === buf[0] && ab.byteLength === 16
    record("memory", ok, `read.i32 ${read.i32(p)} · toBuffer alias ${view[0] === buf[0]} · toArrayBuffer ${ab.byteLength}B`)
  } catch (e) {
    record("memory", false, errorHeadline(e, "failed"))
  }

  // 4. cc — TinyCC compiles ISO C11 from a file and symbols become callable.
  let compiledSymbols: Record<string, (...args: never[]) => unknown> | undefined
  const cFile = `${Bun.env.TMPDIR ?? "/tmp"}/dsh-ops-ffi-${Date.now()}.c`
  try {
    await Bun.write(cFile, "typedef int (*cb_t)(int);\nint add7(int x) { return x + 7; }\nint apply_cb(cb_t f, int x) { return f(x) + 100; }\n")
    const compiled = cc({
      source: cFile,
      symbols: {
        add7: { returns: FFIType.int, args: [FFIType.int] },
        apply_cb: { returns: FFIType.int, args: [FFIType.ptr, FFIType.int] },
      },
    })
    compiledSymbols = compiled.symbols as never
    const result = (compiled.symbols.add7 as (x: number) => number)(35)
    record("cc", result === 42, `TinyCC add7(35) = ${result}`)
  } catch (e) {
    record("cc", false, errorHeadline(e, "failed"))
  }

  // 5. callback — JSCallback trampoline: native C calls back into JavaScript.
  try {
    if (compiledSymbols === undefined) throw new Error("cc tier failed — no compiled symbols")
    const jsCb = new JSCallback((x: number) => x * 2, { returns: FFIType.int, args: [FFIType.int] })
    if (jsCb.ptr === null) throw new Error("JSCallback has no native pointer")
    const result = (compiledSymbols.apply_cb as (f: number | bigint, x: number) => number)(jsCb.ptr, 21)
    record("callback", result === 142, `apply_cb(jsCb.ptr, 21) = ${result} (native → JS round trip)`)
  } catch (e) {
    record("callback", false, errorHeadline(e, "failed"))
  }

  // 6. viewSource — the generated C for a binding is inspectable.
  try {
    const src = viewSource({ sqlite3_libversion: { returns: FFIType.cstring, args: [] } })
    const ok = Array.isArray(src) && src.length > 0 && src.some((s) => s.includes("sqlite3_libversion"))
    record("viewSource", ok, `${src.length} generated line(s)`)
  } catch (e) {
    record("viewSource", false, errorHeadline(e, "failed"))
  }

  // 7. enum/suffix — FFIType numeric identity + platform library suffix.
  try {
    const expectedSuffix = process.platform === "darwin" ? "dylib" : "so"
    const ok = suffix === expectedSuffix && FFIType.char === 0 && FFIType.cstring === 14 && FFIType.function === 17 && FFIType.void === 13
    record("enum/suffix", ok, `suffix "${suffix}" · FFIType cstring=${FFIType.cstring} function=${FFIType.function}`)
  } catch (e) {
    record("enum/suffix", false, errorHeadline(e, "failed"))
  }

  await Bun.$`rm -f ${cFile}`.quiet()
  return tiers
}

/** The hidden Bun.FFI global vs the module surface. */
export async function globalAliasTier(): Promise<Tier & { missing: string[] }> {
  const ffi = await import("bun:ffi")
  const alias = (Bun as unknown as Record<string, unknown>).FFI as Record<string, unknown> | undefined
  const moduleKeys = Object.keys(ffi)
  if (alias === undefined || typeof alias !== "object") {
    return { tier: "Bun.FFI global", ok: true, detail: "absent (module-only — clean)", missing: [] }
  }
  const members = Object.keys(alias)
  const missing = moduleKeys.filter((k) => !(k in alias))
  return {
    tier: "Bun.FFI global",
    ok: false,
    detail: `hidden alias with ${members.length}/${moduleKeys.length} module members (omits ${missing.join(", ")}) — untyped + undocumented`,
    missing,
  }
}

// --- CLI ---------------------------------------------------------------------

export async function run(args: string[]): Promise<number> {
  const json = args.includes("--json")
  const [referenceHtml, ffiMd] = await Promise.all([fetch("https://bun.com/reference/bun/ffi").then((r) => r.text()), Bun.file(`${TYPES_DIR}/ffi.d.ts`).text()])
  const { inventory, counts, mismatches } = parseReferencePage(referenceHtml)
  const runtime = (await import("bun:ffi")) as unknown as Record<string, unknown>
  const typed = parseFfiDeclarations(ffiMd)
  const rows = buildSurface({
    reference: inventory,
    runtime,
    typed,
    catalog: catalogCovered,
    typeLevel: new Set(["FFIFunctionCallableSymbol"]),
    resolveAlias: (name) => {
      if (name === "default" && typeof runtime.default === "object" && runtime.default !== null) {
        return `undocumented namespace copy (${Object.keys(runtime.default).length} members, omits cc/viewSource)`
      }
      return null
    },
  })
  const alias = await globalAliasTier()
  const conformance = await runConformance()

  const undocumented = rows.filter((r) => r.types === null && r.runtime !== null)
  const broken = rows.filter((r) => r.state.startsWith("declared + referenced but absent"))
  const typeOnly = rows.filter((r) => r.state.startsWith("type-only"))
  const passed = conformance.filter((t) => t.ok).length

  if (json) {
    console.log(
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          bun: { version: Bun.version, revision: String(Bun.revision).slice(0, 9) },
          reference: { url: "https://bun.com/reference/bun/ffi", counts, mismatches },
          runtimeExports: Object.keys(runtime).sort(),
          typedValueSymbols: [...typed.values.keys()].sort(),
          undocumentedRuntimeExports: undocumented.map((r) => r.symbol),
          matrix: rows,
          globalAlias: alias,
          conformance,
          totals: {
            documentedValueSymbols: rows.filter((r) => r.types !== null).length,
            undocumented: undocumented.length,
            absent: broken.length,
            typeOnly: typeOnly.length,
            conformance: `${passed}/${conformance.length}`,
          },
        },
        null,
        2,
      ),
    )
    return passed === conformance.length && broken.length === 0 ? 0 : 1
  }

  console.log(`bun:ffi surface · bun ${Bun.version}+${String(Bun.revision).slice(0, 9)} · ${TYPES_DIR}`)
  console.log(
    `reference page: ${Object.entries(counts)
      .map(([k, v]) => `${k} ${v}`)
      .join(" · ")}`,
  )
  if (mismatches.length > 0) console.log(styleText("yellow", `reference count mismatches: ${mismatches.join("; ")}`))
  console.log(`typed value symbols: ${typed.values.size} · runtime exports: ${Object.keys(runtime).length}`)
  console.log(
    Bun.inspect.table(
      rows.map((r) => ({
        symbol: r.symbol,
        types: r.types ?? "—",
        runtime: r.runtime ?? "—",
        reference: r.reference ? "✓" : "✗",
        catalog: r.catalog ? "✓" : "—",
        state: r.state,
      })),
      ["symbol", "types", "runtime", "reference", "catalog", "state"],
      { colors: true },
    ),
  )

  console.log(`\nglobal alias: ${alias.detail}`)
  console.log(
    Bun.inspect.table(
      conformance.map((t) => ({
        tier: t.tier,
        ok: t.ok ? "✓" : "✗",
        detail: t.detail,
      })),
      ["tier", "ok", "detail"],
      { colors: true },
    ),
  )

  const color = (n: number) => (n === 0 ? "green" : "red") as "green" | "red"
  console.log(styleText(color(undocumented.length), `\nundocumented runtime exports: ${undocumented.length === 0 ? "none" : undocumented.map((r) => r.symbol).join(", ")}`))
  console.log(styleText(color(broken.length), `declared-but-absent value symbols: ${broken.length === 0 ? "none — the module matches its types" : broken.map((r) => r.symbol).join(", ")}`))
  console.log(`type-only reference members: ${typeOnly.length} (interfaces/types/brand — no runtime value)`)
  console.log(styleText(passed === conformance.length ? "green" : "red", `conformance: ${passed}/${conformance.length} tiers verified by execution`))
  await Bun.write(
    new URL("../targets/ffi.json", import.meta.url),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        reference: { counts, mismatches },
        runtimeExports: Object.keys(runtime).sort(),
        undocumentedRuntimeExports: undocumented.map((r) => r.symbol),
        matrix: rows,
        globalAlias: alias,
        conformance,
      },
      null,
      2,
    ),
  )
  console.log("\nmatrix: targets/ffi.json")
  return passed === conformance.length && broken.length === 0 ? 0 : 1
}

if (import.meta.main) process.exitCode = await run(process.argv.slice(2))
