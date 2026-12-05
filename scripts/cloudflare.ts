/**
 * Cloudflare control-plane view of the public dsh deployment.
 *
 * The local watchdog (`heal.ts`) can only see `127.0.0.1:3080`; everything past
 * that — Access identity, the tunnel connector, the edge — is invisible to it.
 * That blindness is what turned a slow origin start into a 15-minute outage:
 * `webUp()` said "down" while the public path was the thing users actually hit.
 *
 * This module closes the gap with three read-mostly capabilities:
 *
 *  - `probeEdge()` makes one request through Access using a service token. A
 *    `401` from the harness auth fence is the *success* signal: it proves edge →
 *    tunnel → origin delivered, without needing a browser cookie.
 *  - `tunnelSummary()` / `accessSummary()` read the account API, so a drifted
 *    Access policy or an unconnected tunnel is visible without the dashboard.
 *  - `diffIngress()` compares the rendered local tunnel config against the
 *    tunnel's remote configuration. cloudflared uses the local file while
 *    `--config` is passed, but a remote config that disagrees is a silent
 *    takeover waiting for the day the local file goes missing.
 *
 * Node-portable on purpose (fetch + node:fs only): `heal.ts` imports this and is
 * itself imported by the MCP control plane.
 */

import { readFileSync } from "node:fs"
import { HintedError } from "./errors.ts"
import { connect as netConnect } from "node:net"
import { connect as tlsConnect } from "node:tls"

/** Tunnel and Access application this deployment owns; env overrides for forks. */
export const DSH_TUNNEL_ID = process.env.DSH_CLOUDFLARE_TUNNEL_ID ?? "3b081e1e-9bd7-4f6e-b953-084940fa0503"
export const DSH_ACCESS_APP_ID = process.env.DSH_CLOUDFLARE_ACCESS_APP_ID ?? "d3c088b6-2c8d-4333-9ba5-ba91f79dd53c"
export const DSH_ZONE_ID = process.env.DSH_CLOUDFLARE_ZONE_ID ?? "f334ed6540f79a026a27f15850094e84"
export const DSH_DNS_NAME = "dsh.bookdeskops.com"

/** Where the wallet credentials live; both files are rendered 0600. */
export const TOKEN_ENV = `${process.env.HOME}/.cloudflared/dsh-deploy.env`
export const ACCESS_ENV = `${process.env.HOME}/.cloudflared/dsh-access-token.env`
export const LOCAL_TUNNEL_CONFIG = `${process.env.HOME}/.cloudflared/config-dsh.yml`
export const PUBLIC_ORIGIN = "https://dsh.bookdeskops.com/"
export const LOCAL_ORIGIN = "http://127.0.0.1:3080/"

const API = "https://api.cloudflare.com/client/v4"

/** Parse a flat `KEY=value` env file. Comments, blanks and `export ` survive. */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line === "" || line.startsWith("#")) continue
    const body = line.startsWith("export ") ? line.slice(7).trim() : line
    const eq = body.indexOf("=")
    if (eq <= 0) continue
    const key = body.slice(0, eq).trim()
    let value = body.slice(eq + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"') && value.length >= 2) || (value.startsWith("'") && value.endsWith("'") && value.length >= 2)) {
      value = value.slice(1, -1)
    }
    out[key] = value
  }
  return out
}

/** Read one env file, returning {} when it is absent (a missing file is a measured state). */
export function readEnvFile(path: string): Record<string, string> {
  try {
    return parseEnvFile(readFileSync(path, "utf8"))
  } catch {
    return {}
  }
}

export type ApiCredentials = { accountId: string; apiToken: string }
export type ServiceToken = { clientId: string; clientSecret: string }

/**
 * Zone-scoped DNS credentials, separate from the account token.
 *
 * The account token that drives tunnels and Access has no DNS permission on
 * purpose; a dedicated `CLOUDFLARE_DNS_TOKEN` (DNS:Read on one zone) is what
 * lets the tooling prove the hostname still points at this tunnel. Absent is a
 * measured state, not an error: the DNS row reports SKIPPED.
 */
export function dnsCredentials(env: NodeJS.ProcessEnv = process.env): { token: string } | null {
  const token = env.CLOUDFLARE_DNS_TOKEN ?? readEnvFile(TOKEN_ENV).CLOUDFLARE_DNS_TOKEN
  return token === undefined || token === "" ? null : { token }
}

/** Account API credentials: process env wins, then the deploy env file. */
export function apiCredentials(env: NodeJS.ProcessEnv = process.env): ApiCredentials | null {
  if (env.CLOUDFLARE_ACCOUNT_ID !== undefined && env.CLOUDFLARE_API_TOKEN !== undefined) {
    return { accountId: env.CLOUDFLARE_ACCOUNT_ID, apiToken: env.CLOUDFLARE_API_TOKEN }
  }
  const file = readEnvFile(TOKEN_ENV)
  const accountId = env.CLOUDFLARE_ACCOUNT_ID ?? file.CLOUDFLARE_ACCOUNT_ID
  const apiToken = env.CLOUDFLARE_API_TOKEN ?? file.CLOUDFLARE_API_TOKEN
  return accountId === undefined || apiToken === undefined ? null : { accountId, apiToken }
}

