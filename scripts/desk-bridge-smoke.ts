/**
 * Desk WebSocket bridge smoke test: exercises the frame protocol the panel's
 * tunnel carries, against the daemon directly and through the DSH Host proxy.
 *
 *   bun run smoke:desk                 both targets
 *   bun run smoke:desk --target direct daemon only
 *   bun run smoke:desk --json          machine-readable result
 *
 * Protocol under test (services/sportsdesk_webview_server.ts `bridgeWebsocket`):
 *   PING                              -> PONG { ts }
 *   SUBSCRIBE { channel }             -> SUBSCRIBED { channel, channels }
 *   UNSUBSCRIBE { channel }           -> UNSUBSCRIBED { channel, channels }
 *   bad JSON                          -> ERROR invalid_json
 *   non-object / unknown type         -> ERROR invalid_message
 *   channel not /^[a-z0-9-]{1,32}$/   -> ERROR invalid_channel
 * and the RFC 6455 bits the tunnel hand-rolls: subprotocol echo and close codes.
 *
 * Exit: 0 pass, 1 a protocol expectation failed, 2 a target is unreachable.
 */

import { styleText } from "node:util"
import { errorMessage } from "./errors.ts"

const SUBPROTOCOL = "sportsdesk.bridge.v1"
const CHANNEL = "bridge-smoke"

export type Target = { name: "direct" | "proxy"; url: string }

export type Frame = { type?: unknown; code?: unknown; channel?: unknown; channels?: unknown; subscriptions?: unknown; ts?: unknown }

export type Step = { name: string; ok: boolean; detail: string }

export type TargetResult = {
  target: Target["name"]
  url: string
  reachable: boolean
  subprotocol: string
  steps: Step[]
  closeCode: number | null
  ok: boolean
}

const DEFAULTS: Target[] = [
  { name: "direct", url: "ws://127.0.0.1:4020/api/live-bets" },
  { name: "proxy", url: "ws://127.0.0.1:52840/api/sportsdesk-desk/ws" },
]

/** Wait for the next frame of a given type; relay frames may interleave. */
function waitForFrame(socket: WebSocket, type: string, timeoutMs = 3_000): Promise<Frame> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.removeEventListener("message", onMessage)
      reject(new Error(`no ${type} frame within ${String(timeoutMs)}ms`))
    }, timeoutMs)
    const onMessage = (event: MessageEvent) => {
      let frame: Frame
      try {
        frame = JSON.parse(String(event.data)) as Frame
      } catch {
        return
      }
      if (frame.type !== type) return
      clearTimeout(timer)
      socket.removeEventListener("message", onMessage)
      resolve(frame)
    }
    socket.addEventListener("message", onMessage)
  })
}

function connect(url: string, timeoutMs = 4_000): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, [SUBPROTOCOL])
    const timer = setTimeout(() => reject(new Error(`no open within ${String(timeoutMs)}ms`)), timeoutMs)
    socket.addEventListener("open", () => {
      clearTimeout(timer)
      resolve(socket)
    })
    socket.addEventListener("error", () => {
      clearTimeout(timer)
      reject(new Error("connection failed"))
    })
  })
}

