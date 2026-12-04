/**
 * Cloudflare-facing checks for the public dsh deployment.
 *
 *   bun run cf status                 origin + edge + tunnel + Access + drift, one table
 *   bun run cf status --json          the same as structured data
 *   bun run cf verify                 exit-code gate for cron/CI (fails on drift only with --strict)
 *   bun run cf drift                  local rendered ingress vs the tunnel's remote ingress
 *   bun run cf sync-config --apply    push the local ingress to the account
 *
 * The service token in `~/.cloudflared/dsh-access-token.env` is what makes the
 * edge probe meaningful: a 401 from the harness fence proves Access → tunnel →
 * origin delivered, without a browser cookie. Without it, `verify` fails rather
 * than reporting a pass it cannot substantiate.
 */

import { styleText } from "node:util"
import { absurd, describeError, errorMessage } from "./errors.ts"
import { lastLoggedToken } from "./token.ts"
import {
  DSH_ACCESS_APP_ID,
  DSH_DNS_NAME,
  DSH_TUNNEL_ID,
  LOCAL_ORIGIN,
  LOCAL_TUNNEL_CONFIG,
  accessSummary,
  apiCredentials,
  accessApps,
  accessGaps,
  accessOrganization,
  checkTunnelRecord,
  customRuleCount,
  diffIngress,
  dormantTokens,
  gapSeverity,
  listTokens,
  listTunnels,
  dnsCredentials,
  dnsRecords,
  probeAnonymousUpgrade,
  probeApiFence,
  probeEdge,
  probeUpgrade,
  putRemoteIngress,
  readLocalIngress,
  serviceToken,
  tunnelRemoteIngress,
  tunnelSummary,
  type AccessAppSummary,
  type ApiCredentials,
  type EdgeProbe,
  type IngressDifference,
  type FenceProbe,
  type IngressRule,
  type ServiceToken,
  type UpgradeProbe,
  type TunnelSummary,
} from "./cloudflare.ts"

type Check = {
  component: string
  ok: boolean
  /** A warning explains a real difference without degrading the deployment. */
  warn?: boolean
  status: string
  detail: string
  data?: Record<string, unknown>
}

const USAGE = `usage: bun run cf <status|verify|audit|drift|dns|sync-config> [--json] [--strict] [--apply]`

const COMMANDS = ["status", "verify", "audit", "drift", "dns", "sync-config"] as const
type Command = (typeof COMMANDS)[number]

function isCommand(value: string): value is Command {
  return COMMANDS.some((command) => command === value)
}

type Options = { command: Command; json: boolean; strict: boolean; apply: boolean }

export function parseArgs(argv: string[]): { ok: true; options: Options } | { ok: false; message: string } {
  let command: Command = "status"
  let json = false
  let strict = false
  let apply = false
  for (const arg of argv) {
    if (arg === "--json") json = true
    else if (arg === "--strict") strict = true
    else if (arg === "--apply") apply = true
    else if (arg.startsWith("--")) return { ok: false, message: `unknown flag ${JSON.stringify(arg)}` }
    else if (isCommand(arg)) command = arg
    else return { ok: false, message: `unknown command ${JSON.stringify(arg)}` }
  }
  if (apply && command !== "sync-config") return { ok: false, message: "--apply only applies to sync-config" }
  if (strict && command !== "verify") return { ok: false, message: "--strict only applies to verify" }
  return { ok: true, options: { command, json, strict, apply } }
}

function pad(cell: string, width: number): string {
  return cell + " ".repeat(Math.max(0, width - Bun.stringWidth(cell)))
}