/** Access service token for machine probes; optional, and never required for local checks. */
export function serviceToken(env: NodeJS.ProcessEnv = process.env): ServiceToken | null {
  if (env.CF_ACCESS_CLIENT_ID !== undefined && env.CF_ACCESS_CLIENT_SECRET !== undefined) {
    return { clientId: env.CF_ACCESS_CLIENT_ID, clientSecret: env.CF_ACCESS_CLIENT_SECRET }
  }
  const file = readEnvFile(ACCESS_ENV)
  const clientId = env.CF_ACCESS_CLIENT_ID ?? file.CF_ACCESS_CLIENT_ID
  const clientSecret = env.CF_ACCESS_CLIENT_SECRET ?? file.CF_ACCESS_CLIENT_SECRET
  return clientId === undefined || clientSecret === undefined ? null : { clientId, clientSecret }
}

/** One parsed ingress rule, with origin options normalized to plain JSON values. */
export type IngressRule = {
  hostname?: string
  service: string
  origin: Record<string, string | number | boolean>
}

/**
 * Coerce a cloudflared duration ("10s", "1m30s") or bare number into seconds.
 * The API returns `connectTimeout: 10` while the file says `10s`; comparing the
 * raw spellings would report drift on every healthy deployment.
 */
export function durationSeconds(value: string | number | boolean): string | number | boolean {
  if (typeof value !== "string") return value
  const trimmed = value.trim()
  if (trimmed === "true" || trimmed === "false") return trimmed === "true"
  const match = /^(?:(\d+)m)?(?:(\d+)s)?$/.exec(trimmed)
  if (match !== null && (match[1] !== undefined || match[2] !== undefined)) {
    return Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0)
  }
  if (/^\d+$/.test(trimmed)) return Number(trimmed)
  return trimmed
}

/** Narrow an unknown JSON value to a plain object without asserting. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function normalizeOrigin(origin: Record<string, unknown> | undefined): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {}
  for (const [key, value] of Object.entries(origin ?? {})) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      out[key] = durationSeconds(value)
    }
  }
  return out
}

/**
 * Read the rendered local tunnel YAML.
 *
 * Deliberately a strict subset parser: the file is generated by
 * `scripts/render-deploy.ts` from `deploy/cloudflared/dsh-web.yml.template`, so
 * anything unexpected means the template changed and this comparison is no
 * longer trustworthy. Failing with a line number beats silently misreading and
 * reporting false drift.
 */
export function readLocalIngress(text: string): { tunnel?: string; ingress: IngressRule[] } {
  const lines = text.split(/\r?\n/)
  const top: Record<string, string> = {}
  const ingress: IngressRule[] = []
  let current: IngressRule | null = null
  let inOrigin = false

  for (const [index, raw] of lines.entries()) {
    const where = `line ${index + 1}`
    if (raw.trim() === "" || raw.trimStart().startsWith("#")) continue
    const indent = raw.length - raw.trimStart().length
    const line = raw.trim()

    if (indent === 0) {
      inOrigin = false
      current = null
      const match = /^([\w-]+):\s*(.*)$/.exec(line)
      if (match === null) throw new Error(`readLocalIngress: unexpected top-level syntax at ${where}: ${JSON.stringify(line)}`)
      if (match[1] === "ingress") {
        if (match[2] !== "") throw new Error(`readLocalIngress: inline ingress lists are unsupported (${where})`)
        continue
      }
      top[match[1]] = match[2]
      continue
    }

    if (line.startsWith("- ")) {
      inOrigin = false
      current = { service: "", origin: {} }
      ingress.push(current)
      const match = /^- ([\w-]+):\s*(.*)$/.exec(line)
      if (match === null) throw new Error(`readLocalIngress: unexpected list item at ${where}: ${JSON.stringify(line)}`)
      if (match[1] === "service") current.service = match[2]
      else if (match[1] === "hostname") current.hostname = match[2]
      else throw new Error(`readLocalIngress: unknown rule key ${match[1]!} at ${where}`)
      continue
    }

    if (current === null) throw new Error(`readLocalIngress: indented line outside a rule at ${where}`)
    const match = /^([\w-]+):\s*(.*)$/.exec(line)
    if (match === null) throw new Error(`readLocalIngress: unexpected syntax at ${where}: ${JSON.stringify(line)}`)

    if (match[1] === "originRequest") {
      if (match[2] !== "") throw new Error(`readLocalIngress: inline originRequest unsupported at ${where}`)
      inOrigin = true
      continue
    }
    if (match[1] === "service" && !inOrigin) {
      current.service = match[2]
      continue
    }
    if (match[1] === "hostname" && !inOrigin) {
      current.hostname = match[2]
      continue
    }
    if (inOrigin) {
      current.origin[match[1]] = durationSeconds(match[2])
      continue
    }
    throw new Error(`readLocalIngress: unknown key ${match[1]!} at ${where}`)
  }

  for (const rule of ingress) {
    if (rule.service === "") throw new Error("readLocalIngress: ingress rule without a service")
  }
  const tunnel = top.tunnel
  return { ...(tunnel === undefined ? {} : { tunnel }), ingress }
}

