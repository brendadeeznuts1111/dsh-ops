# dsh-ops

Cordis bundle for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (`dsh-plugin` on GitHub).

Dedicated DSH workspace for watching [deepseek-ai/deepseek-harness](https://github.com/deepseek-ai/deepseek-harness) against the [brendadeeznuts1111 fork](https://github.com/brendadeeznuts1111/deepseek-harness).

Open this folder as a second workspace in the existing Web UI. Do not clone the harness monorepo here.

## Plugin

`dsh-official-watch` is an installable Cordis bundle. The web profile loads it with:

```sh
# from the harness checkout ($CODE_ROOT defaults to ~/code)
dsh-harness plugin --profile web add "${CODE_ROOT:-$HOME/code}/dsh-ops"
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

As of 2026-08-27 there is also an **external** poll independent of DSH uptime: the `bun.cron.dsh-watch` LaunchAgent (every 6h) runs `bun run watch` outside DSH, and `bun.cron.dsh-heal` (every 5 min) runs `bun run heal` to re-bootstrap the `dsh-web`/tunnel launchd services if they die or get unloaded.

## Harness CLI

`dsh` on PATH is the personal verification-loop dispatcher (`~/.bun/bin/dsh` →
`~/dotfiles/bin/dsh`), **not** the DeepSeek Harness CLI: `dsh plugin` and
`dsh --profile web --dump-config` fail there with `unknown command`. Use the
wrapper instead:

```sh
dsh-harness --version
dsh-harness --profile web --dump-config
dsh-harness plugin --profile web add <path>
```

`scripts/dsh-harness` is symlinked into `~/.bun/bin/dsh-harness` and defaults to
`$CODE_ROOT/deepseek-harness-web` (`DSH_HARNESS_ROOT`). `bun run harness -- …` works too.

## Live deployment

The always-on UI is the launchd `dsh web` server on `127.0.0.1:3080`, published at
`https://dsh.bookdeskops.com` through the `dsh-web` Cloudflare Tunnel. It runs the
`web` profile (this watch plugin included) from `$DSH_HARNESS_ROOT`. The desktop app is a
separate install with the `desktop` profile. Full facts — ports, profiles,
tokens, launchd labels, bootstrap commands, and known doc drift — are in
[notes/DEPLOYMENT.md](notes/DEPLOYMENT.md).

## MCP control plane

`scripts/mcp.ts` is a zero-dependency MCP server (stdio, JSON-RPC 2.0) for manual/agent-driven operation of the deployment. Tools:

| Tool            | What it does                                                         |
| --------------- | -------------------------------------------------------------------- |
| `dsh_health`    | Origin probe + launchd state of `dsh-web` and the tunnel (read-only) |
| `dsh_restart`   | Kickstart/bootstrap `web` or `tunnel` through launchd                |
| `dsh_watch_now` | Run one official/fork/npm watch check immediately                    |

Register it in any MCP client with:

```sh
bun run mcp
```

OpenCode (`opencode.json`), for example: `{ "mcp": { "dsh-ops": { "type": "local", "command": ["bun", "run", "mcp"], "enabled": true } } }` with `cwd`-relative execution from this workspace.

## When something moves

1. Read `state.json`.
2. Follow [notes/REBASE.md](notes/REBASE.md).
3. Re-rank against [notes/RANKING.md](notes/RANKING.md).

Do not rebase `preview/*` until official **git** `master` moves. npm `0.1.0-rc.6` with no matching git commit is not a take.

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
