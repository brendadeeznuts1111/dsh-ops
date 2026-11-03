/**
 * Official-watch Cordis plugin.
 *
 * Polls official DeepSeek Harness git + npm. On a real change, queues a
 * follow-up turn on the official-watch session (live followup, Typert
 * resume for a cold session, HTTP session.prompt only if lookup fails).
 *
 * Also registers two model-facing tools so any session can inspect or poke
 * the detector.
 */

import type { Context } from "@deepseek-ai/cordis"
import Schema from "@deepseek-ai/schemastery"
import { defineTool } from "@deepseek-ai/dsh-tools"
import type {} from "@deepseek-ai/dsh-system-prompt"
import type {} from "@deepseek-ai/dsh-agent"
import type {} from "@deepseek-ai/dsh-typert-registry"
import { deliverToAgent } from "./inbox.ts"
import { formatReport } from "./deliver.ts"
import {
  presentCheckCall,
  presentCheckResult,
  presentStatusCall,
  presentStatusResult,
} from "./presentation.ts"
import { readJsonFile } from "./fs.ts"
import { runWatch, type Snapshot } from "./watch.ts"

/** Structural JSON value. The host moved this type to @deepseek-ai/dsh-util-values, which the web profile does not ship. */
type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue }

export const name = "official-watch"

export const inject = ["tools", "systemPrompt", "agents", "typert"]

export interface Config {
  everySeconds: number
  workspacePath: string
  sessionTitle: string
  dshUrl: string
}

export const Config: Schema<Config> = Schema.object({
  everySeconds: Schema.number().min(300).default(21600),
  workspacePath: Schema.string().default("/Users/nolarose/code/dsh-ops"),
  sessionTitle: Schema.string().default("official-watch"),
  dshUrl: Schema.string().default("http://127.0.0.1:3080"),
})

const PROMPT_TEXT =
  "official_watch_status reads the last official-vs-fork snapshot. "
  + "official_watch_check polls official git master, fork/master, preview/local-access, and npm @deepseek-ai/dsh. "
  + "A real change queues a turn in the official-watch session. Idle polls stay silent. "
  + "Take only official git master onto fork/master. Do not vendor an npm-only bump."

const TEXT_OUTPUT = {
  schema: { type: "object" as const, additionalProperties: true as const },
  render: (_args: unknown, value: Record<string, unknown>) => [
    { type: "text" as const, text: JSON.stringify(value, null, 2) },
  ],
}

export function apply(ctx: Context, config: Config): void {
  console.log(`[official-watch] apply every=${config.everySeconds}s`)
  ctx.systemPrompt.section({
    name: "tool:official-watch",
    order: 180,
    text: PROMPT_TEXT,
  })

  ctx.tools.register(defineTool({
    name: "official_watch_status",
    description: "Read the last official DeepSeek Harness vs fork snapshot (git SHAs and npm version).",
    parameters: {},
    output: {
      ...TEXT_OUTPUT,
      presentationMeta: (_args, value) => value,
    },
    isConcurrencySafe: () => true,
    presentCall: presentStatusCall,
    presentResult: presentStatusResult,
    async execute() {
      return readStatus()
    },
  }))

  ctx.tools.register(defineTool({
    name: "official_watch_check",
    description:
      "Poll official git master, the fork refs, and npm @deepseek-ai/dsh now. "
      + "Queues the official-watch session only when something moved.",
    parameters: {
      notify: {
        type: "boolean",
        description: "Queue the official-watch session on a real change. Defaults to true.",
      },
    },
    output: {
      ...TEXT_OUTPUT,
      presentationMeta: (_args, value) => value,
    },
    presentCall: presentCheckCall,
    presentResult: presentCheckResult,
    async execute(args) {
      const result = await runWatch()
      const realChange = result.keys.length > 0 && !result.keys.includes("initial")
      const notify = args.notify !== false && realChange
      let delivery: { sessionId: string; mode: string } | undefined
      if (notify) {
        const text = formatReport(result.snapshot, result.previous, result.keys)
        const sent = await deliverToAgent(ctx, text)
        delivery = { sessionId: sent.target.sessionId, mode: sent.mode }
      }
      return {
        changed: realChange,
        keys: result.keys,
        snapshot: result.snapshot,
        ...(delivery === undefined ? {} : { delivery }),
      }
    },
  }))

  ctx.effect(() => {
    ctx.logger.info(`official-watch mounted; every ${config.everySeconds}s`)
    const timer = setInterval(() => {
      void tick(ctx)
    }, config.everySeconds * 1000)
    return () => {
      clearInterval(timer)
      ctx.logger.info("official-watch unmounted")
    }
  }, "official-watch.timer()")
}

async function readStatus(): Promise<Record<string, JsonValue>> {
  const snapshot = await readJsonFile<Snapshot>(new URL("./state.json", import.meta.url))
  const target = await readJsonFile<Record<string, JsonValue>>(new URL("./target.json", import.meta.url))
  return { snapshot, target }
}

async function tick(ctx: Context): Promise<void> {
  try {
    const result = await runWatch()
    const realChange = result.keys.length > 0 && !result.keys.includes("initial")
    if (!realChange) return
    const text = formatReport(result.snapshot, result.previous, result.keys)
    const sent = await deliverToAgent(ctx, text)
    ctx.logger.info(`official-watch delivered mode=${sent.mode} session=${sent.target.sessionId}`)
  } catch (error) {
    ctx.logger.warn(`official-watch tick failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}