/** Normalize the account API's tunnel configuration into the same shape. */
export function remoteIngress(config: unknown): IngressRule[] {
  if (!isRecord(config) || !Array.isArray(config.ingress)) return []
  return config.ingress.flatMap((entry) => {
    if (!isRecord(entry)) return []
    return [
      {
        ...(typeof entry.hostname === "string" ? { hostname: entry.hostname } : {}),
        service: typeof entry.service === "string" ? entry.service : "",
        origin: isRecord(entry.originRequest) ? normalizeOrigin(entry.originRequest) : {},
      },
    ]
  })
}

export type IngressDifference = {
  rule: string
  field: string
  local: string | number | boolean | null
  remote: string | number | boolean | null
}

/** Field-level differences between the rendered local config and the remote one. */
export function diffIngress(local: IngressRule[], remote: IngressRule[]): IngressDifference[] {
  const differences: IngressDifference[] = []
  const keyOf = (rule: IngressRule) => rule.hostname ?? rule.service
  const remoteByKey = new Map(remote.map((rule) => [keyOf(rule), rule]))

  for (const rule of local) {
    const key = keyOf(rule)
    const other = remoteByKey.get(key)
    if (other === undefined) {
      differences.push({ rule: key, field: "(rule)", local: "present", remote: null })
      continue
    }
    remoteByKey.delete(key)
    if (rule.service !== other.service) {
      differences.push({ rule: key, field: "service", local: rule.service, remote: other.service })
    }
    for (const field of new Set([...Object.keys(rule.origin), ...Object.keys(other.origin)])) {
      const left = rule.origin[field] ?? null
      const right = other.origin[field] ?? null
      if (left !== right) differences.push({ rule: key, field: `originRequest.${field}`, local: left, remote: right })
    }
  }
  for (const rule of remoteByKey.values()) {
    differences.push({ rule: keyOf(rule), field: "(rule)", local: null, remote: "present" })
  }
  return differences
}

export type EdgeKind = "origin" | "access_login" | "access_denied" | "edge_error" | "unexpected"

/** What an edge response means for the deployment. `origin` is the only healthy kind. */
export function classifyEdgeResponse(status: number, location: string | null): EdgeKind {
  if (status === 401 || status === 200 || status === 303) return "origin"
  if (status === 302 && location !== null && /cloudflareaccess\.com/.test(location)) return "access_login"
  if (status === 403) return "access_denied"
  if (status === 502 || status === 503 || status === 504 || status === 520 || status === 521 || status === 522 || status === 523 || status === 530) {
    return "edge_error"
  }
  return "unexpected"
}

export type EdgeProbe = {
  ok: boolean
  kind: EdgeKind
  status: number | null
  location: string | null
  latencyMs: number
}

/**
 * One request through Cloudflare Access using a service token.
 *
 * `redirect: "manual"` keeps the Access redirect visible instead of following it
 * to a login page, and `proxy: false` keeps a model-egress proxy out of a check
 * that is supposed to prove the public path (same rationale as `loopback.ts`).
 */
export async function probeEdge(options: { origin?: string; token?: ServiceToken | null; timeoutMs?: number }): Promise<EdgeProbe> {
  const origin = options.origin ?? PUBLIC_ORIGIN
  const timeoutMs = options.timeoutMs ?? 4_000
  const headers: Record<string, string> = {}
  if (options.token != null) {
    headers["CF-Access-Client-Id"] = options.token.clientId
    headers["CF-Access-Client-Secret"] = options.token.clientSecret
  }
  const started = Date.now()
  try {
    const response = await fetch(origin, {
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers,
      proxy: false,
    })
    const location = response.headers.get("location")
    const kind = classifyEdgeResponse(response.status, location)
    return { ok: kind === "origin", kind, status: response.status, location, latencyMs: Date.now() - started }
  } catch {
    return { ok: false, kind: "edge_error", status: null, location: null, latencyMs: Date.now() - started }
  }
}

/**
 * Redeem a launch token through the edge and return the auth cookie pair.
 *
 * The browser-trust fence binds requests by `Host`, and a cookie minted for the
 * public authority is what a real browser presents. Every probe below needs
 * that pair, so one redemption serves both.
 */
