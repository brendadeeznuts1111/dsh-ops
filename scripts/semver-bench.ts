/**
 * Semver micro-benchmark: `Bun.semver` against node-semver, measured with
 * `Bun.nanoseconds()` in batches so every workload reports a distribution
 * (min/p50/p90/p99/stddev) rather than one average.
 *
 * Bun 1.4.5 ships no bench API — `bench` is absent from `bun:test` even under
 * the runner, `bun test --bench` does not exist, and the docs route is a 404 —
 * so this harness is explicit about warm-up, batch size, and samples.
 *
 *   bun run bench:semver                   measure + print the distribution
 *   bun run bench:semver --save            record the baseline in targets/
 *   bun run bench:semver --check           fail when p50 regresses past the threshold
 *   bun run bench:semver --json            machine-readable result
 *
 * Regression checking compares against `targets/semver-bench.json` using the
 * **ratio** (`node p50 / bun p50`) when both engines ran, raw p50 otherwise.
 * The gate is **advisory**: measured on this machine, back-to-back runs swung the
 * ratio between 3.1x and 12.1x for the same workload even at 400k operations per
 * pass, so a 50% tolerance fails on noise alone. `--check` therefore reports and
 * exits 0; `--strict` makes the same comparison fail. Treat it as a check for
 * catastrophic change (an order of magnitude), not as a precision gate.
 *
 * Exit: 0 measured (0 also when advisory regressions are printed), 1 regression
 * under `--strict`, 2 baseline missing.
 */

import { join } from "node:path"
import { readFileSync, writeFileSync } from "node:fs"
import { styleText } from "node:util"
import { CODE_ROOT, DSH_OPS_ROOT, HARNESS_WEB_ROOT, SPORTSDESK_OPS_ROOT } from "./harness-paths.ts"

export type Summary = {
  label: string
  iterations: number
  samples: number
  minNs: number
  p50Ns: number
  p90Ns: number
  p99Ns: number
  maxNs: number
  meanNs: number
  stddevNs: number
  opsPerSecond: number
}

export type BaselineEntry = { bunP50Ns: number; nodeP50Ns?: number; ratio?: number }

export type Baseline = {
  version: 1
  recordedAt: string
  bunVersion: string
  iterations: number
  samples: number
  workloads: Record<string, BaselineEntry>
}

export type Change = {
  workload: string
  /** `ratio` compares node p50 / bun p50; `bun` is the absolute fallback. */
  engine: "ratio" | "bun"
  baselineNs: number
  currentNs: number
  /** Fractional change; 0.2 means 20% slower. */
  change: number
}

/** Exit decision for a check run; advisory mode never fails on timing noise. */
export function checkExit(regressions: readonly Change[], strict: boolean): number {
  return regressions.length === 0 || !strict ? 0 : 1
}

export type BaselineComparison = {
  regressions: Change[]
  improvements: Change[]
  /** Workloads the baseline does not cover, so a new workload is not a regression. */
  missing: string[]
}

const BASELINE_PATH = join(DSH_OPS_ROOT, "targets/semver-bench.json")

/** Nearest-rank percentile over an ascending array. */
export function percentile(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) return Number.NaN
  const rank = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1))
  return sorted[rank] as number
}

/**
 * Summarize per-batch timings into per-operation statistics.
 * @param label - workload name.
 * @param sampleNs - elapsed nanoseconds per batch.
 * @param iterations - operations performed in each batch.
 * @returns distribution of nanoseconds per operation.
 */
export function summarize(label: string, sampleNs: readonly number[], iterations: number): Summary {
  const perOp = sampleNs.map((sample) => sample / iterations).sort((left, right) => left - right)
  const mean = perOp.reduce((total, value) => total + value, 0) / perOp.length
  const variance = perOp.reduce((total, value) => total + (value - mean) ** 2, 0) / perOp.length
  return {
    label,
    iterations,
    samples: perOp.length,
    minNs: perOp[0] as number,
    p50Ns: percentile(perOp, 0.5),
    p90Ns: percentile(perOp, 0.9),
    p99Ns: percentile(perOp, 0.99),
    maxNs: perOp[perOp.length - 1] as number,
    meanNs: mean,
    stddevNs: Math.sqrt(variance),
    opsPerSecond: mean === 0 ? Number.POSITIVE_INFINITY : 1e9 / mean,
  }
}

