/**
 * Queue a watch report into the live dsh web session for this workspace.
 * Loopback only (127.0.0.1:3080). Does not run on idle ticks.
 */

import { mkdir } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { dshRpc } from "./rpc.ts"
import { readJsonFile, writeJsonFile, writeTextFile } from "./fs.ts"
import type { Snapshot } from "./watch.ts"
import { formatWatchLine } from "./watch.ts"

import { DSH_OPS_ROOT, HARNESS_WIP_ROOT } from "./scripts/harness-paths.ts"

const WORKSPACE_PATH = DSH_OPS_ROOT
const TARGET_PATH = new URL("./target.json", import.meta.url)
const REPORTS_DIR = new URL("./reports/", import.meta.url)

export type Target = {
  workspaceId: string
  sessionId: string
}

type WorkspaceView = {
  workspaceId: string
  path: string
  title: string
  sessionIds: string[]
}

export function formatReport(next: Snapshot, prev: Snapshot | null, keys: string[]): string {
  const line = formatWatchLine(next, prev, keys)
  return [
    line,
    "",
    "You are the DeepSeek agent in the dsh-ops workspace.",
    "Official git or npm just moved. Rank this against the brendadeeznuts1111 fork.",
    "",
    `officialMaster=${next.officialMaster}`,
    `forkMaster=${next.forkMaster}`,
    `previewLocalAccess=${next.previewLocalAccess}`,
    `npmDsh=${next.npmDsh}`,
    `checkedAt=${next.checkedAt}`,
    "",
    "Read notes/RANKING.md and notes/REBASE.md in this workspace.",
    "Take only official git master. Do not vendor an npm-only bump onto fork/master.",
    `Do not edit ${HARNESS_WIP_ROOT} unless the user asks.`,
    "If officialMaster moved: rebase preview/local-access before preview/client-domain-graph.",
    "If only npmDsh moved: note it and stop.",
  ].join("\n")
}

async function loadTarget(): Promise<Target | null> {
  return readJsonFile<Target>(TARGET_PATH)
}

async function saveTarget(target: Target): Promise<void> {
  await writeJsonFile(TARGET_PATH, target)
}

export async function ensureInbox(): Promise<Target> {
  const existing = await loadTarget()
  // workspace/create is idempotent on 0.1.2-alpha.1: it returns the existing
  // workspace for a known path (created=false), replacing the old
  // workspace.list lookup that the Remote restructure removed.
  const created = await dshRpc<{ workspace: WorkspaceView }>("workspace/create", {
    request: { path: WORKSPACE_PATH },
  })
  const workspace = created.workspace

  let sessionId = existing?.sessionId
  if (sessionId === undefined || !workspace.sessionIds.includes(sessionId)) {
    const session = await dshRpc<{ sessionId: string }>("session/create", {
      request: { workspaceId: workspace.workspaceId },
    })
    sessionId = session.sessionId
    await dshRpc("session/rename", { request: { sessionId, title: "official-watch" } })
  }

  const target = { workspaceId: workspace.workspaceId, sessionId }
  await saveTarget(target)
  return target
}

export async function deliverText(text: string, target?: Target): Promise<Target> {
  const inbox = target ?? (await ensureInbox())
  await dshRpc("session/prompt", {
    request: {
      requestId: crypto.randomUUID(),
      sessionId: inbox.sessionId,
      mode: "queue",
      content: [{ type: "text", text }],
    },
  })
  return inbox
}

export async function deliverReport(
  next: Snapshot,
  prev: Snapshot | null,
  keys: string[],
): Promise<Target> {
  const text = formatReport(next, prev, keys)
  await mkdir(fileURLToPath(REPORTS_DIR), { recursive: true })
  const stamp = next.checkedAt.replaceAll(":", "").replaceAll(".", "")
  await writeTextFile(new URL(`${stamp}.md`, REPORTS_DIR), `${text}\n`)
  return deliverText(text)
}

/** CLI entry: `deliver` queues a probe prompt; `deliver --handshake` introduces the inbox. */
export async function run(argv: string[]): Promise<void> {
  const handshake = argv.includes("--handshake")
  if (handshake) {
    const inbox = await deliverText(
      [
        "dsh-ops official-watch inbox is live.",
        "The bun.cron.dsh-watch job will queue a turn here only when official git, fork/master, preview/local-access, or npm @deepseek-ai/dsh moves.",
        "Idle ticks stay silent. Confirm you can see this workspace, then wait.",
      ].join(" "),
    )
    console.log(`handshake session=${inbox.sessionId} workspace=${inbox.workspaceId}`)
  } else {
    const inbox = await deliverText(
      "Manual dsh-ops deliver. No official change detected by this command. Reply with one line that you are the official-watch inbox, then wait.",
    )
    console.log(`delivered session=${inbox.sessionId}`)
  }
}

if (import.meta.main) await run(process.argv.slice(2))
