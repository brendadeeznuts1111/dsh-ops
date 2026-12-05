/**
 * Live status table for the local dsh deployment.
 *
 *   bun run status            one-shot table (exit 0 healthy, 1 degraded)
 *   bun run status --watch 5  re-render in place every N seconds (default 5)
 *
 * Data sources are the same as the watchdog: origin probe + launchctl for
 * services, dsh-ops/state.json for the official-watch snapshot. Rendering is
 * Bun-native: Bun.stringWidth for alignment, styleText (node:util) for color.
 */

import { styleText } from "node:util"
import { HARNESS_PUBLIC_ORIGIN } from "./harness-host.ts"
import { HARNESS_WEB_ROOT, HARNESS_WIP_ROOT } from "./harness-paths.ts"
import { CRON_PERIOD, CRON_TITLE, LABELS, serviceLoaded, tunnelReadyConnections, webUp, type Target } from "./heal.ts"
import { probeEdge, serviceToken } from "./cloudflare.ts"
import { tokenInfo } from "./token.ts"
import { evaluateBunFloors, type BunFloor } from "./bun-floors.ts"

function gitLine(root: string, args: string[]): string | undefined {
  const proc = Bun.spawnSync(["git", ...args], { cwd: root, stdout: "pipe", stderr: "pipe" })
  if (proc.exitCode !== 0) return undefined
  const line = proc.stdout.toString().trim()
  return line === "" ? undefined : line
}
type Row = {
  component: string
  ok: boolean
  status: string
  detail: string
  /** Structured facts behind the human text, so `--json` consumers never parse it. */
  data?: Record<string, unknown>
}

const COLUMNS = ["component", "status", "detail"] as const

function pad(cell: string, width: number): string {
  // Bun.stringWidth ignores ANSI escapes and counts grapheme display width.
  const width_ = Bun.stringWidth(cell)
  return cell + " ".repeat(Math.max(0, width - width_))
}

function renderTable(rows: Row[]): string {
  const widths: Record<(typeof COLUMNS)[number], number> = {
    component: "COMPONENT".length,
    status: "STATUS".length,
    detail: 0,
  }
  for (const row of rows) {
    widths.component = Math.max(widths.component, Bun.stringWidth(row.component))
    widths.status = Math.max(widths.status, Bun.stringWidth(row.status))
    widths.detail = Math.max(widths.detail, Bun.stringWidth(row.detail))
  }
  const header = [styleText("bold", pad("COMPONENT", widths.component)), styleText("bold", pad("STATUS", widths.status)), styleText("bold", "DETAIL")].join("  ")
  const body = rows
    .map((row) =>
      [
        pad(row.component, widths.component),
        // Bun.stringWidth strips ANSI escapes, so pad() handles colored cells directly.
        pad(styleText(row.ok ? "green" : "red", row.status), widths.status),
        row.detail,
      ].join("  "),
    )
    .join("\n")
  return `${header}\n${body}`
}

async function serviceRow(name: string, target: Target): Promise<Row> {
  const label = LABELS[target]
  if (!serviceLoaded(label)) {
    return {
      component: name,
      ok: false,
      status: "UNLOADED",
      detail: `${label} not in launchd — the 2026-08-27 outage mode`,
      data: { label, loaded: false },
    }
  }
  const proc = Bun.spawnSync(["launchctl", "print", `gui/${process.getuid?.() ?? 501}/${label}`], {
    stdout: "pipe",
    stderr: "pipe",
  })
  const text = proc.stdout.toString()
  const pid = /\bpid = (\d+)/.exec(text)?.[1] ?? "—"
  const state = /\bstate = (\w+)/.exec(text)?.[1] ?? "—"
  const lastExit = /\blast exit code = ([^\n]+)/.exec(text)?.[1]?.trim() ?? "—"
  const ok = state === "running"
  return {
    component: name,
    ok,
    status: state.toUpperCase(),
    detail: `pid ${pid} · last exit ${lastExit}`,
    data: { label, loaded: true, pid, state, lastExit },
  }
}