/** One measured workload, as the comparison needs it. */
export type CurrentRow = { workload: string; bunP50Ns: number; nodeP50Ns?: number; ratio?: number }

/**
 * Compare a measurement with a recorded baseline. The ratio path is preferred so
 * machine-wide drift (thermal, frequency) cancels between the two engines.
 * @param rows - the measured workloads.
 * @param baseline - the recorded baseline.
 * @param threshold - fractional tolerance; 0.5 allows a 50% swing.
 * @returns regressions past the tolerance, improvements past it, and workloads with no baseline row.
 */
export function compareBaseline(rows: readonly CurrentRow[], baseline: Baseline, threshold: number): BaselineComparison {
  const regressions: Change[] = []
  const improvements: Change[] = []
  const missing: string[] = []
  const record = (workload: string, engine: Change["engine"], baselineValue: number, currentValue: number) => {
    if (baselineValue === 0) return
    const change = (currentValue - baselineValue) / baselineValue
    const row: Change = { workload, engine, baselineNs: baselineValue, currentNs: currentValue, change }
    // A smaller ratio means Bun lost ground against node-semver.
    const regression = engine === "ratio" ? change < -threshold : change > threshold
    const improvement = engine === "ratio" ? change > threshold : change < -threshold
    if (regression) regressions.push(row)
    else if (improvement) improvements.push(row)
  }
  for (const row of rows) {
    const entry = baseline.workloads[row.workload]
    if (entry === undefined) {
      missing.push(row.workload)
      continue
    }
    if (entry.ratio !== undefined && row.ratio !== undefined) record(row.workload, "ratio", entry.ratio, row.ratio)
    else record(row.workload, "bun", entry.bunP50Ns, row.bunP50Ns)
  }
  return { regressions, improvements, missing }
}

/**
 * Time one operation batch by batch.
 * @param operation - work to repeat.
 * @param options - batch size, sample count, and warm-up batches.
 * @returns elapsed nanoseconds for each timed batch.
 */
export function measure(operation: () => void, options: BenchOptions): number[] {
  for (let batch = 0; batch < options.warmupBatches; batch += 1) {
    for (let index = 0; index < options.iterations; index += 1) operation()
  }
  const samples: number[] = []
  for (let sample = 0; sample < options.samples; sample += 1) {
    const started = Bun.nanoseconds()
    for (let index = 0; index < options.iterations; index += 1) operation()
    samples.push(Bun.nanoseconds() - started)
  }
  return samples
}

/**
 * Measure one workload several times and keep the fastest pass.
 * Timing noise mostly adds latency, so the minimum is the closest estimate of
 * true cost; `--check` and `--save` use two passes for that reason.
 * @param label - workload name.
 * @param operation - work to repeat.
 * @param options - batch size, sample count, and warm-up batches.
 * @param passes - number of independent passes.
 * @returns the summary of the fastest pass.
 */
export function bestOf(label: string, operation: () => void, options: BenchOptions, passes: number): Summary {
  let best: Summary | undefined
  for (let pass = 0; pass < passes; pass += 1) {
    const summary = summarize(label, measure(operation, options), options.iterations)
    if (best === undefined || summary.p50Ns < best.p50Ns) best = summary
  }
  return best as Summary
}

/** node-semver surface the comparison needs. */
type NodeSemver = {
  satisfies: (version: string, range: string) => boolean
  compare: (left: string, right: string) => number
}

const CANDIDATES = [`${HARNESS_WEB_ROOT}/node_modules/semver/index.js`, `${SPORTSDESK_OPS_ROOT}/node_modules/semver/index.js`, `${CODE_ROOT}/deepseek-harness/node_modules/semver/index.js`, "semver"]

