/**
 * Render launchd plists and cloudflared config from templates (@PLACEHOLDERS@).
 * Called by deploy/dsh/install.sh before copying into ~/Library and ~/.cloudflared.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  CODE_ROOT,
  DSH_OPS_ROOT,
  HARNESS_WEB_ROOT,
} from "./harness-paths.ts"

const root = join(import.meta.dir, "..")
const home = process.env.HOME
if (home === undefined || home === "") {
  console.error("render-deploy: HOME is not set")
  process.exit(1)
}

const bunInstall = process.env.BUN_INSTALL ?? join(home, ".bun")

/** Dedicated state home for the public web deployment; depth must equal `~/.dsh`. */
const dshWebHome = process.env.DSH_WEB_HOME ?? join(home, "dsh-web-home")

const vars: Record<string, string> = {
  HOME: home,
  CODE_ROOT,
  HARNESS_WEB_ROOT,
  DSH_OPS_ROOT,
  BUN_INSTALL: bunInstall,
  DSH_WEB_HOME: dshWebHome,
}

function render(text: string): string {
  let out = text
  for (const [key, value] of Object.entries(vars)) {
    out = out.replaceAll(`@${key}@`, value)
  }
  if (/@\w+@/.test(out)) {
    throw new Error(`unsubstituted placeholder in rendered output (${out.match(/@\w+@/)?.[0]})`)
  }
  return out
}

const targets = [
  ["deploy/macos/com.nolarose.dsh-web.plist.template", "deploy/macos/com.nolarose.dsh-web.plist"],
  ["deploy/macos/com.nolarose.dsh-tunnel.plist.template", "deploy/macos/com.nolarose.dsh-tunnel.plist"],
  ["deploy/cloudflared/dsh-web.yml.template", "deploy/cloudflared/dsh-web.yml"],
] as const

for (const [relIn, relOut] of targets) {
  const src = join(root, relIn)
  const dst = join(root, relOut)
  const body = render(readFileSync(src, "utf8"))
  mkdirSync(join(dst, ".."), { recursive: true })
  writeFileSync(dst, body, { mode: relOut.endsWith(".yml") ? 0o644 : 0o644 })
  console.log(`render-deploy: ${relOut}`)
}