export async function redeemLaunchToken(options: { origin?: string; token?: ServiceToken | null; launchToken: string; timeoutMs?: number }): Promise<string | null> {
  const origin = options.origin ?? PUBLIC_ORIGIN
  const headers: Record<string, string> = {}
  if (options.token != null) {
    headers["CF-Access-Client-Id"] = options.token.clientId
    headers["CF-Access-Client-Secret"] = options.token.clientSecret
  }
  try {
    const response = await fetch(`${origin}?token=${encodeURIComponent(options.launchToken)}`, {
      redirect: "manual",
      signal: AbortSignal.timeout(options.timeoutMs ?? 5_000),
      headers,
      proxy: false,
    })
    if (response.status !== 303) return null
    const setCookie = response.headers.get("set-cookie")
    if (setCookie === null) return null
    const pair = setCookie.split(";")[0]?.trim()
    return pair !== undefined && pair.startsWith("dsh-auth-") ? pair : null
  } catch {
    return null
  }
}

export type FenceKind = "admitted" | "denied" | "unauthorized" | "unreachable" | "unexpected"

export type FenceProbe = { ok: boolean; kind: FenceKind; status: number | null; latencyMs: number }

/**
 * What one `/api` status means. `404` is healthy (the fence admitted the
 * authority and no plain-HTTP route matched); `403` is the fence refusing the
 * authority, which is the failure this probe exists to catch.
 */
export function classifyFenceStatus(status: number): FenceKind {
  if (status === 404) return "admitted"
  if (status === 403) return "denied"
  if (status === 401) return "unauthorized"
  return "unexpected"
}

/**
 * Ask the origin whether it admits the public authority on `/api`.
 *
 * There is no plain-HTTP API route in this build, so `404` is the healthy
 * answer: the browser-trust fence let the request through and nothing matched.
 * `403` is the 2026-12-03 failure — the fence never learned the authority,
 * which leaves the UI loaded but every RPC refused.
 */
export async function probeApiFence(options: { origin?: string; token?: ServiceToken | null; launchToken: string; timeoutMs?: number }): Promise<FenceProbe> {
  const origin = options.origin ?? PUBLIC_ORIGIN
  const started = Date.now()
  const cookie = await redeemLaunchToken(options)
  if (cookie === null) return { ok: false, kind: "unauthorized", status: null, latencyMs: Date.now() - started }
  const headers: Record<string, string> = { Cookie: cookie }
  if (options.token != null) {
    headers["CF-Access-Client-Id"] = options.token.clientId
    headers["CF-Access-Client-Secret"] = options.token.clientSecret
  }
  try {
    const response = await fetch(`${origin}api`, {
      redirect: "manual",
      signal: AbortSignal.timeout(options.timeoutMs ?? 5_000),
      headers,
      proxy: false,
    })
    const kind = classifyFenceStatus(response.status)
    return { ok: kind === "admitted", kind, status: response.status, latencyMs: Date.now() - started }
  } catch {
    return { ok: false, kind: "unreachable", status: null, latencyMs: Date.now() - started }
  }
}

/** HTTP status from a raw response's status line, or null when it is not HTTP/1.x. */
export function parseStatusLine(line: string): number | null {
  const match = /^HTTP\/1\.[01] (\d{3})\b/.exec(line.trim())
  return match === null ? null : Number(match[1])
}

/** What a WebSocket handshake status means for the deployment. */
export function classifyUpgrade(status: number): "upgraded" | "denied" | "unauthorized" | "missing" | "unexpected" {
  if (status === 101) return "upgraded"
  if (status === 403) return "denied"
  if (status === 401) return "unauthorized"
  if (status === 404) return "missing"
  return "unexpected"
}

/**
 * Complete a real WebSocket handshake against the RPC mux.
 *
 * fetch cannot express an Upgrade, so this speaks HTTP/1.1 over a raw TLS
 * socket. It is the only check that proves the browser's actual transport:
 * the fence can admit `/api` and still refuse the upgrade, and Cloudflare's
 * HTTP/2 path does not carry an Upgrade at all (a `404` there is a probe
 * artifact, not an outage).
 */
export type UpgradeKind = ReturnType<typeof classifyUpgrade> | "timeout" | "unreachable"

export type UpgradeProbe = { ok: boolean; status: number | null; kind: UpgradeKind }

/**
 * Complete one WebSocket handshake over a raw socket and report the status.
 *
 * fetch cannot express an Upgrade, and the status line is all a probe needs:
 * 101 means the origin accepted the upgrade, anything else is the refusal.
 */
