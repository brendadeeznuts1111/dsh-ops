# dsh-ops

Dedicated workspace for watching official DeepSeek Harness against the `brendadeeznuts1111` fork.

## Scope

- Work only on this ops folder: watch script, snapshot, ranking notes, rebase checklist.
- The product checkout is `/Users/nolarose/code/deepseek-harness`. Do not edit it from here unless the user asks.
- `fork/master` must stay an exact copy of official `master`. Preview work stays on `preview/*`.

## Tooling

- Bun `>= 1.3.14`. No npm dependencies.
- `bun run watch` — fetch official git, fork refs, and npm `@deepseek-ai/dsh`. Prints one line only on change. On a real change, queues `session.prompt` into the live dsh web inbox.
- `bun run deliver:handshake` — create the dsh-ops workspace + `official-watch` session and send the first turn.
- `bun run register` / `bun run unregister` — OS-level launchd job via `Bun.cron` (`17 */6 * * *`).
- `bun test` — parser tests only.

## Policy

- Do not vendor the npm tarball onto `fork/master`.
- Do not run a research agent on an unchanged SHA.
- Rank only when `state.json` shows official git or npm moved.
