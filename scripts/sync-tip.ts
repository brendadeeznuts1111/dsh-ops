/**
 * Fast-forward local `master` and `fork/master` to official tip.
 *
 *   bun run ops sync-tip           fetch + ff-only master + push fork
 *   bun run ops sync-tip --dry-run print planned SHAs only
 *
 * Does not rebase preview/* (see notes/REBASE.md). After sync, rebuild the web
 * checkout and restart launchd: pnpm install && pnpm run build in
 * deepseek-harness-web, then bash deploy/dsh/install.sh in dsh-ops.
 */

import { styleText } from "node:util"
import { errorMessage } from "./errors.ts"
import {
  HARNESS_FORK_REMOTE,
  HARNESS_OFFICIAL_REMOTE,
  HARNESS_WEB_ROOT,
  HARNESS_WIP_ROOT,
} from "./harness-paths.ts"
import { runWatch } from "../watch.ts"

type GitRun = { ok: boolean; stdout: string; stderr: string }

function git(cwd: string, args: string[]): GitRun {
  const proc = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" })
  return {
    ok: proc.exitCode === 0,
    stdout: proc.stdout.toString(),
    stderr: proc.stderr.toString(),
  }
}

function revParse(cwd: string, ref: string): string | undefined {
  const out = git(cwd, ["rev-parse", ref])
  if (!out.ok) return undefined
  const sha = out.stdout.trim()
  return /^[0-9a-f]{40}$/.test(sha) ? sha : undefined
}

function short(sha: string | undefined): string {
  return sha === undefined ? "—" : sha.slice(0, 12)
}

/** Primary worktree: fast-forward `master`. */
async function ffPrimaryMaster(official: string, dryRun: boolean): Promise<{ before: string; after: string }> {
  const root = HARNESS_WIP_ROOT
  const before = revParse(root, "master") ?? revParse(root, "HEAD") ?? "0".repeat(40)
  // Dry run plans from the watch-reported official SHA and touches nothing: no
  // fetch means it works in a read-only shell, and there is no stale
  // `origin/master` to mistake for "already at the tip".
  if (dryRun) return { before, after: official }
  const steps: Array<[string, string[]]> = [
    ["fetch origin master", ["fetch", "origin", "master"]],
    ["checkout master", ["checkout", "master"]],
    ["merge --ff-only origin/master", ["merge", "--ff-only", "origin/master"]],
  ]
  for (const [label, args] of steps) {
    const out = git(root, args)
    if (!out.ok) throw new Error(`${root}: git ${args.join(" ")} failed (${label}): ${out.stderr.trim()}`)
  }
  const after = revParse(root, "master")
  if (after === undefined) throw new Error(`${root}: could not read master after ff`)
  return { before, after }
}

/** Web worktree: `master` is checked out in the primary tree, so track tip on `web-tip`. */
async function syncWebWorktree(official: string, dryRun: boolean): Promise<{ before: string; after: string }> {
  const root = HARNESS_WEB_ROOT
  const before = revParse(root, "HEAD") ?? "0".repeat(40)
  if (dryRun) return { before, after: official }
  const fetch = git(root, ["fetch", "origin", "master"])
  if (!fetch.ok) throw new Error(`${root}: git fetch failed: ${fetch.stderr.trim()}`)
  const sw = git(root, ["switch", "-C", "web-tip", "origin/master"])
  if (!sw.ok) throw new Error(`${root}: git switch web-tip failed: ${sw.stderr.trim()}`)
  const after = revParse(root, "HEAD")
  if (after === undefined) throw new Error(`${root}: could not read HEAD after switch`)
  return { before, after }
}

export async function runSyncTip(argv: string[]): Promise<number> {
  const dryRun = argv.includes("--dry-run")
  const watch = await runWatch()
  const official = watch.snapshot.officialMaster

  console.log(
    styleText("bold", "official master"),
    short(official),
    `(npm @deepseek-ai/dsh ${watch.snapshot.npmDsh})`,
  )
  console.log(`fork remote     ${HARNESS_FORK_REMOTE}`)
  console.log(`official remote ${HARNESS_OFFICIAL_REMOTE}`)
  console.log("")

  {
    const { before, after } = await ffPrimaryMaster(official, dryRun)
    const moved = before !== after
    console.log(
      `${HARNESS_WIP_ROOT} (master)`,
      moved ? `${short(before)} → ${short(after)}` : `${short(after)} (already at tip)`,
    )
    if (after !== official) {
      console.error(
        styleText("red", `✗ master ${short(after)} ≠ official ${short(official)}`),
      )
      return 1
    }
  }
  {
    const { before, after } = await syncWebWorktree(official, dryRun)
    const moved = before !== after
    // The real run switches this worktree to `web-tip`; print the branch it is on now so
    // a plan over e.g. `feat/csp-nonce-index` is not mislabelled as the target branch.
    const branch = git(HARNESS_WEB_ROOT, ["branch", "--show-current"]).stdout.trim() || "detached"
    console.log(
      `${HARNESS_WEB_ROOT} (${branch} → web-tip)`,
      moved ? `${short(before)} → ${short(after)}` : `${short(after)} (already at tip)`,
    )
    if (after !== official) {
      console.error(
        styleText("red", `✗ web-tip ${short(after)} ≠ official ${short(official)}`),
      )
      return 1
    }
  }

  if (dryRun) {
    console.log("\ndry-run: no fetch, no push — run without --dry-run to fast-forward master and push fork/master")
    return 0
  }

  const push = git(HARNESS_WIP_ROOT, ["push", "fork", "master"])
  if (!push.ok) {
    console.error(styleText("red", `fork push failed: ${push.stderr.trim()}`))
    return 1
  }
  console.log(styleText("green", "✓ pushed fork/master"))

  const preview = revParse(HARNESS_WIP_ROOT, "preview/local-access")
  if (preview !== undefined && preview !== official) {
    console.log(
      styleText("yellow", "! preview/local-access"),
      `${short(preview)} — rebase onto master (notes/REBASE.md §3) before switching production off perf/* branches`,
    )
  }

  const webBranch = git(HARNESS_WEB_ROOT, ["branch", "--show-current"]).stdout.trim()
  if (webBranch !== "web-tip" && webBranch !== "master") {
    console.log(
      styleText("yellow", "! web checkout branch"),
      webBranch,
      "— run sync-tip to move the web worktree to web-tip @ official master",
    )
  }

  console.log("\nNext: cd", HARNESS_WEB_ROOT, "&& pnpm install && pnpm run build")
  console.log("Then: bash ~/code/dsh-ops/deploy/dsh/install.sh")
  return 0
}

if (import.meta.main) {
  try {
    process.exit(await runSyncTip(process.argv.slice(2)))
  } catch (error) {
    console.error(styleText("red", `✗ ${errorMessage(error)}`))
    process.exit(1)
  }
}
