/**
 * Deliver a watch report to the official-watch session.
 * Prefer in-process agent.followup when the session is live.
 * Fall back to POST /api/session.prompt so a cold session still wakes.
 */

import type { Context } from "@deepseek-ai/cordis"
import { SessionId } from "@deepseek-ai/dsh-session"
import { createUserMessage } from "@deepseek-ai/dsh-llm"
import { deliverText, ensureInbox, type Target } from "./deliver.ts"

export type DeliverMode = "followup" | "http"

export async function deliverToAgent(
  ctx: Pick<Context, "agents"> | undefined,
  text: string,
  target?: Target,
): Promise<{ target: Target; mode: DeliverMode }> {
  const inbox = target ?? (await ensureInbox())
  const agent = ctx?.agents.get(SessionId(inbox.sessionId))
  if (agent !== undefined) {
    agent.followup(createUserMessage({
      content: [{ type: "text", text }],
      source: { kind: "plugin", plugin: "official-watch" },
    }))
    return { target: inbox, mode: "followup" }
  }
  await deliverText(text, inbox)
  return { target: inbox, mode: "http" }
}
