/**
 * Desk HTTP smoke: the delivery properties that fail silently — byte ranges,
 * validators, and the trade-off between them.
 *
 *   bun run smoke:desk-http            table; gaps are warnings
 *   bun run smoke:desk-http --strict   gaps fail the run
 *   bun run smoke:desk-http --json     machine-readable result
 *
 * Why this exists. The daemon's `fileResponse` has two paths
 * (`services/sportsdesk_webview_server.ts`):
 *
 *   no Accept-Encoding   -> `new Response(Bun.file(...))`: ranged, no validator
 *   gzip/zstd accepted   -> encodedResponse: validator (ETag), range dropped
 *
 * So a client can have resumable *or* cacheable, never both — and browsers always
 * send `Accept-Encoding`, which lands them on the path without ranges. None of
 * that raises an error, which is why it needs a probe rather than a health check.
 *
 * Exit: 0 invariants hold, 1 a range invariant failed, 2 the daemon is unreachable.
 */

import { styleText } from "node:util"
import { errorMessage } from "./errors.ts"

const BASE = "http://127.0.0.1:4020"
const RANGE = "bytes=0-99"

export type Target = { path: string; kind: "json" | "file" }

export const TARGETS: Target[] = [
  { path: "/health", kind: "json" },
  { path: "/api/status", kind: "json" },
  { path: "/api/execution/plan", kind: "json" },
  { path: "/api/v2/live-bets", kind: "json" },
  { path: "/api/graph-feed", kind: "file" },
  { path: "/dashboard", kind: "file" },
  { path: "/miniapp", kind: "file" },
]

/** `bytes 0-99/217417` -> { start, end, total }; `bytes 0-99/*` keeps total null. */
export function parseContentRange(value: string | null): { start: number; end: number; total: number | null } | null {
  if (value === null) return null
  const match = /^bytes (\d+)-(\d+)\/(\d+|\*)$/u.exec(value.trim())
  if (match === null) return null
  return {
    start: Number(match[1]),
    end: Number(match[2]),
    total: match[3] === "*" ? null : Number(match[3]),
  }
}

/** `ok`, `range-missing` (a failure), `compression-drops-range`, `no-validator` (gaps), or `unreachable`. */
export type Verdict = "ok" | "compression-drops-range" | "no-validator" | "range-missing" | "unreachable"

export type ProbeResult = {
  path: string
  kind: Target["kind"]
  identityStatus: number
  identityBytes: number
  identityRangeStatus: number
  identityETag: boolean
  identityLastModified: boolean
  compressedStatus: number
  compressedRangeStatus: number
  compressedEncoding: string | null
  compressedETag: boolean
  total: number | null
  verdict: Verdict
  detail: string
}

export type DeliveryFacts = {
  kind: Target["kind"]
  rangeWorks: boolean
  identityRangeStatus: number
  compressedWorks: boolean
  compressedRangeStatus: number
  hasValidator: boolean
  contentRange: ReturnType<typeof parseContentRange>
}

/**
 * Turn the two-path observations into a verdict.
 * @param facts - what the identity and gzip probes measured.
 * @returns the verdict and a one-line explanation.
 */
export function classifyDelivery(facts: DeliveryFacts): { verdict: Verdict; detail: string } {
  if (facts.kind === "file" && !facts.rangeWorks) {
    return {
      verdict: "range-missing",
      detail: `identity Range -> ${String(facts.identityRangeStatus)}${facts.contentRange === null ? " (no content-range)" : ""}`,
    }
  }
  if (facts.kind === "file" && facts.rangeWorks && !facts.compressedWorks) {
    return {
      verdict: "compression-drops-range",
      detail: `identity 206, gzip Range -> ${String(facts.compressedRangeStatus)} — browsers send Accept-Encoding`,
    }
  }
  if (facts.kind === "file" && facts.rangeWorks && !facts.hasValidator) {
    return { verdict: "no-validator", detail: "ranged path sends no ETag/Last-Modified, so If-Range cannot validate a resume" }
  }
  if (facts.rangeWorks && facts.contentRange !== null) {
    return {
      verdict: "ok",
      detail: `bytes ${String(facts.contentRange.start)}-${String(facts.contentRange.end)}/${String(facts.contentRange.total)}`,
    }
  }
  return { verdict: "ok", detail: `Range ignored (${String(facts.identityRangeStatus)})` }
}

async function get(path: string, headers: Record<string, string>): Promise<Response | Error> {
  try {
    return await fetch(`${BASE}${path}`, { headers, signal: AbortSignal.timeout(8_000) })
  } catch (error) {
    return error instanceof Error ? error : new Error(errorMessage(error), { cause: error })
  }
}

