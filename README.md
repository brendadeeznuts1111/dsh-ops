# dsh-ops

Dedicated DSH workspace for watching [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) against the [brendadeeznuts1111 fork](https://github.com/brendadeeznuts1111/deepseek-harness).

Open this folder as a second workspace in the existing Web UI. Do not clone the harness monorepo here.

## Plugin

`plugin.ts` is a Cordis function plugin. The web profile patch inserts it by absolute path:

```yaml
- insert:
    - id: official-watch
      name: /Users/nolarose/code/dsh-ops/plugin.ts
      config:
        everySeconds: 21600
```

While `dsh web` is running it polls official git + npm every 6 hours and queues `session.prompt` into the `official-watch` session on a real change. Idle ticks stay silent.

```sh
bun run watch          # one-shot from the shell
bun run register       # optional OS backup if dsh web is down
bun run unregister
```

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
