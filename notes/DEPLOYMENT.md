# Live DSH deployment on this machine

Facts verified 2026-11-04 13:45 CST. This is the deployment that `dsh-official-watch`
and the launchd jobs operate on. It is **not** the same thing as the desktop app.

> **Amended 2026-11-18 10:25 CST — runtime and state home changed.** The web Host now
> runs the **bundled runtime CLI**
> (`/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh web`,
> 0.2.2-rc.3, Electron-as-Node) instead of this checkout through tsx, and keeps its own
> state home `DSH_HOME=~/dsh-web-home`; `~/.dsh` belongs to the Desktop app. The
> serve-tree and program-args paragraphs below are therefore historical (a checkout
> change no longer reaches the public site). Tunnel, origin, fence and auth behaviour
> are unchanged. Current SSOT: `deploy/PUBLIC-DEPLOYMENT.md`.

## The two surfaces

| Surface                                     | Host / port                                            | Profile   | Version        | Serves                                                                                                                                                |
| ------------------------------------------- | ------------------------------------------------------ | --------- | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Checkout + launchd (`com.nolarose.dsh-web`) | `127.0.0.1:3080`, public `https://dsh.bookdeskops.com` | `web`     | **0.2.2-rc.1** | ops UI only: `dsh-official-watch`, fourc, inspector, plugin-market — **no sportsdesk bundles** ([PROFILES.md](./PROFILES.md))                         |
| Desktop app (`DeepSeek Harness.app`)        | `127.0.0.1:53269` (OS-assigned)                        | `desktop` | 0.2.1-rc.5     | local GUI: sportsdesk, polymarket, terminal, session-search — **not** `dsh-official-watch`; retired `agent-team-profile` bundle removed from manifest |

Both read the same `~/.dsh` (sessions, credentials, workspaces) but keep separate
profile directories (`~/.dsh/profiles/web`, `~/.dsh/profiles/desktop`). A tool
available in one profile is not available in the other.

**Desktop in-app updates:** the Electron shell stops only the **desktop** Host.
If preparation fails with `graceful task teardown` / `shutdown acknowledged false`,
stop running desktop agents (and exit macOS fullscreen), then retry from the
update UI. You do **not** need to stop `com.nolarose.dsh-web`; it is a different
Host process on the `web` profile.

## Serve tree

- Deployed checkout: `$DSH_HARNESS_ROOT` (default `$CODE_ROOT/deepseek-harness-web`)
  - branch `web-tip` at `fcc0ad462172` (= official master = fork master, **0.2.2-rc.1**);
    tree **clean**
  - built for the new tip in place: `pnpm install && pnpm run build` → 10/10 build gates,
    then `launchctl kickstart -k gui/$(id -u)/com.nolarose.dsh-web` → `runs = 10`,
    new listener pid (81002 at 13:37 CST). The browser client (`apps/web/dist`) and
    `apps/cli/lib/bin.js` are build artifacts; host code runs from source via tsx.
  - the 2026-11-04 morning WIP that used to be uncommitted here stays stashed on
    `web-tip` as `stash@{0}` and in
    [`reports/setup/harness-web-wip.patch`](../reports/setup/harness-web-wip.patch);
    restore with `git stash pop` (then restart) if that work should come back.
  - the server boots `apps/cli/src/bin.ts` through tsx with no watcher, so a
    restart is always required for a tree change to take effect.
- `scripts/web.ts` in this repo delegates to the checkout's `pnpm dsh web`
  (`--watch` → `pnpm run dev:web`) with the public-origin flags.
- Public origin: `https://dsh.bookdeskops.com`, Cloudflare Tunnel
  `3b081e1e-9bd7-4f6e-b953-084940fa0503`, config `~/.cloudflared/config-dsh.yml`
  maps the hostname to `http://127.0.0.1:3080`. Cloudflare Access sits in front.
- LaunchAgents and tunnel config SSOT: `~/code/dsh-ops/deploy/` (install with
  `bash ~/code/dsh-ops/deploy/dsh/install.sh`). Program args match
  [public-deployments.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/public-deployments.md):
  `node --import tsx/esm apps/cli/src/bin.ts web --no-open --port 3080
--public-url https://dsh.bookdeskops.com/ --trusted-host dsh.bookdeskops.com`.
  Checklist vs upstream: [deploy/PUBLIC-DEPLOYMENT.md](../deploy/PUBLIC-DEPLOYMENT.md).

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

