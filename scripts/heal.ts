/**
 * Self-heal for the local dsh web deployment. Runs from launchd
 * (bun.cron.dsh-heal) every 5 minutes. Quiet when healthy; prints
 * exactly one line per action taken so the launchd log stays readable.
 *
 * Covers the 2026-08-27 outage mode: the web process died AND the
 * launchd service was unloaded, so KeepAlive had nothing to restart.
 *
 * The helpers are also imported by scripts/mcp.ts (the dsh-ops MCP
 * control plane); run logic only fires under import.meta.main.
 */

import { chmodSync, statSync, writeFileSync } from "node:fs"

const WEB_LABEL = "com.nolarose.dsh-web"
const TUNNEL_LABEL = "com.nolarose.dsh-tunnel"
const WEB_URL = "http://127.0.0.1:3080/"
const PLIST_DIR = `${process.env.HOME}/Library/LaunchAgents`
const LOG_DIR = `${process.env.HOME}/Library/Logs`
const LOG_FILES = ["dsh-web.out.log", "dsh-web.err.log", "dsh-tunnel.out.log", "dsh-tunnel.err.log"] as const

const uid = process.getuid?.() ?? 501
const gui = `gui/${uid}`

export const LABELS = { web: WEB_LABEL, tunnel: TUNNEL_LABEL } as const
export type Target = keyof typeof LABELS

/** Any HTTP response (including 401/404/500) proves the origin is listening. */
export async function webUp(): Promise<boolean> {
  try {
    const res = await fetch(WEB_URL, { signal: AbortSignal.timeout(3_000) })
    return res.status > 0
  } catch {
    return false
  }
}

/** Loaded = known to this launchd domain. Unloaded services are invisible to KeepAlive. */
export function serviceLoaded(label: string): boolean {
  const proc = Bun.spawnSync(["launchctl", "print", `${gui}/${label}`], {
    stdout: "pipe",
    stderr: "pipe",
  })
  // "Could not find service … in domain" exits non-zero.
  return proc.exitCode === 0
}

export function bootstrap(label: string): boolean {
  const proc = Bun.spawnSync(
    ["launchctl", "bootstrap", gui, `${PLIST_DIR}/${label}.plist`],
    { stdout: "pipe", stderr: "pipe" },
  )
  if (proc.exitCode !== 0) {
    console.error(`heal: bootstrap ${label} failed: ${proc.stderr.toString().trim()}`)
    return false
  }
  return true
}

export function kickstart(label: string): boolean {
  const proc = Bun.spawnSync(["launchctl", "kickstart", "-k", `${gui}/${label}`], {
    stdout: "pipe",
    stderr: "pipe",
  })
  if (proc.exitCode !== 0) {
    console.error(`heal: kickstart ${label} failed: ${proc.stderr.toString().trim()}`)
    return false
  }
  return true
}

/** Restart a loaded service, or load-then-start an unloaded one. */
export function restartService(label: string): { action: "kickstarted" | "bootstrapped" | "failed" } {
  if (serviceLoaded(label)) {
    return { action: kickstart(label) ? "kickstarted" : "failed" }
  }
  return { action: bootstrap(label) ? "bootstrapped" : "failed" }
}

/** Ensure a launchd service is loaded; bootstraps the plist if it was unloaded. */
export function ensureLoaded(label: string): void {
  if (serviceLoaded(label)) return
  bootstrap(label)
}

export async function healWeb(): Promise<"healthy" | "recovered" | "down"> {
  if (await webUp()) return "healthy"

  ensureLoaded(WEB_LABEL)
  // Give the freshly (re)started process time to bind 3080.
  await Bun.sleep(8_000)
  if (await webUp()) {
    console.log("heal: web recovered")
    return "recovered"
  }
  // Loaded but wedged: force a restart through launchd (KeepAlive covers crashes;
  // kickstart covers a live-but-not-listening process).
  if (serviceLoaded(WEB_LABEL)) kickstart(WEB_LABEL)
  await Bun.sleep(8_000)
  const ok = await webUp()
  console.log(ok ? "heal: web recovered after kickstart" : "heal: web still down")
  return ok ? "recovered" : "down"
}

export function healTunnel(): void {
  // The tunnel has been stable, but if it ever goes missing the site 502s the
  // same way, and nothing else restarts it.
  ensureLoaded(TUNNEL_LABEL)
}

/**
 * The web log holds the newest launch token until the next restart, so it is a
 * credential store. Launchd recreates Standard*Path files with its own default
 * when they are missing (rotation, log cleanup), and the job's Umask only
 * applies while that job definition is loaded, so pin mode 600 here as well.
 * Quiet when healthy; one line per action taken.
 */
const TOKEN_LOG = "dsh-web.out.log"

export function healLogs(dir = LOG_DIR, files: readonly string[] = LOG_FILES): string[] {
  const actions: string[] = []
  for (const name of files) {
    const path = `${dir}/${name}`
    let mode: number
    try {
      mode = statSync(path).mode & 0o777
    } catch {
      // Deleting an open log leaves the running agent writing to the unlinked
      // inode, so a plain empty file would pass a mode check while holding no
      // token. Write a sentinel the status check can see; only a restart
      // recaptures the live token.
      const body =
        name === TOKEN_LOG
          ? `# dsh-heal: recreated ${new Date().toISOString()}; live token unavailable until the agent restarts\n`
          : ""
      writeFileSync(path, body, { mode: 0o600 })
      actions.push(
        name === TOKEN_LOG
          ? `${name} recreated 600 with a sentinel (restart to recapture the token)`
          : `${name} recreated 600`,
      )
      continue
    }
    if ((mode & 0o077) !== 0) {
      chmodSync(path, 0o600)
      actions.push(`${name} tightened 0${mode.toString(8)} -> 600`)
    }
  }
  for (const action of actions) console.log(`heal: ${action}`)
  return actions
}

const worker = {
  /** Bun.cron worker entry (bun.cron.dsh-heal calls default.scheduled). */
  async scheduled() {
    await healWeb()
    healTunnel()
    healLogs()
    // Record launch-token rotation. Grounded upstream: the durable signing
    // secret keeps existing browser cookies valid across restarts, so rotation
    // only affects NEW browsers/authorities — visible via status + dsh_token.
    const { syncRotation } = await import("./token.ts")
    const rotation = await syncRotation()
    if (rotation.firstRecord === true) {
      console.log("heal: token rotation watcher armed")
    } else if (rotation.rotated) {
      console.log("heal: token rotated — existing cookies stay valid; new browsers: bun run token")
    }
  },
}

export default worker

if (import.meta.main) await worker.scheduled()