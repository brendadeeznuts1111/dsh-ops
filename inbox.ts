/**
 * Deliver a watch report to the official-watch session.
 *
 * 1. Live agent → followup
 * 2. Cold session → host Typert `agent` lookup (same resume + preset compose as /api)
 * 3. Lookup missing or rejected → HTTP session.prompt
 */

import type { Context } from "@deepseek-ai/cordis"
import { SessionId } from "@deepseek-ai/dsh-session"
import { createUserMessage } from "@deepseek-ai/dsh-llm"
import type { UserMessage } from "@deepseek-ai/dsh-llm"
import type {} from "@deepseek-ai/dsh-typert-registry"
import { deliverText, ensureInbox, type Target } from "./deliver.ts"

declare module "@deepseek-ai/dsh-llm" {
  /** User-message provenance from this plugin: the host removed the shared catch-all `plugin` kind and leaves kinds to their producer. */
  interface MessageSourceMap {
    plugin: { readonly kind: "plugin"; readonly plugin: string }
  }
}

export type DeliverMode = "followup" | "resume" | "http"

type FollowupAgent = {
  followup(message: UserMessage): void
}

export async function deliverToAgent(
  ctx: Pick<Context, "agents"> & Partial<Pick<Context, "typert">> | undefined,
  text: string,
  target?: Target,
): Promise<{ target: Target; mode: DeliverMode }> {
  const inbox = target ?? (await ensureInbox())
  const sessionId = SessionId(inbox.sessionId)
  const message = createUserMessage({
    content: [{ type: "text", text }],
    source: { kind: "plugin", plugin: "official-watch" },
  })

  const live = ctx?.agents.get(sessionId)
  if (live !== undefined) {
    live.followup(message)
    return { target: inbox, mode: "followup" }
  }

  const resolved = await resolveViaTypert(ctx, sessionId)
  if (resolved !== undefined) {
    resolved.followup(message)
    return { target: inbox, mode: "resume" }
  }

  await deliverText(text, inbox)
  return { target: inbox, mode: "http" }
}

async function resolveViaTypert(
  ctx: Partial<Pick<Context, "typert">> | undefined,
  sessionId: SessionId,
): Promise<FollowupAgent | undefined> {
  const resolve = ctx?.typert?.lookups.get("agent")?.resolve
  if (resolve === undefined) return undefined
  try {
    const agent = await resolve(sessionId)
    if (agent !== undefined && typeof (agent as FollowupAgent).followup === "function") {
      return agent as FollowupAgent
    }
  } catch {
    return undefined
  }
  return undefined
}
