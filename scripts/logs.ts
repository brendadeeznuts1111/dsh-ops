/**
 * Search the deployment's logs without remembering four formats.
 *
 * The logs disagree on everything: the tunnel writes RFC 3339 and `INF/WRN/ERR`,
 * heal writes RFC 3339 with a `heal:` prefix, the harness writes Chromium's
 * `[MMDD/HHMMSS.micro:LEVEL:file]`, and `dsh-web.out.log` has no timestamps at
 * all — but it does hold live launch-token URLs, so every line this command
 * prints goes through `redact`.
 *
 *   bun run logs                          last 200 lines, all sources
 *   bun run logs "web still down"         substring search
 *   bun run logs --regex "pid \d+"        regular expression
 *   bun run logs --since 2h --level error errors from the last two hours
 *   bun run logs --count                  tally by source and level
 *   bun run logs --top 10                 group repeated shapes, most frequent first
 *   bun run logs --window 5m              bursts of errors separated by silence
 *   bun run logs --json                   structured records
 *   bun run logs --follow                 tail live across every source
 *
 * Exit status follows grep: 0 matches, 1 none, 2 usage or log-read failure.
 * `--since` can only filter lines that carry a timestamp: the harness's startup
 * lines (and every `dsh web:` URL) have none, so they are excluded under it and
 * shown as `—` otherwise.
 */

import { readFileSync } from "node:fs"
import { errorMessage, redact } from "./errors.ts"

export type LogSource = "web-out" | "web-err" | "tunnel-out" | "tunnel-err" | "heal"
export const LEVELS = ["error", "warn", "info", "unknown"] as const
export type Level = (typeof LEVELS)[number]

function isLevel(value: string): value is Level {
  return LEVELS.some((level) => level === value)
}

export const SOURCES = ["web-out", "web-err", "tunnel-out", "tunnel-err", "heal"] as const

function isSource(value: string): value is LogSource {
  return SOURCES.some((source) => source === value)
}

export type LogRecord = {
  source: LogSource
  at: Date | null
  level: Level
  message: string
}

const HOME = process.env.HOME ?? ""
export const SOURCE_FILES: Record<LogSource, string> = {
  "web-out": `${HOME}/Library/Logs/dsh-web.out.log`,
  "web-err": `${HOME}/Library/Logs/dsh-web.err.log`,
  "tunnel-out": `${HOME}/Library/Logs/dsh-tunnel.out.log`,
  "tunnel-err": `${HOME}/Library/Logs/dsh-tunnel.err.log`,
  heal: `${HOME}/Library/Logs/dsh-heal.log`,
}

/**
 * Parse `--since`: a duration (`90s`, `30m`, `2h`, `1d`) or an ISO timestamp.
 * @param text - the flag value.
 * @param now - clock for durations; injected for tests.
 * @returns the cutoff, or null when the text is neither form.
 */
export function parseDuration(text: string): number | null {
  const duration = /^(\d+)\s*([smhd])$/.exec(text.trim())
  if (duration === null) return null
  const units: Record<string, number> = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }
  const unit = units[duration[2]!]
  return unit === undefined ? null : Number(duration[1]) * unit
}

export function parseSince(text: string, now = Date.now()): Date | null {
  const duration = parseDuration(text)
  if (duration !== null) return new Date(now - duration)
  const parsed = Date.parse(text)
  return Number.isNaN(parsed) ? null : new Date(parsed)
}

/** Classify a message when the line carries no explicit level token. */
export function classifyLevel(source: LogSource, message: string): Level {
  if (/:ERROR:|^ERR\b|\berror\b|\bfailed\b|\bstill down\b|Cannot find (module|package)/i.test(message)) return "error"
  if (/\bWRN\b|\bwarn(ing)?\b|skipping|incompatible|unreachable|restarting/i.test(message)) return "warn"
  if (source === "heal" || source === "web-out" || source === "tunnel-out") return "info"
  return "info"
}

const ISO = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z)\s+(.*)$/
const CHROMIUM = /^\[(\d{2})(\d{2})\/(\d{2})(\d{2})(\d{2})\.(\d+):(ERROR|WARNING|INFO):[^\]]*\]\s*(.*)$/
const LEVEL_TOKEN = /^(INF|WRN|ERR)\s+(.*)$/

