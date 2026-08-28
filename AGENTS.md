# dsh-ops

Dedicated workspace for watching official DeepSeek Harness against the `brendadeeznuts1111` fork.

## Scope

- Work only on this ops folder: watch script, snapshot, ranking notes, rebase checklist.
- The product checkout is `/Users/nolarose/code/deepseek-harness`. Do not edit it from here unless the user asks.
- `fork/master` must stay an exact copy of official `master`. Preview work stays on `preview/*`.

## Tooling

Bun is the **workspace CLI**. The machine SSOT is `$HOME/.bun/bin/bun` (1.4.0) and `$HOME/.bunfig.toml` (isolated linker). Do not add a project `bunfig.toml` that repeats linker / globalStore / cache.

The DeepSeek Harness **host** is Node (`dsh web` LaunchAgent: Node+tsx). Plugin `execute()` (`plugin.ts`, `watch.ts`, `deliver.ts`, `fs.ts`) must stay Node-portable. Do not use `Bun.*` in host-loaded modules. Bun 1.4 entrypoints: `bun test`, `bun run watch`, `bun run web` / `bun run web --watch` (hand-start with Access flags; `bun --watch run web` watches the launcher, not dsh).

- `bun run link-peers` after a fresh clone so `@deepseek-ai/*` resolve from `~/.dsh/profiles/node_modules`.
- `bun run deliver:handshake` — create the dsh-ops workspace + `official-watch` session.
- `bun test` — parser and card tests only.

## Policy

- Do not vendor the npm tarball onto `fork/master`.
- Do not run a research agent on an unchanged SHA.
- Rank only when `state.json` shows official git or npm moved.