function renderTable(rows: Check[]): string {
  const w = { component: 0, status: 0, detail: 0 }
  for (const row of rows) {
    w.component = Math.max(w.component, Bun.stringWidth(row.component))
    w.status = Math.max(w.status, Bun.stringWidth(row.status))
    w.detail = Math.max(w.detail, Bun.stringWidth(row.detail))
  }
  const header = [
    styleText("bold", pad("COMPONENT", w.component)),
    styleText("bold", pad("STATUS", w.status)),
    styleText("bold", "DETAIL"),
  ].join("  ")
  const body = rows
    .map((row) =>
      [
        pad(row.component, w.component),
        pad(styleText(row.ok ? "green" : row.warn === true ? "yellow" : "red", row.status), w.status),
        row.detail,
      ].join("  "),
    )
    .join("\n")
  return `${header}\n${body}`
}

/** Local origin liveness: any HTTP status means the listener is bound. */
async function originCheck(): Promise<Check> {
  const started = performance.now()
  try {
    const response = await fetch(LOCAL_ORIGIN, {
      redirect: "manual",
      signal: AbortSignal.timeout(3_000),
      proxy: false,
    })
    const latency = Math.round(performance.now() - started)
    return {
      component: "origin :3080",
      ok: true,
      status: "SERVING",
      detail: `HTTP ${response.status} in ${latency}ms (401 = auth fence, still serving)`,
      data: { status: response.status, latencyMs: latency },
    }
  } catch (error) {
    return {
      component: "origin :3080",
      ok: false,
      status: "DOWN",
      detail: `connection failed in ${Math.round(performance.now() - started)}ms — run: bun run heal`,
      data: { error: errorMessage(error) },
    }
  }
}

function edgeCheck(probe: EdgeProbe, configured: boolean): Check {
  if (!configured) {
    return {
      component: "public edge",
      ok: true,
      status: "SKIPPED",
      detail: "no service token — set CF_ACCESS_CLIENT_ID/SECRET or run: bun run cf verify (fails instead of skipping)",
      data: { configured: false },
    }
  }
  const label =
    probe.kind === "origin"
      ? "DELIVERED"
      : probe.kind === "access_login"
        ? "ACCESS BLOCKED"
        : probe.kind === "access_denied"
          ? "DENIED"
          : probe.kind === "edge_error"
            ? "EDGE ERROR"
            : "UNEXPECTED"
  return {
    component: "public edge",
    ok: probe.ok,
    status: label,
    detail:
      probe.kind === "origin"
        ? `HTTP ${probe.status} from origin in ${probe.latencyMs}ms — Access, tunnel and origin all delivered`
        : probe.kind === "access_login"
          ? `HTTP 302 to Access login — the service-token policy is missing or not matching (${probe.latencyMs}ms)`
          : probe.status === null
            ? `no response in ${probe.latencyMs}ms — edge unreachable`
            : `HTTP ${probe.status} in ${probe.latencyMs}ms${probe.location === null ? "" : ` → ${probe.location}`}`,
    data: { kind: probe.kind, status: probe.status, latencyMs: probe.latencyMs },
  }
}

async function dnsCheck(): Promise<Check> {
  const credentials = dnsCredentials()
  if (credentials === null) {
    return {
      component: "dns record",
      ok: true,
      status: "SKIPPED",
      detail: `no CLOUDFLARE_DNS_TOKEN — cannot prove ${DSH_DNS_NAME} points at this tunnel`,
      data: { configured: false },
    }
  }
  try {
    const records = await dnsRecords(credentials)
    const check = checkTunnelRecord(records, DSH_DNS_NAME, DSH_TUNNEL_ID)
    return {
      component: "dns record",
      ok: check.ok,
      status: check.ok ? "CNAME OK" : "MISMATCH",
      detail: check.ok
        ? `${DSH_DNS_NAME} → ${check.expected} (proxied) · ${records.length} record(s) in the zone`
        : `${DSH_DNS_NAME}: ${check.reason} — expected CNAME ${check.expected}, found ${check.actual === null ? "nothing" : `${check.actual.type} ${check.actual.content}`}`,
      data: { expected: check.expected, actual: check.actual, records: records.length },
    }
  } catch (error) {
    return {
      component: "dns record",
      ok: false,
      status: "UNKNOWN",
      detail: `DNS read failed: ${errorMessage(error)}`,
      data: { error: errorMessage(error) },
    }
  }
}

