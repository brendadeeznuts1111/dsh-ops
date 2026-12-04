import { describe, expect, test } from "bun:test"
import { classify, classifyOrder, type NodeSemver } from "../scripts/semver-parity.ts"

/** Stand-in for node-semver: only validity matters to the classifier. */
const node: NodeSemver = {
  satisfies: () => false,
  compare: () => 0,
  // node-semver rejects leading zeros, which is why 01.4.5 counts as leniency.
  valid: version => (/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u.test(version) ? version : null),
  validRange: range => (range === "workspace:*" || range.trim() === "" ? null : range),
}

describe("semver parity classification", () => {
  test("agreement is not a divergence", () => {
    expect(classify({ corpus: "engines", version: "1.4.5", range: ">=1.4.0", bun: true, node: true }, node)).toBeUndefined()
  })

  test("a disagreement on well-formed inputs is hazardous", () => {
    const divergence = classify({ corpus: "engines", version: "1.4.5", range: ">=1.4.0", bun: true, node: false }, node)
    expect(divergence).toMatchObject({ lenient: false, range: ">=1.4.0" })
  })

  test("a disagreement where node-semver rejects an input is leniency, not a gap", () => {
    expect(classify({ corpus: "structural", version: "1.4.5", range: "workspace:*", bun: true, node: false }, node))
      .toMatchObject({ lenient: true })
    expect(classify({ corpus: "structural", version: "01.4.5", range: "1.4.5", bun: true, node: false }, node))
      .toMatchObject({ lenient: true })
  })
})

describe("semver parity classification for order", () => {
  test("agreement and sign-only differences are not divergences", () => {
    expect(classifyOrder({ corpus: "engines", left: "1.4.5", right: "1.4.4", bun: 1, node: 1 }, node)).toBeUndefined()
    expect(classifyOrder({ corpus: "engines", left: "1.4.5", right: "1.4.5", bun: 0, node: 0 }, node)).toBeUndefined()
  })

  test("a sign disagreement on well-formed versions is hazardous", () => {
    expect(classifyOrder({ corpus: "engines", left: "1.4.5", right: "1.4.4", bun: -1, node: 1 }, node))
      .toMatchObject({ lenient: false })
  })

  test("a throw on one side is lenient when node-semver rejects the version", () => {
    // Bun orders "1.4" and "01.4.5"; node-semver.compare throws on both.
    expect(classifyOrder({ corpus: "structural", left: "1.4", right: "1.4.0", bun: 1, node: "throw:Invalid Version: 1.4" }, node))
      .toMatchObject({ lenient: true })
  })
})
