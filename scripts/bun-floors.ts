/**
 * Bun version floors: the machine binary against each repo's declared
 * `engines.bun`, cross-checked with that repo's own `.bun-version` pin.
 *
 * Two Bun.semver facts shape this module:
 *
 * - A bare version (`"1.4.4"`) is an exact pin, not a range — npm and Bun both
 *   read it that way — so a newer machine binary does not satisfy it. That is a
 *   metadata bug, not a downgrade, so `satisfies` alone cannot say which.
 * - `Bun.semver` exposes exactly `satisfies(version, range)` and `order(a, b)`
 *   (both arity 2; see bun-types `namespace semver`). There is no options
 *   argument: on 1.4.5, `satisfies("1.5.0-rc.1", ">=1.0.0", { includePrerelease: true })`
 *   returns the same `false` as the two-argument call. node-semver excludes
 *   prereleases from a range unless the range names one, so a prerelease binary
 *   failing a range is reported as exactly that instead of a silent miss.
 *
 * `order` supplies the direction of an exact-pin miss (`machine-newer` means the
 * repo's engines field lags the fleet, `machine-older` means the runtime does).
 *
 * `bun run semver:parity` reproduces the comparison against node-semver (`semver@7`):
 * `satisfies` over 433 version×range pairs and `order` over 149 version pairs, with
 * **0 hazardous divergences** in either and 39/54 lenient ones respectively — every
 * disagreement is Bun accepting an input node-semver rejects, never a well-formed
 * range or pair answered differently. A second corpus of realistic
 * `engines.bun` strings found no silent widening either: `>=1.4.0, <2.0.0`
 * honours both bounds in Bun (1.9.0 passes, 2.1.0 fails) even though
 * node-semver rejects the comma form outright.
 *
 * The three divergent shapes are:
 *
 * - `workspace:*`, `latest`, and `""` are not ranges: Bun ignores what it cannot
 *   parse and behaves as `*`, so `satisfies` returns `true` where node-semver
 *   returns `false`. Such a declaration would silently satisfy every floor, so
 *   `isRangeDeclaration` reports it as `unparseable` instead.
 * - Bun accepts loose versions (`01.4.5`) that node-semver rejects. Only the
 *   machine version is compared, and it is Bun's own, so this is noted, not policed.
 * - `order("1.4", "1.4.0")` returns a number where node-semver throws; the types
 *   still document a throw. Nothing here relies on that validation: `relationOf`
 *   only orders two values the exact-pin grammar already accepted.
 *
 * Real ranges, including prerelease exclusion and `*` (which excludes
 * prereleases in both implementations), agreed on every sample.
 */

export type BunFloor = {
  /** Repo name as it should appear in the status detail. */
  repo: string
  /** Declared `engines.bun` value, verbatim. */
  range: string
  /** The repo's `.bun-version` pin, when it ships one. */
  pin?: string
}

/** One declared floor the machine binary does not satisfy. */
export type UnsatisfiedFloor = {
  repo: string
  range: string
  pin?: string
  /**
   * `exact-pin` names one version, `range` declares a range that is not
   * satisfied, and `unparseable` is a value Bun would silently treat as `*`.
   */
  kind: "exact-pin" | "range" | "unparseable"
  /** For exact pins: where the machine binary sits, from `Bun.semver.order`. */
  relation?: "machine-newer" | "machine-older" | "equal"
  /** True when the machine binary or the declaration carries a prerelease tag. */
  prerelease?: boolean
}

export type BunFloorReport = {
  ok: boolean
  status: "MET" | "UNMET"
  detail: string
  /** The unsatisfied declarations, so a JSON consumer never parses the detail string. */
  unsatisfied: UnsatisfiedFloor[]
}

/** Whether a version satisfies a range; injectable so the evaluator stays pure. */
export type SemverSatisfies = (version: string, range: string) => boolean

/** Compare two versions: 1 when `a` is newer, -1 when older, 0 when equal. */
export type SemverOrder = (a: string, b: string) => -1 | 0 | 1

const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u
const PRERELEASE = /^\d+\.\d+\.\d+-[0-9A-Za-z.-]+/u
const RANGE_CHARS = /^[0-9A-Za-z.*+^~<>=|(),\- ]+$/u
const WILDCARD = /^(?:\*|x|X)$/u

/**
 * A declared value with no operator, wildcard, or disjunction is an exact pin.
 * `1.4.4` and `1.4.5-rc.1` are pins; `>=1.4.0`, `^1.4.0`, `1.4.x`, and `1.4.0 || 1.5.0` are not.
 * @param range - one `engines.bun` value.
 * @returns whether the value names exactly one version.
 */
export function isExactPin(range: string): boolean {
  return EXACT.test(range.trim())
}

/**
 * Whether a version carries a prerelease tag (`1.4.5-rc.1`).
 * @param version - a version, not a range.
 * @returns whether node-semver would treat it as a prerelease.
 */
