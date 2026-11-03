/**
 * Print the current dsh web browser-auth token with redemption URLs.
 *
 * The token is minted once per process launch and printed to
 * ~/Library/Logs/dsh-web.out.log; it is authority-agnostic at redemption —
 * the auth cookie gets signed for whichever Host redeems it. So the public
 * site needs its own redemption even when the log printed a 127.0.0.1 URL:
 *
 *   bun run token            print local + public redemption URLs (verify first)
 *   bun run token --renew    restart dsh-web to mint a fresh token, then print
 *
 * Exit 0 when the token is valid, 1 when not (without --renew).
 */

import { HARNESS_PUBLIC_ORIGIN } from "./harness-host.ts"
import { LABELS, restartService, type Target } from "./heal.ts"

const LOG = `${process.env.HOME}/Library/Logs/dsh-web.out.log`
const TOKEN_RE = /\?token=([A-Za-z0-9_-]+)/g
const PUBLIC_ORIGIN = HARNESS_PUBLIC_ORIGIN
const LOCAL_ORIGIN = "http://127.0.0.1:3080"

export type TokenInfo = {
  token: string | undefined
  valid: boolean
  localUrl: string | undefined
  publicUrl: string | undefined
  cookie: CookieFacts | undefined
}

/** Facts decoded from the minted browser-auth cookie's signed payload. */
export type CookieFacts = {
  /** The authority the cookie is bound to (Host at redemption time). */
  authority: string
  /** Absolute expiry as ISO timestamp. */
  expiresAt: string
  daysLeft: number
}

/** Redemption mints a cookie for the request authority — 303 means the token is live. */
export async function tokenValid(token: string): Promise<boolean> {
  return (await redeem(token)).valid
}

type RedeemResult = { valid: boolean; cookie?: CookieFacts }

async function redeem(token: string): Promise<RedeemResult> {
  try {
    const res = await fetch(`${LOCAL_ORIGIN}/?token=${token}`, {
      redirect: "manual",
      signal: AbortSignal.timeout(3_000),
    })
    if (res.status !== 303) return { valid: false }
    const setCookie = res.headers.get("set-cookie")
    if (setCookie === null) return { valid: true }
    const cookie = Bun.Cookie.parse(setCookie)
    const [version, payload] = cookie.value.split(".")
    if (version !== "v1") return { valid: true }
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString()) as {
      authority?: unknown
      expiresAt?: unknown
    }
    if (typeof decoded.authority !== "string" || typeof decoded.expiresAt !== "number") {
      return { valid: true }
    }
    return {
      valid: true,
      cookie: {
        authority: decoded.authority,
        expiresAt: new Date(decoded.expiresAt).toISOString(),
        daysLeft: Math.max(0, Math.round((decoded.expiresAt - Date.now()) / 86_400_000)),
      },
    }
  } catch {
    return { valid: false }
  }
}

export async function lastLoggedToken(): Promise<string | undefined> {
  const text = await Bun.file(LOG).text().catch(() => "")
  const matches = text.matchAll(TOKEN_RE)
  let last: string | undefined
  for (const match of matches) last = match[1]
  return last
}

export async function tokenInfo(): Promise<TokenInfo> {
  const token = await lastLoggedToken()
  if (token === undefined) return { token, valid: false, localUrl: undefined, publicUrl: undefined, cookie: undefined }
  const { valid, cookie } = await redeem(token)
  return {
    token,
    valid,
    cookie,
    localUrl: valid ? `${LOCAL_ORIGIN}/?token=${token}` : undefined,
    publicUrl: valid ? `${PUBLIC_ORIGIN}/?token=${token}` : undefined,
  }
}

async function renew(): Promise<TokenInfo> {
  const label = LABELS.web
  restartService(label)
  // Wait for the restarted process to boot and print its new launch token.
  for (let attempt = 0; attempt < 10; attempt++) {
    await Bun.sleep(2_000)
    const token = await lastLoggedToken()
    if (token === undefined) continue
    const { valid, cookie } = await redeem(token)
    if (valid) {
      return { token, valid: true, cookie, localUrl: `${LOCAL_ORIGIN}/?token=${token}`, publicUrl: `${PUBLIC_ORIGIN}/?token=${token}` }
    }
  }
  return { token: undefined, valid: false, localUrl: undefined, publicUrl: undefined, cookie: undefined }
}

const ROTATION_STATE = new URL("../targets/token.rotation.json", import.meta.url)

export type RotationResult = {
  token: string | undefined
  rotated: boolean
  firstRecord?: boolean
}

/**
 * Track token rotation for the watchdog. Grounded upstream
 * (2026-08-24-browser-token-authentication): the launch token rotates every
 * process start, but the signing secret is durable in
 * `$DSH_HOME/.credentials.yaml`, so existing browser cookies stay valid
 * across restarts. Rotation therefore only matters for NEW browsers or
 * authorities — record it and surface it through status/MCP `dsh_token`;
 * no auto-redemption is needed.
 */
export async function syncRotation(): Promise<RotationResult> {
  const info = await tokenInfo()
  if (!info.valid || info.token === undefined) return { token: info.token, rotated: false }

  const stored = await Bun.file(ROTATION_STATE).json().catch(() => null) as { token?: string } | null
  if (stored?.token === info.token) return { token: info.token, rotated: false }

  const record = JSON.stringify({ token: info.token, recordedAt: new Date().toISOString() })
  await Bun.write(ROTATION_STATE, record)
  return { token: info.token, rotated: true, firstRecord: stored === null }
}

/** CLI entry: prints the live token or exits 1 when none is valid. */
export async function run(argv: string[]): Promise<number> {
  const info = argv.includes("--renew") ? await renew() : await tokenInfo()
  if (!info.valid) {
    console.error("no valid token — run: bun run token --renew")
    return 1
  }
  const cookie = info.cookie === undefined ? "" : ` (${info.cookie.authority} · ${info.cookie.daysLeft}d left)`
  console.log(`token:  ${info.token}`)
  console.log(`public: ${info.publicUrl}   ← redeem here after Cloudflare Access login`)
  console.log(`local:  ${info.localUrl}`)
  console.log(`mint:   probe redeemed for ${cookie.trim()} — each authority mints its own`)
  return 0
}

if (import.meta.main) process.exit(await run(process.argv.slice(2)))
