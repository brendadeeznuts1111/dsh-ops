# Ranking vs official (2026-08-27)

> **Addendum (2026-11-04, TAKEN):** the move is complete. `fork/master` is
> `fcc0ad462172` (exact copy of official, pushed). `preview/local-access` was rebased
> onto it — tip **`5b75cedc2121`**, 7 commits (remote Choose-workspace docs, ACCESS note,
> public-URL record, tutorial leaf + promotion, PWA, Bun capability seam) plus a
> preset re-home commit. Conflicts on the take: 26 in the stopped rebase (completed as a
> real merge), then only 5 generated files on the second pass. Gates after: `typecheck`
> 5/5, `doc-sync` 43/43, bun/tutorial tests 58/58, pairing 1220 pairs,
> `dsh nightly --only deepseek-harness` → 0 red. Deployment rebuilt from `fcc0ad4`
> (0.2.2-rc.1) and restarted (`runs = 10`).
>
> **Presets re-homed:** the fork's `bun`/`tutorial` presets lived at
> `apps/cli/config/agent-presets`, a path upstream deleted; they now ship as
> `packages/bundle/web-app/presets/{bun,tutorial}.patch.yml` (bundled in the web-app
> patch list, same ids/orders and isolated `ctx.bun`/`ctx.weather` groups).
>
> **Still watch:** loader `EntryTree.write()` → `commit(change)` change (overlay/preset
> YAML is that surface); the deployment `web` profile dropped the removed
> `dsh-experimental-agent-team-profile` bundle and the shared
> `~/.dsh/profiles/node_modules/@deepseek-ai` farm was rebuilt for the new closure.
> **Keep preview-only:** Bun seam, tutorial weather seam, PWA, ACCESS, local-access
> overlay.

