/**
 * Symbol validator — validates every Bun API symbol (from bun-types
 * declarations + runtime surface) against all ground truths:
 *
 *   bun run ops symbols
 *
 * Checks per symbol:
 *   runtime    declared symbol exists on the Bun object (or global)
 *   kind       runtime typeof agrees with the declared kind
 *   reference  /reference/bun/<symbol> page exists (sitemap)
 *   catalog    covered by an entry in our api-audit catalog
 *
 * Exit 1 if any declared symbol fails runtime validation.
 */

import { styleText } from "node:util"
import { parseDeclarations } from "./type-surface.ts"
import { parseFfiDeclarations } from "./ffi.ts"
import { ENTRIES } from "./api-audit.ts"
import { TYPES_DIR } from "./types-dir.ts"

type SymbolCheck = {
  symbol: string
  kind: string
  runtime: boolean
  kindMatch: boolean | null
  reference: boolean
  catalog: boolean
  severity: "error" | "warning" | "none"
  failures: string[]
}

/** Namespaces that only hold types — no runtime value is expected. */
const TYPE_ONLY_NAMESPACES = new Set(["__internal", "Build", "Password", "udp", "Spawn"])
/** Declared functions that are actually numeric flag constants at runtime. */
const NUMERIC_CONSTS = new Set(["dns.ADDRCONFIG", "dns.ALL", "dns.V4MAPPED"])

