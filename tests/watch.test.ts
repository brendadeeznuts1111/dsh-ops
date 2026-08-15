import { describe, expect, test } from "bun:test"
import { parseLsRemote } from "../watch.ts"

const sample = [
  "47f943859bef60e4160492346772ded9b24f765a\trefs/heads/master",
  "ed867055d0dc2ccffb4a5a373221028ee41f5e41\trefs/heads/preview/local-access",
].join("\n")

describe("parseLsRemote", () => {
  test("returns the sha for an exact ref", () => {
    expect(parseLsRemote(sample, "refs/heads/master")).toBe(
      "47f943859bef60e4160492346772ded9b24f765a",
    )
  })

  test("does not match a prefix of another ref", () => {
    expect(parseLsRemote(sample, "refs/heads/preview/local-access")).toBe(
      "ed867055d0dc2ccffb4a5a373221028ee41f5e41",
    )
  })

  test("throws when the ref is absent", () => {
    expect(() => parseLsRemote(sample, "refs/heads/missing")).toThrow("missing")
  })
})