async function gatherRows(): Promise<Row[]> {
  const rows: Row[] = []

  const started = performance.now()
  const up = await webUp()
  const latency = Math.round(performance.now() - started)
  rows.push({
    component: "origin :3080",
    ok: up,
    status: up ? "SERVING" : "DOWN",
    detail: up ? `http://127.0.0.1:3080 · probe ${latency}ms (401 = browser-auth fence, ok)` : "connection refused — run: bun run heal",
    data: { url: "http://127.0.0.1:3080/", up, latencyMs: latency },
  })

  rows.push(await serviceRow("dsh-web service", "web"))
  rows.push(await serviceRow("cloudflared tunnel", "tunnel"))

  // A loaded tunnel job is not a connected one: zero ready connections is the
  // Error 1033 state, and the edge is the only place it shows up otherwise.
  const ready = await tunnelReadyConnections()
  rows.push({
    component: "connector readiness",
    ok: ready !== null && ready > 0,
    status: ready === null ? "UNKNOWN" : `${ready} READY`,
    detail:
      ready === null
        ? "metrics 127.0.0.1:20241/ready unreachable (1033 risk) — run: bun run heal"
        : ready > 0
          ? "cloudflared reports registered edge connections"
          : "no registered connections — the edge serves Error 1033; run: bun run heal",
    data: { readyConnections: ready },
  })

  // Loopback proves the listener; only the edge proves Access + tunnel + origin
  // delivered. The service token makes that check unattended (401 = delivered).
  const token = serviceToken()
  if (token !== null) {
    const probe = await probeEdge({ token })
    rows.push({
      component: "public edge",
      ok: probe.ok,
      status: probe.kind === "origin" ? "DELIVERED" : probe.kind === "access_login" ? "ACCESS" : "BLOCKED",
      detail:
        probe.kind === "origin"
          ? `${HARNESS_PUBLIC_ORIGIN} · HTTP ${probe.status} in ${probe.latencyMs}ms through Access`
          : probe.kind === "access_login"
            ? "Access redirected to login — service-token policy missing (bun run cf status)"
            : `edge probe failed (${probe.kind}${probe.status === null ? "" : ` HTTP ${probe.status}`}) in ${probe.latencyMs}ms`,
      data: { kind: probe.kind, status: probe.status, latencyMs: probe.latencyMs },
    })
  }

  // The healer is only useful while it is actually registered; show the next
  // fire time so a missing job is visible without reading launchd.
  const nextHeal = Bun.cron.parse(CRON_PERIOD)
  const healRegistered = serviceLoaded(`bun.cron.${CRON_TITLE}`)
  rows.push({
    component: "heal cron",
    ok: nextHeal !== null && healRegistered,
    status: nextHeal === null ? "NEVER" : healRegistered ? "ARMED" : "UNREGISTERED",
    detail:
      nextHeal === null
        ? `${CRON_TITLE} ${CRON_PERIOD} never fires — run: bun run heal:install`
        : healRegistered
          ? `${CRON_TITLE} ${CRON_PERIOD} · next ${nextHeal.toLocaleTimeString("en-GB", { hour12: false })}`
          : `${CRON_TITLE} ${CRON_PERIOD} · plist missing or unloaded — run: bun run heal:install`,
    data: { cron: CRON_PERIOD, registered: healRegistered, nextFireAt: nextHeal === null ? null : nextHeal.toISOString() },
  })

  const info = await tokenInfo()
  rows.push({
    component: "browser token",
    ok: info.valid,
    status: info.valid ? "VALID" : "STALE",
    detail:
      info.valid && info.cookie !== undefined
        ? `mint ok for ${info.cookie.authority} · ${info.cookie.daysLeft}d left · each authority mints its own (bun run token)`
        : "restart minted a new token — run: bun run token (or --renew)",
    data: {
      valid: info.valid,
      ...(info.cookie === undefined ? {} : { authority: info.cookie.authority, daysLeft: info.cookie.daysLeft, expiresAt: info.cookie.expiresAt }),
    },
  })

  const state = (await Bun.file(new URL("../state.json", import.meta.url))
    .json()
    .catch(() => null)) as null | {
    officialMaster?: string
    forkMaster?: string
    previewLocalAccess?: string
    npmDsh?: string
    checkedAt?: string
  }
  if (state) {
    const synced = state.forkMaster === state.officialMaster
    const short = (sha: string | undefined) => (sha === undefined ? "—" : sha.slice(0, 12))
    rows.push({
      component: "official-watch",
      ok: synced,
      status: synced ? "SYNCED" : "DRIFT",
      detail: `official=${short(state.officialMaster)} fork=${short(state.forkMaster)} preview=${short(state.previewLocalAccess)} npm=${state.npmDsh ?? "—"} · checked ${state.checkedAt ?? "—"}`,
      data: {
        synced,
        officialMaster: state.officialMaster ?? null,
        forkMaster: state.forkMaster ?? null,
        previewLocalAccess: state.previewLocalAccess ?? null,
        npmDsh: state.npmDsh ?? null,
        checkedAt: state.checkedAt ?? null,
      },
    })
  } else {
    rows.push({
      component: "official-watch",
      ok: false,
      status: "NO STATE",
      detail: "state.json missing — run: bun run watch",
      data: { missing: "state.json" },
    })
  }

  const officialTip = state?.officialMaster
  for (const [label, root] of [
    ["harness web", HARNESS_WEB_ROOT],
    ["harness wip", HARNESS_WIP_ROOT],
  ] as const) {
    const branch = gitLine(root, ["branch", "--show-current"])
    const head = gitLine(root, ["rev-parse", "HEAD"])
    const atTip = officialTip !== undefined && head === officialTip
    const deployBranch = label === "harness web" ? branch === "web-tip" || branch === "master" : branch === "master"
    rows.push({
      component: label,
      ok: atTip && deployBranch,
      status: atTip ? (deployBranch ? "AT TIP" : (branch?.toUpperCase() ?? "?")) : "BEHIND",
      detail: `${branch ?? "?"} @ ${head === undefined ? "—" : head.slice(0, 12)} · official ${officialTip === undefined ? "—" : officialTip.slice(0, 12)} · bun run ops sync-tip`,
      data: { root, branch: branch ?? null, head: head ?? null, atTip, deploymentBranch: deployBranch },
    })
  }

  // Bun fleet floors: the machine binary against each repo's declared engines.bun,
  // carrying that repo's own .bun-version pin so a stale engines field is
  // distinguishable from a runtime that is genuinely behind.
  const { CODE_ROOT } = await import("./harness-paths.ts")
  const floors: BunFloor[] = []
  const machineBun = Bun.version ?? "0.0.0"
  const readPin = async (root: string): Promise<string | undefined> => {
    const pin = await Bun.file(`${root}/.bun-version`)
      .text()
      .catch(() => "")
    return pin.trim() === "" ? undefined : pin.trim()
  }
  const readEnginesBun = async (root: string): Promise<string | undefined> => {
    const pkg = (await Bun.file(`${root}/package.json`)
      .json()
      .catch(() => null)) as null | { engines?: { bun?: string } }
    return pkg?.engines?.bun
  }
  const opsEngines = await readEnginesBun(new URL("..", import.meta.url).pathname)
  const opsPin = await Bun.file(new URL("../.bun-version", import.meta.url))
    .text()
    .catch(() => "")
    .then((text) => text.trim())
  if (opsEngines !== undefined) floors.push({ repo: "dsh-ops", range: opsEngines, ...(opsPin === "" ? {} : { pin: opsPin }) })
  const kalshiPin = await readPin(`${CODE_ROOT}/Kalshi-bot`)
  if (kalshiPin !== undefined) floors.push({ repo: "Kalshi-bot", range: `>=${kalshiPin}`, pin: kalshiPin })
  const bookdeskopsEngines = await readEnginesBun(`${CODE_ROOT}/bookdeskops`)
  const bookdeskopsPin = await readPin(`${CODE_ROOT}/bookdeskops`)
  if (bookdeskopsEngines !== undefined) {
    floors.push({ repo: "bookdeskops", range: bookdeskopsEngines, ...(bookdeskopsPin === undefined ? {} : { pin: bookdeskopsPin }) })
  }
  const sportsdeskEngines = await readEnginesBun(`${CODE_ROOT}/sportsdesk-ops`)
  const sportsdeskPin = await readPin(`${CODE_ROOT}/sportsdesk-ops`)
  if (sportsdeskEngines !== undefined) {
    floors.push({ repo: "sportsdesk-ops", range: sportsdeskEngines, ...(sportsdeskPin === undefined ? {} : { pin: sportsdeskPin }) })
  }
  const floorReport = evaluateBunFloors(machineBun, floors)
  rows.push({
    component: "bun fleet floors",
    ok: floorReport.ok,
    status: floorReport.status,
    detail: floorReport.detail,
    data: { machineBun, declared: floors, unsatisfied: floorReport.unsatisfied },
  })
  return rows
}

