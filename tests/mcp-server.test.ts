/**
 * Integration test for scripts/mcp.ts: drives the real stdio transport
 * with a full initialize → tools/list → tools/call session and asserts
 * the JSON-RPC 2.0 wire behavior. The dsh_health call hits launchctl and
 * the local origin probe, both safe/read-only.
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, test } from "bun:test"

type RpcResponse = {
  jsonrpc: "2.0"
  id: number | string | null
  result?: Record<string, unknown>
  error?: { code: number; message: string }
}

const SERVER = new URL("../scripts/mcp.ts", import.meta.url).pathname

function session(input: string): RpcResponse[] {
  // Bun.spawnSync stdin takes 'inherit' | 'pipe' | Bun.file(path) — feed via temp file.
  const dir = mkdtempSync(join(tmpdir(), "dsh-ops-mcp-"))
  const stdinPath = join(dir, "input.jsonl")
  writeFileSync(stdinPath, input)
  try {
    const proc = Bun.spawnSync([process.execPath, "run", SERVER], {
      stdin: Bun.file(stdinPath),
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, HOME: process.env.HOME ?? Bun.env.HOME ?? "" },
    })
    expect(proc.exitCode, proc.stderr.toString()).toBe(0)
    return proc.stdout
      .toString()
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as RpcResponse)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe("dsh-ops mcp server", () => {
  test("initialize negotiates a known protocol version", () => {
    const [hello] = session(
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }) + "\n",
    )
    expect(hello.error).toBeUndefined()
    expect(hello.result?.protocolVersion).toBe("2025-06-18")
    expect(hello.result?.serverInfo).toMatchObject({ name: "dsh-ops" })
    expect(hello.result?.capabilities).toMatchObject({ tools: {} })
  })

  test("unknown protocol version falls back, unknown method errors", () => {
    const [fallback, missing] = session(
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "1999-01-01" } }) + "\n" +
      JSON.stringify({ jsonrpc: "2.0", id: 2, method: "resources/list" }) + "\n",
    )
    expect(fallback.result?.protocolVersion).toBe("2025-06-18")
    expect(missing.error).toMatchObject({ code: -32601 })
  })

  test("tools/list advertises the three control-plane tools", () => {
    const [list] = session(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) + "\n")
    const tools = list.result?.tools as Array<{ name: string; inputSchema: object }>
    expect(tools.map((tool) => tool.name)).toEqual(["dsh_health", "dsh_restart", "dsh_watch_now", "dsh_token"])
    for (const tool of tools) expect(tool.inputSchema).toMatchObject({ type: "object" })
  })

  test("tools/call dsh_health returns launchd-backed health shape", () => {
    const [call] = session(
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "dsh_health", arguments: {} } }) + "\n",
    )
    expect(call.error).toBeUndefined()
    expect(call.result?.isError).toBeUndefined()
    const health = call.result?.structuredContent as {
      checkedAt: string
      healthy: boolean
      origin: { up: boolean }
      webService: { loaded: boolean; label: string }
      tunnelService: { loaded: boolean }
      verdict: "HEALTHY" | "DEGRADED"
      status: { verdict: string; checkedAt: string; machine: { bun: string }; rows: Array<{ component: string; ok: boolean; data?: unknown }> }
    }
    expect(health.webService).toMatchObject({ label: "com.nolarose.dsh-web" })
    expect(typeof health.healthy).toBe("boolean")
    expect(health.origin).toHaveProperty("verdict")
    expect(typeof health.tunnelService.loaded).toBe("boolean")
    // One structured report backs both `ops status --json` and this tool.
    expect(health.status.verdict).toBe(health.verdict)
    expect(health.status.checkedAt).toBe(health.checkedAt)
    expect(health.status.machine.bun).toMatch(/^\d+\.\d+\.\d+/u)
    const components = health.status.rows.map(row => row.component)
    expect(components).toContain("origin :3080")
    expect(components).toContain("bun fleet floors")
    for (const row of health.status.rows) expect(typeof row.ok).toBe("boolean")
    // Protocol-only stdout: the text content mirrors the structured payload.
    const [text] = (call.result?.content as Array<{ type: string; text: string }>).map((part) => part.text)
    expect(JSON.parse(text)).toMatchObject({ checkedAt: health.checkedAt })
  })

  test("notifications stay silent and tool errors come back as results", () => {
    const responses = session(
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n" +
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "dsh_nope", arguments: {} } }) + "\n",
    )
    expect(responses).toHaveLength(1) // notification produced no response line
    expect(responses[0].result).toMatchObject({ isError: true })
    const [text] = (responses[0].result?.content as Array<{ type: string; text: string }>).map((part) => part.text)
    expect(text).toContain("unknown tool")
  })
})
