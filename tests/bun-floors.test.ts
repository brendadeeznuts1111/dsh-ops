import { describe, expect, test } from "bun:test"
import { evaluateBunFloors, isExactPin, isPrerelease, isRangeDeclaration } from "../scripts/bun-floors.ts"
import { parseStatusArgs } from "../scripts/status.ts"

const satisfies = (version: string, range: string) => Bun.semver.satisfies(version, range)

describe("bun floor classification", () => {
  test("exact pins are pins; ranges, wildcards and disjunctions are not", () => {
    expect(isExactPin("1.4.4")).toBe(true)
    expect(isExactPin("1.4.5-rc.1")).toBe(true)
    expect(isExactPin(">=1.4.0")).toBe(false)
    expect(isExactPin("^1.4.0")).toBe(false)
    expect(isExactPin("1.4.x")).toBe(false)
    expect(isExactPin("1.4.0 || 1.5.0")).toBe(false)
  })

  test("prerelease tags are recognised, hyphen ranges are not prereleases", () => {
    expect(isPrerelease("1.4.5-rc.1")).toBe(true)
    expect(isPrerelease("1.4.5")).toBe(false)
    expect(isPrerelease("1.4.0 - 2.0.0")).toBe(false)
  })

  test("all floors satisfied reports MET and the floor count", () => {
    const report = evaluateBunFloors(
      "1.4.5",
      [
        { repo: "dsh-ops", range: ">=1.4.0" },
        { repo: "sportsdesk-ops", range: "1.4.5", pin: "1.4.5" },
      ],
      satisfies,
    )
    expect(report).toEqual({
      ok: true,
      status: "MET",
      detail: "bun 1.4.5 satisfies 2 declared floors",
      unsatisfied: [],
    })
  })

  test("a genuine range miss names the range, not a pin", () => {
    const report = evaluateBunFloors("1.4.3", [{ repo: "Kalshi-bot", range: ">=1.4.4" }], satisfies)
    expect(report.ok).toBe(false)
    expect(report.status).toBe("UNMET")
    expect(report.detail).toBe("bun 1.4.3 vs Kalshi-bot needs >=1.4.4")
    expect(report.unsatisfied).toEqual([{ repo: "Kalshi-bot", range: ">=1.4.4", kind: "range" }])
  })

  test("an unsatisfied exact pin names the stale engines field when .bun-version disagrees", () => {
    const report = evaluateBunFloors("1.4.5", [{ repo: "bookdeskops", range: "1.4.4", pin: "1.4.5" }], satisfies)
    expect(report.ok).toBe(false)
    // Bun.semver.order says the machine is newer, so the engines field is what lags.
    expect(report.detail).toBe("bun 1.4.5 vs bookdeskops pins exactly 1.4.4 — machine 1.4.5 is newer, so the engines field is stale (its .bun-version says 1.4.5)")
    // Structured form: a JSON consumer never parses that sentence.
    expect(report.unsatisfied).toEqual([
      {
        repo: "bookdeskops",
        range: "1.4.4",
        pin: "1.4.5",
        kind: "exact-pin",
        relation: "machine-newer",
      },
    ])
  })

  test("an older machine binary is a runtime gap, not stale metadata", () => {
    const report = evaluateBunFloors("1.4.3", [{ repo: "bookdeskops", range: "1.4.4" }], satisfies)
    expect(report.detail).toBe("bun 1.4.3 vs bookdeskops pins exactly 1.4.4 — machine 1.4.3 is older")
    expect(report.unsatisfied[0]).toMatchObject({ relation: "machine-older", kind: "exact-pin" })
  })

  test("a prerelease binary missing a range is reported as the node-semver exclusion it is", () => {
    // 1.5.0-rc.1 is above >=1.0.0, so prerelease exclusion is the only reason it fails.
    expect(satisfies("1.5.0-rc.1", ">=1.0.0")).toBe(false)
    expect(satisfies("1.5.0", ">=1.0.0")).toBe(true)
    const report = evaluateBunFloors("1.5.0-rc.1", [{ repo: "sportsdesk-ops", range: ">=1.0.0" }], satisfies)
    expect(report.ok).toBe(false)
    expect(report.detail).toBe("bun 1.5.0-rc.1 vs sportsdesk-ops needs >=1.0.0 (prereleases are excluded from ranges unless named)")
    expect(report.unsatisfied[0]).toMatchObject({ kind: "range", prerelease: true })
  })

  test("only unsatisfied repos are listed", () => {
    const report = evaluateBunFloors(
      "1.4.5",
      [
        { repo: "dsh-ops", range: ">=1.4.0" },
        { repo: "bookdeskops", range: "1.4.4", pin: "1.4.5" },
      ],
      satisfies,
    )
    expect(report.detail.startsWith("bun 1.4.5 vs bookdeskops pins exactly 1.4.4")).toBe(true)
    expect(report.detail.includes("dsh-ops")).toBe(false)
  })
})

