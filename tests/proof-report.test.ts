import { describe, expect, test } from "bun:test"
import { escapeHtml, renderReport } from "../scripts/proof-report.ts"

const meta = { at: "2026-11-24T22:10:13Z", bun: "1.4.5", repo: "11c4e21", daemon: "Bun v1.4.4 (arm64-darwin)" }

describe("proof report rendering", () => {
  test("renders counts and every check name", () => {
    const html = renderReport({
      meta,
      pass: 2,
      fail: 0,
      results: [
        { status: "PASS", name: "bun run verify", detail: "128 pass" },
        { status: "PASS", name: "desk bridge", detail: "2 targets" },
      ],
    })
    expect(html).toContain("All checks passed")
    expect(html).toContain("bun run verify")
    expect(html).toContain("desk bridge")
    expect(html).toContain("2 pass · 0 fail")
    expect(html).toContain(meta.repo)
    expect(html).toContain(meta.daemon)
  })

  test("a failing run is labelled and counted", () => {
    const html = renderReport({
      meta,
      pass: 1,
      fail: 1,
      results: [
        { status: "PASS", name: "ok check", detail: "" },
        { status: "FAIL", name: "bad check", detail: "exit 2" },
      ],
    })
    expect(html).toContain("1 failed")
    expect(html).toContain("1 pass · 1 fail")
  })

  test("details are escaped, so a failing command cannot inject markup", () => {
    expect(escapeHtml('<script>alert("x")</script>')).toBe('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;')
    const html = renderReport({
      meta,
      pass: 0,
      fail: 1,
      results: [{ status: "FAIL", name: "x", detail: '<img src=x onerror="boom">' }],
    })
    expect(html).not.toContain("<img src=x")
    expect(html).toContain("&lt;img")
  })

  test("the unproven section always ships with the report", () => {
    const html = renderReport({ meta, pass: 0, fail: 0, results: [] })
    expect(html).toContain("Not proven here")
    expect(html).toContain("Desktop profile boot")
    expect(html).toContain("CI on ubuntu")
  })
})
