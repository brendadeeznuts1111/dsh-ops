/**
 * Self-heal for the local dsh web deployment. Registered with the OS scheduler
 * through Bun.cron (`bun run heal:install`) as `bun.cron.dsh-heal`, every 5
 * minutes on wall-clock boundaries. Quiet when healthy; one line per action,
 * written to stdout and appended to ~/Library/Logs/dsh-heal.log — Bun's cron
 * stdout lives in /tmp, which a reboot wipes.
 *
 * Covers two outage modes:
 *  - 2026-08-27: the web process died AND the launchd service was unloaded,
 *    so KeepAlive had nothing to restart.
 *  - 2026-11-10: Homebrew's `bin/` symlinks for `cloudflared` and `node`
 *    vanished while brew still reported "already linked", so jobs that exec
 *    them failed with ENOENT and `launchctl bootstrap` kept "succeeding".
 *    The public tunnel stayed dark for 9 days. See healBinaries.
 *  - 2026-11-18: a tunnel whose job is loaded but has zero registered
 *    connections serves Error 1033 at the edge. `healTunnel` asks cloudflared's
 *    own metrics endpoint instead of trusting launchd.
 *
 * Registered by `Bun.cron(path, schedule, title)` (scripts/heal.ts --install);
 * in cron mode Bun imports this module and calls `default.scheduled(controller)`
 * with `import.meta.main` false, so failure handling lives in `scheduled()`.
 * Break-glass without Bun: `launchctl bootout gui/$(id -u)/bun.cron.dsh-heal`
 * and `rm ~/Library/LaunchAgents/bun.cron.dsh-heal.plist`.
 *
 * The helpers are also imported by scripts/mcp.ts (the dsh-ops MCP
 * control plane); run logic only fires under import.meta.main.
 */

