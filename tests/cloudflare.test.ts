import { describe, expect, test } from "bun:test"
import {
  CloudflareApiError,
  accessGaps,
  parseDnsRecord,
  parseEnvelope,
  apiHint,
  checkTunnelRecord,
  classifyEdgeResponse,
  classifyFenceStatus,
  classifyUpgrade,
  coveredByApp,
  dormantTokens,
  gapSeverity,
  parseStatusLine,
  diffIngress,
  durationSeconds,
  parseEnvFile,
  readLocalIngress,
  remoteIngress,
  type IngressRule,
} from "../scripts/cloudflare.ts"

const RENDERED = `# Rendered by scripts/render-deploy.ts (install.sh). Edit the .template, not this file.
tunnel: 3b081e1e-9bd7-4f6e-b953-084940fa0503
credentials-file: /Users/nolarose/.cloudflared/3b081e1e-9bd7-4f6e-b953-084940fa0503.json
no-autoupdate: true
ingress:
  - hostname: dsh.bookdeskops.com
    service: http://127.0.0.1:3080
    originRequest:
      noHappyEyeballs: true
      connectTimeout: 10s
      tcpKeepAlive: 30s
      keepAliveTimeout: 90s
      httpHostHeader: dsh.bookdeskops.com
  - service: http_status:404
`

describe("parseEnvFile", () => {
  test("reads plain, quoted and exported assignments", () => {
    expect(parseEnvFile(["# comment", "", "CLOUDFLARE_ACCOUNT_ID=abc123", 'CF_ACCESS_CLIENT_SECRET="s3cr3t=with=equals"', "export CF_ACCESS_CLIENT_ID=xyz.access"].join("\n"))).toEqual({
      CLOUDFLARE_ACCOUNT_ID: "abc123",
      CF_ACCESS_CLIENT_SECRET: "s3cr3t=with=equals",
      CF_ACCESS_CLIENT_ID: "xyz.access",
    })
  })

  test("ignores lines without an assignment", () => {
    expect(parseEnvFile("just a line\n=nokey\n")).toEqual({})
  })
})

describe("durationSeconds", () => {
  test("normalizes cloudflared durations and the API's numbers to seconds", () => {
    expect(durationSeconds("10s")).toBe(10)
    expect(durationSeconds("1m30s")).toBe(90)
    expect(durationSeconds(10)).toBe(10)
  })

  test("keeps booleans and opaque values intact", () => {
    expect(durationSeconds("true")).toBe(true)
    expect(durationSeconds("dsh.bookdeskops.com")).toBe("dsh.bookdeskops.com")
  })
})

describe("readLocalIngress", () => {
  test("parses the rendered template into rules with normalized origin options", () => {
    const parsed = readLocalIngress(RENDERED)
    expect(parsed.tunnel).toBe("3b081e1e-9bd7-4f6e-b953-084940fa0503")
    expect(parsed.ingress).toEqual([
      {
        hostname: "dsh.bookdeskops.com",
        service: "http://127.0.0.1:3080",
        origin: {
          noHappyEyeballs: true,
          connectTimeout: 10,
          tcpKeepAlive: 30,
          keepAliveTimeout: 90,
          httpHostHeader: "dsh.bookdeskops.com",
        },
      },
      { service: "http_status:404", origin: {} },
    ])
  })

  test("fails loudly on a shape it was not built for", () => {
    expect(() => readLocalIngress("ingress:\n  - hostname: x\n    unknownKey: y\n")).toThrow(/unknown key/)
    expect(() => readLocalIngress("ingress:\n  - hostname: x\n")).toThrow(/without a service/)
  })
})

describe("remoteIngress", () => {
  test("normalizes the API's config shape to the local shape", () => {
    expect(
      remoteIngress({
        ingress: [
          {
            hostname: "dsh.bookdeskops.com",
            service: "http://127.0.0.1:3080",
            originRequest: { connectTimeout: 10, noHappyEyeballs: true, httpHostHeader: "dsh.bookdeskops.com" },
          },
          { service: "http_status:404", originRequest: {} },
        ],
      }),
    ).toEqual([
      {
        hostname: "dsh.bookdeskops.com",
        service: "http://127.0.0.1:3080",
        origin: { connectTimeout: 10, noHappyEyeballs: true, httpHostHeader: "dsh.bookdeskops.com" },
      },
      { service: "http_status:404", origin: {} },
    ])
  })

  test("returns no rules for an unmanaged tunnel", () => {
    expect(remoteIngress({})).toEqual([])
    expect(remoteIngress(null)).toEqual([])
  })
})

