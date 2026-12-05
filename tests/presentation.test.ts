import { describe, expect, test } from "bun:test"
import { formatCheckCard, formatStatusCard, presentCheckCall, presentCheckResult, presentStatusCall, presentStatusResult } from "../presentation.ts"

describe("watch cards", () => {
  test("pending titles stay short", () => {
    expect(presentStatusCall().title).toBe("Official vs fork")
    expect(presentCheckCall().title).toBe("Poll official harness")
  })

  test("status card lists SHAs and npm", () => {
    const text = formatStatusCard({
      snapshot: {
        officialMaster: "47f943859bef60e4160492346772ded9b24f765a",
        forkMaster: "47f943859bef60e4160492346772ded9b24f765a",
        previewLocalAccess: "ed867055d0dc2ccffb4a5a373221028ee41f5e41",
        npmDsh: "0.1.0-rc.6",
        checkedAt: "2026-08-15T19:10:19.351Z",
      },
      target: { sessionId: "session-c7975f00" },
    })
    expect(text).toContain("official: 47f943859bef")
    expect(text).toContain("npm: 0.1.0-rc.6")
    expect(text).toContain("inbox: session-c7975f00")
  })

  test("check card distinguishes idle from changed", () => {
    expect(formatCheckCard({ changed: false, keys: [], snapshot: { npmDsh: "0.1.0-rc.6" } })).toContain("result: idle")
    const moved = formatCheckCard({
      changed: true,
      keys: ["officialMaster"],
      snapshot: { officialMaster: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" },
      delivery: { mode: "resume", sessionId: "session-x" },
    })
    expect(moved).toContain("CHANGED officialMaster")
    expect(moved).toContain("delivery: resume session-x")
  })

  test("presentResult prefers meta over raw JSON", () => {
    const view = presentStatusResult(
      {},
      {
        isError: false,
        content: [{ type: "text", text: "{}" }],
        meta: { snapshot: { npmDsh: "0.1.0-rc.6" } },
      },
    )
    expect(view.title).toBe("Official vs fork")
    expect(view.content?.[0]).toEqual({ type: "text", text: expect.stringContaining("npm: 0.1.0-rc.6") })
  })

  test("error results keep the raw content", () => {
    const view = presentCheckResult(
      {},
      {
        isError: true,
        content: [{ type: "text", text: "boom" }],
      },
    )
    expect(view.content).toEqual([{ type: "text", text: "boom" }])
  })
})
