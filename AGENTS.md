# dsh-ops

Dedicated workspace for watching official DeepSeek Harness against the `brendadeeznuts1111` fork.

## Scope

- Work only on this ops folder: watch script, snapshot, ranking notes, rebase checklist.
- Paths: `scripts/harness-paths.ts` (`CODE_ROOT`, `DSH_HARNESS_ROOT`, `DSH_OPS_ROOT`). Defaults match dotfiles (`$HOME/code/...`).
- Alignment gate: `bun run align` (home `cordis.patch.yml`, profile hygiene). See `notes/ALIGNMENT.md`.
- The product checkout is `$CODE_ROOT/deepseek-harness` (`DSH_HARNESS_WIP_ROOT`). Do not edit it from here unless the user asks.
- The deployed server is `$DSH_HARNESS_ROOT` / `deepseek-harness-web` (branch `web-tip`, `web` profile), booted by `com.nolarose.dsh-web` on `127.0.0.1:3080`. See [notes/DEPLOYMENT.md](notes/DEPLOYMENT.md) and [notes/PROFILES.md](notes/PROFILES.md).
- `fork/master` must stay an exact copy of official `master`. Preview work stays on `preview/*`.

## Tooling

Bun is the **workspace CLI**. The machine SSOT is `$HOME/.bun/bin/bun` (1.4.5) and `$HOME/.bunfig.toml` (isolated linker). Do not add a project `bunfig.toml` that repeats linker / globalStore / cache.

The DeepSeek Harness **host** is Node (`dsh web` LaunchAgent: bundled runtime CLI, Electron-as-Node). Plugin `execute()` (`plugin.ts`, `watch.ts`, `deliver.ts`, `fs.ts`) must stay Node-portable. Do not use `Bun.*` in host-loaded modules. Bun 1.4 entrypoints: `bun test`, `bun run watch`, `bun run web` (delegates to the checkout's `pnpm dsh web`; `--watch` delegates to `pnpm run dev:web --poll`). Do not use `bun --watch run web`: that watches the launcher, not dsh.

- `bun run link-peers` after a fresh clone so `@deepseek-ai/*` resolve from `~/.dsh/profiles/node_modules`.
- `dsh` on PATH is the personal verification-loop dispatcher, not the harness CLI (`dsh plugin` fails there). Use `dsh-harness` (this repo's `scripts/dsh-harness`, symlinked into `~/.bun/bin`) for `dsh plugin` / `--dump-config` / profile commands.
- `bun run deliver:handshake` — create the dsh-ops workspace + `official-watch` session.
- `bun run logs [pattern] [--since 2h] [--level error] [--source heal] [--top|--window 5m] [--count|--json] [--follow]` — search all four deployment logs with unified timestamps, levels, redaction, signature grouping and incident windows.
- `bun run cf status|verify|audit|drift|dns` — Cloudflare view of the public deployment (tunnel, Access app/policies, ingress drift, DNS record, edge and WebSocket probes through an Access service token). `bun run cf verify` is the exit-code gate.
- `bun test` — parser and card tests only.

## CI

`.github/workflows/check.yml` installs with `--frozen-lockfile` and runs `bun run verify` on push to `main` and on pull requests. It has never executed: every run on this account's **private** repos ends in `startup_failure` with an empty workflow name (290/290 sampled across three repos), while public repos on the same account start normally. The YAML is valid, the remote blob matches local, the `push` filter matches, and a probe workflow with a single `echo` and no `uses:` fails identically — so the block is account-level Actions availability for private repositories, not this file.

- Until that is unblocked, the local gates are the only enforcement: the `commit-msg` hook, the `pre-push` gate, and `bun run verify`. Do not treat a green PR check as coverage here.
- `gh workflow run check` dispatches a run once Actions start (`workflow_dispatch` is declared for exactly that).

## Policy

- Do not vendor the npm tarball onto `fork/master`.
- Do not run a research agent on an unchanged SHA.
- Rank only when `state.json` shows official git or npm moved.

<!-- bun-baseline:start (managed by ~/dotfiles/bun/baseline; edit there, then run bbase --fix) -->
## Bun baseline

- Before calling a change done, run `bun run verify` and fix what it reports. `verify` passes on a clean checkout of HEAD (`bbase --verify` proves it), so a failure comes from the current change.
- Bun is pinned to `bun@1.4.5` in `packageManager` (and `.bun-version` where present). Don't change the pin in one repo; it moves machine-wide.
- Don't use `tsx`, `ts-node`, `nodemon`, `concurrently` or `npx` in package.json scripts. Use `bun <file>`, `bun --watch`, `bun run --parallel` and `bun x`.
- Type check with `bun run typecheck:bun` (`bun check`, the TypeScript 7 checker). Keep `typescript` installed for the editor.
- Check Bun behavior with the `bun-docs` MCP at https://bun.sh/docs/mcp (`search_bun`, `read_bun_page`, `grep_bun`) before relying on memory; dotfiles: `bun run check:bun-docs-mcp`.
- Shared rules live in `~/dotfiles/bun/baseline/` (`repos.toml`, `baseline.ts`, `README.md`).
- Run `bbase` before committing config changes (package.json, bunfig.toml, bun.lock, tsconfig, CI workflows). `bbase --fix` applies the safe fixes.
<!-- bun-baseline:end -->
