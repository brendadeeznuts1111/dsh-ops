# Live DSH deployment on this machine

Facts verified 2026-11-04 12:45 CST. This is the deployment that `dsh-official-watch`
and the launchd jobs operate on. It is **not** the same thing as the desktop app.

## The two surfaces

| Surface | Host / port | Profile | Version | Serves |
|---|---|---|---|---|
| Checkout + launchd (`com.nolarose.dsh-web`) | `127.0.0.1:3080`, public `https://dsh.bookdeskops.com` | `web` | 0.2.2-alpha.2 | the always-on ops UI; has `dsh-official-watch`, fourc, agent-team, inspector, plugin-market |
| Desktop app (`DeepSeek Harness.app`) | `127.0.0.1:53269` (OS-assigned) | `desktop` | 0.2.1-rc.5 | the local GUI; has fourc, sportsdesk desk/ops, polymarket, terminal, session-search — **not** `dsh-official-watch` |

Both read the same `~/.dsh` (sessions, credentials, workspaces) but keep separate
profile directories (`~/.dsh/profiles/web`, `~/.dsh/profiles/desktop`). A tool
available in one profile is not available in the other.

## Serve tree

- Deployed checkout: `/Users/nolarose/code/deepseek-harness-web`
  - branch `web-tip` at `ce7073d` (= fork master at the last watch); tree **clean**
    (verified `git status --short` empty after the 12:31 restart, `runs = 9`)
  - the WIP that was uncommitted here (26 modified + 5 untracked paths: fs
    diagnostics, inspect retry, browser MCP, regenerated docs, `bunfig.toml`,
    client test artifacts) is stashed as `stash@{0}` on `web-tip` and also saved
    in [`reports/setup/harness-web-wip.patch`](../reports/setup/harness-web-wip.patch).
    Restore with `git stash pop` in that checkout — then restart `dsh-web` to serve it.
  - the server boots `apps/cli/src/bin.ts` through tsx with no watcher, so a
    restart is always required for a tree change to take effect.
- `scripts/web.ts` in this repo hard-codes the same root and hand-starts that
  server with the public-origin flags.
- Public origin: `https://dsh.bookdeskops.com`, Cloudflare Tunnel
  `3b081e1e-9bd7-4f6e-b953-084940fa0503`, config `~/.cloudflared/config-dsh.yml`
  maps the hostname to `http://127.0.0.1:3080`. Cloudflare Access sits in front.
- The LaunchAgent runs
  `node --import tsx/esm apps/cli/src/bin.ts web --no-open --port 3080
  --public-url https://dsh.bookdeskops.com --trusted-host dsh.bookdeskops.com`.

## Browser auth

The server requires a token: `GET /` and any `/api/<rpc>` return 401 without it. In
this version there is no `/api/status` route — an authenticated call to it is a 404;
the real API surface is `/api/<rpc>` (e.g. `/api/settings/describe`, 24 namespaces).
The token is minted per process launch and written to
`~/Library/Logs/dsh-web.out.log` as `dsh web: <url>?token=...`.

- `bun run token` — print local + public redemption URLs (exits 1 if the token
  in the log is stale)
- `bun run token --renew` — restart `dsh-web` to mint a fresh token, then print

Redeeming on either host signs a cookie for the host that redeemed it, so the
public origin needs its own redemption visit.

## Watch state from the desktop app (no profile change)

Decision 2026-11-04 (evidence: [`reports/setup/profile-audit.md`](../reports/setup/profile-audit.md)):
do **not** install `dsh-official-watch` into the running `desktop` profile. Every supported
install path needs a full Desktop quit/reopen, the packaged GUI cannot install this unpublished
`link:` package, and a failed load enters native recovery, which renames the user's
`cordis.patch.yml` and starts from an empty patch. Read-only access from the desktop session is
enough because watch state is files in this workspace, not a host service:

```sh
bun run ops status          # deployment + watch table; fastest "is it healthy" probe
bun run ops status --json   # machine-readable
bun run ops watch           # one official/fork/npm check; silent unless something moved
bun run token               # browser-auth redemption URLs
```

Deferred option (only after this session ends and a quit/reopen is acceptable): add the
commented `@deepseek-ai/dsh-mcp-client` block from `~/.dsh/profiles/desktop/cordis.patch.yml`
pointing at `bun scripts/mcp.ts` (`dsh_health`, `dsh_watch_now`, `dsh_token`, `dsh_restart`).

## Launchd jobs