Cookie lifetime is the `connection` entry's `cookieMaxAgeDays` (default 30). The
deployed profile sets **365**, verified on a redemption as `Max-Age=31536000`
(`Expires` one year out), in
`~/dsh-web-home/profiles/web/cordis.patch.yml`. That path is the point: the
LaunchAgent runs with `DSH_HOME=~/dsh-web-home`, so the same entry added to
`~/.dsh/profiles/web/cordis.patch.yml` (the Desktop app's home) changes nothing
here — a restart still mints 30-day cookies. The signing secret is in the
credentials store, so restarts and the longer lifetime do not invalidate cookies
already issued.

## Watch state from the desktop app (no profile change)

Decision 2026-11-04 (evidence: [`reports/setup/profile-audit.md`](../reports/setup/profile-audit.md)):
do **not** install `dsh-official-watch` into the running `desktop` profile. Every supported
install path needs a full Desktop quit/reopen, the packaged GUI cannot install this unpublished
`link:` package, and a failed load enters native recovery, which renames the user's
`cordis.patch.yml` and starts from an empty patch. Read-only access from the desktop session is
enough because watch state is files in this workspace, not a host service:

```sh
bun run ops status            # deployment + watch table; exit 1 while DEGRADED
bun run ops status --json     # {verdict, checkedAt, machine, rows[]}; each row carries `data`
bun run ops watch           # one official/fork/npm check; silent unless something moved
bun run smoke:desk          # desk WS bridge on both hosts: subprotocol, frames, close code
bun run smoke:desk-http     # desk ranges/validators: ranged vs compressed delivery paths
bun run proof               # 17-check proof run -> reports/proof/{out.txt,out.json}
bun run proof:report        # render reports/proof/report.html from out.json
bun run proof:serve         # serve the report (PORT=4031); compile: bun build --compile scripts/proof-serve.ts --outfile reports/proof/proof-report
bun run token               # browser-auth redemption URLs
```

Deferred option (only after this session ends and a quit/reopen is acceptable): add the
commented `@deepseek-ai/dsh-mcp-client` block from `~/.dsh/profiles/desktop/cordis.patch.yml`
pointing at `bun scripts/mcp.ts` (`dsh_health`, `dsh_watch_now`, `dsh_token`, `dsh_restart`).

## Launchd jobs

| Label                           | Schedule              | Purpose                                                                                         |
| ------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------- |
| `com.nolarose.dsh-web`          | KeepAlive             | boots the `web` profile (the server)                                                            |
| `com.nolarose.dsh-tunnel`       | KeepAlive             | `cloudflared` tunnel for the public origin                                                      |
| `bun.cron.dsh-heal`             | `StartInterval 300`   | re-bootstrap web/tunnel if unloaded; quiet when healthy                                         |
| `bun.cron.dsh-watch`            | `StartInterval 21600` | external official-vs-fork poll (independent of DSH uptime)                                      |
| `bun.cron.dsh-radar`            | weekly                | dependency/radar scan                                                                           |
| `com.nolarose.dsh-doctor`       | daily 08:00           | `~/dotfiles/bin/dsh-doctor` environment report                                                  |
| `com.nolarose.dsh-nightly-gate` | daily 05:10           | repo nightly proof run                                                                          |
| `com.nolarose.dsh-backup-4c`    | Sun 04:30             | history.db backup (plist installed Nov 1; first launchd run due Sun Nov 8, manual run OK Nov 1) |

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

## Product checkout — take 0.2.2-rc.1 (done 2026-11-04)

`$DSH_HARNESS_WIP_ROOT` (`$CODE_ROOT/deepseek-harness`) sits on `preview/local-access` at
`5b75cedc2121` (7 rebased commits plus the preset re-home) on top of official
`fcc0ad462172`, tree clean and pushed to the fork with `--force-with-lease`.

- backup refs kept: tag `backup/pre-rebase-a3b0f175`, branch
  `backup/preview-local-access-20261104` (both at the original `a3b0f175`)
- the stopped 20/26 "take ours" rebase was completed as a real merge: hand merges for
  `ACCESS.md`, `.gitignore`, `AGENTS.md`, the package indexes; regenerate-don't-merge for
  `pnpm-lock.yaml`, the four catalogs, `api-catalog.ts` and the `*.i18n.yaml` records
- source ports the new base forced on the fork: `CallId` → `ToolCallId`, single-call
  `ctx.tools.execute` → `ToolBatchInput`/`executeToolFixture`, jobs `owner: SessionId`,
  profile-entry settings (`settingsNamespace`/`installSettingsSection`/`SettingsProvider`
  removed), dead `invariants` subsystem dropped, new doc standard applied to fork docs
- the second rebase onto official `fcc0ad4` hit only 5 generated-file conflicts
- fork presets re-homed from the upstream-deleted `apps/cli/config/agent-presets` to
  `packages/bundle/web-app/presets/{bun,tutorial}.patch.yml` (`5b75cedc21`)
- gates on the result: `typecheck` 5/5, `doc-sync` 43/43, bun/tutorial tests 58/58,
  translation pairing 1220 pairs consistent, `dsh nightly --only deepseek-harness` →
  **0 red**

## Known doc drift

`ACCESS.md` on `preview/local-access` now carries the live `dsh.bookdeskops.com`
hostname (fixed inside the rebase resolution). The deployed checkout serves fork
`master`, which does not carry that file; `dsh-ops/notes/DEPLOYMENT.md` remains the
authoritative deployment map until the branch lands.