/**
 * Parse one line from a known source.
 * @param source - which log the line came from.
 * @param line - the raw line.
 * @param now - reference clock for Chromium's timestamp (it omits the year).
 */
export function parseLogLine(source: LogSource, line: string, now = new Date()): LogRecord {
  const clean = redact(line.replace(/\r$/, ""))

  const iso = ISO.exec(line)
  if (iso !== null) {
    const body = iso[2]!
    const token = LEVEL_TOKEN.exec(body)
    if (token !== null) {
      return {
        source,
        at: new Date(iso[1]!),
        level: token[1] === "INF" ? "info" : token[1] === "WRN" ? "warn" : "error",
        message: redact(token[2]!),
      }
    }
    return { source, at: new Date(iso[1]!), level: classifyLevel(source, body), message: clean.slice(iso[1]!.length).trimStart() }
  }

  const chromium = CHROMIUM.exec(line)
  if (chromium !== null) {
    const [, month, day, hour, minute, second, fraction, level, body] = chromium
    const at = new Date(now.getFullYear(), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second), Number(fraction.slice(0, 3)))
    return {
      source,
      at: Number.isNaN(at.getTime()) ? null : at,
      level: level === "ERROR" ? "error" : level === "WARNING" ? "warn" : "info",
      message: redact(body!),
    }
  }

  return { source, at: null, level: classifyLevel(source, clean), message: clean }
}

/**
 * Normalized shape of a message, so repeated failures collapse into one row.
 *
 * IPs, URLs, quoted payloads and numbers are exactly what differs between
 * otherwise identical log lines; replacing them keeps the stable part.
 */
export function signature(message: string): string {
  return message
    .replace(/https?:\/\/\S+/g, "<url>")
    .replace(/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, "<ip>")
    .replace(/\b[0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7}\b/gi, "<ip>")
    .replace(/"[^"]*"/g, '"<value>"')
    .replace(/\b0x[0-9a-f]+\b/gi, "<hex>")
    .replace(/\b\d+\b/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160)
}

export type SignatureGroup = {
  signature: string
  count: number
  first: Date | null
  last: Date | null
  sources: LogSource[]
  levels: Level[]
  example: string
}

/** Group records by {@link signature}, most frequent first. */
export function groupSignatures(records: readonly LogRecord[]): SignatureGroup[] {
  const groups = new Map<string, SignatureGroup>()
  for (const record of records) {
    const key = signature(record.message)
    const group = groups.get(key)
    if (group === undefined) {
      groups.set(key, {
        signature: key,
        count: 1,
        first: record.at,
        last: record.at,
        sources: [record.source],
        levels: [record.level],
        example: record.message,
      })
      continue
    }
    group.count += 1
    if (record.at !== null && (group.first === null || record.at < group.first)) group.first = record.at
    if (record.at !== null && (group.last === null || record.at > group.last)) group.last = record.at
    if (!group.sources.includes(record.source)) group.sources.push(record.source)
    if (!group.levels.includes(record.level)) group.levels.push(record.level)
  }
  return [...groups.values()].sort((a, b) => b.count - a.count)
}

export type IncidentWindow = {
  start: Date
  end: Date
  count: number
  sources: LogSource[]
  top: SignatureGroup[]
}

/**
 * Split timestamped records into bursts separated by more than `gapMs` of
 * silence. Untimestamped lines cannot be placed and are ignored.
 */
export function incidentWindows(records: readonly LogRecord[], gapMs: number): IncidentWindow[] {
  const timed = records.filter((record): record is LogRecord & { at: Date } => record.at !== null).sort((a, b) => a.at.getTime() - b.at.getTime())
  const windows: IncidentWindow[] = []
  let current: LogRecord[] = []
  const flush = (): void => {
    if (current.length === 0) return
    const first = current[0]!.at!
    const last = current[current.length - 1]!.at!
    const sources = [...new Set(current.map((record) => record.source))]
    windows.push({ start: first, end: last, count: current.length, sources, top: groupSignatures(current).slice(0, 3) })
    current = []
  }
  for (const record of timed) {
    const previous = current[current.length - 1]
    if (previous !== undefined && previous.at !== null && record.at.getTime() - previous.at.getTime() > gapMs) flush()
    current.push(record)
  }
  flush()
  return windows
}

