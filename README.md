# dsh-ops

Dedicated DSH workspace for watching [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) against the [brendadeeznuts1111 fork](https://github.com/brendadeeznuts1111/deepseek-harness).

Open this folder as a second workspace in the existing Web UI. Do not clone the harness monorepo here.

## Watch

```sh
bun run watch          # one-shot; silent if nothing moved
bun run register       # launchd: every 6 hours at minute 17
bun run unregister
```

A real `CHANGED` line also POSTs `session.prompt` to `http://127.0.0.1:3080` so the DeepSeek agent in the `official-watch` session runs. Idle ticks stay silent (no DSH tokens).

```sh
bun run deliver:handshake   # create workspace + session, send the first turn
```

The OS job writes `~/Library/LaunchAgents/bun.cron.dsh-watch.plist`. Stdout/stderr:

- `/tmp/bun.cron.dsh-watch.stdout.log`
- `/tmp/bun.cron.dsh-watch.stderr.log`

`state.json` is local (gitignored). First run prints `INIT …` and seeds it.

## When something moves

1. Read `state.json`.
2. Follow [notes/REBASE.md](notes/REBASE.md).
3. Re-rank against [notes/RANKING.md](notes/RANKING.md).

Do not rebase `preview/*` until official **git** `master` moves. npm `0.1.0-rc.6` with no matching git commit is not a take.
