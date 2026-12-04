/**
 * Zero-dependency MCP server (stdio) for the dsh-ops control plane.
 * Bun 1.4 has no native MCP API, and the surface we need (initialize,
 * tools/list, tools/call, ping) is small, so the stdio transport is
 * implemented directly: newline-delimited JSON-RPC 2.0 on stdin/stdout
 * per the MCP spec. All diagnostics go to stderr — stdout is protocol-only.
 *
 * Run: bun run mcp   (add as an MCP server in any client via this command)
 *
 * Tools:
 *   dsh_health    read-only: origin probe + launchd service/tunnel state, plus the
 *                 full `ops status` report (drift, token, floors) as `status`
 *   dsh_restart   restart ("kickstart") or reload ("bootstrap") web/tunnel
 *   dsh_watch_now run one watch.ts check (official git / fork / npm movement)
 */

import {
  LABELS,
  kickstart,
  launchctl,
  restartService,
  serviceLoaded,
  webUp,
} from "./heal.ts"
import { HARNESS_PUBLIC_ORIGIN } from "./harness-host.ts"
import { tokenInfo } from "./token.ts"
import { collectStatus } from "./status.ts"

// --- launchd state ---------------------------------------------------------

async function serviceSnapshot(label: string): Promise<Record<string, unknown>> {
  const loaded = serviceLoaded(label)
  if (!loaded) return { label, loaded: false }
  const proc = launchctl(["print", `gui/${process.getuid?.() ?? 501}/${label}`])
  const text = proc.stdout.toString()
  const pid = /\bpid = (\d+)/.exec(text)?.[1]
  const state = /\bstate = (\w+)/.exec(text)?.[1]
  const lastExit = /\blast exit code = ([^\n]+)/.exec(text)?.[1]?.trim()
  return { label, loaded: true, pid, state, lastExit }
}

// --- tool implementations --------------------------------------------------

async function toolHealth(): Promise<Record<string, unknown>> {
  const up = await webUp()
  const web = await serviceSnapshot(LABELS.web)
  const tunnel = await serviceSnapshot(LABELS.tunnel)
  const token = await tokenInfo()
  const report = await collectStatus()
  const verdict = up ? "origin serving" : "origin down"
  const service = "loaded" in web && !web.loaded ? "SERVICE UNLOADED — the 2026-08-27 outage mode" : "service loaded"
  return {
    checkedAt: new Date().toISOString(),
    webUrl: "http://127.0.0.1:3080/",
    publicUrl: HARNESS_PUBLIC_ORIGIN,
    origin: { up, verdict },
    webService: { ...web, note: service },
    tunnelService: tunnel,
    browserToken: token,
    // `healthy` stays serving-scoped (origin + launchd). `verdict` is the whole
    // `ops status` judgement, so upstream drift shows here without pretending the
    // deployment is down.
    healthy: up && "loaded" in web && web.loaded === true,
    verdict: report.verdict,
    status: report,
  }
}

function toolRestart(args: { target?: string }): Record<string, unknown> {
  const target: Target = args.target === "tunnel" ? "tunnel" : "web"
  const label = LABELS[target]
  const wasLoaded = serviceLoaded(label)
  const result = restartService(label)
  return {
    target,
    label,
    wasLoaded,
    action: result.action,
    note: result.action === "failed"
      ? "launchctl command failed; see stderr"
      : "launchd KeepAlive will bring the process back; give it ~10s, then re-check dsh_health",
  }
}

async function toolWatchNow(): Promise<Record<string, unknown>> {
  const { runWatch, formatWatchLine } = await import("../watch.ts")
  const result = await runWatch()
  return {
    line: formatWatchLine(result.snapshot, result.previous, result.keys),
    changedKeys: result.keys,
    wouldDeliver: result.keys.length > 0 && !result.keys.includes("initial"),
    snapshot: result.snapshot,
  }
}

async function toolToken(): Promise<Record<string, unknown>> {
  return tokenInfo()
}

// --- MCP protocol ----------------------------------------------------------

const SERVER_INFO = { name: "dsh-ops", version: "0.1.0" }
const KNOWN_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"]
const FALLBACK_PROTOCOL_VERSION = "2025-06-18"

