import { describe, test, expect } from "bun:test"
import { parseReferencePage, parseFfiDeclarations, buildSurface, runConformance, globalAliasTier } from "../scripts/ffi.ts"
import type { ReferenceInventory } from "../scripts/module-surface.ts"

// Fixture shaped like the live /reference/bun/ffi HTML (section blocks with
// kind counts in the h2 and members as /reference/bun/ffi/<name> hrefs).
const FIXTURE_HTML = `<main>
<section id="functions" class="mt-10"><h2 class="display">Functions <span class="readout">2</span></h2><ul>
<li><a href="/reference/bun/ffi/cc"><span>cc</span><span>()</span></a><p>Compile ISO C11 source code using TinyCC</p></li>
<li><a href="/reference/bun/ffi/dlopen"><span>dlopen</span><span>()</span></a><p>Open a native library and load symbols from it</p></li>
</ul></section>
<section id="classes" class="mt-10"><h2 class="display">Classes <span class="readout">1</span></h2><ul>
<li><a href="/reference/bun/ffi/JSCallback"><span>class </span><span>JSCallback</span></a><p>Pass a JavaScript function to FFI</p></li>
</ul></section>
<section id="enums" class="mt-10"><h2 class="display">Enums <span class="readout">1</span></h2><ul>
<li><a href="/reference/bun/ffi/FFIType"><span>enum </span><span>FFIType</span></a><p></p></li>
</ul></section>
<section id="namespaces" class="mt-10"><h2 class="display">Namespaces <span class="readout">1</span></h2><ul>
<li><a href="/reference/bun/ffi/read"><span>namespace </span><span>read</span></a><p>Read a value directly from a memory address</p></li>
</ul></section>
</main>`

describe("parseReferencePage", () => {
  test("splits sections, extracts counts and member names from hrefs", () => {
    const { inventory, counts, mismatches } = parseReferencePage(FIXTURE_HTML)
    expect(counts).toEqual({ Functions: 2, Classes: 1, Enums: 1, Namespaces: 1 })
    expect(inventory.get("Functions")).toEqual(["cc", "dlopen"])
    expect(inventory.get("Classes")).toEqual(["JSCallback"])
    expect(inventory.get("Enums")).toEqual(["FFIType"])
    expect(inventory.get("Namespaces")).toEqual(["read"])
    expect(mismatches).toEqual([])
  })

  test("count mismatch between header and list is surfaced", () => {
    const bad = FIXTURE_HTML.replace('<a href="/reference/bun/ffi/dlopen">', "")
    const { mismatches } = parseReferencePage(bad)
    expect(mismatches).toEqual(["Functions: header says 2, lists 1"])
  })

  test("no sections → empty inventory", () => {
    const { inventory, counts } = parseReferencePage("<main><p>no tables here</p></main>")
    expect(inventory.size).toBe(0)
    expect(counts).toEqual({})
  })
})

describe("parseFfiDeclarations", () => {
  test("module-level values, enums and nested namespace members", () => {
    const md = `declare module "bun:ffi" {
  enum FFIType {
    char = 0,
  }
  const FFIFunctionCallableSymbol: unique symbol;
  function dlopen<Fns extends Record<string, FFIFunction>>(
    path: string,
    symbols: Fns,
  ): LibraryObject;
  namespace read {
    function i8(ptr: number | bigint): number;
    function i32(ptr: number | bigint): number;
  }
  const suffix: string;
  class JSCallback {
    ptr: number | bigint;
  }
  interface Library {
    symbols: Fns;
  }
  type Pointer = number;
}`
    const { values, nested, types } = parseFfiDeclarations(md)
    expect(values.get("FFIType")).toBe("enum")
    expect(values.get("FFIFunctionCallableSymbol")).toBe("const")
    expect(values.get("dlopen")).toBe("function")
    expect(values.get("suffix")).toBe("const")
    expect(values.get("JSCallback")).toBe("class")
    expect([...nested.get("read")!]).toEqual(["i8", "i32"])
    expect(types.has("Library")).toBe(true)
    expect(types.has("Pointer")).toBe(true)
  })
})