async function handshakeStatus(url: URL, headers: Record<string, string>, timeoutMs: number): Promise<UpgradeProbe> {
  const secure = url.protocol === "https:"
  const port = url.port === "" ? (secure ? 443 : 80) : Number(url.port)
  const request = [
    `GET ${url.pathname}${url.search} HTTP/1.1`,
    `Host: ${url.host}`,
    ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
    "Connection: Upgrade",
    "Upgrade: websocket",
    "Sec-WebSocket-Version: 13",
    // 16 raw bytes: the handshake rejects any other length with 400.
    "Sec-WebSocket-Key: MDEyMzQ1Njc4OWFiY2RlZg==",
    "",
    "",
  ].join("\r\n")

  return await new Promise((resolve) => {
    let settled = false
    const finish = (value: UpgradeProbe): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const socket = secure ? tlsConnect({ host: url.hostname, port, servername: url.hostname }) : netConnect({ host: url.hostname, port })
    const timer = setTimeout(() => {
      socket.destroy()
      finish({ ok: false, status: null, kind: "timeout" })
    }, timeoutMs)
    socket.on("error", () => finish({ ok: false, status: null, kind: "unreachable" }))
    socket.on(secure ? "secureConnect" : "connect", () => socket.write(request))
    let buffer = ""
    socket.on("data", (chunk) => {
      buffer += chunk.toString("latin1")
      const lineEnd = buffer.indexOf("\r\n")
      if (lineEnd === -1) return
      const status = parseStatusLine(buffer.slice(0, lineEnd))
      socket.destroy()
      finish(status === null ? { ok: false, status: null, kind: "unexpected" } : { ok: status === 101, status, kind: classifyUpgrade(status) })
    })
  })
}

export async function probeUpgrade(options: { origin?: string; token?: ServiceToken | null; launchToken: string; timeoutMs?: number }): Promise<UpgradeProbe> {
  const origin = options.origin ?? PUBLIC_ORIGIN
  const cookie = await redeemLaunchToken(options)
  if (cookie === null) return { ok: false, status: null, kind: "unauthorized" }
  const url = new URL("/api/remote.mux", origin)
  return handshakeStatus(
    url,
    {
      Origin: url.origin,
      Cookie: cookie,
      ...(options.token == null
        ? {}
        : {
            "CF-Access-Client-Id": options.token.clientId,
            "CF-Access-Client-Secret": options.token.clientSecret,
          }),
    },
    options.timeoutMs ?? 6_000,
  )
}

/**
 * Anonymous upgrade probe, for "is this origin-backed host exposed?" checks.
 *
 * Sends a browser-shaped Origin and no credentials: a 101 here proves the host
 * accepts a WebSocket from anyone, which a GET probe cannot show.
 */
export async function probeAnonymousUpgrade(options: { url: string; timeoutMs?: number }): Promise<UpgradeProbe> {
  let url: URL
  try {
    url = new URL(options.url)
  } catch {
    return { ok: false, status: null, kind: "unreachable" }
  }
  return handshakeStatus(url, { Origin: url.origin }, options.timeoutMs ?? 4_000)
}

export type DnsRecord = {
  type: string
  name: string
  content: string
  proxied: boolean
  ttl: number
}

/** One DNS record, or null when the API row does not carry the fields we act on. */
export function parseDnsRecord(value: unknown): DnsRecord | null {
  if (!isRecord(value)) return null
  if (typeof value.type !== "string" || typeof value.name !== "string" || typeof value.content !== "string") return null
  return {
    type: value.type,
    name: value.name,
    content: value.content,
    proxied: value.proxied === true,
    ttl: typeof value.ttl === "number" ? value.ttl : 0,
  }
}

/** DNS records that answer HTTP, so an Access gap on them is a reachable host. */
export function isHttpHostname(record: DnsRecord): boolean {
  return record.type === "A" || record.type === "AAAA" || record.type === "CNAME"
}

/** True when an app domain (`host` or `host/path`) covers this hostname. */
export function coveredByApp(hostname: string, appDomains: readonly string[]): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "")
  return appDomains.some((domain) => {
    const value = domain.toLowerCase()
    return value === host || value.startsWith(`${host}/`)
  })
}

/** HTTP hostnames in the zone that no Access application protects. */
export function accessGaps(records: readonly DnsRecord[], appDomains: readonly string[]): DnsRecord[] {
  const seen = new Set<string>()
  return records.filter((record) => {
    if (!isHttpHostname(record)) return false
    const key = record.name.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return !coveredByApp(record.name, appDomains)
  })
}

/**
 * Severity of one unprotected HTTP hostname, from what an anonymous request sees.
 *
 * A 2xx is proof the host is open. An origin-backed CNAME that merely 404s on
 * GET is not "safe": a WebSocket or non-GET route can still be reachable, so it
 * stays medium instead of dropping to low.
 */
export function gapSeverity(record: DnsRecord, status: number | null): "high" | "medium" | "low" {
  if (status !== null && status >= 200 && status < 300) return "high"
  if (record.type === "CNAME" && record.content.toLowerCase().endsWith(".cfargotunnel.com")) return "medium"
  return "low"
}

export type TunnelRecordCheck = {
  ok: boolean
  reason: string
  expected: string
  actual: DnsRecord | null
}

/**
 * The hostname must be a proxied CNAME to this exact tunnel.
 *
 * A healthy tunnel only says a connector is registered; if the DNS record
 * points at another tunnel (or is an A record), the edge serves somewhere else.
 */