import { spawnSync } from "node:child_process"
import { appendFileSync, chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { probeEdge, serviceToken } from "./cloudflare.ts"
import { errorMessage, redact } from "./errors.ts"
import { loopbackFetch } from "./loopback.ts"

const WEB_LABEL = "com.nolarose.dsh-web"
const TUNNEL_LABEL = "com.nolarose.dsh-tunnel"
const WEB_URL = "http://127.0.0.1:3080/"
/** cloudflared's own metrics endpoint; the authoritative connector state. */
const TUNNEL_READY_URL = "http://127.0.0.1:20241/ready"
const PLIST_DIR = `${process.env.HOME}/Library/LaunchAgents`
const LOG_DIR = `${process.env.HOME}/Library/Logs`
const LOG_FILES = ["dsh-web.out.log", "dsh-web.err.log", "dsh-tunnel.out.log", "dsh-tunnel.err.log"] as const
const BREW_PREFIX = "/opt/homebrew"
const HEAL_LOG = `${LOG_DIR}/dsh-heal.log`
/** Bun.cron OS-level registration: title (a–z, 0–9, `-`, `_` only) and schedule. */
export const CRON_TITLE = "dsh-heal"
export const CRON_PERIOD = "*/5 * * * *"

const uid = process.getuid?.() ?? 501
const gui = `gui/${uid}`

export const LABELS = { web: WEB_LABEL, tunnel: TUNNEL_LABEL } as const
export type Target = keyof typeof LABELS

/**
 * Record one action: stdout for launchd, plus the durable log. Bun's OS cron
 * redirects stdout to `/tmp/bun.cron.<title>.stdout.log`, which a reboot wipes —
 * the 2026-11-10 outage evidence lived only there. Best-effort: an unwritable
 * audit log must never fail a heal.
 */
function log(line: string): void {
  // Every line reaches both a terminal and a durable file, and some carry
  // error text lifted from a URL; redact before either copy.
  const safe = redact(line)
  console.log(safe)
  try {
    appendFileSync(HEAL_LOG, `${new Date().toISOString()} ${safe}\n`, { mode: 0o600 })
  } catch (error) {
    console.error(`heal: audit log unwritable (${errorMessage(error)})`)
  }
}

/** A Homebrew keg binary the launchd jobs exec through its `bin/` symlink. */
export type KegBinary = { name: string; link: string; cellar: string }

export const KEG_BINARIES: readonly KegBinary[] = [
  { name: "cloudflared", link: `${BREW_PREFIX}/bin/cloudflared`, cellar: `${BREW_PREFIX}/Cellar/cloudflared` },
  { name: "node", link: `${BREW_PREFIX}/bin/node`, cellar: `${BREW_PREFIX}/Cellar/node` },
]

/** Newest keg version whose `bin/` actually holds the executable, or null. */
export function kegBinary(spec: KegBinary): string | null {
  let versions: string[]
  try {
    versions = readdirSync(spec.cellar)
  } catch {
    return null
  }
  const usable = versions.filter((version) => existsSync(`${spec.cellar}/${version}/bin/${spec.name}`)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
  const newest = usable[usable.length - 1]
  return newest === undefined ? null : `${spec.cellar}/${newest}/bin/${spec.name}`
}

/**
 * Recreate a missing `bin/` symlink from the newest keg version. `existsSync`
 * is false for a dangling link too, which is what a keg upgrade leaves behind.
 * One line per repair; silent when every link resolves.
 */
export function healBinaries(specs: readonly KegBinary[] = KEG_BINARIES): string[] {
  const actions: string[] = []
  for (const spec of specs) {
    if (existsSync(spec.link)) continue
    const target = kegBinary(spec)
    if (target === null) {
      actions.push(`${spec.name} missing, no keg provides it`)
    } else {
      try {
        // A dangling link still occupies the path (lstat sees it, existsSync
        // does not), and symlinkSync would fail with EEXIST — unlink first.
        if (linkPresent(spec.link)) unlinkSync(spec.link)
        symlinkSync(target, spec.link)
        actions.push(`${spec.name} relinked -> ${target}`)
      } catch (error) {
        actions.push(`${spec.name} relink failed: ${errorMessage(error)}`)
      }
    }
  }
  return actions
}

/** True when the path exists as *something*, including a dangling symlink. */
function linkPresent(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

/** Any HTTP response (including 401/404/500) proves the origin is listening. */
export async function webUp(): Promise<boolean> {
  try {
    const res = await loopbackFetch(WEB_URL)
    return res.status > 0
  } catch {
    return false
  }
}

/** Any of the launchctl verbs below answer well inside this; a hang must not stall a tick. */
export const LAUNCHCTL_TIMEOUT_MS = 10_000

/** The launchctl fields callers need (a sync subprocess satisfies this). */
export type LaunchctlResult = {
  readonly exitCode: number | null
  readonly stdout?: Uint8Array
  readonly stderr?: Uint8Array
  readonly exitedDueToTimeout?: boolean
}

/** Run launchctl under a deadline: `timeout` + `killSignal` bound a wedged launchd. */
export function launchctl(args: string[]) {
  const proc = spawnSync("launchctl", args, {
    timeout: LAUNCHCTL_TIMEOUT_MS,
    killSignal: "SIGKILL",
  })
  return {
    exitCode: proc.status,
    stdout: proc.stdout ?? undefined,
    stderr: proc.stderr ?? undefined,
    exitedDueToTimeout: (proc.error as { code?: string } | undefined)?.code === "ETIMEDOUT" ? true : undefined,
  }
}

/** One-line reason a call failed, naming a timeout rather than an empty stderr. */
export function launchctlFailure(proc: LaunchctlResult): string {
  if (proc.exitedDueToTimeout === true) return `launchctl timed out after ${LAUNCHCTL_TIMEOUT_MS}ms`
  const stderr = proc.stderr === undefined ? "" : new TextDecoder().decode(proc.stderr).trim()
  return stderr === "" ? `launchctl exited ${String(proc.exitCode)}` : stderr
}

/** Loaded = known to this launchd domain. Unloaded services are invisible to KeepAlive. */
export function serviceLoaded(label: string): boolean {
  // "Could not find service … in domain" exits non-zero.
  return launchctl(["print", `${gui}/${label}`]).exitCode === 0
}

export function bootstrap(label: string): boolean {
  const proc = launchctl(["bootstrap", gui, `${PLIST_DIR}/${label}.plist`])
  if (proc.exitCode !== 0) {
    console.error(`heal: bootstrap ${label} failed: ${launchctlFailure(proc)}`)
    return false
  }
  return true
}

export function kickstart(label: string): boolean {
  const proc = launchctl(["kickstart", "-k", `${gui}/${label}`])
  if (proc.exitCode !== 0) {
    console.error(`heal: kickstart ${label} failed: ${launchctlFailure(proc)}`)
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

/**
 * Startup grace for the web service.
 *
 * 2026-12-03: the origin process was alive but had not bound :3080 yet — profile
 * and plugin load (including an MCP handshake) runs before the listener starts.
 * The 8s probe called that "down" and `kickstart -k` killed the boot in flight;
 * the next tick killed the retry, and the site stayed dark for 15 minutes while
 * every replacement was killed mid-start. A boot in progress is not a wedged
 * process, so wait out a grace window before the first restart and back off
 * after each attempt.
 */
export const WEB_GRACE_MS = 240_000
export const WEB_BACKOFF_MS = [240_000, 600_000, 900_000] as const

/** Durable memory of one unresponsive stretch, keyed by the pid on the job. */
export type WebDownState = {
  pid: string | null
  since: number
  attempts: number
  nextEligibleAt: number
}

export const WEB_STATE_RESET: WebDownState = { pid: null, since: 0, attempts: 0, nextEligibleAt: 0 }

/** How long to leave the service alone after `attempts` kickstarts. */
export function webBackoff(attempts: number): number {
  if (attempts <= 0) return WEB_GRACE_MS
  return WEB_BACKOFF_MS[Math.min(attempts - 1, WEB_BACKOFF_MS.length - 1)]!
}

/**
 * Decide whether to wait or restart, from one probe.
 *
 * Pure so the tradeoff is testable: "down" alone is not enough to restart a
 * process, and a changed pid always earns a fresh startup window.
 */
export function decideWebAction(previous: WebDownState | null, now: number, pid: string | null, up: boolean): { action: "healthy" | "wait" | "kickstart"; state: WebDownState; reason: string } {
  if (up) return { action: "healthy", state: WEB_STATE_RESET, reason: "listener answered" }
  if (previous === null) {
    return {
      action: "wait",
      state: { pid, since: now, attempts: 0, nextEligibleAt: now + WEB_GRACE_MS },
      reason: "first down probe",
    }
  }
  if (previous.pid !== pid) {
    // New process: judge it by its own startup, not the previous one's downtime.
    const grace = Math.max(WEB_GRACE_MS, webBackoff(previous.attempts))
    return {
      action: "wait",
      state: { pid, since: now, attempts: previous.attempts, nextEligibleAt: now + grace },
      reason: "new pid, startup window",
    }
  }
  if (now < previous.nextEligibleAt) {
    return { action: "wait", state: previous, reason: `grace until ${new Date(previous.nextEligibleAt).toISOString()}` }
  }
  const attempts = previous.attempts + 1
  return {
    action: "kickstart",
    state: { ...previous, attempts, nextEligibleAt: now + webBackoff(attempts) },
    reason: `unresponsive since ${new Date(previous.since).toISOString()}`,
  }
}

const HEAL_STATE_DIR = `${process.env.HOME}/.local/state/dsh-heal`

function isStateRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

/** Parse the persisted web-probe state; a malformed file is treated as absent. */
function parseWebState(value: unknown): WebDownState | null {
  if (!isStateRecord(value)) return null
  const { since, attempts, nextEligibleAt } = value
  if (typeof since !== "number" || typeof attempts !== "number" || typeof nextEligibleAt !== "number") return null
  return { pid: typeof value.pid === "string" ? value.pid : null, since, attempts, nextEligibleAt }
}

/** Parse the last public-edge verdict; a malformed file is treated as absent. */
function parsePublicState(value: unknown): { kind: string } | null {
  return isStateRecord(value) && typeof value.kind === "string" ? { kind: value.kind } : null
}

function readState<T>(name: string, parse: (value: unknown) => T | null): T | null {
  try {
    return parse(JSON.parse(readFileSync(`${HEAL_STATE_DIR}/${name}`, "utf8")))
  } catch {
    return null
  }
}

function writeState(name: string, value: unknown): void {
  try {
    mkdirSync(HEAL_STATE_DIR, { recursive: true, mode: 0o700 })
    writeFileSync(`${HEAL_STATE_DIR}/${name}`, JSON.stringify(value), { mode: 0o600 })
  } catch (error) {
    console.error(`heal: state unwritable (${errorMessage(error)})`)
  }
}

/** The pid launchd currently has for a job, or null when it is not running. */
export function servicePid(label: string): string | null {
  const proc = launchctl(["print", `${gui}/${label}`])
  if (proc.exitCode !== 0) return null
  return /\bpid = (\d+)/.exec(new TextDecoder().decode(proc.stdout))?.[1] ?? null
}

export async function healWeb(now: () => number = Date.now): Promise<"healthy" | "recovered" | "waiting" | "down"> {
  if (await webUp()) {
    writeState("web.json", WEB_STATE_RESET)
    return "healthy"
  }

  const wasLoaded = serviceLoaded(WEB_LABEL)
  ensureLoaded(WEB_LABEL)
  if (!wasLoaded) {
    // bootstrap is not a kickstart: the job was simply unloaded, so give the
    // fresh process a moment rather than counting it as unresponsive.
    await new Promise((resolve) => setTimeout(resolve, 3_000))
    if (await webUp()) {
      writeState("web.json", WEB_STATE_RESET)
      log("heal: web recovered (service reloaded)")
      return "recovered"
    }
  }

  const pid = servicePid(WEB_LABEL)
  const decision = decideWebAction(readState("web.json", parseWebState), now(), pid, false)
  writeState("web.json", decision.state)

  if (decision.action === "wait") {
    // One line when the stretch begins, silence while the grace window runs.
    if (decision.state.attempts === 0 && decision.reason === "first down probe") {
      log(`heal: web down (pid ${pid ?? "none"}), waiting ${Math.round(WEB_GRACE_MS / 1000)}s before restart`)
    }
    return "waiting"
  }

  if (serviceLoaded(WEB_LABEL)) kickstart(WEB_LABEL)
  await new Promise((resolve) => setTimeout(resolve, 3_000))
  if (await webUp()) {
    writeState("web.json", WEB_STATE_RESET)
    log(`heal: web recovered after kickstart ${decision.state.attempts}`)
    return "recovered"
  }
  log(`heal: web kickstarted (attempt ${decision.state.attempts}) and still not listening — next retry in ${Math.round(webBackoff(decision.state.attempts) / 1000)}s`)
  return "down"
}

/**
 * Ready connector count from cloudflared's metrics endpoint, or null when the
 * endpoint is unreachable or answers something unexpected. This is the only
 * local signal that distinguishes "process running" from "actually connected":
 * a loaded job with zero connections serves Error 1033 at the edge.
 * @param url - readiness endpoint (default: cloudflared's metrics listener).
 * @param timeoutMs - hard deadline; the probe must not delay a heal.
 */
export async function tunnelReadyConnections(url = TUNNEL_READY_URL, timeoutMs = 2_000): Promise<number | null> {
  try {
    const res = await loopbackFetch(url, timeoutMs)
    if (res.status !== 200) return null
    const body = (await res.json()) as { readyConnections?: unknown }
    return typeof body.readyConnections === "number" ? body.readyConnections : null
  } catch {
    return null
  }
}

export async function healTunnel(): Promise<void> {
  // Loaded is not connected: launchd keeps a job that cannot reach the edge, and
  // the site 1033s anyway. Ask the connector, not launchd, then act.
  ensureLoaded(TUNNEL_LABEL)
  const ready = await tunnelReadyConnections()
  if (ready !== null && ready > 0) return
  log(`heal: tunnel ${ready === null ? "readiness endpoint unreachable" : `has ${ready} ready connections`} — restarting`)
  restartService(TUNNEL_LABEL)
}

/**
 * One request through Cloudflare Access, logged only when the verdict changes.
 *
 * Local probes cannot see the edge: the origin can be serving while Access
 * blocks the service token, or the tunnel can be registered with no usable
 * ingress. A service token makes this unattended; the harness's `401` fence is
 * the healthy answer because it proves Access → tunnel → origin delivered.
 * Disabled with `DSH_HEAL_PUBLIC_CHECK=0`, and skipped when no token is present.
 */
export async function healPublicEdge(): Promise<void> {
  if (process.env.DSH_HEAL_PUBLIC_CHECK === "0") return
  const token = serviceToken()
  if (token === null) return
  const probe = await probeEdge({ token })
  const previous = readState("public.json", parsePublicState)
  writeState("public.json", { kind: probe.kind })
  if (probe.kind === "origin") {
    if (previous !== null && previous.kind !== "origin") log("heal: public edge recovered")
    return
  }
  if (previous?.kind === probe.kind) return
  log(`heal: public edge ${probe.kind}${probe.status === null ? "" : ` (HTTP ${probe.status})`} — local probes cannot see this`)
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
      const body = name === TOKEN_LOG ? `# dsh-heal: recreated ${new Date().toISOString()}; live token unavailable until the agent restarts\n` : ""
      writeFileSync(path, body, { mode: 0o600 })
      actions.push(name === TOKEN_LOG ? `${name} recreated 600 with a sentinel (restart to recapture the token)` : `${name} recreated 600`)
      continue
    }
    if ((mode & 0o077) !== 0) {
      chmodSync(path, 0o600)
      actions.push(`${name} tightened 0${mode.toString(8)} -> 600`)
    }
  }
  return actions
}

const worker = {
  /**
   * Bun.cron worker entry. In cron mode Bun imports the module and calls this
   * with a controller, so `import.meta.main` is false — the failure handling has
   * to live here, not in the CLI block below.
   */
  async scheduled(controller?: Bun.CronController): Promise<void> {
    try {
      await healOnce()
    } catch (error) {
      const where = controller === undefined ? "" : ` (${controller.cron})`
      log(`heal: run failed${where} — ${errorMessage(error)}`)
      throw error
    }
  },
}

async function healOnce(): Promise<void> {
  // Repair exec paths before any restart: a job whose ProgramArguments cannot
  // exec is respawned by KeepAlive forever while launchctl bootstrap still
  // reports success, which is how the 2026-11-10 outage stayed invisible.
  const repaired = healBinaries()
  for (const action of repaired) log(`heal: ${action}`)
  if (repaired.some((action) => action.startsWith("cloudflared "))) restartService(TUNNEL_LABEL)
  await healWeb()
  await healTunnel()
  await healPublicEdge()
  for (const action of healLogs()) log(`heal: ${action}`)
  // Record launch-token rotation. Grounded upstream: the durable signing
  // secret keeps existing browser cookies valid across restarts, so rotation
  // only affects NEW browsers/authorities — visible via status + dsh_token.
  const { syncRotation } = await import("./token.ts")
  const rotation = await syncRotation()
  if (rotation.firstRecord === true) {
    log("heal: token rotation watcher armed")
  } else if (rotation.rotated) {
    log("heal: token rotated — existing cookies stay valid; new browsers: bun run token")
  }
}

export default worker

/**
 * Register this worker with the OS scheduler through Bun.cron (macOS: launchd +
 * `bun.cron.dsh-heal.plist`, wall-clock aligned at :00/:05/...). Bun owns that
 * file, so hand-edited keys are lost on every re-registration.
 */
export async function installCron(): Promise<void> {
  // Fail before touching the scheduler: a schedule Bun cannot parse becomes a
  // missing job, not a noisy one.
  if (Bun.cron.parse(CRON_PERIOD) === null) {
    throw new Error(`heal: cron schedule ${JSON.stringify(CRON_PERIOD)} never fires`)
  }
  await Bun.cron(fileURLToPath(import.meta.url), CRON_PERIOD, CRON_TITLE)
  log(`heal: cron installed ${CRON_TITLE} (${CRON_PERIOD})`)
}

/** Remove the OS-level registration: Bun runs `launchctl bootout` and deletes the plist. */
export async function uninstallCron(): Promise<void> {
  await Bun.cron.remove(CRON_TITLE)
  log(`heal: cron removed ${CRON_TITLE}`)
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  if (argv.includes("--install")) await installCron()
  else if (argv.includes("--uninstall")) await uninstallCron()
  else {
    // `scheduled()` already recorded the failure; only the exit code is left.
    try {
      await worker.scheduled()
    } catch {
      process.exitCode = 1
    }
  }
}
