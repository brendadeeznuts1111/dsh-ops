import { describe, expect, test } from "bun:test"
import { classify, ENTRIES, type ApiEntry } from "../scripts/api-audit.ts"

const CATALOG: ApiEntry[] = [
  { topic: "File I/O", api: "Bun.file", needles: ["Bun.file"] },
  { topic: "SQL Client", api: "Bun.SQL", needles: ["Bun.SQL"] },
  { topic: "import.meta", api: "import.meta.url", needles: ["import.meta.url"], portable: true },
  { topic: "import.meta", api: "import.meta.dir", needles: ["import.meta.dir"] },
]

describe("api-audit classify", () => {
  test("bun-context usage counts files", () => {
    const files = new Map([
      ["scripts/heal.ts", "const f = Bun.file('x')"],
      ["scripts/mcp.ts", "Bun.file('y')"],
    ])
    const [row] = classify(files, CATALOG)
    expect(row).toMatchObject({ api: "Bun.file", status: "used", files: ["scripts/heal.ts", "scripts/mcp.ts"] })
  })

  test("Bun.* in a host-loaded module is a violation; legit usage stays listed", () => {
    const files = new Map([
      ["deliver.ts", "const f = Bun.file('x') // host-loaded"],
      ["scripts/heal.ts", "Bun.file('y')"],
    ])
    const [row] = classify(files, CATALOG)
    expect(row.status).toBe("violation")
    expect(row.violations).toEqual(["deliver.ts"])
    expect(row.files).toEqual(["scripts/heal.ts"])
  })

  test("multi-needle entries are any-match", () => {
    const files = new Map([["scripts/mcp.ts", "await Bun.SQL`select 1`"]])
    const [, sql] = classify(files, CATALOG)
    expect(sql.status).toBe("used")
    expect(sql.files).toEqual(["scripts/mcp.ts"])
  })

  test("absent APIs are unused", () => {
    const [row] = classify(new Map([["scripts/heal.ts", "Bun.sleep(1)"]]), CATALOG)
    expect(row.status).toBe("unused")
    expect(row.files).toEqual([])
  })

  test("portable entries in host-loaded modules never violate", () => {
    const files = new Map([["deliver.ts", "new URL('./t.json', import.meta.url)"]])
    const [, , url] = classify(files, CATALOG)
    expect(url.status).toBe("used")
    expect(url.violations).toEqual([])
  })

  test("Bun-only entries in host-loaded modules violate", () => {
    const files = new Map([["watch.ts", "const p = import.meta.dir"]])
    const [, , , dir] = classify(files, CATALOG)
    expect(dir.status).toBe("violation")
    expect(dir.violations).toEqual(["watch.ts"])
  })

  test("catalog covers the 39 official topics plus documented extras", () => {
    const topics = new Set(ENTRIES.map((e) => e.topic))
    // 39 official topics + extras: S3 (own page), Globals, Node Compatibility,
    // Package Management (CLI surface), per-member splits.
    expect(topics.size).toBeGreaterThanOrEqual(43)
    for (const official of [
      "HTTP Server", "Bundler", "File I/O", "S3 (File Storage)",
      "Globals (web standards)", "Node Compatibility", "Testing", "Package Management",
      "Low-level / Internals",
    ]) {
      expect(topics.has(official)).toBe(true)
    }
  })

  test("spawn/spawnSync needles do not cross-match", () => {
    const files = new Map([["scripts/x.ts", "Bun.spawnSync(['ls'])"]])
    const [spawn, spawnSync] = classify(files, [
      { topic: "Child Processes", api: "Bun.spawn", needles: ["Bun.spawn("] },
      { topic: "Child Processes", api: "Bun.spawnSync", needles: ["Bun.spawnSync"] },
    ])
    expect(spawn.status).toBe("unused")
    expect(spawnSync.status).toBe("used")
  })
})
