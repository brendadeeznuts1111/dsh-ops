/**
 * Hand-start dsh web with the public-origin Access flags (Bun 1.4).
 *
 * Production stays LaunchAgent com.nolarose.dsh-web (Node+tsx). This is the
 * bun --watch / bun run path that does not omit issuer/audience/emails.
 *
 *   bun run web            one-shot
 *   bun run web --watch    inner `bun --no-env-file --watch run apps/cli/src/bin.ts …`
 *
 * Do not use `bun --watch run web`: that watches this launcher, not dsh.
 */

const ROOT = "/Users/nolarose/code/deepseek-harness-web"
const BUN = `${process.env.HOME}/.bun/bin/bun`

const ACCESS = [
  "--trusted-host", "dsh.misson-control.com",
  "--cloudflare-access-issuer", "https://factory-wager.cloudflareaccess.com",
  "--cloudflare-access-audience", "788a7abba2909575afd6f2d44b2a27802373ea23b91bcfc6b073494c272308cf",
  "--cloudflare-access-email",
  "utahj4754@gmail.com",
  "brendawill2233@gmail.com",
  "nolarose@factory-wager.com",
  "inmikehuntglobal@gmail.com",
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
