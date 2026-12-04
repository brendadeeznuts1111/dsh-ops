import { describe, expect, test } from "bun:test"
import {
  classifyLevel,
  groupSignatures,
  incidentWindows,
  matches,
  parseDuration,
  parseLogArgs,
  parseLogLine,
  parseSince,
  readNewLines,
  signature,
} from "../scripts/logs.ts"

describe("parseSince", () => {
  const now = Date.parse("2026-12-04T00:00:00Z")

  test("reads durations in seconds, minutes, hours and days", () => {
    expect(parseSince("90s", now)?.toISOString()).toBe("2026-12-03T23:58:30.000Z")
    expect(parseSince("2h", now)?.toISOString()).toBe("2026-12-03T22:00:00.000Z")
    expect(parseSince("1d", now)?.toISOString()).toBe("2026-12-03T00:00:00.000Z")
  })

  test("reads an ISO timestamp", () => {
    expect(parseSince("2026-12-03T20:00:00Z", now)?.toISOString()).toBe("2026-12-03T20:00:00.000Z")
  })

  test("returns null for junk", () => {
    expect(parseSince("yesterday", now)).toBeNull()
    expect(parseSince("2 hours", now)).toBeNull()
  })
})

describe("parseLogLine", () => {
  test("parses the tunnel's RFC 3339 + level token", () => {
    const record = parseLogLine("tunnel-err", "2026-12-04T02:36:16Z INF Retrying connection in up to 2s connIndex=1")
    expect(record.at?.toISOString()).toBe("2026-12-04T02:36:16.000Z")
    expect(record.level).toBe("info")
    expect(record.message).toBe("Retrying connection in up to 2s connIndex=1")
  })

  test("parses heal's prefixed lines and classifies downtime as error", () => {
    const rotated = parseLogLine("heal", "2026-12-04T02:40:05.658Z heal: token rotated — existing cookies stay valid")
    expect(rotated.level).toBe("info")
    expect(rotated.message).toBe("heal: token rotated — existing cookies stay valid")
    expect(parseLogLine("heal", "2026-12-04T02:36:18.459Z heal: web still down").level).toBe("error")
  })

  test("parses Chromium's bracketed timestamp and level", () => {
    const now = new Date("2026-12-04T00:00:00Z")
    const record = parseLogLine("web-err", "[1203/203026.035165:ERROR:electron/shell/common/mac/codesign_util.cc:79] task_name_for_pid: (os/kern) failure (5)", now)
    expect(record.level).toBe("error")
    expect(record.at?.getMonth()).toBe(11)
    expect(record.message).toContain("task_name_for_pid")
  })

  test("redacts a launch token that appears in an untimestamped line", () => {
    const record = parseLogLine("web-out", "dsh web: https://dsh.bookdeskops.com/?token=secret_value")
    expect(record.at).toBeNull()
    expect(record.message).toBe("dsh web: https://dsh.bookdeskops.com/?token=<redacted>")
  })
})

describe("classifyLevel", () => {
  test("warns on skipped bundles and errors on missing modules", () => {
    expect(classifyLevel("web-err", 'dsh: skipping profile bundle "x"')).toBe("warn")
    expect(classifyLevel("web-err", "Error: Cannot find module 'js-yaml'")).toBe("error")
  })
})

describe("matches", () => {
  const record = { source: "heal" as const, at: new Date("2026-12-04T02:00:00Z"), level: "error" as const, message: "web still down" }

  test("filters by source, level and case-insensitive substring", () => {
    expect(matches(record, { sources: ["heal"], level: "error", pattern: "STILL" })).toBe(true)
    expect(matches(record, { sources: ["tunnel-err"] })).toBe(false)
    expect(matches(record, { level: "info" })).toBe(false)
  })

  test("filters by regex and since", () => {
    expect(matches(record, { regex: /still\s+down/ })).toBe(true)
    expect(matches(record, { since: new Date("2026-12-04T01:00:00Z") })).toBe(true)
    expect(matches(record, { since: new Date("2026-12-04T03:00:00Z") })).toBe(false)
  })

  test("since excludes records with no timestamp", () => {
    expect(matches({ ...record, at: null }, { since: new Date("2026-12-04T01:00:00Z") })).toBe(false)
  })
})

describe("parseLogArgs", () => {
  test("accepts the documented flags", () => {
    const parsed = parseLogArgs(["still down", "--since", "2h", "--level", "error", "--source", "heal,tunnel-err", "--json"])
    expect(parsed.ok).toBe(true)
  })

  test("rejects a bad duration, level, source, flag and regex", () => {
    expect(parseLogArgs(["--since", "yesterday"]).ok).toBe(false)
    expect(parseLogArgs(["--level", "loud"]).ok).toBe(false)
    expect(parseLogArgs(["--source", "nope"]).ok).toBe(false)
    expect(parseLogArgs(["--nope"]).ok).toBe(false)
    expect(parseLogArgs(["--regex"]).ok).toBe(false)
  })

  test("rejects mixing --json and --count", () => {
    expect(parseLogArgs(["--json", "--count"]).ok).toBe(false)
  })
})