function fenceCheck(launchToken: string | undefined, probe: FenceProbe | null): Check {
  if (launchToken === undefined || probe === null) {
    return {
      component: "api fence",
      ok: true,
      status: "SKIPPED",
      detail: "no launch token in ~/Library/Logs/dsh-web.out.log — cannot prove the /api grant",
      data: { configured: false },
    }
  }
  return {
    component: "api fence",
    ok: probe.ok,
    status: probe.kind.toUpperCase(),
    detail:
      probe.kind === "admitted"
        ? `HTTP 404 on /api in ${probe.latencyMs}ms — fence admitted the public authority (no plain-HTTP route by design)`
        : probe.kind === "denied"
          ? `HTTP 403 on /api — trustedHosts is missing from the profile's connection row; the UI loads but every RPC is refused`
          : probe.status === null
            ? `no response in ${probe.latencyMs}ms`
            : `HTTP ${probe.status} in ${probe.latencyMs}ms`,
    data: { kind: probe.kind, status: probe.status, latencyMs: probe.latencyMs },
  }
}

function upgradeCheck(launchToken: string | undefined, probe: UpgradeProbe | null): Check {
  if (launchToken === undefined || probe === null) {
    return {
      component: "ws upgrade",
      ok: true,
      status: "SKIPPED",
      detail: "no launch token — cannot prove the WebSocket mux",
      data: { configured: false },
    }
  }
  return {
    component: "ws upgrade",
    ok: probe.ok,
    status: probe.kind.toUpperCase(),
    detail:
      probe.kind === "upgraded"
        ? "101 Switching Protocols on /api/remote.mux — the browser transport works end to end"
        : probe.status === null
          ? `handshake failed (${probe.kind})`
          : `HTTP ${probe.status} on the mux (${probe.kind})`,
    data: { kind: probe.kind, status: probe.status },
  }
}

function tunnelCheck(tunnel: TunnelSummary | null, error: string | null): Check {
  if (error !== null) {
    return {
      component: "tunnel (account)",
      ok: false,
      status: "UNKNOWN",
      detail: `account API unavailable: ${error}`,
      data: { error },
    }
  }
  if (tunnel === null) {
    return { component: "tunnel (account)", ok: false, status: "MISSING", detail: "tunnel not found in the account", data: {} }
  }
  const healthy = tunnel.status === "healthy" && tunnel.connections > 0
  return {
    component: "tunnel (account)",
    ok: healthy,
    status: `${tunnel.status.toUpperCase()} ${tunnel.connections}`,
    detail: `${tunnel.name} · ${tunnel.connections} connector(s) · the account's own view, not launchd's`,
    data: { id: tunnel.id, status: tunnel.status, connections: tunnel.connections },
  }
}

function accessCheck(app: AccessAppSummary | null, error: string | null): Check {
  if (error !== null) {
    return {
      component: "access app",
      ok: false,
      status: "UNKNOWN",
      detail: `account API unavailable: ${error}`,
      data: { error },
    }
  }
  if (app === null) {
    return { component: "access app", ok: false, status: "MISSING", detail: `app ${DSH_ACCESS_APP_ID} not found`, data: {} }
  }
  const allow = app.policies.filter((policy) => policy.decision === "allow")
  const service = app.policies.filter((policy) => policy.decision === "non_identity")
  const emails = allow.flatMap((policy) => policy.emails)
  const ok = allow.length > 0
  return {
    component: "access app",
    ok,
    status: allow.length === 0 ? "NO POLICY" : `${allow.length} ALLOW`,
    detail: `${app.name} · ${app.domain} · ${emails.length} email(s) · ${service.length} service-auth · session ${app.sessionDuration ?? "—"}`,
    data: { id: app.id, policies: app.policies.map((policy) => ({ decision: policy.decision, name: policy.name })) },
  }
}

