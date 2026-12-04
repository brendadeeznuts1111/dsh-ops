import { describe, expect, test } from "bun:test"
import { classifyDelivery, parseContentRange } from "../scripts/desk-http-smoke.ts"

describe("content-range parsing", () => {
  test("parses a bounded range", () => {
    expect(parseContentRange("bytes 0-99/217417")).toEqual({ start: 0, end: 99, total: 217417 })
  })

  test("keeps an unknown total as null and rejects junk", () => {
    expect(parseContentRange("bytes 10-19/*")).toEqual({ start: 10, end: 19, total: null })
    expect(parseContentRange(null)).toBeNull()
    expect(parseContentRange("items 0-99/200")).toBeNull()
  })
})

const base = {
  kind: "file" as const,
  rangeWorks: true,
  identityRangeStatus: 206,
  compressedWorks: true,
  compressedRangeStatus: 206,
  hasValidator: true,
  contentRange: { start: 0, end: 99, total: 1000 },
}

describe("delivery classification", () => {
  test("a fully wired file is ok", () => {
    expect(classifyDelivery(base)).toMatchObject({ verdict: "ok" })
  })

  test("a file that ignores Range is a failure", () => {
    expect(classifyDelivery({ ...base, rangeWorks: false, identityRangeStatus: 200, contentRange: null }))
      .toMatchObject({ verdict: "range-missing" })
  })

  test("gzip dropping Range is its own verdict", () => {
    expect(classifyDelivery({ ...base, compressedWorks: false, compressedRangeStatus: 200 }))
      .toMatchObject({ verdict: "compression-drops-range" })
  })

  test("a ranged path without a validator is reported", () => {
    expect(classifyDelivery({ ...base, hasValidator: false })).toMatchObject({ verdict: "no-validator" })
  })

  test("a JSON endpoint that ignores Range is fine", () => {
    expect(classifyDelivery({ ...base, kind: "json", rangeWorks: false, identityRangeStatus: 200, contentRange: null }))
      .toMatchObject({ verdict: "ok" })
  })
})
