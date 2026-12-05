import { describe, expect, test } from "bun:test"
import { parseTargets } from "../scripts/desk-bridge-smoke.ts"

describe("desk bridge smoke targets", () => {
  test("defaults to both targets, no JSON", () => {
    const parsed = parseTargets([])
    expect(parsed.json).toBe(false)
    expect(parsed.targets.map((target) => target.name)).toEqual(["direct", "proxy"])
  })

  test("--target selects one, --json flips the format", () => {
    expect(parseTargets(["--target", "direct"]).targets.map((target) => target.name)).toEqual(["direct"])
    expect(parseTargets(["--json"]).json).toBe(true)
  })

  test("an unknown target falls back to both instead of running nothing", () => {
    expect(parseTargets(["--target", "nope"]).targets).toHaveLength(2)
  })
})
