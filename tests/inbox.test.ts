import { describe, expect, test } from "bun:test"
import { SessionId } from "@deepseek-ai/dsh-session"
import { deliverToAgent } from "../inbox.ts"

describe("deliverToAgent", () => {
  test("followup when the session agent is live", async () => {
    const calls: unknown[] = []
    const sessionId = "session-test-live"
    const ctx = {
      agents: {
        get(id: ReturnType<typeof SessionId>) {
          if (id !== SessionId(sessionId)) return undefined
          return {
            followup(message: unknown) {
              calls.push(message)
            },
          }
        },
      },
    }
    const result = await deliverToAgent(ctx as never, "hello", {
      workspaceId: "ws",
      sessionId,
    })
    expect(result.mode).toBe("followup")
    expect(calls).toHaveLength(1)
    const message = calls[0] as { source: { kind: string; plugin: string }; content: { type: string; text: string }[] }
    expect(message.source).toEqual({ kind: "plugin", plugin: "official-watch" })
    expect(message.content[0]).toEqual({ type: "text", text: "hello" })
  })

  test("resumes through the host Typert agent lookup when cold", async () => {
    const calls: unknown[] = []
    const sessionId = "session-test-cold"
    const ctx = {
      agents: {
        get() {
          return undefined
        },
      },
      typert: {
        lookups: {
          get(key: string) {
            if (key !== "agent") return undefined
            return {
              resolve(id: unknown) {
                expect(id).toBe(SessionId(sessionId))
                return {
                  followup(message: unknown) {
                    calls.push(message)
                  },
                }
              },
            }
          },
        },
      },
    }
    const result = await deliverToAgent(ctx as never, "woke", {
      workspaceId: "ws",
      sessionId,
    })
    expect(result.mode).toBe("resume")
    expect(calls).toHaveLength(1)
  })
})