> **Addendum (2026-11-04):** official `master` moved `ce7073d51254` → **`fcc0ad462172`**
> (dsh **0.2.2-rc.1**; npm `@deepseek-ai/dsh` still `0.2.1-rc.5`, so the deploy must build
> from git). **Pure fast-forward**: 926 commits ahead / 0 behind, 3,234 files,
> +92,783/−34,830, 304 merges / 67 PRs (#3372…#7873), window 2026-10-30 → 2026-11-04.
> Evidence: [`reports/deeper/official-delta.md`](../reports/deeper/official-delta.md).
>
> **What landed:** the 0.2.2 release train (`0.2.2-alpha.3` → `0.2.2-rc.1`); vendor bump
> cordis 4.1.0 + loader/include/hmr/group/logger-console 1.1.0 + schemastery 3.19.0;
> Agent Teams (`packages/team/*`, #7773); subagent catalog/ownership (#7697/#7059);
> MCP manager core (#3372); desktop/CUA channel + rollout work; `apply-patch` on→off→
> row-summary; 84 new `docs/upgrade-guide` files (no CHANGELOG upstream); deleted
> `packages/experimental/agent-team*` and `web-search-{exa,perplexity}`; shipped presets
> moved from the deleted `apps/cli/config/agent-presets` to
> `packages/bundle/web-app/presets/*.patch.yml` (upstream `f94495e527`, 2026-08-21).
>
> **Collision surface:** the fork's own delta is 129 files / 9 commits; the intersection
> with this official delta is **30 files** — all generated catalogs, docs/README indexes,
> `pnpm-lock.yaml`, `tsconfig.base.json`, `apps/cli/package.json` and the preset e2e —
> and **zero** fork source files. So the next rebase is catalog regeneration, not code
> merging. 23 of the 26 currently-unmerged paths match that forecast; all 26 belong to
> the in-progress commit `a3b0f175`.
>
> **Blocked right now:** `/Users/nolarose/code/deepseek-harness` is a stopped interactive
> rebase of `preview/local-access` onto the _old_ tip `ce7073d512` (9/9, 26 `UU`), and
> 20 of those paths are a bulk "take ours" checkpoint. Continuing as-is commits a tip with
> the Bun seam half-wired (lockfile, generated catalogs, tsconfig globs, `.1password/`
> ignore, `ACCESS.md --patch` block all dropped). Do not `git add -u && git rebase
--continue` until the merge/regeneration recipe in [`notes/REBASE.md`](REBASE.md#state-2026-11-04--official-moved-to-fcc0ad4-workflow-blocked-at-2)
> is done; `git rebase --abort` is the clean fallback. Detail:
> [`reports/deeper/conflict-map.md`](../reports/deeper/conflict-map.md).
>
> **Take / watch / keep:** TAKE the FF once unblocked (`bun run ops sync-tip`, then
> `pnpm install --frozen-lockfile && pnpm run build` in the deployed tree, restart, token);
> TAKE-by-regeneration for the 30 collision files; WATCH the loader `EntryTree.write()` →
> `commit(change)` change (the fork's overlay/preset YAML sits exactly on that surface) and
> re-home the bun/tutorial presets; KEEP the bun seam, tutorial weather, PWA, ACCESS and
> local-access overlay preview-only — none has an upstream source collision.

> **Addendum (2026-11-02):** official `master` moved `cd5ef81481` → `ce7073d51254`
> (release **0.2.1-rc.5** on npm, matching git). Notable upstream merges: webworker
> live-import bindings (#7552), mobile sidebar (#7576), `apply-patch` (#6747),
> automation event-trigger RFC docs. **`fork/master` was behind** until
> `bun run ops sync-tip` fast-forwards both `/Users/nolarose/code/deepseek-harness`
> and `/Users/nolarose/code/deepseek-harness-web` `master` and pushes the fork.
> Production LaunchAgent still points at `deepseek-harness-web` — after sync, run
> `pnpm install && pnpm run build` there, then `deploy/dsh/install.sh`. Public
> hostname SSOT: `scripts/harness-host.ts` → `dsh.bookdeskops.com`. **`preview/local-access`**
> (Bun seam WIP) still needs a manual rebase onto the new tip before it can replace
> `master` for deploy; see `notes/REBASE.md` §3.

> **Addendum (2026-08-27, later):** deployment migrated to the rebased branch.
> `fork/preview/local-access` rebased fixes pushed `89f90787b4` → `669a8579b4`:
> regenerated truncated `tsconfig.base.json` paths via `gen-tsconfig-paths`
> (old file was cut off at the webhook aliases — merge artifact), resynced
> `pnpm-lock.yaml` (missing `@deepseek-ai/dsh-tools@workspace:^` specifier),
> renamed `CallId` → `ToolCallId` in tutorial-tools tests. Production now runs
> from worktree `/Users/nolarose/code/deepseek-harness-web` (`pnpm run build`
> required on 0.1.2-alpha.1) via `com.nolarose.dsh-web` launchd service; the
> `--patch local-access.overlay.yml` argument is gone (overlay dropped with the
> privileged-`/api` commit), `--no-open` added for headless restarts. Auth is
> now BrowserAuth: first visit after Access needs the `/?token=…` sign-in URL
> from `dsh-web.out.log`, then a 30-day cookie. The main checkout
> `/Users/nolarose/code/deepseek-harness` keeps the Bun-seam WIP untouched on
> the old preview branch. New jobs: `bun.cron.dsh-heal` (5-min self-heal of the
> web + tunnel launchd services, `scripts/heal.ts`) and the previously missing
> `bun.cron.dsh-watch` (6-h external watch, independent of DSH uptime).
>
> **Grounding corrections (2026-08-27, evening):** per upstream
> `2026-08-24-browser-token-authentication`, the browser-auth signing secret is
> durable (`$DSH_HOME/.credentials.yaml`) — **existing cookies stay valid
> across web restarts**; only the launch token rotates (new browsers/
> authorities need the fresh `/?token=…` URL). Global revocation = delete the
> `client-connection/browser-session` credential record and restart. The
> dropped `allowPrivilegedOnTrustedHosts` commit was partially revived as
> `__DSH_PRIVILEGED_PAGE__` (fork commits `e89835ba3b` + `5e505a0a63`): the
> server fence already accepted trusted origins + cookie, but the client gated
> settings/credentials/deliverables on `isLoopback` (page hostname only), so
> the public origin rendered "settings are unavailable in this browser".
> frontend-static now contributes the global as a structured
> `webserver/index-inject` row behind `authorizeIndex`; the connection client
> folds it into `isLoopback`. Wire-verified: the four provider-directory RPCs
> return `ok:true` with public-origin Host/Origin + cookie; DNS-rebinding and
> cross-site fences still 403. The dsh-ops rotation watcher records rotation
> and exposes `bun run token` / MCP `dsh_token` (no auto-open — unnecessary
> once cookies-survive-restarts was established).

Official git moved `b150a551b8` → `cd5ef81481` (0.1.2-alpha.1, **988 commits, 6421 files, +324196/−127278**). npm unchanged (`0.1.1-rc.2`). Fork synced; `preview/local-access` rebased (6 commits — **privileged /api dropped as superseded**).

## Snapshot

Updated 2026-11-04 after the 0.2.2-rc.1 take.

| Ref                           | Value                                                                                     |
| ----------------------------- | ----------------------------------------------------------------------------------------- |
| Official `master`             | `fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159` (2026-11-04, dsh 0.2.2-rc.1)                   |
| `fork/master`                 | `fcc0ad462172` — **synced**, 0 ahead / 0 behind, pushed to the fork                       |
| `preview/local-access`        | `5b75cedc2121` (8 commits ahead: 7 rebased + preset re-home, pushed `--force-with-lease`) |
| `preview/client-domain-graph` | `707450f066` — local-only, stale since 2026-08-14, recorded as dropped; not rebased       |
| npm `@deepseek-ai/dsh`        | `0.2.1-rc.5` (unchanged; npm lags git `0.2.2-rc.1` — the deploy builds from git)          |

## What moved this check

`b150a551b8` → `cd5ef81481` via merge `#3248` (`release/dsh-0.1.2-alpha.1`). 988 commits, 6421 files, +324196 / −127278. This is the **major client-architecture release**:

- **Browser auth (`BrowserAuth`)**: persistent browser-session cookies (30-day, `cookieMaxAgeDays`) replace the privileged-method loopback gate. `PRIVILEGED_METHODS` deleted from `connection/src/index.ts`; `requestRejection` = Host/Origin fence + browser auth
- **Remote controllers migration**: `settings`, `credentials`, `directory-picker`, `subagent` browser control moved to Remote (apiproxy RPCs removed)
- **Client runtime restructure**: `packages/client/runtime` largely dismantled into per-owner packages; `client-session-conversation-chat` split; webworker runtime (fs watches, VFS, model-executed shell); inspector (CDP); Agent Teams Web/CLI profiles
- **`examples/` directory deleted** upstream — example leaves moved/removed; only `packages/examples/agent-spine-demo` remains
- Web UI: optimistic submit echo, textarea refactor, mention UX, question drafts across session switch, packed history transport

## Actions taken

1. **`fork/master` fast-forwarded** `b150a551b8` → `cd5ef81481`, pushed (exact copy of official).
2. **`preview/local-access` rebased**, pushed `--force-with-lease` (`df5315c49` → `89f90787b4`). **The privileged `/api` commit (allowPrivilegedOnTrustedHosts) was DROPPED** — official shipped real browser auth (`BrowserAuth` + 30-day cookies) which supersedes it. The flag existed because "trustedHosts is not auth"; official now adds auth for all `/api` traffic. Keeping the flag would be a no-op against the new `requestRejection` (fence + auth). Old commit preserved at `c1f5b7e3bc` for recoverability.
3. Remaining 6 commits (remote browse docs ×3, PWA, tutorial-tools leaf + promotion) rebased. Conflicts resolved:
   - `connection/src/index.ts`: skipped (commit dropped)
   - `examples/` deleted upstream → leaf commit's examples/ docs+package.json took the deletion; leaf files kept for promotion rename detection; promotion commit completed the move to `packages/examples/tutorial-tools` and `examples/` stays gone
   - `SAFETY.i18n.yaml`: git rename misfire (promotion touched deleted `examples/README.i18n.yaml`) → took master's record
   - `frontend-static` src/READMEs: MIME table kept both (.gz + .png), READMEs took official's new structure + our PNG note
   - `config-catalog.{md,zh.md}`: rebuilt from full master (read-tool truncation hazard) + tutorial-tools library line only (no flag block)
   - `capability-seams.{md,zh.md}`: kept official's llm-deepseek node + our tutorial/weather nodes and `ctx.weather` row
   - `knip.json`: kept our tutorial-tools entry (official removed acp-demo entry)
   - `tsconfig.base.json`: kept both official's model-selection-settings + our tutorial-tools paths
   - `web-agent-presets.e2e.ts`: official renamed code→ptc; kept `cordis,minimal,ptc,standard,tutorial`
   - `project-doc-site.spec.ts`: 46 (master) + tutorial = 47 zh pages
   - `pnpm-lock.yaml`: took official's dep versions + deleted examples/jsonrpc-demo + kept our tutorial-tools entry
4. No domain-graph branch (dropped 2026-08-19).

## Official — take / watch / already have

1. **TAKEN** official git `cd5ef81481` onto `fork/master`.
2. **SUPERSEDED + DROPPED** `allowPrivilegedOnTrustedHosts` — official's `BrowserAuth` (persistent cookies, 30-day) is real privileged-method auth. Our flag was the stopgap; it no longer maps onto `requestRejection`.
3. **KEEP OURS** remote browse + Access docs (official uses Remote controllers now, but our browse picker/ACCESS story still preview-only).
4. **KEEP** PWA (rebased clean; frontend-static 404 behavior changed upstream, our service worker still network-only).
5. **KEEP** tutorial-tools weather seam (now the fork's most distinctive remaining item; `ctx.weather` seam is genuinely fork-only).
6. **WATCH** #2118 / #2119 (history freeze, plugin isolation) — still the highest-value collision risk.

## Fork-only — keep / isolate / finish

| Rank  | Item                                | Verdict                                                          |
| ----- | ----------------------------------- | ---------------------------------------------------------------- |
| 1     | Remote browse + `ACCESS.md`         | Keep preview-only.                                               |
| 2     | PWA (network-only SW)               | Keep preview.                                                    |
| 3     | Tutorial-tools weather seam         | Keep preview (`89f90787b`). Do not put on `fork/master`.         |
| ~~—~~ | ~~`allowPrivilegedOnTrustedHosts`~~ | **DROPPED** (2026-08-27) — superseded by official `BrowserAuth`. |
| ~~—~~ | ~~Client domain-graph~~             | **DROPPED** (2026-08-19).                                        |

## Branch topology after the 0.2.2 take (2026-11-04)

`preview/local-access` is now the **Bun-seam lineage** (3 docs, tutorial leaf + promotion, PWA, Bun
capability seam), rebased onto `fcc0ad4`, with the fork presets re-homed into
`packages/bundle/web-app/presets/{bun,tutorial}.patch.yml`. Verified state:
[`reports/deeper/watch-verify-5b75cedc.md`](../reports/deeper/watch-verify-5b75cedc.md).

The published tip before the take, `5e505a0a63`, carried more: the browser-auth-gated privileged page
(`__DSH_PRIVILEGED_PAGE__`, `e89835ba3b` + `5e505a0a63`) and, on top of it, the CF Access principal
commit (`67b1507a47`). That feature is **not** on the new branch; it survives on
`feat/bun-capability-seam` (pushed, `ea1b466220`) and local-only `preview/cf-access-principal` /
`perf/baseline-first` — all still on the old `cd5ef81481` base, so any of them needs its own rebase
before it can be deployed. Official 0.2.2 still derives `connection.isLoopback` from the page hostname
and `ui-settings-general` gates its settings document store on it, so the patch is not obsolete yet.
Decision: rebase `feat/bun-capability-seam` (or `preview/cf-access-principal`) onto `5b75cedc` if
public-origin settings/credentials matter; otherwise keep the surface preview-only and loopback-only.

## Action on the next official git commit

Take it onto `fork/master`, then rebase `preview/local-access` (only preview branch). Generated catalogs: always verify length against master (read-tool truncation hazard). Official's Remote-controller migration may collide with our browse picker next.