export function checkTunnelRecord(records: readonly DnsRecord[], hostname: string, tunnelId: string): TunnelRecordCheck {
  const expected = `${tunnelId}.cfargotunnel.com`
  const matches = records.filter((record) => record.name.toLowerCase() === hostname.toLowerCase())
  const record = matches.find((candidate) => candidate.type === "CNAME") ?? matches[0] ?? null
  if (record === null) return { ok: false, reason: "no record for the hostname", expected, actual: null }
  if (record.type !== "CNAME") return { ok: false, reason: `record is ${record.type}, not CNAME`, expected, actual: record }
  if (record.content.replace(/\.$/, "").toLowerCase() !== expected) {
    return { ok: false, reason: "CNAME points at a different tunnel", expected, actual: record }
  }
  if (!record.proxied) return { ok: false, reason: "CNAME is not proxied, so the edge never sees it", expected, actual: record }
  return { ok: true, reason: "proxied CNAME to this tunnel", expected, actual: record }
}

export type ApiError = { code?: number; message?: string }

/** Validate the envelope every Cloudflare call shares, before any field is trusted. */
export function parseEnvelope(json: unknown): { success: boolean; errors: ApiError[]; result: unknown } {
  if (!isRecord(json)) throw new Error("cloudflare api: response body is not an object")
  if (typeof json.success !== "boolean" || !Array.isArray(json.errors)) {
    throw new Error("cloudflare api: response is missing the success/errors envelope")
  }
  const errors = json.errors.flatMap((entry) => {
    if (!isRecord(entry)) return []
    return [
      {
        ...(typeof entry.code === "number" ? { code: entry.code } : {}),
        ...(typeof entry.message === "string" ? { message: entry.message } : {}),
      },
    ]
  })
  return { success: json.success, errors, result: json.result }
}

