import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { tunnelReadyConnections } from "../scripts/heal.ts"

let server: ReturnType<typeof Bun.serve>

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      if (path === "/ready") {
        return Response.json({ status: 200, readyConnections: 4, connectorId: "conn-1" })
      }
      if (path === "/zero") return Response.json({ status: 200, readyConnections: 0 })
      if (path === "/malformed") return Response.json({ status: 200 })
      return new Response("unavailable", { status: 503 })
    },
  })
})

afterAll(() => {
  server.stop(true)
})

describe("tunnelReadyConnections", () => {
  test("reports the connector count cloudflared publishes", async () => {
    expect(await tunnelReadyConnections(`${server.url.href}ready`)).toBe(4)
  })

  test("reports zero rather than treating it as healthy", async () => {
    expect(await tunnelReadyConnections(`${server.url.href}zero`)).toBe(0)
  })

  test("returns null for a body without the field, so the caller restarts", async () => {
    expect(await tunnelReadyConnections(`${server.url.href}malformed`)).toBeNull()
  })

  test("returns null for a non-200 metrics answer", async () => {
    expect(await tunnelReadyConnections(`${server.url.href}boom`)).toBeNull()
  })

  test("returns null when nothing listens on the metrics port", async () => {
    expect(await tunnelReadyConnections("http://127.0.0.1:9/ready", 300)).toBeNull()
  })
})
