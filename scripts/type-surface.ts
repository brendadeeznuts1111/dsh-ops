/**
 * Type-surface extraction: parses bun-types' bun.d.ts (the complete declared
 * Bun namespace) and diffs it against the runtime surface and our audit
 * catalog — the four-way ground truth:
 *
 *   bun run ops types
 *
 *   typed ∧ runtime ∧ catalog  — covered
 *   typed ∧ runtime ∧ ¬catalog — CATALOG GAP (real API we don't audit)
 *   typed ∧ ¬runtime           — type-only or unimplemented declaration
 *   runtime ∧ ¬typed           — untyped surface (newest APIs, ahead of types)
 */

import { ENTRIES } from "./api-audit.ts"
import { styleText } from "node:util"
import { TYPES_DIR } from "./types-dir.ts"

type Member = { name: string; kind: string; nested: Set<string> }

/** Extract declared Bun members + nested namespace members from bun.d.ts. */
export function parseDeclarations(md: string): {
  members: Map<string, Member>
  typeMembers: Map<string, string>
  declarationLines: number
} {
  const members = new Map<string, Member>()
  const typeMembers = new Map<string, string>()
  let declarationLines = 0
  let currentNs: Member | undefined
  for (const line of md.split("\n")) {
    const nsOpen = /^  (?:declare )?namespace (\w+)/.exec(line)
    if (nsOpen !== null) {
      const name = nsOpen[1]
      let member = members.get(name)
      if (member === undefined) {
        member = { name, kind: "namespace", nested: new Set() }
        members.set(name, member)
      } else {
        member.kind = "namespace"
      }
      currentNs = member
      continue
    }
    if (currentNs !== undefined && /^  \}/.test(line)) {
      currentNs = undefined
      continue
    }
    const nested = /^    (?:declare )?(function|const|var|class) (\w+)/.exec(line)
    if (nested !== null && currentNs !== undefined) {
      currentNs.nested.add(nested[2])
      continue
    }
    const valueDecl = /^  (?:declare )?(function|const|var|class) (\w+)/.exec(line)
    if (valueDecl !== null) {
      declarationLines++
      const name = valueDecl[2]
      const existing = members.get(name)
      if (existing === undefined) members.set(name, { name, kind: valueDecl[1], nested: new Set() })
      else existing.kind = valueDecl[1]
      continue
    }
    const typeDecl = /^  (interface|type) (\w+)/.exec(line)
    if (typeDecl !== null) typeMembers.set(typeDecl[2], typeDecl[1])
  }
  return { members, typeMembers, declarationLines }
}

/** Runtime surface: top-level keys, plus one nested level for object members. */
function runtimeSurface(): Map<string, Set<string>> {
  const surface = new Map<string, Set<string>>()
  for (const key of Object.keys(Bun)) {
    const value = (Bun as unknown as Record<string, unknown>)[key]
    surface.set(key, new Set())
    if (value !== null && typeof value === "object") {
      for (const nested of Object.keys(value)) surface.get(key)!.add(nested)
    }
  }
  return surface
}

export async function main(): Promise<void> {
  const md = await Bun.file(`${TYPES_DIR}/bun.d.ts`).text()
  const { members: typed, typeMembers, declarationLines } = parseDeclarations(md)
  const runtime = runtimeSurface()

  // 1. typed ∧ ¬runtime — declared but absent from the binary
  const typedNames = [...typed.keys()].filter((name) => {
    const kind = typed.get(name)!.kind
    return kind !== "interface" && kind !== "type" // type-only declarations have no runtime value
  })
  // Lazy getters: membership via `in`, not Object.keys.
  const typedMissingRuntime = typedNames.filter((name) => !(name in Bun))

  // 2. runtime ∧ ¬typed — exists in the binary, ahead of the published types
  const runtimeUntyped = [...runtime.keys()].filter((name) => !typed.has(name))

  // 3. catalog coverage: runtime+typed members our 99 entries don't mention
  const catalogNeedles = ENTRIES.flatMap((e) => e.needles)
  const covered = (name: string): boolean => catalogNeedles.some((needle) => needle.includes(name) || name.includes(needle.replace(/^Bun\./, "")))
  const catalogGaps = typedNames.filter((name) => name in Bun && !covered(name) && name !== "peek").sort()

  const typedMissing = styleText(typedMissingRuntime.length === 0 ? "green" : "yellow", `typed ∧ ¬runtime: ${typedMissingRuntime.length === 0 ? "none" : typedMissingRuntime.join(", ")}`)
  console.log(`typed surface: ${typedNames.length} runtime-visible members · runtime surface: ${runtime.size} keys`)
  console.log(
    `module "bun": ${declarationLines} value declarations → ${typedNames.length} unique members (${declarationLines - typedNames.length} overload lines) · ${typeMembers.size} type-only members (interfaces/types)`,
  )
  console.log(typedMissing)
  console.log(`runtime ∧ ¬typed (ahead of published types): ${runtimeUntyped.length === 0 ? "none" : runtimeUntyped.join(", ")}`)
  console.log(`catalog gaps (typed+runtime, not in our ${ENTRIES.length} entries): ${catalogGaps.length === 0 ? "none" : ""}`)
  for (const gap of catalogGaps) console.log(`  ? ${gap}`)

  await Bun.write(
    new URL("../targets/type-surface.json", import.meta.url),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        typesDir: TYPES_DIR,
        typedMembers: typedNames,
        typedMissingRuntime,
        runtimeUntyped,
        catalogGaps,
        nested: [...typed.entries()].filter(([, m]) => m.nested.size > 0).map(([name, m]) => ({ name, nested: [...m.nested].sort() })),
      },
      null,
      2,
    ),
  )
  console.log("matrix: targets/type-surface.json")
}

if (import.meta.main) await main()
