import { describe, expect, test } from "bun:test"
import { classify } from "../scripts/api-audit.ts"

const CATALOG = [
  { topic: "File I/O", needles: ["Bun.file"], description: "files" },
  { topic: "SQL Client", needles: ["Bun.SQL", "Bun.sql`"], description: "sql" },
  {
    topic: "import.meta",
    needles: ["import.meta.dir", "import.meta.url"],
    portable: ["import.meta.url"],
    description: "module context",
  },
]

describe("api-audit classify", () => {
  test("bun-context usage counts files", () => {
    const files = new Map([
      ["scripts/heal.ts", "const f = Bun.file('x')"],
      ["scripts/mcp.ts", "Bun.file('y')"],
    ])
    const [row] = classify(files, CATALOG)
    expect(row).toMatchObject({ topic: "File I/O", status: "used", files: ["scripts/heal.ts", "scripts/mcp.ts"] })
  })

  test("Bun.* in a host-loaded module is a violation that wins over usage", () => {
    const files = new Map([
      ["deliver.ts", "const f = Bun.file('x') // host-loaded"],
      ["scripts/heal.ts", "Bun.file('y')"],
    ])
    const [row] = classify(files, CATALOG)
    expect(row.status).toBe("violation")
    expect(row.violations).toEqual(["deliver.ts"])
    expect(row.files).toEqual([])
  })

  test("multiple needles per row are any-match", () => {
    const files = new Map([["scripts/mcp.ts", "await Bun.sql`select 1`"]])
    const [, sql] = classify(files, CATALOG)
    expect(sql.status).toBe("used")
    expect(sql.files).toEqual(["scripts/mcp.ts"])
  })

  test("absent APIs are unused", () => {
    const [row] = classify(new Map([["scripts/heal.ts", "Bun.sleep(1)"]]), CATALOG)
    expect(row.status).toBe("unused")
    expect(row.files).toEqual([])
  })

  test("portable needles in host-loaded modules never violate", () => {
    const files = new Map([["deliver.ts", "new URL('./t.json', import.meta.url)"]])
    const [, , meta] = classify(files, CATALOG)
    expect(meta.status).toBe("used")
    expect(meta.violations).toEqual([])
  })

  test("Bun-only needles in host-loaded modules name the needle and file", () => {
    const files = new Map([["watch.ts", "const p = import.meta.dir"]])
    const [, , meta] = classify(files, CATALOG)
    expect(meta.status).toBe("violation")
    expect(meta.violations).toEqual(["import.meta.dir @ watch.ts"])
  })
})
