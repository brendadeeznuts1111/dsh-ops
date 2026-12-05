import { describe, expect, test } from "bun:test"
import { formatReport } from "../deliver.ts"
import { parseLsRemote, type Snapshot } from "../watch.ts"

const sample = ["47f943859bef60e4160492346772ded9b24f765a\trefs/heads/master", "ed867055d0dc2ccffb4a5a373221028ee41f5e41\trefs/heads/preview/local-access"].join("\n")

describe("parseLsRemote", () => {
  test("returns the sha for an exact ref", () => {
    expect(parseLsRemote(sample, "refs/heads/master")).toBe("47f943859bef60e4160492346772ded9b24f765a")
  })

  test("does not match a prefix of another ref", () => {
    expect(parseLsRemote(sample, "refs/heads/preview/local-access")).toBe("ed867055d0dc2ccffb4a5a373221028ee41f5e41")
  })

  test("throws when the ref is absent", () => {
    expect(() => parseLsRemote(sample, "refs/heads/missing")).toThrow("missing")
  })
})

describe("plugin", () => {
  test("exports a Cordis function plugin with tools and config", async () => {
    const plugin = await import("../plugin.ts")
    expect(plugin.name).toBe("official-watch")
    expect(plugin.inject).toEqual(["tools", "systemPrompt", "agents", "typert"])
    expect(typeof plugin.apply).toBe("function")
    expect(plugin.Config).toBeDefined()
  })

  test("loads the whole plugin graph under Node type stripping (host runtime)", () => {
    const node = Bun.which("node")
    if (node === null) return
    const href = new URL("../plugin.ts", import.meta.url).href
    const proc = Bun.spawnSync(
      [
        node,
        "--input-type=module",
        "-e",
        [`const plugin = await import(${JSON.stringify(href)})`, `console.log(JSON.stringify({ name: plugin.name, hasApply: typeof plugin.apply, inject: plugin.inject }))`].join("\n"),
      ],
      { stdout: "pipe", stderr: "pipe" },
    )
    expect(proc.exitCode).toBe(0)
    expect(JSON.parse(proc.stdout.toString())).toEqual({
      name: "official-watch",
      hasApply: "function",
      inject: ["tools", "systemPrompt", "agents", "typert"],
    })
  })

  test("delivery auth path runs under Node (no Bun globals)", () => {
    const node = Bun.which("node")
    if (node === null) return
    const rpcHref = new URL("../rpc.ts", import.meta.url).href
    const tokenHref = new URL("../scripts/token.ts", import.meta.url).href
    const proc = Bun.spawnSync(
      [
        node,
        "--input-type=module",
        "-e",
        [
          `const { lastLoggedToken } = await import(${JSON.stringify(tokenHref)})`,
          `const { dshRpc } = await import(${JSON.stringify(rpcHref)})`,
          `const token = await lastLoggedToken()`,
          `console.log(JSON.stringify({ tokenType: token === undefined ? "undefined" : typeof token, hasRpc: typeof dshRpc }))`,
        ].join("\n"),
      ],
      { stdout: "pipe", stderr: "pipe" },
    )
    expect(proc.exitCode).toBe(0)
    const out = JSON.parse(proc.stdout.toString())
    expect(["string", "undefined"]).toContain(out.tokenType)
    expect(out.hasRpc).toBe("function")
  })
})

describe("formatReport", () => {
  test("asks the DeepSeek agent to rank a git move", () => {
    const prev: Snapshot = {
      checkedAt: "2026-08-15T00:00:00.000Z",
      officialMaster: "47f943859bef60e4160492346772ded9b24f765a",
      forkMaster: "47f943859bef60e4160492346772ded9b24f765a",
      previewLocalAccess: "ed867055d0dc2ccffb4a5a373221028ee41f5e41",
      npmDsh: "0.1.0-rc.6",
    }
    const next = { ...prev, officialMaster: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", checkedAt: "2026-08-15T19:00:00.000Z" }
    const text = formatReport(next, prev, ["officialMaster"])
    expect(text).toContain("CHANGED officialMaster 47f943859bef→aaaaaaaaaaaa")
    expect(text).toContain("Take only official git master")
  })
})
