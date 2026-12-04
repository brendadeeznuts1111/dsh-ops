/**
 * Hand-start dsh web from the checkout with the public-origin flags.
 *
 * Delegates to the checkout's own entrypoints instead of rebuilding their argv:
 *
 *   bun run web            `pnpm dsh web` — the upstream README "Run from source"
 *                          path (`dsh` there is the checkout's script, not the
 *                          personal dispatcher of the same name on PATH)
 *   bun run web --watch    `pnpm run dev:web --poll` — upstream's development loop
 *                          (build once, serve, rebuild browser artifacts on edits)
 *
 * Both receive the ACCESS flags below unless the caller passes one of them
 * (`--port 3097` wins over the default 3080). `pnpm dsh web` runs under Node,
 * which never auto-loads `.env` — the property the old launcher bought with
 * `--no-env-file`.
 *
 * Do not use `bun --watch run web`: that watches this launcher, not dsh.
 */

import { HARNESS_PUBLIC_HOST, HARNESS_PUBLIC_ORIGIN } from "./harness-host.ts"
import { HARNESS_WEB_ROOT } from "./harness-paths.ts"

const ROOT = HARNESS_WEB_ROOT
const PNPM = Bun.which("pnpm") ?? "/opt/homebrew/bin/pnpm"

/** Default public-origin flags; a caller-supplied flag of the same name replaces it. */
const DEFAULTS: readonly (readonly [string, string?])[] = [
  ["--no-open"],
  ["--port", "3080"],
  ["--public-url", HARNESS_PUBLIC_ORIGIN],
  ["--trusted-host", HARNESS_PUBLIC_HOST],
]

const extra = process.argv.slice(2)
const watch = extra.includes("--watch")
const forwarded = extra.filter((arg) => arg !== "--watch")
const passed = new Set(
  forwarded.filter((arg) => arg.startsWith("--")).map((arg) => arg.split("=")[0]),
)
const flags = DEFAULTS
  .filter(([flag]) => !passed.has(flag))
  .flatMap(([flag, value]) => (value === undefined ? [flag] : [flag, value]))

/**
 * `bun run` prepends a temp dir holding a `node` shim that points back at Bun
 * (`/private/tmp/bun-node-<uid>-<version>/node`), plus `$BUN_INSTALL/bin`, whose
 * `node` is also a Bun symlink. The checkout's `dsh` script execs `node`, so a
 * delegated spawn would run Bun as Node and fail host preparation with
 * "node-addon-require-builtin unsupported". Drop both shim dirs for the child.
 */
const PATH = (process.env.PATH ?? "")
  .split(":")
  .filter((dir) => dir !== "" && !dir.includes("/bun-node-") && !dir.endsWith("/.bun/bin"))
  .join(":")

/** `dev:web` takes its own stages first, then the `dsh web` arguments. */
const argv = watch
  ? [PNPM, "run", "dev:web", "--poll", ...flags, ...forwarded]
  : [PNPM, "dsh", "web", ...flags, ...forwarded]

const proc = Bun.spawn(argv, {
  cwd: ROOT,
  env: { ...process.env, PATH },
  stdout: "inherit",
  stderr: "inherit",
  stdin: "inherit",
})

process.exit(await proc.exited)
