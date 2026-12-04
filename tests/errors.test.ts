import { describe, expect, test } from "bun:test"
import { HintedError, absurd, annotate, describeError, errorCode, errorHeadline, errorHint, errorMessage, redact } from "../scripts/errors.ts"

describe("errorMessage", () => {
  test("uses the message of a real Error", () => {
    expect(errorMessage(new Error("boom"))).toBe("boom")
  })

  test("falls back to the name when an Error has no message", () => {
    expect(errorMessage(new TypeError(""))).toBe("TypeError")
  })

  test("handles throws that are not Errors", () => {
    expect(errorMessage("plain string")).toBe("plain string")
    expect(errorMessage("")).toBe("unknown error")
    expect(errorMessage(undefined)).toBe("unknown error")
    expect(errorMessage(null)).toBe("unknown error")
    expect(errorMessage(42)).toBe("42")
  })

  test("reads a message off an foreign object instead of printing [object Object]", () => {
    expect(errorMessage({ message: "from a rejected RPC" })).toBe("from a rejected RPC")
    expect(errorMessage({ code: "ENOENT" })).toBe("ENOENT")
  })

  test("keeps a cause chain, bounded", () => {
    const error = new Error("outer", { cause: new Error("inner") })
    expect(errorMessage(error)).toBe("outer (caused by inner)")
  })
})

describe("errorCode", () => {
  test("reads a Node errno code", () => {
    expect(errorCode(Object.assign(new Error("nope"), { code: "ENOENT" }))).toBe("ENOENT")
  })

  test("is undefined when there is no code", () => {
    expect(errorCode(new Error("x"))).toBeUndefined()
    expect(errorCode("x")).toBeUndefined()
  })
})

describe("hints", () => {
  test("a HintedError exposes its hint and describeError prints it", () => {
    const error = new HintedError("token missing", "set CLOUDFLARE_DNS_TOKEN in ~/.cloudflared/dsh-deploy.env")
    expect(errorHint(error)).toBe("set CLOUDFLARE_DNS_TOKEN in ~/.cloudflared/dsh-deploy.env")
    expect(describeError(error)).toContain("hint: set CLOUDFLARE_DNS_TOKEN")
  })

  test("describeError is just the message when there is no hint", () => {
    expect(describeError(new Error("plain"))).toBe("plain")
    expect(errorHint(new Error("plain"))).toBeUndefined()
  })
})

describe("errorHeadline", () => {
  test("keeps only the first line of a multi-line message", () => {
    expect(errorHeadline(new Error("first\nsecond"))).toBe("first")
  })

  test("normalizes a non-Error throw instead of printing undefined", () => {
    expect(errorHeadline(undefined, "failed")).toBe("unknown error")
    expect(errorHeadline("", "failed")).toBe("unknown error")
  })

  test("uses the fallback when the first line is blank", () => {
    expect(errorHeadline(new Error("   \nsecond"), "failed")).toBe("failed")
  })
})

describe("AggregateError", () => {
  test("joins up to three sub-errors and counts the rest", () => {
    const error = new AggregateError([new Error("a"), new Error("b"), new Error("c"), new Error("d")], "many")
    expect(errorMessage(error)).toBe("many: a; b; c (+1 more)")
  })

  test("an empty aggregate still reads as an error", () => {
    expect(errorMessage(new AggregateError([], ""))).toBe("aggregate error")
  })
})

describe("annotate", () => {
  test("adds a hint while keeping the original as cause", () => {
    const root = new Error("root")
    const wrapped = annotate(root, "set the token")
    expect(wrapped.hint).toBe("set the token")
    expect(wrapped.cause).toBe(root)
    expect(describeError(wrapped)).toContain("hint: set the token")
  })

  test("accepts a replacement message", () => {
    const wrapped = annotate(new Error("low-level"), "retry", "upload failed")
    expect(wrapped.message).toBe("upload failed")
    expect(wrapped.cause).toBeInstanceOf(Error)
  })
})

describe("redact", () => {
  test("masks a launch token in a URL", () => {
    expect(redact("GET https://dsh.bookdeskops.com/?token=abc123_-x failed"))
      .toBe("GET https://dsh.bookdeskops.com/?token=<redacted> failed")
  })

  test("masks an access client secret header and a bearer token", () => {
    expect(redact("CF-Access-Client-Secret: 9e44secret")).toBe("CF-Access-Client-Secret: <redacted>")
    expect(redact("Authorization: Bearer abc.def.ghi")).toBe("Authorization: Bearer <redacted>")
  })

  test("masks env-style token assignments and client_secret JSON", () => {
    expect(redact("CLOUDFLARE_DNS_TOKEN=abc123")).toBe("CLOUDFLARE_DNS_TOKEN=<redacted>")
    expect(redact('{"client_secret":"shhh"}')).toBe('{"client_secret":"<redacted>"}')
  })

  test("leaves ordinary text alone", () => {
    expect(redact("tunnel healthy with 4 connections")).toBe("tunnel healthy with 4 connections")
  })
})

describe("errorMessage redaction", () => {
  test("a thrown URL never carries the token to a log", () => {
    expect(errorMessage(new Error("fetch failed for https://dsh/?token=leak"))).toBe("fetch failed for https://dsh/?token=<redacted>")
  })
})

describe("absurd", () => {
  test("throws with the unhandled value", () => {
    expect(() => absurd("nope" as never)).toThrow(/unhandled variant: "nope"/)
  })
})