export type Filter = {
  pattern?: string
  regex?: RegExp
  since?: Date
  level?: Level
  sources?: readonly LogSource[]
}

/** True when one record satisfies every supplied filter. */
export function matches(record: LogRecord, filter: Filter): boolean {
  if (filter.sources !== undefined && !filter.sources.includes(record.source)) return false
  if (filter.level !== undefined && record.level !== filter.level) return false
  if (filter.since !== undefined && (record.at === null || record.at < filter.since)) return false
  if (filter.regex !== undefined && !filter.regex.test(record.message)) return false
  if (filter.pattern !== undefined && !record.message.toLowerCase().includes(filter.pattern.toLowerCase())) return false
  return true
}

/** Read one source, tolerating a missing or unreadable file. */
export function readSource(source: LogSource): LogRecord[] {
  let text: string
  try {
    text = readFileSync(SOURCE_FILES[source], "utf8")
  } catch {
    return []
  }
  const now = new Date()
  return text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => parseLogLine(source, line, now))
}

type CliOptions = {
  pattern?: string
  json: boolean
  count: boolean
  limit: number | null
  top?: number
  windowMs?: number
  follow: boolean
  filter: Filter
}

const USAGE = `usage: bun run logs [pattern] [--regex] [--since 30m|2h|ISO] [--level error|warn|info]
       [--source web-out,web-err,tunnel-out,tunnel-err,heal] [--limit N | --all]
       [--top [N] | --window 5m] [--json | --count] [--follow]`

export function parseLogArgs(argv: string[]): { ok: true; options: CliOptions } | { ok: false; message: string } {
  const filter: { pattern?: string; regex?: RegExp; since?: Date; level?: Level; sources?: LogSource[] } = {}
  let literal: string | undefined
  let useRegex = false
  let json = false
  let count = false
  let top: number | undefined
  let windowMs: number | undefined
  let follow = false
  let limit: number | null = 200

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    if (arg === "--json") {
      json = true
      continue
    }
    if (arg === "--count") {
      count = true
      continue
    }
    if (arg === "--all") {
      limit = null
      continue
    }
    if (arg === "--follow") {
      follow = true
      continue
    }
    if (arg === "--top") {
      const next = argv[i + 1]
      if (next !== undefined && /^\d+$/.test(next)) {
        top = Number(next)
        i += 1
      } else {
        top = 10
      }
      if (top < 1) return { ok: false, message: "--top needs a positive count" }
      continue
    }
    if (arg === "--window") {
      const value = argv[i + 1]
      if (value === undefined) return { ok: false, message: "--window needs a duration, e.g. 5m" }
      i += 1
      const parsed = parseDuration(value)
      if (parsed === null) return { ok: false, message: `--window: expected a duration like 5m, got ${JSON.stringify(value)}` }
      windowMs = parsed
      continue
    }
    if (arg === "--regex") {
      useRegex = true
      continue
    }
    if (arg === "--since" || arg === "--level" || arg === "--source" || arg === "--limit") {
      const value = argv[i + 1]
      if (value === undefined) return { ok: false, message: `${arg} needs a value` }
      i += 1
      if (arg === "--since") {
        const parsed = parseSince(value)
        if (parsed === null) return { ok: false, message: `--since: expected 30m/2h/1d or an ISO timestamp, got ${JSON.stringify(value)}` }
        filter.since = parsed
      } else if (arg === "--level") {
        if (!isLevel(value)) return { ok: false, message: `--level: expected error|warn|info|unknown, got ${JSON.stringify(value)}` }
        filter.level = value
      } else if (arg === "--source") {
        const names = value.split(",").map((name) => name.trim())
        const picked: LogSource[] = []
        for (const name of names) {
          if (!isSource(name)) return { ok: false, message: `--source: unknown ${name} (expected ${SOURCES.join(", ")})` }
          picked.push(name)
        }
        filter.sources = picked
      } else {
        const parsed = Number(value)
        if (!Number.isInteger(parsed) || parsed < 1) return { ok: false, message: `--limit: expected a positive integer, got ${JSON.stringify(value)}` }
        limit = parsed
      }
      continue
    }
    if (arg.startsWith("--")) return { ok: false, message: `unknown flag ${JSON.stringify(arg)}` }
    if (literal !== undefined) return { ok: false, message: `only one pattern is supported (got ${JSON.stringify(literal)} and ${JSON.stringify(arg)})` }
    literal = arg
  }

  if (json && count) return { ok: false, message: "--json and --count are different reports" }
  if (count && (top !== undefined || windowMs !== undefined)) return { ok: false, message: "--count cannot combine with --top or --window" }
  if (top !== undefined && windowMs !== undefined) return { ok: false, message: "--top and --window are different reports" }
  if (follow && (top !== undefined || windowMs !== undefined || count)) {
    return { ok: false, message: "--follow streams new lines and cannot combine with --top, --window or --count" }
  }
  if (useRegex && literal === undefined) return { ok: false, message: "--regex needs a pattern" }
  if (literal !== undefined) {
    if (useRegex) {
      try {
        filter.regex = new RegExp(literal, "i")
      } catch (error) {
        return { ok: false, message: `--regex: ${errorMessage(error)}` }
      }
    } else {
      filter.pattern = literal
    }
  }
  return {
    ok: true,
    options: {
      pattern: literal,
      json,
      count,
      limit,
      filter,
      ...(top === undefined ? {} : { top }),
      ...(windowMs === undefined ? {} : { windowMs }),
      follow,
    },
  }
}

