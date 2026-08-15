# dsh-ops

Dedicated workspace for watching official DeepSeek Harness against the `brendadeeznuts1111` fork.

## Scope

- Work only on this ops folder: watch script, snapshot, ranking notes, rebase checklist.
- The product checkout is `/Users/nolarose/code/deepseek-harness`. Do not edit it from here unless the user asks.
- `fork/master` must stay an exact copy of official `master`. Preview work stays on `preview/*`.

## Tooling

- Bun `>= 1.3.14`. No npm dependencies.
- Cordis plugin `plugin.ts` mounts in the web profile (`~/.dsh/profiles/web/cordis.patch.yml`). It owns the 6-hour poll while `dsh web` is up.
- `bun run watch` — same detector, for a one-shot from the shell.
- `bun run deliver:handshake` — create the dsh-ops workspace + `official-watch` session and send the first turn.
- `bun run register` / `bun run unregister` — OS-level launchd job via `Bun.cron` (`17 */6 * * *`).
- `bun test` — parser tests only.

## Policy

- Do not vendor the npm tarball onto `fork/master`.
- Do not run a research agent on an unchanged SHA.
- Rank only when `state.json` shows official git or npm moved.
