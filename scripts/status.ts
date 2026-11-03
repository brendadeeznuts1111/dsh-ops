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
import { HARNESS_WEB_ROOT, HARNESS_WIP_ROOT } from "./harness-paths.ts"
import { LABELS, serviceLoaded, webUp, type Target } from "./heal.ts"
import { tokenInfo } from "./token.ts"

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
  const header = [
    styleText("bold", pad("COMPONENT", widths.component)),
    styleText("bold", pad("STATUS", widths.status)),
    styleText("bold", "DETAIL"),
  ].join("  ")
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
  })

  rows.push(await serviceRow("dsh-web service", "web"))
  rows.push(await serviceRow("cloudflared tunnel", "tunnel"))

  const info = await tokenInfo()
  rows.push({
    component: "browser token",
    ok: info.valid,
    status: info.valid ? "VALID" : "STALE",
    detail: info.valid && info.cookie !== undefined
      ? `mint ok for ${info.cookie.authority} · ${info.cookie.daysLeft}d left · each authority mints its own (bun run token)`
      : "restart minted a new token — run: bun run token (or --renew)",
  })

  const state = await Bun.file(new URL("../state.json", import.meta.url)).json().catch(() => null) as null | {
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
    })
  } else {
    rows.push({ component: "official-watch", ok: false, status: "NO STATE", detail: "state.json missing — run: bun run watch" })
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
      status: atTip ? (deployBranch ? "AT TIP" : branch?.toUpperCase() ?? "?") : "BEHIND",
      detail: `${branch ?? "?"} @ ${head === undefined ? "—" : head.slice(0, 12)} · official ${officialTip === undefined ? "—" : officialTip.slice(0, 12)} · bun run ops sync-tip`,
    })
  }

  // Bun fleet floors: machine binary against every declared floor (Bun.semver).
  const floors: Array<{ repo: string; floor: string }> = []
  const machineBun = Bun.version ?? "0.0.0"
  const dshOpsPkg = await Bun.file(new URL("../package.json", import.meta.url)).json().catch(() => null) as null | { engines?: { bun?: string } }
  if (dshOpsPkg?.engines?.bun !== undefined) floors.push({ repo: "dsh-ops", floor: dshOpsPkg.engines.bun })
  const kalshiVersion = await Bun.file("/Users/nolarose/code/Kalshi-bot/.bun-version").text().catch(() => "").then((t) => t.trim())
  if (kalshiVersion !== "") floors.push({ repo: "Kalshi-bot", floor: `>=${kalshiVersion}` })
  const bookdeskopsPkg = await Bun.file("/Users/nolarose/code/bookdeskops/package.json").json().catch(() => null) as null | { engines?: { bun?: string } }
  if (bookdeskopsPkg?.engines?.bun !== undefined) floors.push({ repo: "bookdeskops", floor: bookdeskopsPkg.engines.bun })
  const unsatisfied = floors.filter((f) => !Bun.semver.satisfies(machineBun, f.floor))
  rows.push({
    component: "bun fleet floors",
    ok: unsatisfied.length === 0,
    status: unsatisfied.length === 0 ? "MET" : "UNMET",
    detail: unsatisfied.length === 0
      ? `bun ${machineBun} satisfies ${floors.length} declared floors`
      : `bun ${machineBun} misses: ${unsatisfied.map((f) => `${f.repo} ${f.floor}`).join(", ")}`,
  })

  return rows
}

function renderFrame(rows: Row[]): string {
  const healthy = rows.every((row) => row.ok)
  const verdict = healthy ? styleText("green", "HEALTHY") : styleText("red", "DEGRADED")
  const table = renderTable(rows)
  return `${table}\n${"─".repeat(60)}\n${verdict} · ${new Date().toISOString()}`
}

export async function main(argv: string[]): Promise<number> {
  const watchFlag = argv.indexOf("--watch")
  if (watchFlag === -1) {
    console.log(renderFrame(await gatherRows()))
    return 0
  }
  const seconds = Math.max(1, Number(argv[watchFlag + 1] ?? 5) || 5)
  for (;;) {
    const frame = renderFrame(await gatherRows())
    // repaint in place: home cursor + clear, no scroll flicker
    process.stdout.write(`\x1b[H\x1b[2J${frame}\n`)
    await Bun.sleep(seconds * 1_000)
  }
}

export const runStatus = main

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
