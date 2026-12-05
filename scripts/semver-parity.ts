/**
 * Semver parity probe: `Bun.semver` against node-semver over two corpora.
 *
 * The floor evaluator leans on two documented Bun behaviours (no options
 * argument, prereleases excluded from ranges unless named), and it refuses
 * declarations Bun cannot parse because Bun silently falls back to `*`. This
 * script makes those assumptions reproducible instead of transcribed:
 *
 *   bun run semver:parity          table + exit 1 on a hazardous divergence
 *   bun run semver:parity --json   machine-readable result
 *
 * A divergence is **hazardous** when node-semver accepts both inputs (so the
 * declaration really is a range) and the two answers disagree — that is the case
 * where a floor could pass or fail for the wrong reason. Divergences caused by
 * node-semver rejecting a loose version or a malformed range are **lenient**:
 * Bun is more permissive there, and leniency alone cannot hide a floor, because
 * `isRangeDeclaration` refuses the shapes Bun would read as `*`.
 *
 * Exit: 0 no hazardous divergence, 1 at least one, 2 node-semver unavailable.
 */

import { styleText } from "node:util"
import { errorMessage } from "./errors.ts"
import { CODE_ROOT, HARNESS_WEB_ROOT, SPORTSDESK_OPS_ROOT } from "./harness-paths.ts"

export type Corpus = "structural" | "engines"

export type Comparison = {
  corpus: Corpus
  version: string
  range: string
  bun: boolean | string
  node: boolean | string
}

export type Divergence = Comparison & {
  /** node-semver rejects one side, so Bun's different answer is leniency, not a semantic gap. */
  lenient: boolean
}

export type Verdict = {
  comparisons: number
  divergences: number
  hazardous: Divergence[]
  lenient: Divergence[]
}

/** Two corpora: the structural edges, and declarations that plausibly appear in `engines.bun`. */
export const CORPORA: Record<Corpus, { versions: string[]; ranges: string[] }> = {
  structural: {
    versions: ["1.4.4", "1.4.5", "1.4.5-rc.1", "1.5.0", "1.5.0-rc.1", "1.0.0", "0.1.2", "0.0.1", "2.0.0", "1.4.5+build.7", "1.4", "v1.4.5", "01.4.5", "1.4.5.6", ""],
    ranges: [
      "1.4.4",
      "1.4.5",
      ">=1.4.0",
      ">1.4.4",
      "^1.4.0",
      "~1.4.0",
      "1.4.x",
      "1.x",
      "*",
      ">=1.0.0 <1.5.0",
      "1.4.0 - 1.5.0",
      "^0.1.2",
      ">=1.5.0-rc.0",
      ">1.5.0-rc.0",
      "^1.5.0-rc.0",
      "1.4.5 || 2.0.0",
      ">=1.4.5 <2.0.0",
      "workspace:*",
      "latest",
      "",
    ],
  },
  engines: {
    versions: ["1.4.5", "1.4.0", "1.3.9", "1.5.0-rc.1", "0.0.3", "0.1.2", "1.0.0"],
    ranges: [
      ">=1.4.0",
      ">= 1.4.0",
      "> = 1.4.0",
      ">=1.4.0 <2.0.0",
      ">=1.4.0, <2.0.0",
      ">= 1.4.0 < 2.0.0",
      "^0.0.3",
      "^0.1.2",
      "~0.1.2",
      "1.4",
      "1",
      ">=1.4.0-0",
      "^1.4.0-rc.1",
      "1.4.5 - 1.5",
      "1.4.x || 2.x",
      ">=1.4.0 || latest",
      " 1.4.5 ",
      "1.4.5+build",
      ">=1.4.0 || <0.9.0",
    ],
  },
}

/** node-semver surface this probe needs. */
export type NodeSemver = {
  satisfies: (version: string, range: string) => boolean
  compare: (left: string, right: string) => -1 | 0 | 1
  validRange: (range: string) => string | null
  valid: (version: string) => string | null
}

/**
 * Sort one comparison into agreement, leniency, or a hazardous disagreement.
 * @param comparison - the two answers for one version/range pair.
 * @param node - node-semver, used only to decide whether the inputs are well-formed.
 * @returns the divergence, or undefined when the implementations agree.
 */
export function classify(comparison: Comparison, node: NodeSemver): Divergence | undefined {
  if (comparison.bun === comparison.node) return undefined
  const lenient = node.valid(comparison.version) === null || node.validRange(comparison.range) === null
  return { ...comparison, lenient }
}

/**
 * Run both corpora and sort every disagreement.
 * @param node - node-semver implementation.
 * @returns counts plus the hazardous and lenient disagreements.
 */
export function probe(node: NodeSemver): Verdict {
  const hazardous: Divergence[] = []
  const lenient: Divergence[] = []
  let comparisons = 0
  for (const corpus of Object.keys(CORPORA) as Corpus[]) {
    for (const version of CORPORA[corpus].versions) {
      for (const range of CORPORA[corpus].ranges) {
        comparisons += 1
        let bun: boolean | string
        let nodeAnswer: boolean | string
        try {
          bun = Bun.semver.satisfies(version, range)
        } catch (error) {
          bun = `throw:${errorMessage(error)}`
        }
        try {
          nodeAnswer = node.satisfies(version, range)
        } catch (error) {
          nodeAnswer = `throw:${errorMessage(error)}`
        }
        const divergence = classify({ corpus, version, range, bun, node: nodeAnswer }, node)
        if (divergence === undefined) continue
        if (divergence.lenient) lenient.push(divergence)
        else hazardous.push(divergence)
      }
    }
  }
  return {
    comparisons,
    divergences: hazardous.length + lenient.length,
    hazardous,
    lenient,
  }
}

