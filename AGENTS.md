# dsh-ops

Dedicated workspace for watching official DeepSeek Harness against the `brendadeeznuts1111` fork.

## Scope

- Work only on this ops folder: watch script, snapshot, ranking notes, rebase checklist.
- The product checkout is `/Users/nolarose/code/deepseek-harness`. Do not edit it from here unless the user asks.
- The deployed server is a separate tree, `/Users/nolarose/code/deepseek-harness-web` (branch `web-tip`, `web` profile), booted by `com.nolarose.dsh-web` on `127.0.0.1:3080`. Ports, profiles, tokens and launchd labels are in [notes/DEPLOYMENT.md](notes/DEPLOYMENT.md).
- `fork/master` must stay an exact copy of official `master`. Preview work stays on `preview/*`.

## Tooling

Bun is the **workspace CLI**. The machine SSOT is `$HOME/.bun/bin/bun` (1.4.4) and `$HOME/.bunfig.toml` (isolated linker). Do not add a project `bunfig.toml` that repeats linker / globalStore / cache.

The DeepSeek Harness **host** is Node (`dsh web` LaunchAgent: Node+tsx). Plugin `execute()` (`plugin.ts`, `watch.ts`, `deliver.ts`, `fs.ts`) must stay Node-portable. Do not use `Bun.*` in host-loaded modules. Bun 1.4 entrypoints: `bun test`, `bun run watch`, `bun run web` / `bun run web --watch` (hand-start with Access flags; `bun --watch run web` watches the launcher, not dsh).

- `bun run link-peers` after a fresh clone so `@deepseek-ai/*` resolve from `~/.dsh/profiles/node_modules`.
- `dsh` on PATH is the personal verification-loop dispatcher, not the harness CLI (`dsh plugin` fails there). Use `dsh-harness` (this repo's `scripts/dsh-harness`, symlinked into `~/.bun/bin`) for `dsh plugin` / `--dump-config` / profile commands.
- `bun run deliver:handshake` — create the dsh-ops workspace + `official-watch` session.
- `bun test` — parser and card tests only.

## Policy

- Do not vendor the npm tarball onto `fork/master`.
- Do not run a research agent on an unchanged SHA.
- Rank only when `state.json` shows official git or npm moved.

<!-- bun-baseline:start (managed by ~/dotfiles/bun/baseline; edit there, then run bbase --fix) -->
## Bun baseline

- Before calling a change done, run `bun run verify` and fix what it reports. `verify` passes on a clean checkout of HEAD (`bbase --verify` proves it), so a failure comes from the current change.
- Bun is pinned to `bun@1.4.4` in `packageManager` (and `.bun-version` where present). Don't change the pin in one repo; it moves machine-wide.
- Don't use `tsx`, `ts-node`, `nodemon`, `concurrently` or `npx` in package.json scripts. Use `bun <file>`, `bun --watch`, `bun run --parallel` and `bun x`.
- Type check with `bun run typecheck:bun` (`bun check`, the TypeScript 7 checker). Keep `typescript` installed for the editor.
- Check Bun behavior with the `bun-docs` MCP (`search_bun`, `read_bun_page`, `grep_bun`) before relying on memory; Bun changes fast between releases.
- Shared rules live in `~/dotfiles/bun/baseline/` (`repos.toml`, `baseline.ts`, `README.md`).
- Run `bbase` before committing config changes (package.json, bunfig.toml, bun.lock, tsconfig, CI workflows). `bbase --fix` applies the safe fixes.
<!-- bun-baseline:end -->
