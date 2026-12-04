import { describe, expect, test } from "bun:test"
import { LAUNCHCTL_TIMEOUT_MS, launchctlFailure } from "../scripts/heal.ts"

/** Structural stand-in: the message helper must not need a real Subprocess. */
const result = (over: {
  exitCode?: number | null
  stderr?: string
  timedOut?: boolean
}) => ({
  exitCode: over.exitCode ?? 0,
  stderr: over.stderr === undefined ? undefined : new TextEncoder().encode(over.stderr),
  exitedDueToTimeout: over.timedOut,
})

describe("launchctlFailure", () => {
  test("names the deadline instead of reporting an empty stderr", () => {
    const message = launchctlFailure(result({ exitCode: null, timedOut: true }))
    expect(message).toContain("timed out after")
    expect(message).toContain(String(LAUNCHCTL_TIMEOUT_MS))
  })

  test("prefers launchctl's own stderr", () => {
    expect(launchctlFailure(result({ exitCode: 113, stderr: "Bootstrap failed: 5: Input/output error" }))).toBe(
      "Bootstrap failed: 5: Input/output error",
    )
  })

  test("falls back to the exit code when stderr is empty", () => {
    expect(launchctlFailure(result({ exitCode: 3 }))).toBe("launchctl exited 3")
    expect(launchctlFailure(result({ exitCode: 3, stderr: "   " }))).toBe("launchctl exited 3")
  })
})