describe("buildSurface", () => {
  const reference: ReferenceInventory = new Map([
    ["Functions", ["cc", "dlopen"]],
    ["Enums", ["FFIType"]],
  ])
  const typed = {
    values: new Map([
      ["cc", "function"],
      ["dlopen", "function"],
      ["FFIType", "enum"],
      ["Ghost", "const"],
    ]),
    nested: new Map<string, Set<string>>(),
    types: new Set(["Library"]),
  }
  const runtime = { cc: () => 0, dlopen: () => ({}), FFIType: { char: 0 }, native: { dlopen: () => ({}) } }
  const catalog = (s: string) => ["cc", "dlopen", "FFIType"].includes(s)

  test("documented + typed + referenced symbols are valid", () => {
    const rows = buildSurface({ reference, runtime, typed, catalog })
    const dlopen = rows.find((r) => r.symbol === "dlopen")!
    expect(dlopen.state).toBe("valid")
    expect(dlopen.reference).toBe(true)
    expect(dlopen.catalog).toBe(true)
  })

  test("enum declared → runtime object agrees", () => {
    const rows = buildSurface({ reference, runtime, typed, catalog })
    expect(rows.find((r) => r.symbol === "FFIType")!.state).toBe("valid")
  })

  test("runtime-only export is flagged undocumented", () => {
    const rows = buildSurface({ reference, runtime, typed, catalog })
    const native = rows.find((r) => r.symbol === "native")!
    expect(native.types).toBeNull()
    expect(native.state).toContain("no bun-types declaration")
    expect(native.state).toContain("no /reference page")
  })

  test("declared-but-absent symbol is flagged", () => {
    const rows = buildSurface({ reference, runtime, typed, catalog })
    expect(rows.find((r) => r.symbol === "Ghost")!.state).toContain("absent from the runtime module")
  })

  test("type-only reference member (interface/type) is expected to be absent", () => {
    const withLib: ReferenceInventory = new Map([...reference, ["Interfaces", ["Library"]]])
    const rows = buildSurface({ reference: withLib, runtime, typed, catalog })
    const lib = rows.find((r) => r.symbol === "Library")!
    expect(lib.state).toBe("type-only (interface/type/brand — no runtime value — expected)")
  })

  test("compat alias is classified via resolveAlias", () => {
    const rows = buildSurface({
      reference,
      runtime: { ...runtime, default: runtime },
      typed,
      catalog,
      resolveAlias: (name, rt) =>
        name === "default" && typeof rt.default === "object" && rt.default !== null ? `undocumented namespace copy (${Object.keys(rt.default as object).length} members)` : null,
    })
    const def = rows.find((r) => r.symbol === "default")!
    expect(def.state).toContain("namespace copy")
  })
})

describe("runConformance (real bun:ffi, in-process)", () => {
  test("every tier passes by execution", async () => {
    const tiers = await runConformance()
    expect(tiers.length).toBeGreaterThanOrEqual(7)
    for (const t of tiers) expect({ tier: t.tier, ok: t.ok }, `${t.tier}: ${t.detail}`).toEqual({ tier: t.tier, ok: true })
  })

  test("sqlite3 version decoded from native memory", async () => {
    const tiers = await runConformance()
    expect(tiers.find((t) => t.tier === "dlopen")!.detail).toMatch(/sqlite3 \d+\.\d+\.\d+/)
  })

  test("callback tier proves native→JS round trip", async () => {
    const tiers = await runConformance()
    expect(tiers.find((t) => t.tier === "callback")!.detail).toContain("142")
  })
})

describe("globalAliasTier", () => {
  test("Bun.FFI is a hidden subset alias of the module", async () => {
    const tier = await globalAliasTier()
    expect(tier.missing).toContain("FFIType")
    expect(tier.missing).toContain("suffix")
    expect(tier.missing).toContain("JSCallback")
    expect(tier.missing).toContain("cc")
    expect(tier.detail).toContain("untyped + undocumented")
  })
})