describe("diffIngress", () => {
  const local: IngressRule[] = [
    {
      hostname: "dsh.bookdeskops.com",
      service: "http://127.0.0.1:3080",
      origin: { connectTimeout: 10, tcpKeepAlive: 30, keepAliveTimeout: 90 },
    },
  ]

  test("reports options the remote side does not carry", () => {
    const remote = remoteIngress({ ingress: [{ hostname: "dsh.bookdeskops.com", service: "http://127.0.0.1:3080", originRequest: { connectTimeout: 10 } }] })
    expect(diffIngress(local, remote)).toEqual([
      { rule: "dsh.bookdeskops.com", field: "originRequest.tcpKeepAlive", local: 30, remote: null },
      { rule: "dsh.bookdeskops.com", field: "originRequest.keepAliveTimeout", local: 90, remote: null },
    ])
  })

  test("reports nothing when the two sides agree, including duration spelling", () => {
    const remote = remoteIngress({
      ingress: [{ hostname: "dsh.bookdeskops.com", service: "http://127.0.0.1:3080", originRequest: { connectTimeout: 10, tcpKeepAlive: 30, keepAliveTimeout: 90 } }],
    })
    expect(diffIngress(local, remote)).toEqual([])
  })

  test("reports a rule missing from either side", () => {
    const differences = diffIngress(local, remoteIngress({ ingress: [{ service: "http_status:404" }] }))
    expect(differences).toContainEqual({ rule: "dsh.bookdeskops.com", field: "(rule)", local: "present", remote: null })
    expect(differences).toContainEqual({ rule: "http_status:404", field: "(rule)", local: null, remote: "present" })
  })
})

describe("classifyEdgeResponse", () => {
  test("a harness 401 through the tunnel is the delivered signal", () => {
    expect(classifyEdgeResponse(401, null)).toBe("origin")
    expect(classifyEdgeResponse(200, null)).toBe("origin")
    expect(classifyEdgeResponse(303, "./")).toBe("origin")
  })

  test("separates an Access redirect from an Access denial", () => {
    expect(classifyEdgeResponse(302, "https://factory-wager.cloudflareaccess.com/cdn-cgi/access/login/x")).toBe("access_login")
    expect(classifyEdgeResponse(302, "https://example.test/elsewhere")).toBe("unexpected")
    expect(classifyEdgeResponse(403, null)).toBe("access_denied")
  })

  test("treats Cloudflare origin errors as edge errors", () => {
    for (const status of [502, 503, 504, 520, 522, 530]) expect(classifyEdgeResponse(status, null)).toBe("edge_error")
  })
})

describe("parseStatusLine", () => {
  test("reads HTTP/1.0 and HTTP/1.1 status codes", () => {
    expect(parseStatusLine("HTTP/1.1 101 Switching Protocols")).toBe(101)
    expect(parseStatusLine("HTTP/1.0 404 Not Found")).toBe(404)
  })

  test("returns null for anything that is not an HTTP/1.x status line", () => {
    expect(parseStatusLine("HTTP/2 101")).toBeNull()
    expect(parseStatusLine("")).toBeNull()
    expect(parseStatusLine("garbage")).toBeNull()
  })
})

describe("classifyUpgrade", () => {
  test("a 101 is the only healthy handshake", () => {
    expect(classifyUpgrade(101)).toBe("upgraded")
    expect(classifyUpgrade(200)).toBe("unexpected")
  })

  test("separates a fence denial from an auth failure and a missing route", () => {
    expect(classifyUpgrade(403)).toBe("denied")
    expect(classifyUpgrade(401)).toBe("unauthorized")
    expect(classifyUpgrade(404)).toBe("missing")
  })

  test("a malformed handshake is unexpected, not a denial", () => {
    expect(classifyUpgrade(400)).toBe("unexpected")
  })
})