const TOOLS = [
  {
    name: "dsh_health",
    description:
      "Read-only health check of the local DeepSeek Harness deployment: origin probe on 127.0.0.1:3080, launchd state of the dsh-web service and cloudflared tunnel. Detects the unloaded-service failure mode that caused the 2026-08-27 502.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false } as const,
  },
  {
    name: "dsh_restart",
    description:
      "Restart a piece of the dsh deployment through launchd. target=web (default) kickstarts com.nolarose.dsh-web (or bootstraps its plist if the service was unloaded); target=tunnel does the same for the cloudflared tunnel. Read dsh_health afterwards to confirm recovery.",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", enum: ["web", "tunnel"], default: "web" },
      },
      additionalProperties: false,
    } as const,
  },
  {
    name: "dsh_watch_now",
    description:
      "Run one official-watch check immediately: official deepseek-ai master vs the brendadeeznuts1111 fork vs the npm @deepseek-ai/dsh package. Returns the watch line and whether a change report would be queued. Delivery to the official-watch session only happens on real changes.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false } as const,
  },
  {
    name: "dsh_token",
    description:
      `Return the current dsh web browser-auth launch token with ready-to-open redemption URLs (local and ${HARNESS_PUBLIC_ORIGIN}). The cookie is signed for whichever authority redeems it, so the public site always needs its own redemption. Use after a dsh-web restart, when the UI shows 'authentication required'.`,
    inputSchema: { type: "object", properties: {}, additionalProperties: false } as const,
  },
] as const

type RpcRequest = {
  jsonrpc?: "2.0"
  id?: string | number | null
  method?: string
  params?: { name?: string; arguments?: Record<string, unknown> }
}

function reply(id: RpcRequest["id"], result: unknown): string {
  return JSON.stringify({ jsonrpc: "2.0", id, result }) + "\n"
}

function replyError(id: RpcRequest["id"], code: number, message: string): string {
  return JSON.stringify({ jsonrpc: "2.0", id, error: { code, message } }) + "\n"
}

async function callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
  switch (name) {
    case "dsh_health":
      return toolHealth()
    case "dsh_restart":
      return toolRestart(args as { target?: string })
    case "dsh_watch_now":
      return toolWatchNow()
    case "dsh_token":
      return toolToken()
    default:
      throw new Error(`unknown tool: ${name}`)
  }
}

/** Handle one newline-delimited message; returns the response wire string or null (notification). */
export async function handleMessage(line: string): Promise<string | null> {
  let msg: RpcRequest
  try {
    msg = JSON.parse(line) as RpcRequest
  } catch {
    return line.length === 0 ? null : replyError(null, -32700, "parse error")
  }
  if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string") {
    return replyError(msg.id ?? null, -32600, "invalid request")
  }

  // Notifications get no response (initialized, cancelled, …).
  if (msg.id === undefined || msg.id === null) {
    if (msg.method === "tools/call" || msg.method === "sampling/createMessage") {
      return null // not offered, but stay silent for notifications
    }
    return null
  }

  switch (msg.method) {
    case "initialize":
      return reply(msg.id, {
        protocolVersion: KNOWN_PROTOCOL_VERSIONS.includes(String(msg.params?.protocolVersion))
          ? msg.params!.protocolVersion
          : FALLBACK_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      })
    case "ping":
      return reply(msg.id, {})
    case "tools/list":
      return reply(msg.id, { tools: TOOLS })
    case "tools/call": {
      const name = String(msg.params?.name ?? "")
      try {
        const result = await callTool(name, msg.params?.arguments ?? {})
        return reply(msg.id, {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          structuredContent: result,
        })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        // Tool errors are results with isError, not protocol errors.
        return reply(msg.id, {
          content: [{ type: "text", text: `error: ${message}` }],
          isError: true,
        })
      }
    }
    default:
      return replyError(msg.id, -32601, `method not found: ${msg.method}`)
  }
}

// --- stdio loop ------------------------------------------------------------

/** Serve the MCP stdio transport (long-lived; reads stdin until EOF). */
export async function serve(): Promise<void> {
  const decoder = new TextDecoder()
  let buffer = ""
  for await (const chunk of Bun.stdin.stream()) {
    buffer += decoder.decode(chunk, { stream: true })
    let newline: number
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (line.length === 0) continue
      const response = await handleMessage(line)
      if (response !== null) await Bun.write(Bun.stdout, response)
    }
  }
}

if (import.meta.main) await serve()