function renderFrame(rows: Row[]): string {
  const healthy = rows.every((row) => row.ok)
  const verdict = healthy ? styleText("green", "HEALTHY") : styleText("red", "DEGRADED")
  const table = renderTable(rows)
  return `${table}\n${"─".repeat(60)}\n${verdict} · ${new Date().toISOString()}`
}

/** The one structured status object shared by `--json` and the MCP health tool. */
export async function collectStatus(): Promise<ReturnType<typeof statusReport>> {
  return statusReport(await gatherRows())
}

export type StatusOptions = { json: boolean; watchSeconds?: number }

/** Parse status flags; anything unrecognised is an error rather than a silent no-op. */
export function parseStatusArgs(argv: string[]): { ok: true; options: StatusOptions } | { ok: false; message: string } {
  let json = false
  let watchSeconds: number | undefined
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === "--json") {
      json = true
      continue
    }
    if (arg === "--watch") {
      const raw = argv[index + 1]
      if (raw === undefined || raw.startsWith("--")) {
        watchSeconds = 5
        continue
      }
      const seconds = Number(raw)
      if (!Number.isFinite(seconds) || seconds < 1) {
        return { ok: false, message: `--watch needs a positive number of seconds, got ${JSON.stringify(raw)}` }
      }
      watchSeconds = seconds
      index += 1
      continue
    }
    return { ok: false, message: `unknown argument ${JSON.stringify(arg)}` }
  }
  if (json && watchSeconds !== undefined) {
    return { ok: false, message: "--json is a one-shot report and cannot combine with --watch" }
  }
  return { ok: true, options: { json, ...(watchSeconds === undefined ? {} : { watchSeconds }) } }
}

