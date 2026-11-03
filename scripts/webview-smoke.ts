/**
 * WebView UI smoke test for the dsh deployment (Bun 1.4 Bun.WebView, system
 * WebKit). Drives a real browser through the full auth path and checks what
 * wire-level probes cannot see:
 *
 *   bun run webview-smoke
 *
 * 1. token redemption on the local origin settles on clean `/`
 * 2. the served page carries __DSH_PRIVILEGED_PAGE__ (privileged client gate)
 * 3. the page's own session performs a privileged settings/describe RPC
 * 4. the public origin shows the Cloudflare Access interstitial
 *
 * Screenshots land in reports/webview-smoke/.
 */

import { mkdir } from "node:fs/promises"
import { styleText } from "node:util"
import { HARNESS_PUBLIC_ORIGIN } from "./harness-host.ts"
import { lastLoggedToken, tokenValid } from "./token.ts"

const BASE = "http://127.0.0.1:3080"
const PUBLIC = HARNESS_PUBLIC_ORIGIN
const SHOTS = new URL("../reports/webview-smoke/", import.meta.url)

await mkdir(SHOTS, { recursive: true })

const token = await lastLoggedToken()
if (token === undefined || !(await tokenValid(token))) {
  console.error("no valid launch token — run: bun run token --renew")
  process.exit(1)
}

const results: Array<{ step: string; ok: boolean; check: string; evidence: string; observed: unknown }> = []
const startedAt = performance.now()

await using view = new Bun.WebView({ width: 1280, height: 900 })

// 1. Redemption: the token URL redirects to clean `/` in the same page.
await view.navigate(`${BASE}/?token=${token}`)
await Bun.sleep(2_500)
const loc = await view.evaluate("location.href") as unknown
const path = typeof loc === "string" ? new URL(loc).pathname : "?"
results.push({
  step: "token redemption",
  ok: path === "/",
  check: "pathname === /",
  evidence: path,
  observed: loc,
})

// 2. Privilege global: injected head row, read by the connection client.
const privileged = await view.evaluate("globalThis.__DSH_PRIVILEGED_PAGE__ === true") as unknown
results.push({
  step: "privileged page global",
  ok: privileged === true,
  check: "globalThis.__DSH_PRIVILEGED_PAGE__ === true",
  evidence: String(privileged),
  observed: privileged,
})

// 3. The page's own session performs the privileged RPC the settings UI needs.
const rpc = await view.evaluate(`(async () => {
  const res = await fetch("/api/settings/describe", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "client-request",
      rpcId: "webview-smoke",
      method: "settings/describe",
      payload: { args: {} },
    }),
  })
  const body = await res.json()
  return { status: res.status, ok: body?.result?.ok === true, namespaces: body?.result?.value?.namespaces?.length ?? 0 }
})()`) as unknown as { status: number; ok: boolean; namespaces: number }
results.push({
  step: "in-page settings/describe",
  ok: rpc.status === 200 && rpc.ok === true && rpc.namespaces > 0,
  check: "HTTP 200 · result.ok · namespaces > 0",
  evidence: `status=${rpc.status} ok=${rpc.ok} namespaces=${rpc.namespaces}`,
  observed: rpc,
})

await Bun.sleep(1_500)
await Bun.write(new URL("local-app.png", SHOTS), await view.screenshot())

// 4. Public origin: a real engine must land on the Access interstitial.
await view.navigate(PUBLIC)
await Bun.sleep(4_000)
const pubHost = await view.evaluate("location.hostname") as unknown
const onAccess = pubHost === "cloudflareaccess.com" || pubHost === "factory-wager.cloudflareaccess.com"
results.push({
  step: "public origin behind Access",
  ok: onAccess,
  check: "hostname is the Access interstitial",
  evidence: String(pubHost),
  observed: pubHost,
})
await Bun.write(new URL("public-access.png", SHOTS), await view.screenshot())

function pad(cell: string, width: number): string {
  return cell + " ".repeat(Math.max(0, width - Bun.stringWidth(cell)))
}

let failed = 0
for (const row of results) if (!row.ok) failed++

/**
 * `console.log(report)` renders the columnar table through Bun's native
 * inspect pipeline (Bun.inspect.custom), so any debug print of the report
 * gets the same human surface as the CLI.
 */
const report = {
  passed: failed === 0,
  failed,
  durationMs: Math.round(performance.now() - startedAt),
  results,
  [Bun.inspect.custom](): string {
    const width = (cells: string[]): number => Math.max(...cells.map((cell) => Bun.stringWidth(cell)))
    const stepW = width(["STEP", ...results.map((r) => r.step)])
    const resultW = width(["RESULT", "PASS"])
    const header = [
      styleText("bold", pad("STEP", stepW)),
      styleText("bold", pad("RESULT", resultW)),
      styleText("bold", "EVIDENCE"),
    ].join("  ")
    const body = results
      .map((row) =>
        [
          pad(row.step, stepW),
          pad(styleText(row.ok ? "green" : "red", row.ok ? "PASS" : "FAIL"), resultW),
          row.evidence,
        ].join("  "),
      )
      .join("\n")
    return `${header}\n${body}\n${styleText(failed === 0 ? "green" : "red", `${results.length - failed}/${results.length} checks passed`)}`
  },
}

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log(report)
  // A failed check dumps the complete observed value through Bun.inspect —
  // the one-line evidence is not enough to debug a regression.
  for (const row of results) {
    if (!row.ok) {
      console.log(`--- ${row.step}: expected ${row.check}, observed:`)
      console.log(Bun.inspect(row.observed, { colors: true, depth: 4 }))
    }
  }
  console.log(`screenshots: ${SHOTS.pathname}`)
}
process.exit(failed === 0 ? 0 : 1)
