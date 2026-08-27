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

import { LABELS, restartService, type Target } from "./heal.ts"

const LOG = `${process.env.HOME}/Library/Logs/dsh-web.out.log`
const TOKEN_RE = /http:\/\/127\.0\.0\.1:3080\/\?token=([A-Za-z0-9_-]+)/g
const PUBLIC_ORIGIN = "https://dsh.misson-control.com"
const LOCAL_ORIGIN = "http://127.0.0.1:3080"

export type TokenInfo = {
  token: string | undefined
  valid: boolean
  localUrl: string | undefined
  publicUrl: string | undefined
}

/** Redemption mints a cookie for the request authority — 303 means the token is live. */
export async function tokenValid(token: string): Promise<boolean> {
  try {
    const res = await fetch(`${LOCAL_ORIGIN}/?token=${token}`, {
      redirect: "manual",
      signal: AbortSignal.timeout(3_000),
    })
    return res.status === 303
  } catch {
    return false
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
  if (token === undefined) return { token, valid: false, localUrl: undefined, publicUrl: undefined }
  const valid = await tokenValid(token)
  return {
    token,
    valid,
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
    if (token !== undefined && await tokenValid(token)) {
      return { token, valid: true, localUrl: `${LOCAL_ORIGIN}/?token=${token}`, publicUrl: `${PUBLIC_ORIGIN}/?token=${token}` }
    }
  }
  return { token: undefined, valid: false, localUrl: undefined, publicUrl: undefined }
}

const ROTATION_STATE = new URL("../targets/token.rotation.json", import.meta.url)

export type RotationResult = {
  token: string | undefined
  rotated: boolean
  opened: boolean
  firstRecord?: boolean
}

/**
 * Track token rotation for the watchdog: every restart mints a new token and
 * silently invalidates every browser cookie. On a rotation, open the public
 * redemption URL in the default browser (macOS `open`) so access is one click.
 * First observation only records state — no tab popping on install.
 */
export async function syncRotation(): Promise<RotationResult> {
  const info = await tokenInfo()
  if (!info.valid || info.token === undefined) return { token: info.token, rotated: false, opened: false }

  const stored = await Bun.file(ROTATION_STATE).json().catch(() => null) as { token?: string } | null
  if (stored?.token === info.token) return { token: info.token, rotated: false, opened: false }

  const record = JSON.stringify({ token: info.token, recordedAt: new Date().toISOString() })
  if (stored === null) {
    await Bun.write(ROTATION_STATE, record)
    return { token: info.token, rotated: false, opened: false, firstRecord: true }
  }

  let opened = false
  if (process.platform === "darwin" && info.publicUrl !== undefined) {
    const proc = Bun.spawnSync(["open", info.publicUrl], { stdout: "pipe", stderr: "pipe" })
    opened = proc.exitCode === 0
  }
  await Bun.write(ROTATION_STATE, record)
  return { token: info.token, rotated: true, opened }
}

if (import.meta.main) {
  const info = process.argv.includes("--renew") ? await renew() : await tokenInfo()
  if (!info.valid) {
    console.error("no valid token — run: bun run token --renew")
    process.exit(1)
  }
  console.log(`token:  ${info.token}`)
  console.log(`public: ${info.publicUrl}   ← redeem here after Cloudflare Access login`)
  console.log(`local:  ${info.localUrl}`)
}