async function probe(target: Target): Promise<ProbeResult> {
  const base: ProbeResult = {
    path: target.path,
    kind: target.kind,
    identityStatus: 0,
    identityBytes: 0,
    identityRangeStatus: 0,
    identityETag: false,
    identityLastModified: false,
    compressedStatus: 0,
    compressedRangeStatus: 0,
    compressedEncoding: null,
    compressedETag: false,
    total: null,
    verdict: "unreachable",
    detail: "",
  }

  const identity = await get(target.path, { "accept-encoding": "identity" })
  if (identity instanceof Error) return { ...base, detail: identity.message }
  const identityBytes = (await identity.arrayBuffer()).byteLength

  const identityRange = await get(target.path, { "accept-encoding": "identity", range: RANGE })
  if (identityRange instanceof Error) return { ...base, detail: identityRange.message }
  await identityRange.arrayBuffer()
  const contentRange = parseContentRange(identityRange.headers.get("content-range"))

  const compressed = await get(target.path, { "accept-encoding": "gzip" })
  if (compressed instanceof Error) return { ...base, detail: compressed.message }
  await compressed.arrayBuffer()

  const compressedRange = await get(target.path, { "accept-encoding": "gzip", range: RANGE })
  if (compressedRange instanceof Error) return { ...base, detail: compressedRange.message }
  await compressedRange.arrayBuffer()

  const rangeWorks = identityRange.status === 206 && contentRange !== null
  const compressedWorks = compressedRange.status === 206
  const hasValidator = identity.headers.get("etag") !== null || identity.headers.get("last-modified") !== null

  const { verdict, detail } = classifyDelivery({
    kind: target.kind,
    rangeWorks,
    identityRangeStatus: identityRange.status,
    compressedWorks,
    compressedRangeStatus: compressedRange.status,
    hasValidator,
    contentRange,
  })

  return {
    ...base,
    identityStatus: identity.status,
    identityBytes,
    identityRangeStatus: identityRange.status,
    identityETag: identity.headers.get("etag") !== null,
    identityLastModified: identity.headers.get("last-modified") !== null,
    compressedStatus: compressed.status,
    compressedRangeStatus: compressedRange.status,
    compressedEncoding: compressed.headers.get("content-encoding"),
    compressedETag: compressed.headers.get("etag") !== null,
    total: contentRange?.total ?? identityBytes,
    verdict,
    detail,
  }
}

const GAPS: ReadonlySet<Verdict> = new Set(["compression-drops-range", "no-validator"])

async function main(argv: string[]): Promise<number> {
  const results = await Promise.all(TARGETS.map(probe))
  const strict = argv.includes("--strict")
  const unreachable = results.filter((result) => result.verdict === "unreachable")
  const failures = results.filter((result) => result.verdict === "range-missing")
  const gaps = results.filter((result) => GAPS.has(result.verdict))

  if (argv.includes("--json")) {
    console.log(JSON.stringify({ strict, results }, null, 2))
    return unreachable.length === results.length ? 2 : failures.length > 0 || (strict && gaps.length > 0) ? 1 : 0
  }

  console.log(`desk http smoke  ${BASE}${strict ? "  (strict)" : ""}`)
  console.log("path                       kind  identity  range(id)  range(gzip)  etag(id)  verdict")
  for (const result of results) {
    const paint = result.verdict === "ok" ? styleText("green", "ok") : GAPS.has(result.verdict) ? styleText("yellow", result.verdict) : styleText("red", result.verdict)
    console.log(
      [
        result.path.padEnd(26),
        result.kind.padEnd(5),
        String(result.identityStatus).padEnd(9),
        String(result.identityRangeStatus).padEnd(10),
        String(result.compressedRangeStatus).padEnd(12),
        (result.identityETag ? "yes" : "–").padEnd(9),
        paint,
        styleText("dim", result.detail),
      ].join(" "),
    )
  }

  if (unreachable.length === results.length) {
    console.error(styleText("red", `UNAVAILABLE desk daemon unreachable on ${BASE}`))
    return 2
  }
  if (failures.length > 0) {
    console.error(styleText("red", `${String(failures.length)} range invariant failure(s)`))
    return 1
  }
  if (gaps.length > 0) {
    console.log(styleText("yellow", `${String(gaps.length)} delivery gap(s): ranged path has no validator, compressed path has no range`))
    return strict ? 1 : 0
  }
  console.log(styleText("green", "all invariants hold"))
  return 0
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
