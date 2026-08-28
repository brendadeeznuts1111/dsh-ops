/**
 * Generic Bun module surface machinery — shared by `ops ffi` and
 * `ops conformance`. Per module it provides the three-way diff:
 *
 *   /reference/bun/<slug> page  ×  bun-types <module>.d.ts  ×  runtime module
 *
 * plus the audit-catalog column. Behavioral tiers live in the per-module
 * suites (scripts/ffi.ts, scripts/conformance.ts) — this file is pure.
 */

import { ENTRIES } from "./api-audit.ts"

// --- bun-types module block --------------------------------------------------

export type ModuleDeclarations = {
  values: Map<string, string>
  nested: Map<string, Set<string>>
  types: Set<string>
}

/**
 * Parse a `declare module "<name>"` block: 2-space members (functions,
 * consts, vars, classes, enums, namespaces — with optional `export`/`declare`
 * prefixes) + one nested level (namespace members at 4-space), plus the
 * type-only surface (interfaces/types).
 */
export function parseModuleDeclarations(md: string, moduleName: string): ModuleDeclarations {
  const marker = `declare module "${moduleName}"`
  const start = md.indexOf(marker)
  if (start === -1) throw new Error(`${marker} not found`)
  const body = md.slice(md.indexOf("{", start) + 1, md.lastIndexOf("}"))
  const values = new Map<string, string>()
  const nested = new Map<string, Set<string>>()
  const types = new Set<string>()
  let currentNs: string | undefined
  for (const line of body.split("\n")) {
    const ns = /^  (?:declare |export )?(?:declare )?namespace (\w+)/.exec(line)
    if (ns !== null) {
      values.set(ns[1], "namespace")
      nested.set(ns[1], new Set())
      currentNs = ns[1]
      continue
    }
    if (currentNs !== undefined && /^  \}/.test(line)) {
      currentNs = undefined
      continue
    }
    const member = /^    (?:declare |export )?(?:declare )?(function|const|var|class) (\w+)/.exec(line)
    if (member !== null && currentNs !== undefined) {
      nested.get(currentNs)!.add(member[2])
      continue
    }
    const decl = /^  (?:declare |export )?(?:declare )?(function|const|var|class|enum) (\w+)/.exec(line)
    if (decl !== null) {
      values.set(decl[2], decl[1])
      continue
    }
    const typeDecl = /^  (?:export )?(?:declare )?(interface|type) (\w+)/.exec(line)
    if (typeDecl !== null) types.add(typeDecl[2])
  }
  return { values, nested, types }
}

// --- reference page ----------------------------------------------------------

export type ReferenceInventory = Map<string, string[]>

/**
 * Parse a live /reference/bun/<slug> HTML page (plain fetch returns HTML —
 * no markdown negotiation): `<section id="…">` blocks with the kind count in
 * the `<h2>` and members as `/reference/bun/<slug>/<name>` hrefs.
 */
export function parseReferenceModule(
  html: string,
  slug: string,
): { inventory: ReferenceInventory; counts: Record<string, number>; mismatches: string[] } {
  const inventory: ReferenceInventory = new Map()
  const counts: Record<string, number> = {}
  const mismatches: string[] = []
  const sectionRe = /<section id="\w+"[^>]*>[\s\S]*?<h2[^>]*>(\w+) <span[^>]*>(\d+)<\/span>[\s\S]*?<\/section>/g
  for (const match of html.matchAll(sectionRe)) {
    const kind = match[1]!
    counts[kind] = Number(match[2])
    const hrefRe = new RegExp(`href="/reference/bun/${slug}/(\\w+)"`, "g")
    const members = [...new Set([...match[0].matchAll(hrefRe)].map((m) => m[1]!))]
    inventory.set(kind, members)
    if (members.length !== counts[kind]) mismatches.push(`${kind}: header says ${counts[kind]}, lists ${members.length}`)
  }
  // Class/global pages (e.g. /reference/bun/Worker) have no kind sections —
  // fall back to one "Members" bucket from the raw hrefs.
  if (inventory.size === 0) {
    const hrefRe = new RegExp(`href="/reference/bun/${slug}/(\\w+)"`, "g")
    const members = [...new Set([...html.matchAll(hrefRe)].map((m) => m[1]!))]
    if (members.length > 0) {
      inventory.set("Members", members)
      counts.Members = members.length
    }
  }
  return { inventory, counts, mismatches }
}

