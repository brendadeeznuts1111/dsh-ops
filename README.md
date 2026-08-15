# dsh-ops

Dedicated DSH workspace for watching [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) against the [brendadeeznuts1111 fork](https://github.com/brendadeeznuts1111/deepseek-harness).

Open this folder as a second workspace in the existing Web UI. Do not clone the harness monorepo here.

## Plugin

`dsh-official-watch` is an installable Cordis bundle. The web profile loads it with:

```sh
# from the harness checkout
node --import tsx/esm apps/cli/src/bin.ts plugin --profile web add /Users/nolarose/code/dsh-ops
```

That adds the package to `~/.dsh/profiles/web` and inserts the bundle patch. The plugin:

- registers `official_watch_status` and `official_watch_check`
- adds a system-prompt section so the model knows when to use them
- polls every 6 hours
- delivers with `agent.followup` when live, Typert resume when cold, HTTP `session.prompt` only if lookup fails

```sh
bun run link-peers     # symlink @deepseek-ai/* from ~/.dsh/profiles/node_modules
bun run watch          # one-shot from the shell
bun test
bun run deliver:handshake
```

The live 6-hour poll is the Cordis plugin inside `dsh web`, not a Bun.cron LaunchAgent. `state.json` is local (gitignored).

## When something moves

1. Read `state.json`.
2. Follow [notes/REBASE.md](notes/REBASE.md).
3. Re-rank against [notes/RANKING.md](notes/RANKING.md).

Do not rebase `preview/*` until official **git** `master` moves. npm `0.1.0-rc.6` with no matching git commit is not a take.
