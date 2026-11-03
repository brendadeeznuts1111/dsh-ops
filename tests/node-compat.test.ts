import { describe, test, expect } from "bun:test"
import { SUITES, run } from "../scripts/node-compat.ts"

describe("node-compat registry", () => {
  test("covers 12 node: compat suites", () => {
    expect(SUITES.map((s) => s.id)).toEqual([
      "process", "sqlite", "async_hooks", "fs", "worker_threads", "net",
      "http", "inspector", "vm", "stream", "test", "http2",
    ])
  })

  test("process tiers verified by execution", async () => {
    const tiers = await SUITES.find((s) => s.id === "process")!.run()
    expect(tiers.length).toBe(3)
    for (const t of tiers) expect({ tier: t.tier, ok: t.ok }, `${t.tier}: ${t.detail}`).toEqual({ tier: t.tier, ok: true })
  })

  test("node:sqlite tiers verified by execution", async () => {
    const tiers = await SUITES.find((s) => s.id === "sqlite")!.run()
    expect(tiers.length).toBe(3)
    for (const t of tiers) expect({ tier: t.tier, ok: t.ok }, `${t.tier}: ${t.detail}`).toEqual({ tier: t.tier, ok: true })
    expect(tiers.find((t) => t.tier === "process.versions.sqlite")!.detail).toMatch(/sqlite \d+\.\d+/)
  })

  test("async_hooks tiers verified by execution", async () => {
    const tiers = await SUITES.find((s) => s.id === "async_hooks")!.run()
    for (const t of tiers) expect({ tier: t.tier, ok: t.ok }, `${t.tier}: ${t.detail}`).toEqual({ tier: t.tier, ok: true })
  })

  test("a subset run reports the known divergence and leaves the committed matrix alone", async () => {
    // http suite carries the documented 408/keepAliveTimeout divergences.
    const target = new URL("../targets/node-compat.json", import.meta.url)
    const before = await Bun.file(target).text()
    const exit = await run(["http", "--json"])
    expect(exit).toBe(1)
    expect(await Bun.file(target).text()).toBe(before)
    const matrix = JSON.parse(before) as { suites: { id: string }[]; notTiered: string[] }
    expect(matrix.suites.map((s) => s.id)).toEqual(SUITES.map((s) => s.id))
    expect(matrix.notTiered.some((n) => n.includes("node:quic"))).toBe(true)
  })
})