describe("classifyFenceStatus", () => {
  test("404 means the fence admitted the public authority", () => {
    expect(classifyFenceStatus(404)).toBe("admitted")
  })

  test("403 is the refused-authority failure, not a generic error", () => {
    expect(classifyFenceStatus(403)).toBe("denied")
  })

  test("401 and 5xx stay distinguishable", () => {
    expect(classifyFenceStatus(401)).toBe("unauthorized")
    expect(classifyFenceStatus(502)).toBe("unexpected")
  })
})

describe("checkTunnelRecord", () => {
  const tunnel = "3b081e1e-9bd7-4f6e-b953-084940fa0503"
  const good = { type: "CNAME", name: "dsh.bookdeskops.com", content: `${tunnel}.cfargotunnel.com`, proxied: true, ttl: 1 }

  test("accepts a proxied CNAME to this exact tunnel", () => {
    expect(checkTunnelRecord([good], "dsh.bookdeskops.com", tunnel).ok).toBe(true)
  })

  test("normalizes case and a trailing dot", () => {
    const record = { ...good, name: "DSH.BookDeskOps.com", content: `${tunnel}.cfargotunnel.com.` }
    expect(checkTunnelRecord([record], "dsh.bookdeskops.com", tunnel).ok).toBe(true)
  })

  test("rejects a CNAME to another tunnel", () => {
    const record = { ...good, content: "861b1f74-9574-49b1-8d88-0981192f47a7.cfargotunnel.com" }
    const check = checkTunnelRecord([record], "dsh.bookdeskops.com", tunnel)
    expect(check.ok).toBe(false)
    expect(check.reason).toMatch(/different tunnel/)
  })

  test("rejects an A/AAAA record, which bypasses the tunnel", () => {
    const record = { ...good, type: "AAAA", content: "100::" }
    const check = checkTunnelRecord([record], "dsh.bookdeskops.com", tunnel)
    expect(check.ok).toBe(false)
    expect(check.reason).toMatch(/not CNAME/)
  })

  test("rejects an unproxied CNAME and a missing record", () => {
    expect(checkTunnelRecord([{ ...good, proxied: false }], "dsh.bookdeskops.com", tunnel).ok).toBe(false)
    expect(checkTunnelRecord([], "dsh.bookdeskops.com", tunnel).reason).toMatch(/no record/)
  })
})

describe("accessGaps", () => {
  const rec = (type: string, name: string, content = "x", proxied = true) => ({ type, name, content, proxied, ttl: 1 })

  test("ignores mail and TXT records, which are not HTTP hosts", () => {
    const records = [rec("MX", "bookdeskops.com"), rec("TXT", "_dmarc.bookdeskops.com"), rec("CNAME", "dsh.bookdeskops.com")]
    expect(accessGaps(records, ["dsh.bookdeskops.com"]).map((r) => r.name)).toEqual([])
  })

  test("reports an HTTP hostname with no covering app", () => {
    const records = [rec("AAAA", "desk.bookdeskops.com"), rec("CNAME", "dsh.bookdeskops.com")]
    expect(accessGaps(records, ["dsh.bookdeskops.com"]).map((r) => r.name)).toEqual(["desk.bookdeskops.com"])
  })

  test("counts a path-scoped app as covering its host", () => {
    expect(coveredByApp("desk.bookdeskops.com", ["desk.bookdeskops.com/portal"])).toBe(true)
    expect(coveredByApp("desk.bookdeskops.com", ["portal.bookdeskops.com"])).toBe(false)
  })

  test("deduplicates multiple records for one hostname", () => {
    const records = [rec("A", "desk.bookdeskops.com"), rec("AAAA", "desk.bookdeskops.com")]
    expect(accessGaps(records, [])).toHaveLength(1)
  })
})

describe("dormantTokens", () => {
  const now = Date.parse("2026-12-04T00:00:00Z")
  const token = (over: Partial<{ name: string; status: string; lastUsedOn: string | null; expiresOn: string | null }>) => ({
    id: "t",
    name: "t",
    status: "active",
    lastUsedOn: null,
    expiresOn: null,
    ...over,
  })

  test("flags never-used active tokens without expiry", () => {
    expect(dormantTokens([token({ name: "never" })], now)).toHaveLength(1)
  })

  test("keeps recently used and expiring tokens", () => {
    const recent = token({ name: "recent", lastUsedOn: "2026-12-01T00:00:00Z" })
    const expiring = token({ name: "expiring", lastUsedOn: null, expiresOn: "2027-01-01T00:00:00Z" })
    const inactive = token({ name: "inactive", status: "disabled" })
    expect(dormantTokens([recent, expiring, inactive], now)).toEqual([])
  })

  test("flags a token last used beyond the window", () => {
    const old = token({ name: "old", lastUsedOn: "2026-08-01T00:00:00Z" })
    expect(dormantTokens([old], now).map((t) => t.name)).toEqual(["old"])
  })
})

