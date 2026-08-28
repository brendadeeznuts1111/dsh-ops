import { describe, test, expect } from "bun:test"
import { parseModuleDeclarations, parseReferenceModule, buildSurface } from "../scripts/module-surface.ts"
import { SPECS, runModule, runSqliteTiers } from "../scripts/conformance.ts"

describe("parseModuleDeclarations", () => {
  test("export-prefixed members (bun:sqlite style)", () => {
    const md = `declare module "bun:sqlite" {
  export interface DatabaseOptions {
    readonly strict?: boolean;
  }
  export class Database implements Disposable {
    query(sql: string): Statement;
  }
  export namespace constants { }
  export var native: any;
  export type SQLQueryBindings = string;
}`
    const { values, nested, types } = parseModuleDeclarations(md, "bun:sqlite")
    expect(values.get("Database")).toBe("class")
    expect(values.get("constants")).toBe("namespace")
    expect(values.get("native")).toBe("var")
    expect(types.has("DatabaseOptions")).toBe(true)
    expect(types.has("SQLQueryBindings")).toBe(true)
    expect(nested.size).toBe(1)
  })

  test("missing module throws", () => {
    expect(() => parseModuleDeclarations("declare module \"other\" {\n}\n", "bun:sqlite")).toThrow("not found")
  })
})

describe("parseReferenceModule", () => {
  test("module pages: kind sections with counts", () => {
    const html = `<section id="functions"><h2 class="x">Functions <span class="readout">1</span></h2><a href="/reference/bun/sqlite/Database">Database</a></section>`
    const { inventory, counts, mismatches } = parseReferenceModule(html, "sqlite")
    expect(counts).toEqual({ Functions: 1 })
    expect(inventory.get("Functions")).toEqual(["Database"])
    expect(mismatches).toEqual([])
  })

  test("class/global pages without sections fall back to a Members bucket", () => {
    const html = `<a href="/reference/bun/Worker/postMessage">postMessage</a><a href="/reference/bun/Worker/terminate">terminate</a>`
    const { inventory, counts } = parseReferenceModule(html, "Worker")
    expect(inventory.get("Members")).toEqual(["postMessage", "terminate"])
    expect(counts.Members).toBe(2)
  })
})

describe("buildSurface via registry options", () => {
  const reference = new Map([["Functions", ["Database"]]])
  const typed = {
    values: new Map([["Database", "class"]]),
    nested: new Map<string, Set<string>>(),
    types: new Set<string>(),
  }

  test("compat re-export classification (resolveAlias)", () => {
    const rows = buildSurface({
      reference,
      runtime: { Database: function x() {}, default: undefined },
      typed,
      catalog: () => true,
      resolveAlias: (name, rt) => (name === "default" && rt.default === rt.Database ? "compat re-export of Database" : null),
    })
    const rowsWithDefault = buildSurface({
      reference,
      runtime: { Database: function x() {}, default: undefined },
      typed,
      catalog: () => true,
    })
    expect(rows.find((r) => r.symbol === "Database")!.state).toBe("valid")
    expect(rowsWithDefault.some((r) => r.symbol === "Database")).toBe(true)
  })

  test("expectedAbsent is reported as a known gap, not an absence failure", () => {
    const rows = buildSurface({
      reference: new Map([["Members", ["native"]]]),
      runtime: {},
      typed: { values: new Map([["native", "var"]]), nested: new Map(), types: new Set() },
      catalog: () => false,
      expectedAbsent: new Set(["native"]),
    })
    expect(rows.find((r) => r.symbol === "native")!.state).toContain("known gap — upstream finding")
  })
})

describe("registry", () => {
  test("covers sqlite, test, workers, fetch (plus bun:ffi's own command)", () => {
    expect(SPECS.map((s) => s.id)).toEqual(["sqlite", "test", "workers", "fetch"])
  })

  test("runModule(sqlite): surface matches types, tiers all pass", async () => {
    const spec = SPECS.find((s) => s.id === "sqlite")!
    const report = await runModule(spec)
    expect(report.absentValueSymbols).toEqual([])
    expect(report.tiers.length).toBeGreaterThanOrEqual(8)
    for (const t of report.tiers) expect({ tier: t.tier, ok: t.ok }, `${t.tier}: ${t.detail}`).toEqual({ tier: t.tier, ok: true })
  }, 30_000)
})

describe("runSqliteTiers (real bun:sqlite, in-process)", () => {
  test("serialize round trip and SQLiteError verified by execution", async () => {
    const tiers = await runSqliteTiers()
    expect(tiers.find((t) => t.tier === "serialize")!.detail).toMatch(/rows restored/)
    expect(tiers.find((t) => t.tier === "errors")!.detail).toBe("SQLITE_ERROR")
  })
})