/** Machine-readable one-shot report: the same rows the table renders. */
export function statusReport(rows: Row[]): {
  verdict: "HEALTHY" | "DEGRADED"
  checkedAt: string
  machine: { bun: string }
  rows: Row[]
} {
  return {
    verdict: rows.every((row) => row.ok) ? "HEALTHY" : "DEGRADED",
    checkedAt: new Date().toISOString(),
    machine: { bun: Bun.version ?? "0.0.0" },
    rows,
  }
}

const USAGE = "usage: bun run ops status [--json | --watch [seconds]]"

export async function main(argv: string[]): Promise<number> {
  const parsed = parseStatusArgs(argv)
  if (!parsed.ok) {
    console.error(`${parsed.message}\n${USAGE}`)
    return 2
  }
  if (parsed.options.watchSeconds === undefined) {
    const rows = await gatherRows()
    console.log(parsed.options.json ? JSON.stringify(statusReport(rows), null, 2) : renderFrame(rows))
    // Documented contract: 0 healthy, 1 degraded — usable in `if bun run ops status`.
    return rows.every((row) => row.ok) ? 0 : 1
  }
  for (;;) {
    const frame = renderFrame(await gatherRows())
    // repaint in place: home cursor + clear, no scroll flicker
    process.stdout.write(`\x1b[H\x1b[2J${frame}\n`)
    await Bun.sleep(parsed.options.watchSeconds * 1_000)
  }
}

export const runStatus = main

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