| Label | Schedule | Purpose |
|---|---|---|
| `com.nolarose.dsh-web` | KeepAlive | boots the `web` profile (the server) |
| `com.nolarose.dsh-tunnel` | KeepAlive | `cloudflared` tunnel for the public origin |
| `bun.cron.dsh-heal` | `StartInterval 300` | re-bootstrap web/tunnel if unloaded; quiet when healthy |
| `bun.cron.dsh-watch` | `StartInterval 21600` | external official-vs-fork poll (independent of DSH uptime) |
| `bun.cron.dsh-radar` | weekly | dependency/radar scan |
| `com.nolarose.dsh-doctor` | daily 08:00 | `~/dotfiles/bin/dsh-doctor` environment report |
| `com.nolarose.dsh-nightly-gate` | daily 05:10 | repo nightly proof run |
| `com.nolarose.dsh-backup-4c` | Sun 04:30 | history.db backup (plist installed Nov 1; first launchd run due Sun Nov 8, manual run OK Nov 1) |

Status 2026-11-04 12:45 (all 8 labels loaded, per-label `launchctl print`): web/tunnel
running; doctor runs=4, nightly runs=3, both last exit 0; **heal runs=5 exit 0** — its
5-minute timer keeps firing on its own (the 12:35 run re-recorded token rotation); **watch
proven by kickstart (runs=1 exit 0)** — silent because `state.json` already held
`fcc0ad4`; radar armed (next Mon 09:09); backup-4c loaded, first launchd fire Sun Nov 8.
`bun run ops status` reads DEGRADED **only** from upstream drift (fork tip is 926 commits
behind official) — every serving component is green.

Plists live in `~/Library/LaunchAgents/`. The in-process Cordis plugin also polls
every 6h while `dsh web` runs, so watch state advances even if
`bun.cron.dsh-watch` is unloaded — but the external poll is the one that works
when DSH is down.

Gotcha: `launchctl list` returns nothing in agent shells (`exit=1`, no output), so
`dsh status`'s "not loaded" lines are false negatives there. Check a specific
label instead:

```sh
launchctl print gui/$(id -u)/bun.cron.dsh-heal | grep -E 'state =|last exit code'
```

Bootstrap a missing agent (needs launchd access outside the agent sandbox):

```sh
launchctl enable   gui/$(id -u)/<label>
launchctl bootstrap gui/$(id -u) "$HOME/Library/LaunchAgents/<label>.plist"
launchctl kickstart -k gui/$(id -u)/<label>   # to run once now
```

## Harness CLI

`dsh` on PATH is the personal verification-loop dispatcher, not the harness.
Use `dsh-harness` (this repo's `scripts/dsh-harness`, symlinked into
`~/.bun/bin`) for the upstream CLI — e.g. `dsh-harness plugin --profile web add
<path>` or `dsh-harness --profile web --dump-config`. It defaults to the deployed
checkout; override with `DSH_HARNESS_ROOT`.

## Product checkout (not the serving tree)

`/Users/nolarose/code/deepseek-harness` is a **stopped interactive rebase**:
branch `preview/local-access` onto `ce7073d512` (fork master), last command 9/9
(`a3b0f175` Bun capability seam), 26 unmerged `UU` paths but zero conflict markers,
`HEAD` detached at `4dce684c`. This is user work-in-progress — do not resolve it
from an ops session.

Its nightly `typecheck` red is **environmental, not a type error**: `Host Typert`
fails on `packages/experimental/action-cards/src/index.ts:91` because `zod` cannot
resolve from that package — the checkout's install is stale for the post-rebase base
(pnpm 11.7.0 install from Nov 1 vs the repo pin 11.28.5; 251 per-package
`node_modules`/32 `zod` links, vs the deployed tree's 398/86). `action-cards` is
neither conflicted nor modified. Fix **after** the rebase is settled:

```sh
cd /Users/nolarose/code/deepseek-harness
git add -u && git rebase --continue   # or: git rebase --abort (returns to a3b0f175)
pnpm install --frozen-lockfile
SHIP=1 ~/dotfiles/bin/prepush-gate
```

## Known doc drift

`/Users/nolarose/code/deepseek-harness/ACCESS.md` still documents
`dsh.misson-control.com`. The live hostname in the plist, `scripts/harness-host.ts`
and `~/.cloudflared/config-dsh.yml` is `dsh.bookdeskops.com`. Trust this file
over that one until it is corrected. The correction is **deferred**: `ACCESS.md`
is one of the 26 unmerged paths in the stopped rebase above, so editing it would
meddle with that conflict resolution. Do it as a separate commit after the rebase.