describe("unparseable declarations", () => {
  test("labels Bun would read as * are refused rather than silently satisfying every floor", () => {
    expect(isRangeDeclaration("workspace:*")).toBe(false)
    expect(isRangeDeclaration("latest")).toBe(false)
    expect(isRangeDeclaration("")).toBe(false)
    expect(isRangeDeclaration("   ")).toBe(false)
    expect(isRangeDeclaration("*")).toBe(true)
    expect(isRangeDeclaration("1.4.x")).toBe(true)
    expect(isRangeDeclaration("1.4.0 - 2.0.0")).toBe(true)
  })

  test("the evaluator reports them as unparseable even though Bun.semver says true", () => {
    // The divergence this defends against: Bun falls back to * for anything it cannot parse.
    expect(Bun.semver.satisfies("1.4.5", "workspace:*")).toBe(true)
    const report = evaluateBunFloors("1.4.5", [{ repo: "linked-repo", range: "workspace:*" }], satisfies)
    expect(report.ok).toBe(false)
    expect(report.detail).toBe('bun 1.4.5 vs linked-repo declares "workspace:*", which is not a semver range — Bun would treat it as * and hide the floor')
    expect(report.unsatisfied[0]).toEqual({ repo: "linked-repo", range: "workspace:*", kind: "unparseable" })
  })

  test("a real wildcard declaration still passes", () => {
    const report = evaluateBunFloors("1.4.5", [{ repo: "anything", range: "*" }], satisfies)
    expect(report.ok).toBe(true)
  })
})

describe("Bun.semver platform surface", () => {
  test("exactly two functions, and a third argument changes nothing", () => {
    expect(Object.keys(Bun.semver).sort()).toEqual(["order", "satisfies"])
    const withOption = Bun.semver.satisfies as (version: string, range: string, options?: unknown) => boolean
    expect(Bun.semver.satisfies("1.5.0-rc.1", ">=1.0.0")).toBe(false)
    expect(withOption("1.5.0-rc.1", ">=1.0.0", { includePrerelease: true })).toBe(false)
    // A range that names a prerelease does satisfy it — the exclusion is not a parser limit.
    expect(Bun.semver.satisfies("1.5.0-rc.1", ">=1.5.0-rc.0")).toBe(true)
    // Differential vs node-semver@7 (34/300 divergences, all from three shapes):
    // unparseable ranges fall back to *, loose versions are accepted, and order
    // tolerates input node-semver calls invalid.
    expect(Bun.semver.satisfies("1.4.5", "latest")).toBe(true)
    expect(Bun.semver.satisfies("01.4.5", "1.4.5")).toBe(true)
    expect(typeof Bun.semver.order("1.4", "1.4.0")).toBe("number")
  })
})

describe("status flags", () => {
  test("no flags means one table", () => {
    expect(parseStatusArgs([])).toEqual({ ok: true, options: { json: false } })
  })

  test("--json and --watch parse, including the default watch period", () => {
    expect(parseStatusArgs(["--json"])).toEqual({ ok: true, options: { json: true } })
    expect(parseStatusArgs(["--watch", "7"])).toEqual({ ok: true, options: { json: false, watchSeconds: 7 } })
    expect(parseStatusArgs(["--watch"])).toEqual({ ok: true, options: { json: false, watchSeconds: 5 } })
  })

  test("unknown flags and impossible combinations are refused", () => {
    expect(parseStatusArgs(["--nope"]).ok).toBe(false)
    expect(parseStatusArgs(["--watch", "0"]).ok).toBe(false)
    expect(parseStatusArgs(["--json", "--watch", "5"]).ok).toBe(false)
  })
})
