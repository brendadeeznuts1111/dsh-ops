/**
 * UI cards for official_watch_* tools. Pure functions of args / result meta.
 */

import type { GenericCallView, GenericResultView, ToolResult } from "@deepseek-ai/dsh-tools"

type Snapshot = {
  officialMaster?: string
  forkMaster?: string
  previewLocalAccess?: string
  npmDsh?: string
  checkedAt?: string
}

type StatusValue = {
  snapshot?: Snapshot | null
  target?: { sessionId?: string; workspaceId?: string } | null
}

type CheckValue = {
  changed?: boolean
  keys?: string[]
  snapshot?: Snapshot
  delivery?: { sessionId?: string; mode?: string }
}

function short(sha: string | undefined): string {
  return sha === undefined || sha.length === 0 ? "—" : sha.slice(0, 12)
}

function lines(rows: Array<[string, string]>): string {
  return rows.map(([label, value]) => `${label}: ${value}`).join("\n")
}

export function presentStatusCall(): GenericCallView {
  return { card: "generic", title: "Official vs fork", kind: "search" }
}

export function presentCheckCall(): GenericCallView {
  return { card: "generic", title: "Poll official harness", kind: "search" }
}

export function formatStatusCard(value: StatusValue | undefined): string {
  const snap = value?.snapshot
  if (snap == null) return "No snapshot yet. Run official_watch_check."
  return lines([
    ["official", short(snap.officialMaster)],
    ["fork/master", short(snap.forkMaster)],
    ["preview", short(snap.previewLocalAccess)],
    ["npm", snap.npmDsh ?? "—"],
    ["checked", snap.checkedAt ?? "—"],
    ["inbox", value?.target?.sessionId ?? "—"],
  ])
}

export function formatCheckCard(value: CheckValue | undefined): string {
  if (value === undefined) return "Check did not return a snapshot."
  const snap = value.snapshot
  const moved = value.changed === true
  return lines([
    ["result", moved ? `CHANGED ${(value.keys ?? []).join(", ")}` : "idle"],
    ["official", short(snap?.officialMaster)],
    ["fork/master", short(snap?.forkMaster)],
    ["npm", snap?.npmDsh ?? "—"],
    ["delivery", value.delivery === undefined ? "silent" : `${value.delivery.mode} ${value.delivery.sessionId ?? ""}`.trim()],
  ])
}

export function presentStatusResult(_args: unknown, result: ToolResult): GenericResultView {
  if (result.isError) {
    return { card: "generic", title: "Official vs fork", content: result.content }
  }
  const value = result.meta as StatusValue | undefined
  return {
    card: "generic",
    title: "Official vs fork",
    content: [{ type: "text", text: formatStatusCard(value) }],
  }
}

export function presentCheckResult(_args: unknown, result: ToolResult): GenericResultView {
  if (result.isError) {
    return { card: "generic", title: "Poll official harness", content: result.content }
  }
  const value = result.meta as CheckValue | undefined
  const moved = value?.changed === true
  return {
    card: "generic",
    title: moved ? "Official harness moved" : "Official harness idle",
    content: [{ type: "text", text: formatCheckCard(value) }],
  }
}