function formatRecord(record: LogRecord): string {
  const at = record.at === null ? "—".padEnd(20) : record.at.toISOString().padEnd(20)
  return `${at} ${record.level.padEnd(5)} ${record.source.padEnd(10)} ${record.message}`
}

/**
 * Split newly appended text into complete lines and the next offset.
 *
 * A partial trailing line is left unread until its newline arrives, so a write
 * split across polls is never printed twice or cut in half. A shrinking file
 * means launchd recreated it, so the offset resets and the new content is read
 * from the start.
 */
export function readNewLines(text: string, offset: number): { lines: string[]; offset: number } {
  const safe = offset > text.length ? 0 : offset
  const chunk = text.slice(safe)
  const end = chunk.lastIndexOf("\n")
  if (end === -1) return { lines: [], offset: safe }
  const complete = chunk.slice(0, end + 1)
  return { lines: complete.slice(0, -1).split("\n"), offset: safe + complete.length }
}

function formatGroup(group: SignatureGroup): string {
  const count = String(group.count).padStart(5)
  const last = group.last === null ? "—" : group.last.toISOString()
  return `${count}  ${last}  ${group.sources.join(",").padEnd(22)} ${group.signature}`
}

function formatWindow(window: IncidentWindow): string {
  const span = `${window.start.toISOString()} → ${window.end.toISOString()}`
  const top = window.top.map((group) => `${group.count}× ${group.signature}`).join("\n                 ")
  return `${span}  ${String(window.count).padStart(4)} line(s)  ${window.sources.join(",")}\n                 ${top}`
}

/**
 * Stream lines appended after start, across every selected source.
 *
 * Starts at each file's current end (`tail -f`, not `cat`), keeps a byte offset
 * per source, and resets it when launchd recreates the file. Ctrl-C stops the
 * loop through a normal return.
 */
async function followNew(options: CliOptions): Promise<number> {
  const sources = options.filter.sources ?? (Object.keys(SOURCE_FILES) as LogSource[])
  const offsets = new Map<LogSource, number>()
  for (const source of sources) {
    try {
      offsets.set(source, readFileSync(SOURCE_FILES[source]).length)
    } catch {
      offsets.set(source, 0)
    }
  }
  console.error(`following ${sources.join(", ")} (Ctrl-C to stop)`)

  let running = true
  const stop = (): void => {
    running = false
  }
  process.on("SIGINT", stop)
  try {
    while (running) {
      await new Promise((resolve) => setTimeout(resolve, 500))
      for (const source of sources) {
        let text: string
        try {
          text = readFileSync(SOURCE_FILES[source], "utf8")
        } catch {
          continue
        }
        const next = readNewLines(text, offsets.get(source) ?? 0)
        offsets.set(source, next.offset)
        for (const line of next.lines) {
          const record = parseLogLine(source, line)
          if (!matches(record, options.filter)) continue
          if (options.json) {
            console.log(JSON.stringify({ ...record, at: record.at?.toISOString() ?? null }))
          } else {
            console.log(formatRecord(record))
          }
        }
      }
    }
  } finally {
    process.off("SIGINT", stop)
  }
  return 0
}