export function isPrerelease(version: string): boolean {
  return PRERELEASE.test(version.trim())
}

/**
 * Whether a declaration is a range Bun can actually compare, rather than a label
 * Bun silently reads as `*`. `workspace:*`, `latest`, and `""` are refused;
 * `*`, `1.x`, `>=1.4.0`, and `1.4.0 - 2.0.0` are accepted.
 * @param value - one `engines.bun` value.
 * @returns whether the value is a semver range.
 */
export function isRangeDeclaration(value: string): boolean {
  const range = value.trim()
  if (WILDCARD.test(range)) return true
  return range !== "" && /\d/u.test(range) && RANGE_CHARS.test(range)
}

/** Where the machine binary sits relative to an exact pin. */
function relationOf(machineBun: string, pin: string, order: SemverOrder): UnsatisfiedFloor["relation"] {
  // `Bun.semver.order` is declared to throw on an invalid version, so only call it
  // on two values the exact-pin grammar already accepted.
  if (!isExactPin(machineBun) || !isExactPin(pin)) return undefined
  let result: -1 | 0 | 1
  try {
    result = order(machineBun, pin)
  } catch {
    // Bun's grammar is looser than the declaration implies, but not infinitely so:
    // an unexpected throw means the direction is unknown, not that the status
    // command should fail.
    return undefined
  }
  return result === 1 ? "machine-newer" : result === -1 ? "machine-older" : "equal"
}

/** One line per unsatisfied repo, naming the failure kind, direction, and prerelease caveat. */
function describe(floor: UnsatisfiedFloor, machineBun: string): string {
  const prerelease = floor.prerelease === true ? " (prereleases are excluded from ranges unless named)" : ""
  if (floor.kind === "unparseable") {
    return `${floor.repo} declares ${JSON.stringify(floor.range)}, which is not a semver range — Bun would treat it as * and hide the floor`
  }
  if (floor.kind === "range") return `${floor.repo} needs ${floor.range}${prerelease}`
  const pin = floor.range
  switch (floor.relation) {
    case "machine-newer": {
      const agreement = floor.pin !== undefined && floor.pin !== pin ? ` (its .bun-version says ${floor.pin})` : ""
      return `${floor.repo} pins exactly ${pin} — machine ${machineBun} is newer, so the engines field is stale${agreement}${prerelease}`
    }
    case "machine-older":
      return `${floor.repo} pins exactly ${pin} — machine ${machineBun} is older${prerelease}`
    default: {
      const conflict = floor.pin !== undefined && floor.pin !== pin ? ` — its .bun-version says ${floor.pin}` : ""
      return `${floor.repo} pins exactly ${pin}${conflict}${prerelease}`
    }
  }
}

/**
 * Evaluate every declared floor against the machine binary.
 * @param machineBun - `Bun.version` of the running binary.
 * @param floors - declared floors in display order.
 * @param satisfies - semver comparator; defaults to `Bun.semver.satisfies`.
 * @param order - version comparator; defaults to `Bun.semver.order`.
 * @returns the verdict row for the status table.
 */
export function evaluateBunFloors(
  machineBun: string,
  floors: readonly BunFloor[],
  satisfies: SemverSatisfies = (version, range) => Bun.semver.satisfies(version, range),
  order: SemverOrder = (a, b) => Bun.semver.order(a, b),
): BunFloorReport {
  const unsatisfied: UnsatisfiedFloor[] = floors.flatMap((floor): UnsatisfiedFloor[] => {
    // A declaration Bun cannot parse matches everything, so it must be refused
    // before `satisfies` gets a chance to call it satisfied.
    if (!isRangeDeclaration(floor.range)) {
      return [
        {
          repo: floor.repo,
          range: floor.range,
          ...(floor.pin === undefined ? {} : { pin: floor.pin }),
          kind: "unparseable" as const,
        },
      ]
    }
    if (satisfies(machineBun, floor.range)) return []
    const exact = isExactPin(floor.range)
    const relation = exact ? relationOf(machineBun, floor.range.trim(), order) : undefined
    const prerelease = isPrerelease(machineBun) || isPrerelease(floor.range)
    return [
      {
        repo: floor.repo,
        range: floor.range,
        ...(floor.pin === undefined ? {} : { pin: floor.pin }),
        kind: exact ? ("exact-pin" as const) : ("range" as const),
        ...(relation === undefined ? {} : { relation }),
        ...(prerelease ? { prerelease } : {}),
      },
    ]
  })

  if (unsatisfied.length === 0) {
    return {
      ok: true,
      status: "MET",
      detail: `bun ${machineBun} satisfies ${floors.length} declared floor${floors.length === 1 ? "" : "s"}`,
      unsatisfied: [],
    }
  }
  return {
    ok: false,
    status: "UNMET",
    detail: `bun ${machineBun} vs ${unsatisfied.map((floor) => describe(floor, machineBun)).join(", ")}`,
    unsatisfied,
  }
}
