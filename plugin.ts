/**
 * Cordis plugin: poll official DeepSeek Harness and queue a turn into
 * the official-watch session when git or npm moves.
 *
 * Loaded from the web profile patch as an absolute path. No runtime
 * imports from @deepseek-ai/* so this folder does not need the monorepo
 * node_modules.
 */

import { deliverReport } from "./deliver.ts"
import { runWatch } from "./watch.ts"

export const name = "official-watch"

export const inject = []

export type OfficialWatchConfig = {
  everySeconds?: number
}

const MIN_EVERY_SECONDS = 300
const DEFAULT_EVERY_SECONDS = 6 * 60 * 60

export function apply(ctx: { effect: (fn: () => () => void, label?: string) => unknown }, config: OfficialWatchConfig = {}): void {
  const everySeconds = Math.max(MIN_EVERY_SECONDS, config.everySeconds ?? DEFAULT_EVERY_SECONDS)
  ctx.effect(() => {
    console.log(`[official-watch] mounted; every ${everySeconds}s`)
    const timer = setInterval(() => {
      void tick()
    }, everySeconds * 1000)
    return () => {
      clearInterval(timer)
      console.log("[official-watch] unmounted")
    }
  }, "official-watch.timer()")
}

async function tick(): Promise<void> {
  try {
    const result = await runWatch()
    const realChange = result.keys.length > 0 && !result.keys.includes("initial")
    if (!realChange) return
    const inbox = await deliverReport(result.snapshot, result.previous, result.keys)
    console.log(`[official-watch] delivered session=${inbox.sessionId}`)
  } catch (error) {
    console.error("[official-watch] tick failed:", error)
  }
}