function driftCheck(differences: IngressDifference[], error: string | null): Check {
  if (error !== null) {
    return {
      component: "ingress drift",
      ok: false,
      status: "UNKNOWN",
      detail: `account API unavailable: ${error}`,
      data: { error },
    }
  }
  return {
    component: "ingress drift",
    ok: differences.length === 0,
    // Remote drift is benign while cloudflared runs with --config; --strict
    // turns it into a failure for callers that want the two sides identical.
    ...differences.length === 0 ? {} : { warn: true },
    status: differences.length === 0 ? "IN SYNC" : `${differences.length} DIFF`,
    detail:
      differences.length === 0
        ? "local rendered config matches the tunnel's remote configuration"
        : "remote differs from the rendered local file — run: bun run cf drift (local file wins while --config is passed)",
    data: { differences },
  }
}

/** Read both sides of the tunnel config, reporting API failure instead of throwing. */
async function readIngress(
  credentials: ApiCredentials | null,
): Promise<{ local: IngressRule[]; remote: IngressRule[]; differences: IngressDifference[]; error: string | null }> {
  let local: IngressRule[] = []
  try {
    local = readLocalIngress(await Bun.file(LOCAL_TUNNEL_CONFIG).text()).ingress
  } catch (error) {
    return { local: [], remote: [], differences: [], error: `local config: ${describeError(error)}` }
  }
  if (credentials === null) return { local, remote: [], differences: [], error: "no CLOUDFLARE_API_TOKEN" }
  try {
    const remote = (await tunnelRemoteIngress(credentials)).ingress
    return { local, remote, differences: diffIngress(local, remote), error: null }
  } catch (error) {
    return { local, remote: [], differences: [], error: describeError(error) }
  }
}

async function gather(): Promise<Check[]> {
  const credentials = apiCredentials()
  const token = serviceToken()
  const checks: Check[] = [await originCheck()]

  checks.push(edgeCheck(await probeEdge({ token }), token !== null))

  // The edge can deliver while the API fence still refuses the authority: that
  // is the 2026-12-03 failure (page loads, every RPC 403s). Prove both the HTTP
  // grant and the real WebSocket handshake the browser needs.
  const launchToken = await lastLoggedToken()
  const fence = launchToken === undefined ? null : await probeApiFence({ token, launchToken })
  checks.push(fenceCheck(launchToken, fence))
  const upgrade = launchToken === undefined ? null : await probeUpgrade({ token, launchToken })
  checks.push(upgradeCheck(launchToken, upgrade))

  let tunnel: TunnelSummary | null = null
  let tunnelError: string | null = null
  if (credentials === null) tunnelError = "no CLOUDFLARE_API_TOKEN"
  else {
    try {
      tunnel = await tunnelSummary(credentials)
    } catch (error) {
      tunnelError = errorMessage(error)
    }
  }
  checks.push(tunnelCheck(tunnel, tunnelError))

  let app: AccessAppSummary | null = null
  let appError: string | null = null
  if (credentials === null) appError = "no CLOUDFLARE_API_TOKEN"
  else {
    try {
      app = await accessSummary(credentials)
    } catch (error) {
      appError = errorMessage(error)
    }
  }
  checks.push(accessCheck(app, appError))

  checks.push(await dnsCheck())

  const ingress = await readIngress(credentials)
  checks.push(driftCheck(ingress.differences, ingress.error))
  return checks
}

async function runVerify(checks: Check[], strict: boolean): Promise<number> {
  const token = serviceToken()
  const failures = checks.filter((check) => !check.ok && check.warn !== true)
  if (dnsCredentials() === null) {
    failures.unshift({
      component: "dns token",
      ok: false,
      status: "MISSING",
      detail: "no CLOUDFLARE_DNS_TOKEN — cannot prove the hostname points at this tunnel",
    })
  }
  if ((await lastLoggedToken()) === undefined) {
    failures.unshift({
      component: "launch token",
      ok: false,
      status: "MISSING",
      detail: "no token in ~/Library/Logs/dsh-web.out.log — restart dsh-web or run: bun run token --renew",
    })
  }
  if (token === null) {
    failures.unshift({
      component: "service token",
      ok: false,
      status: "MISSING",
      detail: "no CF_ACCESS_CLIENT_ID/CF_ACCESS_CLIENT_SECRET — cannot prove the public path",
    })
  }
  const warnings = checks.filter((check) => check.warn === true)
  if (strict) failures.push(...warnings)
  return failures.length === 0 ? 0 : 1
}

