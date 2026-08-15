# dsh-ops

Dedicated workspace for watching official DeepSeek Harness against the `brendadeeznuts1111` fork.

## Scope

- Work only on this ops folder: watch script, snapshot, ranking notes, rebase checklist.
- The product checkout is `/Users/nolarose/code/deepseek-harness`. Do not edit it from here unless the user asks.
- `fork/master` must stay an exact copy of official `master`. Preview work stays on `preview/*`.

## Tooling

Bun `1.3.14` (`~/.bun/bin/bun`, `packageManager` in `package.json`) is the **workspace CLI**: `bun install`, `bun test`, `bun run watch`.

The DeepSeek Harness **host** is Node. Anything this package loads as a Cordis plugin (`plugin.ts`, `watch.ts`, `deliver.ts`, `fs.ts`, tools' `execute()`) must stay Node-portable: `node:fs`, `node:child_process`, `fetch`. Do not use `Bun.file`, `Bun.spawn`, or other `Bun.*` APIs in plugin code. `register.ts` is Bun-only and is never imported by the host.

- `bun run link-peers` after a fresh clone so `@deepseek-ai/*` resolve from `~/.dsh/profiles/node_modules`.
- `bun run deliver:handshake` — create the dsh-ops workspace + `official-watch` session and send the first turn.
- `bun run register` / `bun run unregister` — OS-level launchd job via `Bun.cron` (optional backup; the live poll is the plugin).
- `bun test` — parser and card tests only.

## Policy

- Do not vendor the npm tarball onto `fork/master`.
- Do not run a research agent on an unchanged SHA.
- Rank only when `state.json` shows official git or npm moved.
