import { afterEach, describe, expect, test } from "bun:test"
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { healBinaries, kegBinary, type KegBinary } from "../scripts/heal.ts"

const dirs: string[] = []
function scratch(): string {
  const dir = mkdtempSync(join(tmpdir(), "dsh-heal-binaries-"))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** Fake Homebrew prefix: Cellar/<name>/<version>/bin/<name>, plus an empty bin/. */
function fakePrefix(name: string, versions: readonly string[], withBinary: readonly string[] = versions): string {
  const prefix = scratch()
  for (const version of versions) {
    const bin = join(prefix, "Cellar", name, version, "bin")
    mkdirSync(bin, { recursive: true })
    if (withBinary.includes(version)) writeFileSync(join(bin, name), "#!/bin/sh\n", { mode: 0o755 })
  }
  mkdirSync(join(prefix, "bin"), { recursive: true })
  return prefix
}

function spec(prefix: string, name: string): KegBinary {
  return { name, link: join(prefix, "bin", name), cellar: join(prefix, "Cellar", name) }
}

/** lstat-based: true for a dangling symlink, unlike existsSync. */
function present(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch {
    return false
  }
}

const target = (path: string) => readlinkSync(path)

describe("kegBinary", () => {
  test("picks the newest version by numeric order, not string order", () => {
    const prefix = fakePrefix("node", ["1.9.0", "1.10.0", "0.9.0"])
    expect(kegBinary(spec(prefix, "node"))).toBe(join(prefix, "Cellar", "node", "1.10.0", "bin", "node"))
  })

  test("skips a keg version that lost its executable", () => {
    const prefix = fakePrefix("cloudflared", ["2026.10.0", "2026.11.1"], ["2026.10.0"])
    expect(kegBinary(spec(prefix, "cloudflared"))).toBe(
      join(prefix, "Cellar", "cloudflared", "2026.10.0", "bin", "cloudflared"),
    )
  })

  test("returns null when the keg is gone", () => {
    expect(kegBinary(spec(scratch(), "cloudflared"))).toBeNull()
  })
})

describe("healBinaries", () => {
  test("relinks a missing binary to the newest keg, then stays quiet", () => {
    const prefix = fakePrefix("cloudflared", ["2026.10.0", "2026.11.1"])
    const link = spec(prefix, "cloudflared")
    const first = healBinaries([link])
    expect(first).toHaveLength(1)
    expect(first[0]).toContain("relinked ->")
    expect(target(link.link)).toBe(join(prefix, "Cellar", "cloudflared", "2026.11.1", "bin", "cloudflared"))
    expect(healBinaries([link])).toHaveLength(0)
  })

  test("replaces a dangling link left behind by a keg upgrade", () => {
    const prefix = fakePrefix("node", ["26.11.1"])
    const link = spec(prefix, "node")
    symlinkSync(join(prefix, "Cellar", "node", "25.0.0", "bin", "node"), link.link)
    expect(existsSync(link.link)).toBe(false)
    const actions = healBinaries([link])
    expect(actions).toHaveLength(1)
    expect(target(link.link)).toBe(join(prefix, "Cellar", "node", "26.11.1", "bin", "node"))
  })

  test("reports a missing keg instead of writing a broken link", () => {
    const prefix = scratch()
    const actions = healBinaries([spec(prefix, "cloudflared")])
    expect(actions).toEqual(["cloudflared missing, no keg provides it"])
    expect(present(join(prefix, "bin", "cloudflared"))).toBe(false)
  })

  test("never writes the production audit log", () => {
    // The helpers used to log their actions themselves, so every unit run
    // appended fake "recreated"/"relinked" claims to ~/Library/Logs/dsh-heal.log.
    const audit = join(process.env.HOME ?? "", "Library/Logs/dsh-heal.log")
    const before = existsSync(audit) ? statSync(audit).size : -1
    healBinaries([spec(fakePrefix("node", ["26.11.1"]), "node")])
    expect(existsSync(audit) ? statSync(audit).size : -1).toBe(before)
  })

  test("leaves a resolving link alone, even when a newer keg exists", () => {
    const prefix = fakePrefix("node", ["26.11.1", "26.12.0"])
    const link = spec(prefix, "node")
    symlinkSync(join(prefix, "Cellar", "node", "26.11.1", "bin", "node"), link.link)
    expect(healBinaries([link])).toHaveLength(0)
    expect(target(link.link)).toBe(join(prefix, "Cellar", "node", "26.11.1", "bin", "node"))
  })
})