export type OrderComparison = {
  corpus: Corpus
  left: string
  right: string
  bun: number | string
  node: number | string
}

export type OrderDivergence = OrderComparison & { lenient: boolean }

export type OrderVerdict = {
  comparisons: number
  hazardous: OrderDivergence[]
  lenient: OrderDivergence[]
}

/** Compare signs, keeping throw markers as their own value so they count as an answer. */
function sign(value: number | string): number | string {
  return typeof value === "number" ? Math.sign(value) : value
}

/**
 * Sort one `order` comparison into agreement, leniency, or a hazardous disagreement.
 * @param comparison - the two answers for one version pair.
 * @param node - node-semver, used only to decide whether the inputs are well-formed.
 * @returns the divergence, or undefined when the orderings agree.
 */
export function classifyOrder(comparison: OrderComparison, node: NodeSemver): OrderDivergence | undefined {
  if (sign(comparison.bun) === sign(comparison.node)) return undefined
  const lenient = node.valid(comparison.left) === null || node.valid(comparison.right) === null
  return { ...comparison, lenient }
}

/** Every unordered pair inside each corpus, plus equal and build-metadata cases. */
function orderPairs(): Array<{ corpus: Corpus; left: string; right: string }> {
  const pairs: Array<{ corpus: Corpus; left: string; right: string }> = []
  for (const corpus of Object.keys(CORPORA) as Corpus[]) {
    const versions = [...CORPORA[corpus].versions]
    for (let left = 0; left < versions.length; left += 1) {
      for (let right = left; right < versions.length; right += 1) {
        pairs.push({ corpus, left: versions[left] as string, right: versions[right] as string })
      }
    }
  }
  pairs.push({ corpus: "structural", left: "1.4.5+build.7", right: "1.4.5" })
  return pairs
}

/**
 * Run `order` against node-semver's `compare` over every version pair.
 * @param node - node-semver implementation.
 * @returns counts plus the hazardous and lenient disagreements.
 */
export function probeOrder(node: NodeSemver): OrderVerdict {
  const hazardous: OrderDivergence[] = []
  const lenient: OrderDivergence[] = []
  const pairs = orderPairs()
  for (const { corpus, left, right } of pairs) {
    let bun: number | string
    let nodeAnswer: number | string
    try {
      bun = Bun.semver.order(left, right)
    } catch (error) {
      bun = `throw:${errorMessage(error)}`
    }
    try {
      nodeAnswer = node.compare(left, right)
    } catch (error) {
      nodeAnswer = `throw:${errorMessage(error)}`
    }
    const divergence = classifyOrder({ corpus, left, right, bun, node: nodeAnswer }, node)
    if (divergence === undefined) continue
    if (divergence.lenient) lenient.push(divergence)
    else hazardous.push(divergence)
  }
  return { comparisons: pairs.length, hazardous, lenient }
}

const CANDIDATES = [`${HARNESS_WEB_ROOT}/node_modules/semver/index.js`, `${SPORTSDESK_OPS_ROOT}/node_modules/semver/index.js`, `${CODE_ROOT}/deepseek-harness/node_modules/semver/index.js`, "semver"]

/** Load node-semver from a sibling checkout; this repo does not depend on it. */
async function loadNodeSemver(): Promise<{ node: NodeSemver; from: string } | undefined> {
  for (const candidate of CANDIDATES) {
    try {
      const module: unknown = await import(candidate)
      const api = (typeof module === "object" && module !== null && "satisfies" in module ? module : (module as { default?: unknown }).default) as Partial<NodeSemver> | undefined
      if (api === undefined) continue
      if (typeof api.satisfies !== "function" || typeof api.compare !== "function" || typeof api.validRange !== "function" || typeof api.valid !== "function") continue
      return { node: api as NodeSemver, from: candidate }
    } catch {
      // try the next candidate
    }
  }
  return undefined
}

function print(verdict: Verdict, orderVerdict: OrderVerdict, from: string): void {
  const line = (label: string, hazardous: number, lenient: number, comparisons: number) =>
    `${label.padEnd(11)} ${String(comparisons).padStart(3)} comparisons · ` +
    `${styleText(hazardous === 0 ? "green" : "red", `${hazardous} hazardous`)} · ` +
    `${lenient} lenient (node-semver rejects an input Bun accepts)`
  console.log(`node-semver  ${from}`)
  console.log(line("satisfies", verdict.hazardous.length, verdict.lenient.length, verdict.comparisons))
  console.log(line("order", orderVerdict.hazardous.length, orderVerdict.lenient.length, orderVerdict.comparisons))
  for (const row of verdict.hazardous) {
    console.error(styleText("red", `HAZARD satisfies ${row.corpus} v=${row.version} r=${JSON.stringify(row.range)} bun=${String(row.bun)} node=${String(row.node)}`))
  }
  for (const row of orderVerdict.hazardous) {
    console.error(styleText("red", `HAZARD order ${row.corpus} ${row.left} vs ${row.right} bun=${String(row.bun)} node=${String(row.node)}`))
  }
}

async function main(argv: string[]): Promise<number> {
  const loaded = await loadNodeSemver()
  if (loaded === undefined) {
    console.error(`UNAVAILABLE node-semver not found in ${CANDIDATES.join(", ")}`)
    return 2
  }
  const verdict = probe(loaded.node)
  const orderVerdict = probeOrder(loaded.node)
  if (argv.includes("--json")) {
    console.log(JSON.stringify({ from: loaded.from, satisfies: verdict, order: orderVerdict }, null, 2))
  } else {
    print(verdict, orderVerdict, loaded.from)
  }
  return verdict.hazardous.length === 0 && orderVerdict.hazardous.length === 0 ? 0 : 1
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
