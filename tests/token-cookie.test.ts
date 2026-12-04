import { describe, expect, test } from "bun:test"
import { cookieFacts } from "../scripts/token.ts"

const NOW = Date.parse("2026-11-18T10:00:00Z")

describe("cookieFacts", () => {
  test("reads Max-Age as the expiry, bound to the redemption authority", () => {
    const facts = cookieFacts(
      "dsh-auth-x=v1.abc; Max-Age=2592000; Path=/; HttpOnly; SameSite=Strict",
      "127.0.0.1:3080",
      NOW,
    )
    expect(facts?.authority).toBe("127.0.0.1:3080")
    expect(facts?.expiresAt).toBe(new Date(NOW + 2_592_000_000).toISOString())
    expect(facts?.daysLeft).toBe(30)
  })

  test("reads an absolute Expires attribute", () => {
    const facts = cookieFacts(
      "dsh-auth-x=v1.abc; Path=/; Expires=Fri, 18 Dec 2026 16:24:03 GMT",
      "dsh.bookdeskops.com",
      NOW,
    )
    expect(facts?.expiresAt).toBe("2026-12-18T16:24:03.000Z")
    expect(facts?.daysLeft).toBe(30)
  })

  test("returns undefined when the response states no expiry", () => {
    expect(cookieFacts("dsh-auth-x=v1.abc; Path=/; HttpOnly", "127.0.0.1:3080", NOW)).toBeUndefined()
  })

  test("never decodes the signed payload, so an opaque value cannot throw", () => {
    const facts = cookieFacts("dsh-auth-x=v1.%%%not-base64%%%; Max-Age=86400", "h", NOW)
    expect(facts?.daysLeft).toBe(1)
  })

  test("clamps an already-expired cookie at zero days", () => {
    expect(cookieFacts("dsh-auth-x=v1.abc; Max-Age=0", "h", NOW)?.daysLeft).toBe(0)
  })
})
