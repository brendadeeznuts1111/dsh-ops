/**
 * Docs drift radar for the Bun API surface. Fetches the raw markdown of the
 * two grounding pages, extracts mechanically (no visual parsing):
 *
 *   bun run docs-drift
 *
 * - every linked /docs entry in the API table
 * - every unlinked backtick token in the table (no /docs/runtime anchor)
 * - every documented section on /docs/runtime/utils
 *
 * Stores a snapshot in targets/docs-drift.json and reports NEW / GONE since
 * the last run — the tripwire for Bun docs restructuring between releases.
 */

const APIS_MD = "https://bun.com/docs/runtime/bun-apis.md"
const UTILS_MD = "https://bun.com/docs/runtime/utils.md"
const SNAPSHOT = new URL("../targets/docs-drift.json", import.meta.url)

type Extracted = {
  fetchedAt: string
  linked: string[]
  unlinked: string[]
  utilsSections: string[]
  utilsSubSections: string[]
  referenceMembers: string[]
  referenceNodeModules: string[]
  referenceNodeMembers: string[]
}

async function extract(): Promise<Extracted> {
  const [apis, utils] = await Promise.all([(await fetch(APIS_MD)).text(), (await fetch(UTILS_MD)).text()])

  const linked = [...apis.matchAll(/\[`([^`]+)`\]\((\/[^)]+)\)/g)].map((m) => m[1])

  const linkLabels = new Set(linked)
  const unlinked: string[] = []
  for (const line of apis.split("\n")) {
    if (!line.startsWith("|") || !line.includes("`") || line.includes("---")) continue
    for (const cell of line.split("|").map((c) => c.trim())) {
      for (const m of cell.matchAll(/`([^`]+)`/g)) {
        if (!linkLabels.has(m[1]) && !unlinked.includes(m[1])) unlinked.push(m[1])
      }
    }
  }

  // Top-level API sections only (## `Bun.x`). ### headings are sub-features
  // (inspect.custom, inspect.table, wrapAnsi's Options) — counted separately.
  const utilsSections = [...utils.matchAll(/^## `?([^`\n]+)`?$/gm)].map((m) => m[1])
  const utilsSubSections = [...utils.matchAll(/^### `?([^`\n]+)`?$/gm)].map((m) => m[1])
  // Reference tree (auto-generated from types): the complete member surface.
  const sitemap = await (await fetch("https://bun.com/sitemap.xml")).text()
  const referenceMembers = [...sitemap.matchAll(/<loc>(https:\/\/bun\.com\/reference\/bun\/[^<]*)<\/loc>/g)]
    .map((m) => m[1])
    .filter((u) => u.split("/").length === 6)
    .map((u) => u.split("/")[5])
  // The node: compat surface — a separate, 4× larger reference tree.
  const referenceNodeModules = [
    ...new Set(
      [...sitemap.matchAll(/<loc>(https:\/\/bun\.com\/reference\/node\/[^<]*)<\/loc>/g)]
        .map((m) => m[1])
        .filter((u) => u.split("/").length === 6)
        .map((u) => u.split("/")[5]),
    ),
  ].sort()
  // Member-level paths (module/member), e.g. node/vm/DynamicModuleLoader —
  // catches capabilities appearing inside an already-tracked module.
  const referenceNodeMembers = [
    ...new Set(
      [...sitemap.matchAll(/<loc>(https:\/\/bun\.com\/reference\/node\/[^<]*)<\/loc>/g)]
        .map((m) => m[1].replace("https://bun.com/reference/", ""))
        .filter((p) => p.split("/").length >= 3 && p.split("/")[1] !== ""),
    ),
  ].sort()

  return {
    fetchedAt: new Date().toISOString(),
    linked,
    unlinked,
    utilsSections,
    utilsSubSections,
    referenceMembers,
    referenceNodeModules,
    referenceNodeMembers,
  }
}

function diff(previous: string[] | undefined, current: string[], label: string): void {
  if (previous === undefined) return
  const added = current.filter((x) => !previous.includes(x))
  const gone = previous.filter((x) => !current.includes(x))
  for (const x of added) console.log(`+ ${label}: ${x}`)
  for (const x of gone) console.log(`- ${label}: ${x}`)
}

/** CLI entry: fetch, snapshot, and report drift against the previous run. */
export async function run(): Promise<void> {
  const current = await extract()

  const stored = (await Bun.file(SNAPSHOT)
    .json()
    .catch(() => null)) as Extracted | null
  if (stored !== null) {
    diff(stored.unlinked, current.unlinked, "unlinked")
    diff(stored.linked, current.linked, "linked")
    diff(stored.utilsSections, current.utilsSections, "utils section")
    diff(stored.utilsSubSections, current.utilsSubSections, "utils sub-section")
    diff(stored.referenceMembers, current.referenceMembers, "reference member")
    diff(stored.referenceNodeModules, current.referenceNodeModules, "node module")
    diff(stored.referenceNodeMembers, current.referenceNodeMembers, "node member")
  } else {
    console.log("first run — snapshot stored, no diff baseline yet")
  }

  await Bun.write(SNAPSHOT, JSON.stringify(current, null, 2))
  console.log(
    `linked=${current.linked.length} unlinked=${current.unlinked.length} utilsSections=${current.utilsSections.length} utilsSubSections=${current.utilsSubSections.length} referenceMembers=${current.referenceMembers.length}`,
  )
  console.log(`snapshot: ${SNAPSHOT.pathname}`)
}

if (import.meta.main) await run()