async function runTarget(target: Target): Promise<TargetResult> {
  const steps: Step[] = []
  const record = (name: string, ok: boolean, detail: string) => steps.push({ name, ok, detail })

  let socket: WebSocket
  try {
    socket = await connect(target.url)
  } catch (error) {
    return {
      target: target.name,
      url: target.url,
      reachable: false,
      subprotocol: "",
      steps: [{ name: "connect", ok: false, detail: errorMessage(error) }],
      closeCode: null,
      ok: false,
    }
  }

  const subprotocol = socket.protocol
  record("subprotocol", subprotocol === SUBPROTOCOL, subprotocol || "(none)")

  try {
    socket.send(JSON.stringify({ type: "PING" }))
    const pong = await waitForFrame(socket, "PONG")
    record("PING -> PONG", typeof pong === "object", `ts=${String(pong.ts ?? "?")}`)

    socket.send(JSON.stringify({ type: "SUBSCRIBE", channel: CHANNEL }))
    const subscribed = await waitForFrame(socket, "SUBSCRIBED")
    const channels = Array.isArray(subscribed.channels) ? subscribed.channels : []
    record("SUBSCRIBE -> SUBSCRIBED", channels.includes(CHANNEL), `channels=[${channels.join(",")}]`)

    socket.send(JSON.stringify({ type: "UNSUBSCRIBE", channel: CHANNEL }))
    const unsubscribed = await waitForFrame(socket, "UNSUBSCRIBED")
    const after = Array.isArray(unsubscribed.channels) ? unsubscribed.channels : []
    record("UNSUBSCRIBE -> UNSUBSCRIBED", !after.includes(CHANNEL), `channels=[${after.join(",")}]`)

    socket.send("{not json")
    const invalidJson = await waitForFrame(socket, "ERROR")
    record("bad JSON -> invalid_json", invalidJson.code === "invalid_json", String(invalidJson.code))

    socket.send(JSON.stringify({ type: "SUBSCRIBE", channel: "BAD Channel!" }))
    const invalidChannel = await waitForFrame(socket, "ERROR")
    record("bad channel -> invalid_channel", invalidChannel.code === "invalid_channel", String(invalidChannel.code))

    socket.send(JSON.stringify({ type: "NOPE", channel: CHANNEL }))
    const invalidMessage = await waitForFrame(socket, "ERROR")
    record("unknown type -> invalid_message", invalidMessage.code === "invalid_message", String(invalidMessage.code))
  } catch (error) {
    record("protocol", false, errorMessage(error))
  }

  const closeCode = await new Promise<number | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), 3_000)
    socket.addEventListener(
      "close",
      (event) => {
        clearTimeout(timer)
        resolve(event.code)
      },
      { once: true },
    )
    socket.close()
  })
  record("close", closeCode === 1005 || closeCode === 1000, `code=${String(closeCode)}`)

  return {
    target: target.name,
    url: target.url,
    reachable: true,
    subprotocol,
    steps,
    closeCode,
    ok: steps.every((step) => step.ok),
  }
}

export function parseTargets(argv: string[]): { targets: Target[]; json: boolean } {
  const json = argv.includes("--json")
  const index = argv.indexOf("--target")
  const wanted = index === -1 ? "both" : String(argv[index + 1] ?? "both")
  const targets = wanted === "both" ? DEFAULTS : DEFAULTS.filter((target) => target.name === wanted)
  return { targets: targets.length === 0 ? DEFAULTS : targets, json }
}

async function main(argv: string[]): Promise<number> {
  const { targets, json } = parseTargets(argv)
  const results = await Promise.all(targets.map(runTarget))
  const unreachable = results.filter((result) => !result.reachable)

  if (json) {
    console.log(JSON.stringify({ protocol: SUBPROTOCOL, results }, null, 2))
    return unreachable.length === results.length ? 2 : results.every((result) => result.ok) ? 0 : 1
  }

  for (const result of results) {
    const head = result.reachable ? styleText(result.ok ? "green" : "red", result.ok ? "PASS" : "FAIL") : styleText("yellow", "UNREACHABLE")
    console.log(`${head} ${result.target.padEnd(6)} ${result.url}`)
    if (!result.reachable) {
      console.log(`       ${result.steps[0]?.detail ?? "connect failed"}`)
      continue
    }
    for (const step of result.steps) {
      const mark = step.ok ? styleText("green", "ok  ") : styleText("red", "FAIL")
      console.log(`       ${mark} ${step.name.padEnd(28)} ${step.detail}`)
    }
  }
  return unreachable.length === results.length ? 2 : results.every((result) => result.ok) ? 0 : 1
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
