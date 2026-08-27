import { describe, expect, test } from "bun:test"
import { classify } from "../scripts/api-audit.ts"

const CATALOG = [
  { topic: "File I/O", needles: ["Bun.file"], description: "files" },
  { topic: "SQL Client", needles: ["Bun.SQL", "Bun.sql`"], description: "sql" },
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
})