/** CLI entry: validates all symbols; exits 1 when any declared symbol is broken. */
export async function run(): Promise<number> {
  const md = await Bun.file(`${TYPES_DIR}/bun.d.ts`).text()
  const { members: typed } = parseDeclarations(md)
  const sitemap = await (await fetch("https://bun.com/sitemap.xml")).text()
  const referenceMembers = new Set(
    [...sitemap.matchAll(/<loc>(https:\/\/bun\.com\/reference\/bun\/[^<]*)<\/loc>/g)]
      .map((m) => m[1])
      .filter((u) => u.split("/").length === 6)
      .map((u) => u.split("/")[5]),
  )
  // Full reference paths (incl. nested members like dns/lookup), relative to /reference/bun/.
  const referenceUrls = new Set(
    [...sitemap.matchAll(/<loc>(https:\/\/bun\.com\/reference\/bun\/[^<]*)<\/loc>/g)]
      .map((m) => m[1].slice("https://bun.com/reference/bun/".length)),
  )
  const catalogNeedles = ENTRIES.flatMap((e) => e.needles)
  const catalogCovered = (name: string): boolean =>
    catalogNeedles.some((n) => n.includes(name) || name.includes(n.replace(/^Bun\./, "")))

  const checks: SymbolCheck[] = []
  function check(
    symbol: string,
    kind: string,
    runtimeValue: unknown,
    runtimeExists: boolean,
    opts: { referencePath?: string; note?: string; expectedAbsent?: boolean } = {},
  ): void {
    const failures: string[] = []
    let severity: SymbolCheck["severity"] = "none"
    if (!runtimeExists) {
      if (TYPE_ONLY_NAMESPACES.has(symbol) || opts.expectedAbsent === true) {
        failures.push(
          TYPE_ONLY_NAMESPACES.has(symbol)
            ? "type-side namespace (no runtime value — expected)"
            : "declared, no runtime value — expected",
        )
        severity = "warning"
      } else {
        failures.push("declared but absent at runtime")
        severity = "error"
      }
    }
    let kindMatch: boolean | null = null
    if (runtimeExists && runtimeValue !== null) {
      const runtimeType = typeof runtimeValue
      kindMatch =
        kind === "class" ? runtimeType === "function"
        : kind === "function" ? runtimeType === "function"
        : kind === "enum" ? runtimeType === "object"
        : ["const", "var"].includes(kind) ? ["function", "object", "string", "number", "boolean", "symbol"].includes(runtimeType)
        : null
      if (kindMatch === false) {
        failures.push(`declared ${kind}, runtime typeof ${runtimeType}`)
        if (severity === "none") severity = "warning"
      }
    }
    const hasReference =
      opts.referencePath !== undefined
        ? referenceUrls.has(opts.referencePath)
        : referenceMembers.has(symbol) ||
          referenceUrls.has(`${symbol.split(".")[0]}/${symbol.split(".")[1] ?? ""}`)
    if (!hasReference) {
      failures.push("no /reference page")
      // Members ahead of published types have no generated reference page —
      // same class as the runtime∧¬typed list.
      if (severity === "none") severity = "warning"
    }
    const catalog = catalogCovered(symbol)
    if (opts.note !== undefined) failures.push(opts.note)
    checks.push({ symbol, kind, runtime: runtimeExists, kindMatch, reference: hasReference, catalog, severity, failures })
  }

  // 1. Declared value members + namespaces on the Bun global.
  for (const member of typed.values()) {
    const exists = member.name in Bun
    const value = (Bun as unknown as Record<string, unknown>)[member.name]
    check(member.name, member.kind, value, exists || member.nested.size > 0)
    // 2. Nested namespace members.
    if (member.nested.size > 0 && value !== null && typeof value === "object") {
      const host = value as Record<string, unknown>
      for (const nested of member.nested) {
        check(`${member.name}.${nested}`, "function", host[nested], nested in host)
      }
    }
  }

  // 3. Runtime-ahead-of-types: present in Bun, never declared.
  for (const key of Object.keys(Bun)) {
    if (typed.has(key)) continue
    const note = key === "FFI"
      ? "hidden global alias of bun:ffi (subset surface, omits FFIType/suffix/JSCallback/cc/CFunction) — upstream finding"
      : undefined
    check(key, "untyped", (Bun as unknown as Record<string, unknown>)[key], true, { note })
  }

  // 4. Module surface: bun:ffi — declared module exports vs the runtime module.
  const ffiMd = await Bun.file(`${TYPES_DIR}/ffi.d.ts`).text()
  const ffiTyped = parseFfiDeclarations(ffiMd)
  const ffiModule = (await import("bun:ffi")) as unknown as Record<string, unknown>
  for (const [name, kind] of ffiTyped.values) {
    const value = ffiModule[name]
    check(
      `bun:ffi.${name}`,
      kind,
      value,
      name in ffiModule,
      {
        referencePath: `ffi/${name}`,
        expectedAbsent: name === "FFIFunctionCallableSymbol",
        note: name === "FFIFunctionCallableSymbol" ? "unique-symbol brand const (no runtime export — expected)" : undefined,
      },
    )
  }
  for (const nested of ffiTyped.nested.get("read") ?? []) {
    const host = ffiModule.read as Record<string, unknown>
    check(`bun:ffi.read.${nested}`, "function", host[nested], nested in host, { referencePath: "ffi/read" })
  }

  // --- report ---
  const errors = checks.filter((c) => c.severity === "error")
  const warnings = checks.filter((c) => c.severity === "warning")
  const tableRows = checks.map((c) => ({
    symbol: c.symbol,
    kind: c.kind,
    runtime: c.runtime ? "✓" : "✗",
    reference: c.reference ? "✓" : "✗",
    catalog: c.catalog ? "✓" : "—",
    severity: c.severity,
    state: c.failures.length === 0 ? "valid" : c.failures.join("; "),
  }))

  const noReference = warnings.filter((c) => c.failures.includes("no /reference page"))
  const uncataloged = checks.filter((c) => !c.catalog)

  console.log(`symbols validated: ${checks.length} · errors: ${errors.length} · warnings: ${warnings.length}`)
  console.log(`  no /reference page: ${noReference.length === 0 ? "none — the tree is complete" : noReference.map((c) => c.symbol).join(", ")}`)
  console.log(`  not in catalog: ${uncataloged.length} (candidates to widen the audit)`)

  if (errors.length > 0) {
    console.log("\n" + styleText("red", "💥 declared symbols failing runtime validation:"))
    console.log(Bun.inspect.table(
      errors.map((c) => ({ symbol: c.symbol, kind: c.kind, failures: c.failures.join("; ") })),
      ["symbol", "kind", "failures"],
      { colors: true },
    ))
  }

  await Bun.write(
    new URL("../targets/symbol-validation.json", import.meta.url),
    JSON.stringify({ validatedAt: new Date().toISOString(), total: checks.length, errors: errors.length, warnings: warnings.length, tableRows }, null, 2),
  )
  console.log("\nmatrix: targets/symbol-validation.json")
  return errors.length === 0 ? 0 : 1
}

if (import.meta.main) process.exit(await run())
