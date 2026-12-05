import { afterEach, describe, expect, test } from "bun:test"
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { healLogs } from "../scripts/heal.ts"

const dirs: string[] = []
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "dsh-heal-logs-"))
  dirs.push(dir)
  return dir
}
const mode = (path: string) => statSync(path).mode & 0o777

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe("healLogs", () => {
  test("recreates a missing token log at 600 with a sentinel", () => {
    const dir = scratch()
    const path = join(dir, "dsh-web.out.log")
    healLogs(dir, ["dsh-web.out.log"])
    expect(mode(path)).toBe(0o600)
    expect(readFileSync(path, "utf8")).toMatch(/^# dsh-heal: recreated .*; live token unavailable until the agent restarts/)
  })

  test("recreates a non-token log empty", () => {
    const dir = scratch()
    const path = join(dir, "dsh-tunnel.err.log")
    healLogs(dir, ["dsh-tunnel.err.log"])
    expect(mode(path)).toBe(0o600)
    expect(readFileSync(path, "utf8")).toBe("")
  })

  test("tightens an exposed log and leaves a correct one alone", () => {
    const dir = scratch()
    const exposed = join(dir, "dsh-web.out.log")
    const healthy = join(dir, "dsh-web.err.log")
    writeFileSync(exposed, "token", { mode: 0o644 })
    writeFileSync(healthy, "error", { mode: 0o600 })
    chmodSync(exposed, 0o644)
    const actions = healLogs(dir, ["dsh-web.out.log", "dsh-web.err.log"])
    expect(mode(exposed)).toBe(0o600)
    expect(mode(healthy)).toBe(0o600)
    expect(actions).toHaveLength(1)
    expect(actions[0]).toContain("tightened 0644 -> 600")
  })
})
