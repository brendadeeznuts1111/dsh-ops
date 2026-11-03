/**
 * Hand-start dsh web with the public-origin flags (Bun 1.4).
 *
 * Production stays LaunchAgent com.nolarose.dsh-web (Node+tsx). Cloudflare Access
 * sits in front of the tunnel; the harness only needs --public-url and
 * --trusted-host for browser-trust + printed redemption URLs.
 *
 *   bun run web            one-shot
 *   bun run web --watch    inner `bun --no-env-file --watch run apps/cli/src/bin.ts …`
 *
 * Do not use `bun --watch run web`: that watches this launcher, not dsh.
 */

import { HARNESS_PUBLIC_HOST, HARNESS_PUBLIC_ORIGIN } from "./harness-host.ts"

const ROOT = "/Users/nolarose/code/deepseek-harness-web"
const BUN = `${process.env.HOME}/.bun/bin/bun`

const ACCESS = [
  "--public-url", HARNESS_PUBLIC_ORIGIN,
  "--trusted-host", HARNESS_PUBLIC_HOST,
  "--no-open",
] as const

const extra = process.argv.slice(2)
const watch = extra.includes("--watch")
const forwarded = extra.filter((arg) => arg !== "--watch")

const proc = Bun.spawn([
  BUN,
  "--no-env-file",
  ...watch ? ["--watch"] : [],
  "run",
  "apps/cli/src/bin.ts",
  "--profile",
  "web",
  ...ACCESS,
  ...forwarded,
], {
  cwd: ROOT,
  stdout: "inherit",
  stderr: "inherit",
  stdin: "inherit",
})

process.exit(await proc.exited)
