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
 *   bun run token --open     open redemption URLs in the default browser (with --renew if given)
 *
 * Exit 0 when the token is valid, 1 when not (without --renew).
 */

import { spawn } from "node:child_process"
import { readFile, writeFile } from "node:fs/promises"
import { HARNESS_PUBLIC_ORIGIN } from "./harness-host.ts"
import { LABELS, restartService, type Target } from "./heal.ts"
import { loopbackFetch } from "./loopback.ts"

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

/** What the redemption response says about the cookie it minted. */
export type CookieFacts = {
  /** Authority the cookie is bound to (the origin this process redeemed against). */
  authority: string
  /** Absolute expiry, read from the `Set-Cookie` attributes. */
  expiresAt: string
  daysLeft: number
}

const REDEMPTION_AUTHORITY = new URL(LOCAL_ORIGIN).host

/**
 * Facts from the browser-facing `Set-Cookie` attributes.
 *
 * The harness owns the cookie's signed payload — `BrowserAuth` encodes
 * `{version, authority, issuedAt, expiresAt}` and signs it. Decoding that
 * payload here would hand-roll an internal format: it skips the signature and
 * goes silent the moment the format version changes. The published contract is
 * the attribute list the browser receives, so read that instead.
 * @param setCookie - raw `Set-Cookie` header from the redemption response.
 * @param authority - authority the cookie was minted for.
 * @param now - clock for `daysLeft`; injectable for tests.
 * @returns facts, or undefined when the response states no expiry.
 */
export function cookieFacts(setCookie: string, authority: string = REDEMPTION_AUTHORITY, now: number = Date.now()): CookieFacts | undefined {
  // Attribute parse only: the signed payload stays opaque (see above), and
  // this module is imported by the Node host, so no Bun.* here.
  let expires: Date | undefined
  let maxAge: number | undefined
  for (const part of setCookie.split(";").slice(1)) {
    const eq = part.indexOf("=")
    if (eq < 0) continue
    const key = part.slice(0, eq).trim().toLowerCase()
    const value = part.slice(eq + 1).trim()
    if (key === "expires") {
      const parsed = Date.parse(value)
      if (Number.isFinite(parsed)) expires ??= new Date(parsed)
    } else if (key === "max-age") {
      const seconds = Number(value)
      if (Number.isFinite(seconds)) maxAge ??= seconds
    }
  }
  const expiresAt = expires ?? (maxAge === undefined ? undefined : new Date(now + maxAge * 1000))
  if (expiresAt === undefined) return undefined
  return {
    authority,
    expiresAt: expiresAt.toISOString(),
    daysLeft: Math.max(0, Math.round((expiresAt.getTime() - now) / 86_400_000)),
  }
}

/** Redemption mints a cookie for the request authority — 303 means the token is live. */
export async function tokenValid(token: string): Promise<boolean> {
  return (await redeem(token)).valid
}

type RedeemResult = { valid: boolean; cookie?: CookieFacts }

async function redeem(token: string): Promise<RedeemResult> {
  try {
    const res = await loopbackFetch(`${LOCAL_ORIGIN}/?token=${token}`)
    if (res.status !== 303) return { valid: false }
    const setCookie = res.headers.get("set-cookie")
    return { valid: true, cookie: setCookie === null ? undefined : cookieFacts(setCookie) }
  } catch {
    return { valid: false }
  }
}

export async function lastLoggedToken(): Promise<string | undefined> {
  const text = await readFile(LOG, "utf8").catch(() => "")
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
    publicUrl: valid ? `${PUBLIC_ORIGIN}?token=${token}` : undefined,
  }
}

async function renew(): Promise<TokenInfo> {
  const label = LABELS.web
  restartService(label)
  // Wait for the restarted process to boot and print its new launch token.
  for (let attempt = 0; attempt < 10; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 2_000))
    const token = await lastLoggedToken()
    if (token === undefined) continue
    const { valid, cookie } = await redeem(token)
    if (valid) {
      return { token, valid: true, cookie, localUrl: `${LOCAL_ORIGIN}/?token=${token}`, publicUrl: `${PUBLIC_ORIGIN}?token=${token}` }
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

  let stored: { token?: string } | null = null
  try {
    stored = JSON.parse(await readFile(ROTATION_STATE, "utf8")) as { token?: string }
  } catch {
    stored = null
  }
  if (stored?.token === info.token) return { token: info.token, rotated: false }

  const record = JSON.stringify({ token: info.token, recordedAt: new Date().toISOString() })
  await writeFile(ROTATION_STATE, record)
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
  if (argv.includes("--open")) {
    for (const url of [info.localUrl, info.publicUrl]) {
      if (url !== undefined) spawn("open", [url], { stdio: "ignore", detached: true }).unref()
    }
  }
  return 0
}

if (import.meta.main) process.exit(await run(process.argv.slice(2)))