async function runDrift(credentials: ApiCredentials | null): Promise<number> {
  const { differences, error } = await readIngress(credentials)
  if (error !== null) {
    console.error(`drift: ${error}`)
    return 2
  }
  if (differences.length === 0) {
    console.log("ingress drift: local rendered config matches the remote configuration")
    return 0
  }
  console.log(`${differences.length} difference(s) between local and remote ingress:\n`)
  for (const difference of differences) {
    console.log(`  ${difference.rule}  ${difference.field}: local=${JSON.stringify(difference.local)} remote=${JSON.stringify(difference.remote)}`)
  }
  console.log("\nlocal wins while cloudflared runs with --config; sync with: bun run cf sync-config --apply")
  return 1
}

async function runSync(credentials: ApiCredentials | null, apply: boolean): Promise<number> {
  if (credentials === null) {
    console.error("sync-config: no CLOUDFLARE_API_TOKEN")
    return 2
  }
  let local: IngressRule[]
  try {
    local = readLocalIngress(await Bun.file(LOCAL_TUNNEL_CONFIG).text()).ingress
  } catch (error) {
    console.error(`sync-config: ${describeError(error)}`)
    return 2
  }
  const remote = await tunnelRemoteIngress(credentials).catch(() => null)
  const differences = remote === null ? [] : diffIngress(local, remote.ingress)
  if (differences.length === 0) {
    console.log("sync-config: already in sync, nothing to push")
    return 0
  }
  if (!apply) {
    console.log(`sync-config: would push ${local.length} ingress rule(s), replacing ${differences.length} difference(s):`)
    for (const difference of differences) {
      console.log(`  ${difference.rule}  ${difference.field}: local=${JSON.stringify(difference.local)} remote=${JSON.stringify(difference.remote)}`)
    }
    console.log("\nre-run with --apply to write the account configuration")
    return 0
  }
  await putRemoteIngress(credentials, local)
  console.log(`sync-config: pushed ${local.length} ingress rule(s) to the account`)
  return 0
}

async function runDns(): Promise<number> {
  const credentials = dnsCredentials()
  if (credentials === null) {
    console.error("dns: no CLOUDFLARE_DNS_TOKEN (zone-scoped, DNS:Read)\n  hint: add CLOUDFLARE_DNS_TOKEN to ~/.cloudflared/dsh-deploy.env")
    return 2
  }
  try {
    const records = await dnsRecords(credentials)
    for (const record of records) {
      console.log(`${record.type.padEnd(6)} ${record.name.padEnd(40)} ${record.content.padEnd(56)} proxied=${String(record.proxied)}`)
    }
    const check = checkTunnelRecord(records, DSH_DNS_NAME, DSH_TUNNEL_ID)
    console.log(check.ok ? `\n${DSH_DNS_NAME}: ${check.reason}` : `\n${DSH_DNS_NAME}: ${check.reason}`)
    return check.ok ? 0 : 1
  } catch (error) {
    console.error(`dns: ${describeError(error)}`)
    return 2
  }
}

type Severity = "high" | "medium" | "low" | "info"

/**
 * Hostnames that are public on purpose. Kept explicit so an Access gap that
 * matters is never buried under the marketing site and `www` redirect.
 */
const PUBLIC_HOSTS = new Set(
  (process.env.DSH_PUBLIC_HOSTS ?? "bookdeskops.com,www.bookdeskops.com")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter((host) => host !== ""),
)
type Finding = { id: string; severity: Severity; summary: string; detail: string; fix: string }