async function loadNodeSemver(): Promise<{ api: NodeSemver; from: string } | undefined> {
  for (const candidate of CANDIDATES) {
    try {
      const module: unknown = await import(candidate)
      const api = (typeof module === "object" && module !== null && "satisfies" in module ? module : (module as { default?: unknown }).default) as Partial<NodeSemver> | undefined
      if (api === undefined) continue
      if (typeof api.satisfies !== "function" || typeof api.compare !== "function") continue
      return { api: api as NodeSemver, from: candidate }
    } catch {
      // next candidate
    }
  }
  return undefined
}

type Workload = {
  name: string
  bun: () => void
  node?: (api: NodeSemver) => void
}

const WORKLOADS: Workload[] = [
  {
    name: "satisfies simple (>=1.4.4)",
    bun: () => void Bun.semver.satisfies("1.4.5", ">=1.4.4"),
    node: (api) => void api.satisfies("1.4.5", ">=1.4.4"),
  },
  {
    name: "satisfies complex",
    bun: () => void Bun.semver.satisfies("1.4.5", ">=1.2.0 <2.0.0 || ^1.9.0-beta"),
    node: (api) => void api.satisfies("1.4.5", ">=1.2.0 <2.0.0 || ^1.9.0-beta"),
  },
  {
    name: "satisfies exact pin",
    bun: () => void Bun.semver.satisfies("1.4.5", "1.4.5"),
    node: (api) => void api.satisfies("1.4.5", "1.4.5"),
  },
  {
    name: "order (1.4.5 vs 1.4.4)",
    bun: () => void Bun.semver.order("1.4.5", "1.4.4"),
    node: (api) => void api.compare("1.4.5", "1.4.4"),
  },
]

export type BenchOptions = { iterations: number; samples: number; warmupBatches: number }

function parseOptions(argv: string[]): BenchOptions & { threshold: number } {
  const value = (flag: string, fallback: number): number => {
    const index = argv.indexOf(flag)
    if (index === -1) return fallback
    const raw = Number(argv[index + 1])
    return Number.isFinite(raw) && raw > 0 ? raw : fallback
  }
  return {
    iterations: Math.floor(value("--iterations", 2000)),
    samples: Math.floor(value("--samples", 30)),
    warmupBatches: Math.floor(value("--warmup", 10)),
    threshold: value("--threshold", 0.5),
  }
}

function readBaseline(): Baseline | undefined {
  try {
    const parsed = JSON.parse(readFileSync(BASELINE_PATH, "utf8")) as Baseline
    return parsed.version === 1 ? parsed : undefined
  } catch {
    return undefined
  }
}

