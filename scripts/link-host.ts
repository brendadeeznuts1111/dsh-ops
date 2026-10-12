#!/usr/bin/env bun
// Symlink the host-provided peer dependencies from the local dsh install into node_modules.
// dsh loads this plugin inside its own process, so the peers come from the host, not the registry.

import { existsSync, lstatSync, mkdirSync, symlinkSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

const host = Bun.env.DSH_HOST_MODULES ?? join(homedir(), ".dsh/profiles/node_modules")
const pkg = await Bun.file(join(import.meta.dir, "../package.json")).json()
const peers = Object.keys(pkg.peerDependencies ?? {})

const missing: string[] = []
for (const name of peers) {
  const target = join(host, name)
  const link = join(import.meta.dir, "../node_modules", name)
  if (existsSync(link) || lstatSync(link, { throwIfNoEntry: false })) continue
  if (!existsSync(target)) {
    missing.push(name)
    continue
  }
  mkdirSync(join(link, ".."), { recursive: true })
  symlinkSync(target, link)
}

if (missing.length) {
  console.error(`link:host: not found under ${host}: ${missing.join(", ")} (set DSH_HOST_MODULES)`)
  process.exit(1)
}
