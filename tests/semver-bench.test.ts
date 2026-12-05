import { describe, expect, test } from "bun:test"
import { checkExit, compareBaseline, measure, percentile, summarize } from "../scripts/semver-bench.ts"

describe("bench statistics", () => {
  test("percentile uses the nearest rank and clamps", () => {
    expect(percentile([], 0.5)).toBeNaN()
    expect(percentile([5], 0.99)).toBe(5)
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2)
    expect(percentile([1, 2, 3, 4], 0.99)).toBe(4)
    expect(percentile([1, 2, 3, 4], 0)).toBe(1)
  })

  test("summarize reports per-operation cost from batch timings", () => {
    const summary = summarize("workload", [1000, 1000, 1000], 100)
    expect(summary).toMatchObject({
      label: "workload",
      iterations: 100,
      samples: 3,
      minNs: 10,
      p50Ns: 10,
      p99Ns: 10,
      maxNs: 10,
      meanNs: 10,
      stddevNs: 0,
      opsPerSecond: 1e8,
    })
  })

  test("summarize is order-independent and reflects spread", () => {
    const summary = summarize("spread", [2000, 1000, 4000], 100)
    expect(summary.minNs).toBe(10)
    expect(summary.maxNs).toBe(40)
    expect(summary.p50Ns).toBe(20)
    expect(summary.meanNs).toBeCloseTo(70 / 3, 5)
    expect(summary.stddevNs).toBeGreaterThan(0)
  })
})

describe("bench measurement", () => {
  test("warm-up batches run but are not sampled", () => {
    let calls = 0
    const samples = measure(
      () => {
        calls += 1
      },
      { iterations: 3, samples: 2, warmupBatches: 1 },
    )
    expect(samples).toHaveLength(2)
    expect(calls).toBe(9) // (1 warm-up + 2 samples) × 3 iterations
    for (const sample of samples) expect(sample).toBeGreaterThanOrEqual(0)
  })
})

describe("check exit decision", () => {
  const regression = [{ workload: "w", engine: "ratio" as const, baselineNs: 5, currentNs: 4, change: -0.2 }]

  test("no regressions always passes", () => {
    expect(checkExit([], false)).toBe(0)
    expect(checkExit([], true)).toBe(0)
  })

  test("advisory mode never fails on timing noise; --strict does", () => {
    expect(checkExit(regression, false)).toBe(0)
    expect(checkExit(regression, true)).toBe(1)
  })
})

describe("baseline comparison", () => {
  const baseline = {
    version: 1 as const,
    recordedAt: "2026-01-01T00:00:00.000Z",
    bunVersion: "1.4.5",
    iterations: 2000,
    samples: 30,
    workloads: {
      "ratio-only": { bunP50Ns: 100, nodeP50Ns: 800, ratio: 8 },
      "bun-only": { bunP50Ns: 100 },
    },
  }

  test("a smaller ratio is a regression; a larger one is an improvement", () => {
    const worse = compareBaseline([{ workload: "ratio-only", bunP50Ns: 100, nodeP50Ns: 160, ratio: 1.6 }], baseline, 0.5)
    expect(worse.regressions[0]).toMatchObject({ workload: "ratio-only", engine: "ratio", baselineNs: 8, currentNs: 1.6 })
    const better = compareBaseline([{ workload: "ratio-only", bunP50Ns: 100, nodeP50Ns: 2400, ratio: 24 }], baseline, 0.5)
    expect(better.improvements[0]).toMatchObject({ change: 2 })
  })

  test("workloads without a ratio fall back to absolute p50", () => {
    const slower = compareBaseline([{ workload: "bun-only", bunP50Ns: 400 }], baseline, 0.5)
    expect(slower.regressions[0]).toMatchObject({ engine: "bun", change: 3 })
    // Exactly at the tolerance is not "past" it; 40ns (= -60%) is.
    expect(compareBaseline([{ workload: "bun-only", bunP50Ns: 50 }], baseline, 0.5).improvements).toEqual([])
    const faster = compareBaseline([{ workload: "bun-only", bunP50Ns: 40 }], baseline, 0.5)
    expect(faster.improvements[0]).toMatchObject({ engine: "bun", change: -0.6 })
  })

  test("workloads absent from the baseline are reported, never treated as regressions", () => {
    const comparison = compareBaseline([{ workload: "brand-new", bunP50Ns: 10 }], baseline, 0.5)
    expect(comparison.regressions).toEqual([])
    expect(comparison.missing).toEqual(["brand-new"])
  })

  test("changes inside the tolerance are neither regressions nor improvements", () => {
    const comparison = compareBaseline([{ workload: "bun-only", bunP50Ns: 120 }], baseline, 0.5)
    expect(comparison.regressions).toEqual([])
    expect(comparison.improvements).toEqual([])
  })
})