/** A plain GET, no credentials: what an anonymous visitor sees. */
async function probeHost(host: string, timeoutMs = 5_000): Promise<number | null> {
  try {
    const response = await fetch(`https://${host}/`, {
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      proxy: false,
    })
    return response.status
  } catch {
    return null
  }
}

/**
 * Posture audit across the surfaces the credentials can see.
 *
 * Severity is assigned from observed reachability, not names: a hostname with
 * no Access app that answers 200 to an anonymous request is the high-severity
 * case, while a 401/403 gate or a 404 drops it. Checks that need permissions
 * this token does not hold are reported as unverifiable instead of assumed.
 */
async function collectAudit(): Promise<Finding[]> {
  const credentials = apiCredentials()
  if (credentials === null) throw new Error("no CLOUDFLARE_API_TOKEN")
  const dns = dnsCredentials()
  const findings: Finding[] = []

  if (dns !== null) {
    const records = await dnsRecords(dns)
    const apps = await accessApps(credentials)
    const gaps = accessGaps(records, apps.map((app) => app.domain))
      .filter((gap) => !PUBLIC_HOSTS.has(gap.name.toLowerCase()))
    const open: string[] = []
    const wsOpen: string[] = []
    const originBacked: string[] = []
    for (const gap of gaps) {
      const status = await probeHost(gap.name)
      const severity = gapSeverity(gap, status)
      if (severity === "high") {
        open.push(`${gap.name} (${gap.type} ${gap.content === "100::" ? "placeholder" : "origin"}, HTTP ${status})`)
      } else if (severity === "medium") {
        // A GET 404 hides an upgrade route, so ask for the WebSocket directly.
        const ws = await probeAnonymousUpgrade({ url: `https://${gap.name}/ws` })
        const probe = status === null ? "no response" : `HTTP ${status}`
        if (ws.status === 101) {
          wsOpen.push(`${gap.name} (/ws upgraded anonymously, GET ${probe})`)
        } else {
          originBacked.push(`${gap.name} (CNAME origin, GET ${probe}, /ws ${ws.status ?? "no response"})`)
        }
      }
    }
    if (open.length > 0) {
      findings.push({
        id: "access-gaps",
        severity: "high",
        summary: `${open.length} hostname(s) answer anonymously with no Access app`,
        detail: open.join("; "),
        fix: "add a self-hosted Access app per host (reuse the owner-email policy), or make the host bypass policy explicit",
      })
    } else if (wsOpen.length > 0) {
      findings.push({
        id: "access-gaps",
        severity: "high",
        summary: `${wsOpen.length} origin-backed hostname(s) accept anonymous WebSocket upgrades`,
        detail: wsOpen.join("; "),
        fix: "add an Access app or authenticate the WebSocket at the origin; a GET probe misses this surface",
      })
    } else if (originBacked.length > 0) {
      findings.push({
        id: "access-gaps",
        severity: "medium",
        summary: `${originBacked.length} origin-backed hostname(s) have no Access app`,
        detail: originBacked.join("; "),
        fix: "protect the host if it is internal; a GET probe cannot see a WebSocket-only surface",
      })
    } else if (gaps.length > 0) {
      findings.push({
        id: "access-gaps",
        severity: "low",
        summary: `${gaps.length} hostname(s) have no Access app but do not answer 2xx anonymously`,
        detail: gaps.map((gap) => `${gap.name} HTTP ${gap.type}`).join("; "),
        fix: "expected for public sites; otherwise add an Access app",
      })
    }
  } else {
    findings.push({ id: "access-gaps", severity: "info", summary: "Access coverage not evaluated", detail: "no CLOUDFLARE_DNS_TOKEN", fix: "set the zone-scoped DNS token" })
  }

  const org = await accessOrganization(credentials)
  findings.push({
    id: "deny-unmatched",
    severity: org.denyUnmatchedRequests ? "info" : "medium",
    summary: org.denyUnmatchedRequests ? "Access denies unmatched hostnames" : "Access does NOT deny unmatched hostnames",
    detail: `auth domain ${org.authDomain ?? "?"}; any DNS record without an app is reachable`,
    fix: org.denyUnmatchedRequests ? "none" : "enable Require Access protection, then exempt intentionally public zones/hosts",
  })

  const tunnels = await listTunnels(credentials)
  const stale = tunnels.filter((tunnel) => tunnel.status !== "healthy")
  if (stale.length > 0) {
    findings.push({
      id: "stale-tunnels",
      severity: "medium",
      summary: `${stale.length} of ${tunnels.length} tunnels are not healthy`,
      detail: stale.map((tunnel) => `${tunnel.name} (${tunnel.status})`).join("; "),
      fix: "delete tunnels that are no longer used and revoke their credentials",
    })
  }

  const custom = await customRuleCount(credentials)
  findings.push({
    id: "waf-custom",
    severity: custom === 0 ? "medium" : "info",
    summary: custom === 0 ? "no custom WAF rules on bookdeskops.com" : `${custom} custom WAF rule(s)`,
    detail: "managed rulesets only; rate limiting and bot settings are not readable with this token",
    fix: custom === 0 ? "add a rate-limit rule for the public origins and a managed challenge on sensitive paths" : "none",
  })

  const tokens = await listTokens(credentials)
  const dormant = dormantTokens(tokens, Date.now())
  if (dormant.length > 0) {
    findings.push({
      id: "dormant-tokens",
      severity: dormant.length > 10 ? "high" : "medium",
      summary: `${dormant.length} of ${tokens.length} active tokens never expire and are unused/dormant`,
      detail: dormant.slice(0, 8).map((token) => `${token.name} (last ${token.lastUsedOn ?? "never"})`).join("; ") + (dormant.length > 8 ? " …" : ""),
      fix: "revoke dormant tokens; give new ones an expiry and the narrowest scope",
    })
  }

  return findings
}

