/**
 * Register or remove the OS-level launchd job (macOS: ~/Library/LaunchAgents/bun.cron.dsh-watch.plist).
 *
 *   bun run register.ts
 *   bun run register.ts --remove
 */

const TITLE = "dsh-watch"
const SCHEDULE = "17 */6 * * *"
const SCRIPT = new URL("./watch.ts", import.meta.url).pathname

if (typeof Bun.cron !== "function") {
  throw new Error("Bun.cron is missing; need bun >= 1.3.11")
}

if (process.argv.includes("--remove")) {
  await Bun.cron.remove(TITLE)
  console.log(`removed bun.cron.${TITLE}`)
} else {
  await Bun.cron(SCRIPT, SCHEDULE, TITLE)
  console.log(`registered ${TITLE} (${SCHEDULE}) → ${SCRIPT}`)
  console.log("logs: /tmp/bun.cron.dsh-watch.stdout.log")
}