describe("gapSeverity", () => {
  const rec = (type: string, content: string) => ({ type, name: "x.bookdeskops.com", content, proxied: true, ttl: 1 })

  test("a 2xx is proof the host is open", () => {
    expect(gapSeverity(rec("AAAA", "100::"), 200)).toBe("high")
  })

  test("an origin-backed CNAME stays medium even when GET 404s", () => {
    expect(gapSeverity(rec("CNAME", "3b081e1e-9bd7-4f6e-b953-084940fa0503.cfargotunnel.com"), 404)).toBe("medium")
  })

  test("a non-2xx placeholder or gated host drops to low", () => {
    expect(gapSeverity(rec("AAAA", "100::"), 401)).toBe("low")
    expect(gapSeverity(rec("CNAME", "example.com"), 404)).toBe("low")
  })
})

describe("CloudflareApiError", () => {
  test("carries the status and an actionable hint", () => {
    const error = new CloudflareApiError("/zones/z/dns_records", 403, "10000 Authentication error")
    expect(error.path).toBe("/zones/z/dns_records")
    expect(error.status).toBe(403)
    expect(error.detail).toBe("10000 Authentication error")
    expect(error.message).toContain("403")
    expect(error.hint).toMatch(/scope/)
    expect(error.hint).toMatch(/dsh-deploy\.env/)
  })

  test("loads under Node type stripping (host runtime)", () => {
    const node = Bun.which("node")
    if (node === null) return
    const href = new URL("../scripts/cloudflare.ts", import.meta.url).href
    const proc = Bun.spawnSync(
      [
        node,
        "--input-type=module",
        "-e",
        [
          `import { CloudflareApiError } from ${JSON.stringify(href)}`,
          `const error = new CloudflareApiError("/zones/z", 403, "denied")`,
          `console.log(JSON.stringify({ path: error.path, status: error.status, detail: error.detail, name: error.name }))`,
        ].join("\n"),
      ],
      { stdout: "pipe", stderr: "pipe" },
    )
    expect(proc.exitCode).toBe(0)
    expect(JSON.parse(proc.stdout.toString())).toEqual({
      path: "/zones/z",
      status: 403,
      detail: "denied",
      name: "CloudflareApiError",
    })
  })

  test("maps the statuses that need different actions", () => {
    expect(apiHint(404)).toMatch(/not found/)
    expect(apiHint(429)).toMatch(/rate limited/)
    expect(apiHint(502)).toMatch(/Cloudflare API is failing/)
    expect(apiHint(400, "9106 Authentication failed")).toMatch(/token was rejected/)
  })
})

describe("parseEnvelope", () => {
  test("accepts a well-formed envelope and normalizes error entries", () => {
    expect(parseEnvelope({ success: true, errors: [{ code: 1000, message: "x" }], result: [1] })).toEqual({ success: true, errors: [{ code: 1000, message: "x" }], result: [1] })
  })

  test("rejects a body that is not an object or lacks the envelope", () => {
    expect(() => parseEnvelope("nope")).toThrow(/not an object/)
    expect(() => parseEnvelope({ result: [] })).toThrow(/success\/errors envelope/)
  })
})

describe("parseDnsRecord", () => {
  test("accepts a row with the fields the audit acts on", () => {
    expect(parseDnsRecord({ type: "CNAME", name: "dsh.bookdeskops.com", content: "t.cfargotunnel.com", proxied: true, ttl: 1 })).toEqual({
      type: "CNAME",
      name: "dsh.bookdeskops.com",
      content: "t.cfargotunnel.com",
      proxied: true,
      ttl: 1,
    })
  })

  test("drops a row missing type/name/content and defaults the rest", () => {
    expect(parseDnsRecord({ type: "A" })).toBeNull()
    expect(parseDnsRecord({ type: "A", name: "x", content: "1.2.3.4" })).toEqual({ type: "A", name: "x", content: "1.2.3.4", proxied: false, ttl: 0 })
  })
})
