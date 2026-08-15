/**
 * Point this checkout at the source-launch profile node_modules so
 * plugin.ts can import @deepseek-ai/* without vendoring the monorepo.
 */

import { mkdir, symlink } from "node:fs/promises"
import { join } from "node:path"

const src = join(process.env.HOME ?? "", ".dsh/profiles/node_modules/@deepseek-ai")
const dest = join(import.meta.dir, "../node_modules/@deepseek-ai")
const pkgs = [
  "cordis",
  "dsh-agent",
  "dsh-brand",
  "dsh-llm",
  "dsh-session",
  "dsh-system-prompt",
  "dsh-tools",
  "dsh-typert-registry",
  "schemastery",
]

await mkdir(dest, { recursive: true })
for (const pkg of pkgs) {
  const from = join(src, pkg)
  const to = join(dest, pkg)
  await symlink(from, to).catch((error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") return
    throw error
  })
  console.log(`link ${pkg}`)
}
