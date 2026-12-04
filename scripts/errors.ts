/**
 * One place that turns anything thrown into text an operator can act on.
 *
 * `(error as Error).message` is a lie twice over: JavaScript can throw a
 * string, a number, or nothing at all, and an `Error` with an empty message
 * tells the reader less than its `name` does. Every catch in this repo funnels
 * through here so a failure never prints `undefined` or `[object Object]` when
 * the thing that failed matters.
 *
 * A hint is attached only where the fix is known (missing credential, wrong
 * scope, retryable status), because a wrong hint is worse than none.
 */

/** Bounded so a cyclic `cause` chain cannot recurse forever. */
const MAX_CAUSE_DEPTH = 4

/**
 * Human text for any thrown value.
 * @param error - whatever landed in a `catch` or a promise rejection.
 * @param depth - internal cause-chain guard.
 */
export function errorMessage(error: unknown, depth = 0): string {
  return redact(messageText(error, depth))
}

function messageText(error: unknown, depth = 0): string {
  if (error instanceof AggregateError) {
    const own = error.message === "" ? "aggregate error" : error.message
    if (error.errors.length === 0) return own
    const parts = error.errors.slice(0, 3).map((inner) => messageText(inner, depth + 1))
    const more = error.errors.length > 3 ? ` (+${error.errors.length - 3} more)` : ""
    return `${own}: ${parts.join("; ")}${more}`
  }
  if (error instanceof Error) {
    const own = error.message === "" ? error.name : error.message
    if (error.cause === undefined || depth >= MAX_CAUSE_DEPTH) return own
    return `${own} (caused by ${messageText(error.cause, depth + 1)})`
  }
  if (typeof error === "string") return error === "" ? "unknown error" : error
  if (error === undefined || error === null) return "unknown error"
  if (typeof error === "object" && error !== null) {
    if ("message" in error && typeof (error as { message?: unknown }).message === "string") {
      const message = (error as { message: string }).message
      return message === "" ? errorCode(error) ?? "unknown error" : message
    }
    // A foreign rejection may carry only a code (`{ code: 'ENOENT' }`).
    const code = errorCode(error)
    if (code !== undefined) return code
  }
  return String(error) || "unknown error"
}

/** Node's `ErrnoException.code` (``ENOENT``, ``EACCES``, …) when present. */
export function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error && typeof (error as { code?: unknown }).code === "string"
    ? (error as { code: string }).code
    : undefined
}

/**
 * Mask credentials that end up in a URL, header dump, or env echo.
 *
 * The probes here carry a launch token in a query string and an Access client
 * secret in a header; a thrown fetch error or a debug print can serialize
 * either. Redaction is applied to every message this module produces, and to
 * the heal audit log, so a secret never reaches a terminal or a log file.
 */
export function redact(text: string): string {
  return text
    .replace(/([?&]token=)[A-Za-z0-9_~.%-]+/gi, "$1<redacted>")
    .replace(/(CF-Access-Client-Secret:\s*)\S+/gi, "$1<redacted>")
    .replace(/(Authorization:\s*Bearer\s+)\S+/gi, "$1<redacted>")
    .replace(/(["']?client_secret["']?\s*[:=]\s*["']?)[^"'\s,}]+/gi, "$1<redacted>")
    .replace(/(CLOUDFLARE_[A-Z0-9_]*TOKEN\s*=\s*)\S+/g, "$1<redacted>")
}

/**
 * The exhaustiveness arm: compiling this call is the proof that every variant
 * was handled. A new union member turns the build red at the switch instead of
 * failing at runtime with a silent fallthrough.
 */
export function absurd(value: never): never {
  throw new Error(`unhandled variant: ${JSON.stringify(value)}`)
}

/** An error whose message alone does not tell the reader what to do next. */
export class HintedError extends Error {
  /** One line the caller can act on, printed under the message. */
  readonly hint: string

  constructor(message: string, hint: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = "HintedError"
    this.hint = hint
  }
}

/** First line of an error: tables and one-row records need a summary, not a stack. */
export function errorHeadline(error: unknown, fallback = "unknown error"): string {
  const line = errorMessage(error).split("\n", 1)[0]?.trim()
  return line === undefined || line === "" ? fallback : line
}

/**
 * Add a hint to an error while keeping the original.
 *
 * The original rides as `cause`, so `errorMessage` still prints the chain and
 * a debugger can inspect the thrown value; only the operator-facing hint is new.
 */
export function annotate(error: unknown, hint: string, message?: string): HintedError {
  return new HintedError(message ?? errorMessage(error), hint, { cause: error })
}

/** The actionable line for an error, when it carries one. */
export function errorHint(error: unknown): string | undefined {
  return error instanceof HintedError && error.hint !== "" ? error.hint : undefined
}

/**
 * Message plus hint, ready for stderr.
 *
 * The hint is indented so a multi-line message stays readable and the action
 * is visually separate from the failure.
 */
export function describeError(error: unknown): string {
  const hint = errorHint(error)
  return hint === undefined ? errorMessage(error) : `${errorMessage(error)}\n  hint: ${hint}`
}
