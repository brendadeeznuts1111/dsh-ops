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
import { lastLoggedToken, tokenValid } from "./token.ts"

const BASE = "http://127.0.0.1:3080"
const PUBLIC = "https://dsh.misson-control.com"
const SHOTS = new URL("../reports/webview-smoke/", import.meta.url)

await mkdir(SHOTS, { recursive: true })

const token = await lastLoggedToken()
if (token === undefined || !(await tokenValid(token))) {
  console.error("no valid launch token — run: bun run token --renew")
  process.exit(1)
}

const results: Array<{ step: string; ok: boolean; detail: string }> = []

await using view = new Bun.WebView({ width: 1280, height: 900 })

// 1. Redemption: the token URL redirects to clean `/` in the same page.
await view.navigate(`${BASE}/?token=${token}`)
await Bun.sleep(2_500)
const loc = await view.evaluate("location.href") as unknown
const path = typeof loc === "string" ? new URL(loc).pathname : "?"
results.push({
  step: "token redemption",
  ok: path === "/",
  detail: `landed on ${path}`,
})

// 2. Privilege global: injected head row, read by the connection client.
const privileged = await view.evaluate("globalThis.__DSH_PRIVILEGED_PAGE__ === true") as unknown
results.push({
  step: "privileged page global",
  ok: privileged === true,
  detail: `__DSH_PRIVILEGED_PAGE__ === ${JSON.stringify(privileged)}`,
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
  step: "in-page settings/describe RPC",
  ok: rpc.status === 200 && rpc.ok === true && rpc.namespaces > 0,
  detail: `HTTP ${rpc.status}, ok=${rpc.ok}, namespaces=${rpc.namespaces}`,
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
  detail: `landed on host: ${String(pubHost)}`,
})
await Bun.write(new URL("public-access.png", SHOTS), await view.screenshot())

let failed = 0
for (const r of results) {
  console.log(`${r.ok ? "✓" : "✗"} ${r.step}: ${r.detail}`)
  if (!r.ok) failed++
}
console.log(`screenshots: ${SHOTS.pathname}`)
process.exit(failed === 0 ? 0 : 1)