/** Every record in one zone, using the zone-scoped DNS token. */
export async function dnsRecords(credentials: { token: string }, zoneId: string = DSH_ZONE_ID): Promise<DnsRecord[]> {
  const response = await fetch(`${API}/zones/${zoneId}/dns_records?per_page=100`, {
    signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${credentials.token}` },
    proxy: false,
  })
  const envelope = parseEnvelope(await response.json())
  if (!envelope.success) {
    const detail = envelope.errors.map((error) => `${error.code ?? "?"} ${error.message ?? ""}`.trim()).join("; ")
    throw new CloudflareApiError(`/zones/${zoneId}/dns_records`, response.status, detail)
  }
  if (!Array.isArray(envelope.result)) throw new Error("cloudflare dns: result is not an array")
  const parsed = envelope.result.map(parseDnsRecord)
  const records = parsed.filter((record): record is DnsRecord => record !== null)
  if (envelope.result.length > 0 && records.length === 0) {
    throw new Error("cloudflare dns: every record row was missing type/name/content")
  }
  return records
}

export type AccessAppBrief = { id: string; name: string; domain: string; policies: number }

function expectArray(result: unknown, what: string): unknown[] {
  if (!Array.isArray(result)) throw new Error(`cloudflare ${what}: result is not an array`)
  return result
}

function parseAppBriefs(result: unknown): AccessAppBrief[] {
  return expectArray(result, "access apps").flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.id !== "string") return []
    return [
      {
        id: entry.id,
        name: typeof entry.name === "string" ? entry.name : "(unnamed)",
        domain: typeof entry.domain === "string" ? entry.domain : "",
        policies: Array.isArray(entry.policies) ? entry.policies.length : 0,
      },
    ]
  })
}

/** Every Access application in the account, at the depth an audit needs. */
export async function accessApps(credentials: ApiCredentials): Promise<AccessAppBrief[]> {
  return apiParsed(credentials, `/accounts/${credentials.accountId}/access/apps?per_page=100`, parseAppBriefs)
}

export type AccessOrg = { authDomain: string | null; denyUnmatchedRequests: boolean }

function parseAccessOrg(result: unknown): AccessOrg {
  const org = isRecord(result) ? result : {}
  return {
    authDomain: typeof org.auth_domain === "string" ? org.auth_domain : null,
    denyUnmatchedRequests: org.deny_unmatched_requests === true,
  }
}

/** Organization-level switch: does a hostname without an app get blocked? */
export async function accessOrganization(credentials: ApiCredentials): Promise<AccessOrg> {
  return apiParsed(credentials, `/accounts/${credentials.accountId}/access/organizations`, parseAccessOrg)
}

export type TunnelBrief = { id: string; name: string; status: string; connections: number; createdAt: string | null }

function parseTunnelBriefs(result: unknown): TunnelBrief[] {
  return expectArray(result, "tunnels").flatMap((entry) => {
    if (!isRecord(entry)) return []
    if (typeof entry.id !== "string" || typeof entry.name !== "string" || typeof entry.status !== "string") return []
    return [
      {
        id: entry.id,
        name: entry.name,
        status: entry.status,
        connections: Array.isArray(entry.connections) ? entry.connections.length : 0,
        createdAt: typeof entry.created_at === "string" ? entry.created_at : null,
      },
    ]
  })
}

/** Every tunnel in the account, including the ones nothing connects to. */
export async function listTunnels(credentials: ApiCredentials): Promise<TunnelBrief[]> {
  return apiParsed(credentials, `/accounts/${credentials.accountId}/cfd_tunnel?is_deleted=false`, parseTunnelBriefs)
}

export type TokenBrief = { id: string; name: string; status: string; lastUsedOn: string | null; expiresOn: string | null }

function parseTokenBriefs(result: unknown): TokenBrief[] {
  return expectArray(result, "tokens").flatMap((entry) => {
    if (!isRecord(entry) || typeof entry.id !== "string") return []
    return [
      {
        id: entry.id,
        name: typeof entry.name === "string" ? entry.name : "(unnamed)",
        status: typeof entry.status === "string" ? entry.status : "unknown",
        lastUsedOn: typeof entry.last_used_on === "string" ? entry.last_used_on : null,
        expiresOn: typeof entry.expires_on === "string" ? entry.expires_on : null,
      },
    ]
  })
}

/** Account token inventory: name, status, last use, expiry. */
export async function listTokens(credentials: ApiCredentials): Promise<TokenBrief[]> {
  return apiParsed(credentials, `/accounts/${credentials.accountId}/tokens?per_page=50`, parseTokenBriefs)
}

/**
 * Active tokens with no expiry whose last use is absent or older than `days`.
 *
 * A dormant, non-expiring token is a standing credential nobody is watching.
 */
export function dormantTokens(tokens: readonly TokenBrief[], now: number, days = 90): TokenBrief[] {
  const cutoff = now - days * 86_400_000
  return tokens.filter((token) => {
    if (token.status !== "active" || token.expiresOn !== null) return false
    if (token.lastUsedOn === null) return true
    const used = Date.parse(token.lastUsedOn)
    return Number.isFinite(used) && used < cutoff
  })
}

function parseCustomRuleCount(result: unknown): number {
  return expectArray(result, "rulesets")
    .filter(isRecord)
    .filter((ruleset) => ruleset.kind !== "managed" && ruleset.phase === "http_request_firewall_custom")
    .reduce((count, ruleset) => count + (Array.isArray(ruleset.rules) ? ruleset.rules.length : 0), 0)
}

/** Custom (non-managed) firewall rules in the zone; zero means no edge policy of your own. */
export async function customRuleCount(credentials: ApiCredentials, zoneId: string = DSH_ZONE_ID): Promise<number> {
  return apiParsed(credentials, `/zones/${zoneId}/rulesets`, parseCustomRuleCount)
}

/** The hint printed under an API failure, chosen from the status and the body. */
export function apiHint(status: number, detail = ""): string {
  // Cloudflare reports a rejected token as 400 with a 9xxx code as often as it
  // reports 401/403, so the body has to inform the hint as much as the status.
  if (/authentication (failed|error)|unauthori[sz]ed|\b(9106|9109|10000)\b/i.test(detail)) {
    return "the token was rejected or lacks this scope: confirm it is valid for this account and grants the endpoint's permission, then update ~/.cloudflared/dsh-deploy.env"
  }
  if (status === 401 || status === 403) {
    return "the token lacks this scope: grant it in the Cloudflare dashboard, then update ~/.cloudflared/dsh-deploy.env"
  }
  if (status === 404) return "check the account / zone / tunnel / app id — the resource was not found for this token"
  if (status === 429) return "rate limited by Cloudflare; retry after a short wait"
  if (status >= 500) return "Cloudflare API is failing; retry, and check cloudflarestatus.com if it persists"
  return "inspect the API detail above"
}

/** A Cloudflare API rejection, carrying the status and an actionable hint. */
export class CloudflareApiError extends HintedError {
  readonly path: string
  readonly status: number
  readonly detail: string

  constructor(path: string, status: number, detail: string) {
    super(`cloudflare api ${path}: ${status} ${detail}`, apiHint(status, detail))
    this.name = "CloudflareApiError"
    this.path = path
    this.status = status
    this.detail = detail
  }
}

/** Perform one API call and return its raw `result`; callers parse it. */
async function apiResult(credentials: ApiCredentials, path: string, init: RequestInit = {}): Promise<unknown> {
  const response = await fetch(`${API}${path}`, {
    ...init,
    signal: AbortSignal.timeout(15_000),
    headers: {
      Authorization: `Bearer ${credentials.apiToken}`,
      "Content-Type": "application/json",
      ...init.headers,
    },
    proxy: false,
  })
  const envelope = parseEnvelope(await response.json())
  if (!envelope.success) {
    const detail = envelope.errors.map((error) => `${error.code ?? "?"} ${error.message ?? ""}`.trim()).join("; ")
    throw new CloudflareApiError(path, response.status, detail)
  }
  return envelope.result
}

/** Perform one API call and hand `result` to a parser that proves the shape. */
async function apiParsed<T>(credentials: ApiCredentials, path: string, parse: (result: unknown) => T, init: RequestInit = {}): Promise<T> {
  return parse(await apiResult(credentials, path, init))
}

export type TunnelSummary = {
  id: string
  name: string
  status: string
  connections: number
  createdAt: string | null
}

/** Tunnel state as the account sees it, not as launchd claims. */
export async function tunnelSummary(credentials: ApiCredentials, tunnelId: string = DSH_TUNNEL_ID): Promise<TunnelSummary | null> {
  const tunnels = await apiParsed(credentials, `/accounts/${credentials.accountId}/cfd_tunnel?is_deleted=false`, parseTunnelBriefs)
  const tunnel = tunnels.find((candidate) => candidate.id === tunnelId)
  if (tunnel === undefined) return null
  return {
    id: tunnel.id,
    name: tunnel.name,
    status: tunnel.status,
    connections: tunnel.connections,
    createdAt: tunnel.createdAt,
  }
}

export type AccessPolicySummary = {
  decision: string
  name: string
  /** Selector kinds used by the policy, e.g. email / service_token / everyone. */
  selectors: string[]
  emails: string[]
}

export type AccessAppSummary = {
  id: string
  name: string
  domain: string
  sessionDuration: string | null
  policies: AccessPolicySummary[]
}

/** Access application plus the policies that actually gate it. */
export async function accessSummary(credentials: ApiCredentials, appId: string = DSH_ACCESS_APP_ID): Promise<AccessAppSummary> {
  return apiParsed(credentials, `/accounts/${credentials.accountId}/access/apps/${appId}`, parseAccessApp)
}

function parseAccessApp(result: unknown): AccessAppSummary {
  const app = isRecord(result) ? result : {}
  if (typeof app.id !== "string" || typeof app.name !== "string") {
    throw new Error("cloudflare access app: result is missing id/name")
  }
  const policies = (Array.isArray(app.policies) ? app.policies : []).filter(isRecord)
  return {
    id: app.id,
    name: app.name,
    domain: typeof app.domain === "string" ? app.domain : "",
    sessionDuration: typeof app.session_duration === "string" ? app.session_duration : null,
    policies: policies.map((policy) => {
      const include = (Array.isArray(policy.include) ? policy.include : []).filter(isRecord)
      const emails = include.flatMap((entry) => {
        const email = isRecord(entry.email) ? entry.email.email : undefined
        return typeof email === "string" ? [email] : []
      })
      return {
        decision: typeof policy.decision === "string" ? policy.decision : "unknown",
        name: typeof policy.name === "string" ? policy.name : "(unnamed)",
        selectors: include.flatMap((entry) => Object.keys(entry)),
        emails,
      }
    }),
  }
}

/** The ingress the account holds for this tunnel (may be `{}` when unmanaged). */
export async function tunnelRemoteIngress(credentials: ApiCredentials, tunnelId: string = DSH_TUNNEL_ID): Promise<{ ingress: IngressRule[]; raw: unknown }> {
  const result = await apiResult(credentials, `/accounts/${credentials.accountId}/cfd_tunnel/${tunnelId}/configurations`)
  const config = isRecord(result) ? result.config : undefined
  return { ingress: remoteIngress(config), raw: config }
}

/**
 * Push ingress rules to the account so local and remote cannot disagree.
 *
 * Only the `ingress` array is sent; cloudflared fills in the rest. Callers run
 * this behind an explicit `--apply` because it changes the live tunnel config.
 */
export async function putRemoteIngress(credentials: ApiCredentials, rules: IngressRule[], tunnelId: string = DSH_TUNNEL_ID): Promise<unknown> {
  // Merge into the account's existing config so warp-routing and any other
  // managed field survive; `__`-prefixed keys are read-only metadata that would
  // be rejected on write.
  const current = await apiResult(credentials, `/accounts/${credentials.accountId}/cfd_tunnel/${tunnelId}/configurations`)
  const currentConfig = isRecord(current) && isRecord(current.config) ? current.config : {}
  const preserved = Object.fromEntries(Object.entries(currentConfig).filter(([key]) => !key.startsWith("__") && key !== "ingress"))
  const config = {
    ...preserved,
    ingress: rules.map((rule) => ({
      ...(rule.hostname === undefined ? {} : { hostname: rule.hostname }),
      service: rule.service,
      ...(Object.keys(rule.origin).length === 0 ? {} : { originRequest: rule.origin }),
    })),
  }
  return apiResult(credentials, `/accounts/${credentials.accountId}/cfd_tunnel/${tunnelId}/configurations`, {
    method: "PUT",
    body: JSON.stringify({ config }),
  })
}
