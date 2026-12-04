/**
 * Contract tests for the `Bun.semver` namespace declaration (bun-types
 * `namespace semver`): both arguments are stringified, `order` throws on an
 * invalid version, and the return type is -1 | 0 | 1. The declaration is looser
 * than it reads, so these pin what the current binary actually does and fail if
 * a Bun upgrade changes any of it.
 */
import { describe, expect, test } from "bun:test"
import { evaluateBunFloors } from "../scripts/bun-floors.ts"

const satisfies = (version: string, range: string) => Bun.semver.satisfies(version, range)

describe("Bun.semver.order", () => {
  test("throws only for input it cannot parse at all", () => {
    for (const invalid of ["", "abc", "1.4.5.6", " "]) {
      expect(() => Bun.semver.order(invalid, "1.0.0")).toThrow()
    }
  })

  test("does not throw for lenient versions the declaration calls invalid", () => {
    // node-semver rejects every one of these; Bun orders them instead.
    for (const lenient of ["1.4", "v1.4.5", "01.4.5", "1.4.5+build", "1.4.5-", "1.4.5+"]) {
      expect(typeof Bun.semver.order(lenient, "1.0.0")).toBe("number")
    }
  })

  test("returns only -1, 0, or 1 for parseable input", () => {
    expect(Bun.semver.order("1.4.5", "1.4.4")).toBe(1)
    expect(Bun.semver.order("1.4.4", "1.4.5")).toBe(-1)
    expect(Bun.semver.order("1.4.5", "1.4.5")).toBe(0)
    expect(Bun.semver.order("1.4.5+build.7", "1.4.5")).toBe(0) // build metadata is not ordered
    expect(Bun.semver.order("v1.4.5", "1.4.5")).toBe(0) // v-prefix is accepted by both
  })

  test("orders the 2^64-1 boundary that node-semver calls invalid", () => {
    // node-semver throws "Invalid major version" here; Bun compares, which is why
    // relationOf never uses the types' throw contract as validation.
    expect(Bun.semver.order("18446744073709551615.0.0", "18446744073709551614.0.0")).toBe(1)
    expect(Bun.semver.order("18446744073709551614.0.0", "18446744073709551615.0.0")).toBe(-1)
  })
})

describe("Bun.semver.satisfies stringification", () => {
  test("both arguments are stringified before parsing", () => {
    expect(Bun.semver.satisfies(["1.4.5"], "*")).toBe(true)
    expect(Bun.semver.satisfies({ toString: () => "1.4.5" }, "*")).toBe(true)
    expect(Bun.semver.satisfies("1.4.5", 1.4)).toBe(true) // "1.4" is a valid *range*
  })

  test("stringification is not guarded, so nullish input just becomes a version string", () => {
    // The declaration takes StringLike; the runtime stringifies anything, so the
    // unsafe call is typed through an unknown-accepting view on purpose.
    const raw = Bun.semver.satisfies as (version: unknown, range: unknown) => boolean
    expect(raw(null, "*")).toBe(false)
    expect(raw(true, "*")).toBe(false)
    expect(raw(1.4, "1.4.x")).toBe(false) // "1.4" is not a valid *version*
  })
})

describe("floor evaluation with a throwing order", () => {
  test("an order throw leaves the direction unknown instead of failing the row", () => {
    const report = evaluateBunFloors(
      "1.4.5",
      [{ repo: "bookdeskops", range: "1.4.4" }],
      satisfies,
      () => { throw new Error("Invalid SemVer") },
    )
    expect(report.ok).toBe(false)
    expect(report.unsatisfied[0]).toEqual({ repo: "bookdeskops", range: "1.4.4", kind: "exact-pin" })
    expect(report.detail).toBe("bun 1.4.5 vs bookdeskops pins exactly 1.4.4")
  })
})