describe("parseDuration", () => {
  test("reads a duration to milliseconds", () => {
    expect(parseDuration("90s")).toBe(90_000)
    expect(parseDuration("5m")).toBe(300_000)
    expect(parseDuration("2h")).toBe(7_200_000)
    expect(parseDuration("bad")).toBeNull()
  })
})

describe("signature", () => {
  test("collapses the parts that differ between otherwise identical lines", () => {
    const a = signature('error="stream 1769 canceled by remote" connIndex=0 ip=2606:4700:a8::9')
    const b = signature('error="stream 1777 canceled by remote" connIndex=1 ip=2606:4700:a0::4')
    expect(a).toBe(b)
  })

  test("replaces URLs, IPv4, quoted values, hex and numbers", () => {
    expect(signature('GET https://x.test/a?token=1 from 10.0.0.1 said "hi" at 0xdeadbeef after 42 tries'))
      .toBe('GET <url> from <ip> said "<value>" at <hex> after # tries')
  })
})

describe("groupSignatures", () => {
  const record = (message: string, at: string, source: "heal" | "tunnel-err" = "heal", level: "info" | "error" = "info") =>
    ({ source, at: new Date(at), level, message })

  test("counts repeated shapes and tracks their span", () => {
    const groups = groupSignatures([
      record("stream 1 canceled", "2026-12-04T03:00:00Z"),
      record("stream 2 canceled", "2026-12-04T03:02:00Z", "tunnel-err", "error"),
      record("something else", "2026-12-04T03:05:00Z"),
    ])
    expect(groups[0]!.count).toBe(2)
    expect(groups[0]!.first?.toISOString()).toBe("2026-12-04T03:00:00.000Z")
    expect(groups[0]!.last?.toISOString()).toBe("2026-12-04T03:02:00.000Z")
    expect(groups[0]!.sources.sort()).toEqual(["heal", "tunnel-err"])
    expect(groups[0]!.levels.sort()).toEqual(["error", "info"])
  })

  test("sorts by count descending", () => {
    const groups = groupSignatures([record("a 1", "2026-12-04T03:00:00Z"), record("b 1", "2026-12-04T03:00:00Z"), record("b 2", "2026-12-04T03:00:00Z")])
    expect(groups.map((g) => g.count)).toEqual([2, 1])
  })
})

describe("incidentWindows", () => {
  const record = (at: string) => ({ source: "tunnel-err" as const, at: new Date(at), level: "error" as const, message: "stream 1 canceled" })

  test("splits bursts separated by more than the gap", () => {
    const windows = incidentWindows([
      record("2026-12-04T03:00:00Z"),
      record("2026-12-04T03:01:00Z"),
      record("2026-12-04T03:10:00Z"),
    ], 5 * 60_000)
    expect(windows).toHaveLength(2)
    expect(windows[0]!.count).toBe(2)
    expect(windows[1]!.count).toBe(1)
  })

  test("ignores records without a timestamp", () => {
    expect(incidentWindows([{ source: "web-err", at: null, level: "error", message: "x" }], 60_000)).toEqual([])
  })
})

describe("parseLogArgs aggregation flags", () => {
  test("--top defaults to ten and accepts a count", () => {
    const plain = parseLogArgs(["--top"])
    const three = parseLogArgs(["--top", "3"])
    expect(plain.ok && plain.options.top).toBe(10)
    expect(three.ok && three.options.top).toBe(3)
  })

  test("--window takes a duration", () => {
    const parsed = parseLogArgs(["--window", "5m"])
    expect(parsed.ok && parsed.options.windowMs).toBe(300_000)
    expect(parseLogArgs(["--window", "soon"]).ok).toBe(false)
  })

  test("rejects conflicting reports", () => {
    expect(parseLogArgs(["--top", "--window", "5m"]).ok).toBe(false)
    expect(parseLogArgs(["--count", "--top"]).ok).toBe(false)
  })
})

describe("readNewLines", () => {
  test("returns complete lines and the offset after the last newline", () => {
    const text = "a\nb\n"
    expect(readNewLines(text, 0)).toEqual({ lines: ["a", "b"], offset: 4 })
  })

  test("leaves a partial trailing line for the next poll", () => {
    expect(readNewLines("a\nb\npart", 0)).toEqual({ lines: ["a", "b"], offset: 4 })
    expect(readNewLines("a\nb\npart\n", 0)).toEqual({ lines: ["a", "b", "part"], offset: 9 })
  })

  test("reads only what was appended", () => {
    expect(readNewLines("old\nnew\n", 4)).toEqual({ lines: ["new"], offset: 8 })
  })

  test("resets when the file shrank (launchd recreated it)", () => {
    expect(readNewLines("fresh\n", 999)).toEqual({ lines: ["fresh"], offset: 6 })
  })
})

describe("parseLogArgs follow", () => {
  test("accepts --follow with filters", () => {
    const parsed = parseLogArgs(["--follow", "--source", "heal", "--level", "error"])
    expect(parsed.ok && parsed.options.follow).toBe(true)
  })

  test("refuses follow combined with one-shot reports", () => {
    expect(parseLogArgs(["--follow", "--top"]).ok).toBe(false)
    expect(parseLogArgs(["--follow", "--window", "5m"]).ok).toBe(false)
    expect(parseLogArgs(["--follow", "--count"]).ok).toBe(false)
  })
})
