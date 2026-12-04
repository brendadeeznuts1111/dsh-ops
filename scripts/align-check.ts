/**
 * Local alignment gate: upstream layering, path hygiene, retired bundles.
 * Exit 0 when clean; prints actionable failures on stderr.
 */

import { access, readdir, readFile } from "node:fs/promises"
import { join } from "node:path"
import {
  CODE_ROOT,
  DSH_OPS_ROOT,
  HARNESS_WEB_ROOT,
  HARNESS_WIP_ROOT,
} from "./harness-paths.ts"

const home = process.env.HOME ?? ""
const dshHome = process.env.DSH_HOME ?? join(home, ".dsh")

const RETIRED_BUNDLE_IDS = new Set([
  "@deepseek-ai/dsh-experimental-agent-team-profile",
])

const SKIP_UNDER_DSH_OPS = new Set([
  "targets/type-surface.json",
  "deploy/cloudflared/dsh-web.yml",
  "notes/RANKING.md",
  "notes/REBASE.md",
  "notes/ALIGNMENT.md",
])

type Issue = { where: string; detail: string }

function bareUserHomePath(line: string): boolean {
  if (line.trimStart().startsWith("#")) return false
  return /\/Users\/nolarose\b/.test(line)
}

async function scanTextFile(path: string, issues: Issue[]): Promise<void> {
  const text = await readFile(path, "utf8")
  for (const line of text.split("\n")) {
    if (bareUserHomePath(line)) {
      issues.push({ where: path, detail: line.trim().slice(0, 120) })
    }
  }
}

const SKIP_DIR_NAMES = new Set([
  "node_modules",
  ".git",
  "reports",
  ".turbo",
  "dist",
])

async function walkRepo(root: string, issues: Issue[]): Promise<void> {
  async function visit(dir: string): Promise<void> {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const ent of entries) {
      const full = join(dir, ent.name)
      if (ent.isDirectory()) {
        if (SKIP_DIR_NAMES.has(ent.name)) continue
        await visit(full)
        continue
      }
      const rel = full.slice(root.length + 1)
      if (SKIP_UNDER_DSH_OPS.has(rel)) continue
      if (!/\.(ts|md|yml|yaml|json|sh)$/.test(ent.name)) continue
      if (ent.name === "align-check.ts") continue
      await scanTextFile(full, issues)
    }
  }
  await visit(root)
}

async function checkProfiles(issues: Issue[]): Promise<void> {
  const profilesDir = join(dshHome, "profiles")
  let names: string[]
  try {
    names = await readdir(profilesDir)
  } catch {
    issues.push({ where: profilesDir, detail: "missing profiles directory" })
    return
  }

  const homePatch = join(dshHome, "cordis.patch.yml")
  try {
    await readFile(homePatch, "utf8")
  } catch {
    issues.push({
      where: homePatch,
      detail: "missing home cordis.patch.yml (shared machine-local layer)",
    })
  }

  for (const name of names) {
    const pkgPath = join(profilesDir, name, "package.json")
    try {
      const pkg = JSON.parse(await readFile(pkgPath, "utf8")) as {
        dsh?: { profile?: { bundles?: string[] } }
        dependencies?: Record<string, string>
      }
      for (const bundle of pkg.dsh?.profile?.bundles ?? []) {
        if (RETIRED_BUNDLE_IDS.has(bundle)) {
          issues.push({ where: pkgPath, detail: `retired bundle still listed: ${bundle}` })
        }
      }
      for (const [dep, spec] of Object.entries(pkg.dependencies ?? {})) {
        if (typeof spec === "string" && spec.includes("/Users/nolarose")) {
          issues.push({ where: pkgPath, detail: `absolute dependency: ${dep}=${spec}` })
        }
      }
    } catch {
      // no package.json (e.g. sdk-minimal only in checkout)
    }

    const patch = join(profilesDir, name, "cordis.patch.yml")
    try {
      await scanTextFile(patch, issues)
    } catch {
      // optional
    }
  }

  try {
    await scanTextFile(homePatch, issues)
  } catch {
    // reported above
  }
}

async function dirExists(dir: string): Promise<boolean> {
  try {
    await access(dir)
    return true
  } catch {
    return false
  }
}

async function checkRoots(issues: Issue[]): Promise<void> {
  for (const [label, dir] of [
    ["DSH_HARNESS_ROOT", HARNESS_WEB_ROOT],
    ["DSH_OPS_ROOT", DSH_OPS_ROOT],
    ["CODE_ROOT", CODE_ROOT],
  ] as const) {
    if (!(await dirExists(dir))) {
      issues.push({ where: label, detail: `path not found: ${dir}` })
    }
  }

  if (!(await dirExists(HARNESS_WIP_ROOT))) {
    issues.push({
      where: "DSH_HARNESS_WIP_ROOT",
      detail: `WIP checkout missing (ok if not rebasing): ${HARNESS_WIP_ROOT}`,
    })
  }
}

async function main(): Promise<void> {
  const issues: Issue[] = []
  await checkRoots(issues)
  await checkProfiles(issues)
  await walkRepo(DSH_OPS_ROOT, issues)

  const hard = issues.filter((i) => i.where !== "DSH_HARNESS_WIP_ROOT")
  const soft = issues.filter((i) => i.where === "DSH_HARNESS_WIP_ROOT")

  for (const i of hard) {
    console.error(`align: ${i.where}: ${i.detail}`)
  }
  for (const i of soft) {
    console.warn(`align (warn): ${i.detail}`)
  }

  if (hard.length > 0) process.exit(1)
  console.log(
    `align ok — web root ${HARNESS_WEB_ROOT}, CODE_ROOT ${CODE_ROOT}, profiles under ${dshHome}`,
  )
}

await main()
