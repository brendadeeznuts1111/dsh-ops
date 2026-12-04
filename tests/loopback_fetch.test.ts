import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { loopbackFetch } from "../scripts/loopback.ts"

let server: ReturnType<typeof Bun.serve>
const saved = {
  HTTP_PROXY: process.env.HTTP_PROXY,
  NO_PROXY: process.env.NO_PROXY,
}

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname
      if (path === "/redirect") {
        return new Response(null, { status: 302, headers: { location: "/" } })
      }
      if (path === "/slow") return new Promise<Response>(() => {})
      return new Response("ok")
    },
  })
})

afterAll(() => {
  server.stop(true)
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

describe("loopbackFetch", () => {
  test("reaches the local origin even when a broken proxy is configured", async () => {
    // Bun reads proxy variables on every fetch call; proxy: false must win.
    process.env.HTTP_PROXY = "http://127.0.0.1:9"
    process.env.NO_PROXY = ""

    const response = await loopbackFetch(server.url.href)
    expect(response.status).toBe(200)
    expect(await response.text()).toBe("ok")
  })

  test("does not follow redirects — callers need the origin's own status", async () => {
    const response = await loopbackFetch(`${server.url.href}redirect`)
    expect(response.status).toBe(302)
  })

  test("rejects when the deadline passes", async () => {
    await expect(loopbackFetch(`${server.url.href}slow`, 50)).rejects.toThrow()
  })
})