export async function main(argv: string[]): Promise<number> {
  const parsed = parseLogArgs(argv)
  if (!parsed.ok) {
    console.error(`${parsed.message}\n${USAGE}`)
    return 2
  }
  const { json, count, limit, top, windowMs, follow, filter } = parsed.options
  const sources = filter.sources ?? (Object.keys(SOURCE_FILES) as LogSource[])

  if (follow) return followNew(parsed.options)

  const records: LogRecord[] = []
  for (const source of sources) records.push(...readSource(source))
  const matched = records.filter((record) => matches(record, filter))

  // Stable sort by time; records without a timestamp keep file order at the end.
  matched.sort((a, b) => {
    if (a.at === null && b.at === null) return 0
    if (a.at === null) return 1
    if (b.at === null) return -1
    return a.at.getTime() - b.at.getTime()
  })
  const shown = limit === null ? matched : matched.slice(-limit)

  if (top !== undefined) {
    const groups = groupSignatures(matched).slice(0, top)
    if (json) {
      console.log(
        JSON.stringify(
          {
            matches: matched.length,
            groups: groups.map((group) => ({
              ...group,
              first: group.first?.toISOString() ?? null,
              last: group.last?.toISOString() ?? null,
            })),
          },
          null,
          2,
        ),
      )
    } else {
      console.log(`count  last                  sources                signature`)
      for (const group of groups) console.log(formatGroup(group))
      console.log(`\n${matched.length} record(s), ${groups.length} signature(s) shown`)
    }
    return matched.length > 0 ? 0 : 1
  }

  if (windowMs !== undefined) {
    // Incident windows default to errors: a burst of info lines is a routine.
    const scoped = filter.level === undefined ? matched.filter((record) => record.level === "error") : matched
    const windows = incidentWindows(scoped, windowMs)
    if (json) {
      console.log(
        JSON.stringify(
          {
            gapMs: windowMs,
            windows: windows.map((window) => ({
              ...window,
              start: window.start.toISOString(),
              end: window.end.toISOString(),
              top: window.top.map((group) => ({ ...group, first: group.first?.toISOString() ?? null, last: group.last?.toISOString() ?? null })),
            })),
          },
          null,
          2,
        ),
      )
    } else if (windows.length === 0) {
      console.log("no incident windows")
    } else {
      for (const window of windows) console.log(formatWindow(window))
    }
    return windows.length > 0 ? 0 : 1
  }

  if (count) {
    const bySource = new Map<string, number>()
    const byLevel = new Map<string, number>()
    for (const record of matched) {
      bySource.set(record.source, (bySource.get(record.source) ?? 0) + 1)
      byLevel.set(record.level, (byLevel.get(record.level) ?? 0) + 1)
    }
    console.log(`matches: ${matched.length}`)
    console.log(`by source: ${[...bySource].map(([k, v]) => `${k}=${v}`).join(" ") || "none"}`)
    console.log(`by level:  ${[...byLevel].map(([k, v]) => `${k}=${v}`).join(" ") || "none"}`)
    return matched.length > 0 ? 0 : 1
  }

  if (json) {
    console.log(JSON.stringify({ matches: matched.length, shown: shown.length, records: shown.map((record) => ({ ...record, at: record.at?.toISOString() ?? null })) }, null, 2))
  } else {
    for (const record of shown) console.log(formatRecord(record))
    if (matched.length > shown.length) console.error(`… ${matched.length - shown.length} earlier match(es) hidden; --all to print them`)
  }
  return matched.length > 0 ? 0 : 1
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