// --- surface matrix ----------------------------------------------------------

export type SurfaceRow = {
  symbol: string
  types: string | null
  runtime: string | null
  reference: boolean
  catalog: boolean
  state: string
}

/** Kind agreement between the declared kind and the runtime typeof. */
function kindAgrees(kind: string, runtimeType: string): boolean | null {
  if (kind === "function" || kind === "class") return runtimeType === "function"
  if (kind === "enum" || kind === "namespace") return runtimeType === "object"
  if (["const", "var"].includes(kind)) {
    return ["function", "object", "string", "number", "boolean", "symbol", "bigint"].includes(runtimeType)
  }
  return null
}

export function buildSurface(args: {
  reference: ReferenceInventory
  runtime: Record<string, unknown>
  typed: ModuleDeclarations
  catalog: (symbol: string) => boolean
  /** Brand consts / markers that intentionally have no runtime export. */
  typeLevel?: Set<string>
  /** Declared value symbols with no runtime export that are known gaps (reported, not failed). */
  expectedAbsent?: Set<string>
  /** Class instance/static members of a global (Worker#postMessage…) — not module-level exports. */
  instanceMembers?: Set<string>
  /** Classify a runtime-only export (compat re-export, marker, …). */
  resolveAlias?: (name: string, runtime: Record<string, unknown>) => string | null
}): SurfaceRow[] {
  const referenceNames = new Set([...args.reference.values()].flat())
  const names = [...new Set([...args.typed.values.keys(), ...Object.keys(args.runtime), ...referenceNames])].sort()
  const rows: SurfaceRow[] = []
  for (const name of names) {
    const declared = args.typed.values.get(name) ?? null
    const value = args.runtime[name]
    const runtimeType = value === undefined ? null : typeof value
    const onReference = referenceNames.has(name)
    const inCatalog = args.catalog(name)
    const failures: string[] = []
    let state = "valid"
    if (runtimeType === null) {
      if ((args.typeLevel?.has(name) ?? false) || args.typed.types.has(name)) {
        failures.push("type-only (interface/type/brand — no runtime value — expected)")
      } else if (args.expectedAbsent?.has(name) === true) {
        state = "declared but absent at runtime (known gap — upstream finding)"
      } else if (args.instanceMembers?.has(name) === true) {
        state = "class instance member (no module-level export — validated in tiers)"
      } else {
        failures.push("declared + referenced but absent from the runtime module")
      }
    } else if (declared === null) {
      const aliasState = args.resolveAlias?.(name, args.runtime)
      if (aliasState) {
        state = aliasState
      } else {
        failures.push("runtime export with no bun-types declaration")
      }
    } else if (kindAgrees(declared, runtimeType) === false) {
      failures.push(`declared ${declared}, runtime typeof ${runtimeType}`)
    }
    if (state === "valid" && runtimeType !== null && declared === null && failures.length === 0) {
      failures.push("untyped")
    }
    if (state === "valid" && !onReference && runtimeType !== null) failures.push("no /reference page")
    if (failures.length === 0 && state === "valid" && !inCatalog) failures.push("valid — not in audit catalog (informational)")
    if (state !== "valid") failures.length = 0
    rows.push({
      symbol: name,
      types: declared,
      runtime: runtimeType,
      reference: onReference,
      catalog: inCatalog,
      state: failures.length === 0 ? state : failures.join("; "),
    })
  }
  return rows
}

export function catalogCovered(symbol: string): boolean {
  const needles = ENTRIES.flatMap((e) => e.needles)
  return needles.some((n) => n.includes(symbol) || symbol.includes(n.replace(/^Bun\./, "")))
}
