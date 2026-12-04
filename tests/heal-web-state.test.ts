import { describe, expect, test } from "bun:test"
import { WEB_BACKOFF_MS, WEB_GRACE_MS, WEB_STATE_RESET, decideWebAction, webBackoff, type WebDownState } from "../scripts/heal.ts"

const T0 = 1_800_000_000_000

describe("webBackoff", () => {
  test("first attempts wait the grace window, then grow and cap", () => {
    expect(webBackoff(0)).toBe(WEB_GRACE_MS)
    expect(webBackoff(1)).toBe(WEB_BACKOFF_MS[0]!)
    expect(webBackoff(2)).toBe(WEB_BACKOFF_MS[1]!)
    expect(webBackoff(3)).toBe(WEB_BACKOFF_MS[2]!)
    expect(webBackoff(99)).toBe(WEB_BACKOFF_MS[WEB_BACKOFF_MS.length - 1]!)
  })
})

describe("decideWebAction", () => {
  test("a listening origin resets the state", () => {
    const previous: WebDownState = { pid: "123", since: T0, attempts: 3, nextEligibleAt: T0 + 900_000 }
    expect(decideWebAction(previous, T0 + 1_000, "123", true)).toEqual({
      action: "healthy",
      state: WEB_STATE_RESET,
      reason: "listener answered",
    })
  })

  test("the first down probe never restarts immediately", () => {
    const decision = decideWebAction(null, T0, "123", false)
    expect(decision.action).toBe("wait")
    expect(decision.state).toEqual({ pid: "123", since: T0, attempts: 0, nextEligibleAt: T0 + WEB_GRACE_MS })
  })

  test("the same unresponsive pid is left alone until the grace window expires", () => {
    const previous = decideWebAction(null, T0, "123", false).state
    const early = decideWebAction(previous, T0 + WEB_GRACE_MS - 1, "123", false)
    expect(early.action).toBe("wait")
    expect(early.state).toBe(previous)
  })

  test("a pid that outlives the grace window is kickstarted once, then backed off", () => {
    const first = decideWebAction(null, T0, "123", false).state
    const kick = decideWebAction(first, T0 + WEB_GRACE_MS, "123", false)
    expect(kick.action).toBe("kickstart")
    expect(kick.state.attempts).toBe(1)
    // The next attempt is a full backoff away, not the next 5-minute tick.
    expect(kick.state.nextEligibleAt).toBe(T0 + WEB_GRACE_MS + WEB_BACKOFF_MS[0]!)

    const tooEarly = decideWebAction(kick.state, T0 + WEB_GRACE_MS + 60_000, "123", false)
    expect(tooEarly.action).toBe("wait")

    const second = decideWebAction(kick.state, kick.state.nextEligibleAt, "123", false)
    expect(second.action).toBe("kickstart")
    expect(second.state.attempts).toBe(2)
    expect(second.state.nextEligibleAt).toBe(kick.state.nextEligibleAt + WEB_BACKOFF_MS[1]!)
  })

  /**
   * The 2026-12-03 regression: each kickstart produced a new pid, and the old
   * logic killed that boot 5 minutes later because the *service* had been down
   * for 5 minutes. A changed pid means a fresh startup, and gets a fresh window.
   */
  test("a new pid after a kickstart earns its own startup window instead of being killed", () => {
    const kicked: WebDownState = { pid: "123", since: T0, attempts: 1, nextEligibleAt: T0 + WEB_GRACE_MS + WEB_BACKOFF_MS[0]! }
    const decision = decideWebAction(kicked, T0 + WEB_GRACE_MS + 30_000, "456", false)
    expect(decision.action).toBe("wait")
    expect(decision.state.pid).toBe("456")
    expect(decision.state.attempts).toBe(1)
    expect(decision.state.nextEligibleAt).toBe(T0 + WEB_GRACE_MS + 30_000 + WEB_BACKOFF_MS[0]!)
  })

  test("a missing pid is stable across probes rather than looking like a new process", () => {
    const first = decideWebAction(null, T0, null, false)
    const second = decideWebAction(first.state, T0 + WEB_GRACE_MS, null, false)
    expect(second.action).toBe("kickstart")
  })

  test("a restart that recovers clears the attempt count", () => {
    const kicked = decideWebAction(decideWebAction(null, T0, "123", false).state, T0 + WEB_GRACE_MS, "123", false)
    const healthy = decideWebAction(kicked.state, T0 + WEB_GRACE_MS + 10_000, "789", true)
    expect(healthy.state).toEqual(WEB_STATE_RESET)
  })
})
