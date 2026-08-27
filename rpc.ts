/** Unary POST /api/<method> against the local dsh web host. */

import { lastLoggedToken } from "./scripts/token.ts"

export const DEFAULT_DSH_URL = "http://127.0.0.1:3080"

let cachedCookie: string | undefined

export class DshRpcError extends Error {
  readonly status: number
  readonly body: string

  constructor(method: string, status: number, body: string) {
    super(`${method} HTTP ${status}: ${body}`)
    this.status = status
    this.body = body
  }
}

/**
 * Browser auth guards every /api call on 0.1.2-alpha.1, loopback included.
 * The ops layer is machine-local, so it exchanges the process launch token —
 * the same one-time credential a browser redeems — for its own session
 * cookie, exactly like `bun run token` documents.
 */
async function authCookie(baseUrl: string): Promise<string> {
  if (cachedCookie !== undefined) return cachedCookie
  const token = await lastLoggedToken()
  if (token === undefined) {
    throw new Error("no launch token in ~/Library/Logs/dsh-web.out.log — is dsh web running?")
  }
  const res = await fetch(`${baseUrl}/?token=${token}`, {
    redirect: "manual",
    signal: AbortSignal.timeout(5_000),
  })
  const setCookie = res.headers.get("set-cookie")
  if (res.status !== 303 || setCookie === null) {
    throw new Error(`launch-token exchange failed (HTTP ${res.status}) — run: bun run token --renew`)
  }
  cachedCookie = setCookie.split(";", 1)[0].trim()
  return cachedCookie
}

export async function dshRpc<T>(
  method: string,
  args: Record<string, unknown>,
  baseUrl = process.env.DSH_URL ?? DEFAULT_DSH_URL,
): Promise<T> {
  const cookie = await authCookie(baseUrl)
  const response = await fetch(`${baseUrl.replace(/\/$/, "")}/api/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    // Remote unary wire envelope: `payload.args` carries the method's named
    // parameters (e.g. `{ request: {...} }`); the gateway validates the names
    // against the method descriptor.
    body: JSON.stringify({
      type: "client-request",
      rpcId: `dsh-ops-${method}-${Date.now()}`,
      method,
      payload: { args },
    }),
  })
  const text = await response.text()
  if (!response.ok) throw new DshRpcError(method, response.status, text)
  const body = JSON.parse(text) as {
    result: { ok: true; value: T } | { ok: false; error: { code: string; message: string } }
  }
  if (!body.result.ok) {
    throw new Error(`${method} ${body.result.error.code}: ${body.result.error.message}`)
  }
  return body.result.value
}
