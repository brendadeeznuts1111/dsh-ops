/** Unary POST /api/<method> against the local dsh web host. */

export const DEFAULT_DSH_URL = "http://127.0.0.1:3080"

export class DshRpcError extends Error {
  readonly status: number
  readonly body: string

  constructor(method: string, status: number, body: string) {
    super(`${method} HTTP ${status}: ${body}`)
    this.status = status
    this.body = body
  }
}

export async function dshRpc<T>(
  method: string,
  payload: unknown,
  baseUrl = process.env.DSH_URL ?? DEFAULT_DSH_URL,
): Promise<T> {
  const response = await fetch(`${baseUrl.replace(/\/$/, "")}/api/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "client-request",
      rpcId: `dsh-ops-${method}-${Date.now()}`,
      method,
      payload,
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