async function main(argv: string[]): Promise<number> {
  const options = parseOptions(argv)
  const loaded = await loadNodeSemver()
  const passes = argv.includes("--save") || argv.includes("--check") ? 2 : 1
  const rows: Array<{ workload: string; bun: Summary; node?: Summary; ratio?: number }> = []

  for (const workload of WORKLOADS) {
    const bunSummary = bestOf(workload.name, workload.bun, options, passes)
    const node = loaded === undefined || workload.node === undefined ? undefined : bestOf(workload.name, () => workload.node?.(loaded.api), options, passes)
    rows.push({
      workload: workload.name,
      bun: bunSummary,
      ...(node === undefined ? {} : { node }),
      // Compare medians: a single GC pause moves a mean, not a p50.
      ...(node === undefined || bunSummary.p50Ns === 0 ? {} : { ratio: node.p50Ns / bunSummary.p50Ns }),
    })
  }

  const save = argv.includes("--save")
  const check = argv.includes("--check")
  const currentRows: CurrentRow[] = rows.map((row) => ({
    workload: row.workload,
    bunP50Ns: row.bun.p50Ns,
    ...(row.node === undefined ? {} : { nodeP50Ns: row.node.p50Ns }),
    ...(row.ratio === undefined ? {} : { ratio: row.ratio }),
  }))

  if (save) {
    const baseline: Baseline = {
      version: 1,
      recordedAt: new Date().toISOString(),
      bunVersion: Bun.version ?? "0.0.0",
      iterations: options.iterations,
      samples: options.samples,
      workloads: Object.fromEntries(
        rows.map((row) => [
          row.workload,
          {
            bunP50Ns: row.bun.p50Ns,
            ...(row.node === undefined ? {} : { nodeP50Ns: row.node.p50Ns }),
            ...(row.ratio === undefined ? {} : { ratio: row.ratio }),
          },
        ]),
      ),
    }
    writeFileSync(BASELINE_PATH, `${JSON.stringify(baseline, null, 2)}\n`)
    console.log(`baseline recorded: ${BASELINE_PATH} (bun ${baseline.bunVersion}, ${options.iterations}×${options.samples})`)
    return 0
  }

  if (check) {
    const baseline = readBaseline()
    if (baseline === undefined) {
      console.error(`UNAVAILABLE baseline not found at ${BASELINE_PATH} — run: bun run bench:semver --save`)
      return 2
    }
    const comparison = compareBaseline(currentRows, baseline, options.threshold)
    console.log(`baseline       ${baseline.recordedAt} · bun ${baseline.bunVersion} · tolerance ${(options.threshold * 100).toFixed(0)}% · best of ${passes} passes`)
    console.log(styleText("dim", "advisory: this machine's run-to-run ratio spread measured 3.1x–12.1x; use --strict deliberately"))
    console.log("workload                    engine    baseline    current    change")
    const fmt = (engine: Change["engine"], value: number) => (engine === "ratio" ? `${value.toFixed(1)}x` : `${value.toFixed(0)}ns`).padStart(10)
    for (const row of [...comparison.regressions, ...comparison.improvements]) {
      const worse = row.engine === "ratio" ? row.change < 0 : row.change > 0
      const change = `${row.change >= 0 ? "+" : ""}${(row.change * 100).toFixed(0)}%`.padStart(9)
      console.log([row.workload.padEnd(26), row.engine.padEnd(8), fmt(row.engine, row.baselineNs), fmt(row.engine, row.currentNs), styleText(worse ? "red" : "green", change)].join(" "))
    }
    if (comparison.missing.length > 0) console.log(`new workloads  ${comparison.missing.join(", ")}`)
    if (comparison.regressions.length === 0) {
      console.log(styleText("green", `ok — no change past ${(options.threshold * 100).toFixed(0)}%`))
      return 0
    }
    const strict = argv.includes("--strict")
    const label = `${comparison.regressions.length} change(s) past ${(options.threshold * 100).toFixed(0)}%`
    console.log(strict ? styleText("red", `${label} — failing because --strict`) : styleText("yellow", `${label} — advisory only; pass --strict to fail on this`))
    return checkExit(comparison.regressions, strict)
  }

  if (argv.includes("--json")) {
    console.log(JSON.stringify({ options, nodeSemver: loaded?.from ?? null, rows }, null, 2))
    return loaded === undefined ? 2 : 0
  }

  console.log(`iterations/batch ${options.iterations} · samples ${options.samples} · warmup ${options.warmupBatches} batches`)
  console.log(`node-semver     ${loaded?.from ?? styleText("yellow", "unavailable — Bun timings only")}`)
  console.log("")
  console.log("workload                    bun p50     bun p99    bun sd     node p50  ratio(p50)")
  for (const row of rows) {
    const fmt = (value: number) => `${value.toFixed(0)}ns`.padStart(8)
    console.log(
      [
        row.workload.padEnd(26),
        fmt(row.bun.p50Ns),
        fmt(row.bun.p99Ns),
        fmt(row.bun.stddevNs),
        row.node === undefined ? "        —" : fmt(row.node.p50Ns),
        row.ratio === undefined ? "     —" : `${row.ratio.toFixed(1)}x`.padStart(7),
      ].join(" "),
    )
  }
  return loaded === undefined ? 2 : 0
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