function renderFindings(findings: Finding[]): string {
  const color: Record<Severity, "red" | "yellow" | "cyan" | "gray"> = { high: "red", medium: "yellow", low: "cyan", info: "gray" }
  return findings
    .map((finding) => `${styleText(color[finding.severity], finding.severity.toUpperCase().padEnd(6))} ${finding.summary}\n        ${finding.detail}\n        fix: ${finding.fix}`)
    .join("\n")
}

async function runAudit(json: boolean): Promise<number> {
  let findings: Finding[]
  try {
    findings = await collectAudit()
  } catch (error) {
    console.error(`audit: ${describeError(error)}`)
    return 2
  }
  const high = findings.filter((finding) => finding.severity === "high").length
  if (json) {
    console.log(JSON.stringify({ verdict: high > 0 ? "ATTENTION" : "OK", findings }, null, 2))
  } else {
    console.log(renderFindings(findings))
    console.log("─".repeat(60))
    console.log(high > 0 ? styleText("red", `${high} high-severity finding(s)`) : styleText("green", "no high-severity findings"))
  }
  return high > 0 ? 1 : 0
}

export async function main(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv)
  if (!parsed.ok) {
    console.error(`${parsed.message}\n${USAGE}`)
    return 2
  }
  const { command, json, strict, apply } = parsed.options
  const credentials = apiCredentials()

  switch (command) {
    case "drift":
      return runDrift(credentials)
    case "dns":
      return runDns()
    case "audit":
      return runAudit(json)
    case "sync-config":
      return runSync(credentials, apply)
    case "status":
    case "verify": {
      const checks = await gather()
      const code = command === "verify" ? await runVerify(checks, strict) : checks.every((check) => check.ok || check.warn === true) ? 0 : 1
      if (json) {
        console.log(JSON.stringify({ command, verdict: code === 0 ? "HEALTHY" : "DEGRADED", checkedAt: new Date().toISOString(), checks }, null, 2))
      } else {
        console.log(renderTable(checks))
        console.log("─".repeat(60))
        console.log(`${code === 0 ? styleText("green", "HEALTHY") : styleText("red", "DEGRADED")} · ${new Date().toISOString()}`)
      }
      return code
    }
    default:
      return absurd(command)
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
