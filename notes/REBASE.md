# When official git moves

`fork/master` must stay an exact copy of official `master`. Preview branches rebase; they do not merge into `master`.

## 1. Confirm it is git, not only npm

```sh
bun run watch
cat state.json
```

If `npmDsh` moved and `officialMaster` did not: **stop**. Note it in `RANKING.md`. Do not retarget the fork.

## 2. Fast-forward `fork/master`

From `/Users/nolarose/code/deepseek-harness`:

```sh
git fetch origin master
git checkout master
git merge --ff-only origin/master
git push fork master
```

## 3. Rebase preview, local-access first

```sh
git checkout preview/local-access
git rebase master
# expect conflicts in:
#   packages/client/connection/src/index.ts
#   apps/web/index.html
#   apps/web/src/main.ts
#   apps/web/public/manifest.webmanifest
#   packages/host/frontend-static
git push --force-with-lease fork preview/local-access
```

Do not reintroduce `allowPrivilegedOnTrustedHosts`; upstream BrowserAuth superseded it.

## 4. Rebase domain-graph last, or discard

```sh
git checkout preview/client-domain-graph
git rebase master
```

If official edited `packages/client/runtime` or `packages/client/ui-conversation` heavily: **take theirs and drop this branch**. Do not try to win a rename war.

## 5. Re-rank

Update `notes/RANKING.md` with the new SHA, what landed, and what still conflicts.

## State 2026-11-04 — DONE: `fcc0ad4` taken, preview rebased and deployed

Official moved `ce7073d51254` → `fcc0ad462172` (0.2.2-rc.1; npm still `0.2.1-rc.5`).
The whole §1–§5 flow is complete:

1. `bun run ops sync-tip` fast-forwarded both checkouts to `fcc0ad4` and pushed
   `fork/master` (verified equal to official).
2. The stopped rebase was **not aborted**: the 20/26 bulk "take ours" checkpoint was
   replaced by a real merge — hand merges for `ACCESS.md`/`.gitignore`/`AGENTS.md`/package
   indexes, regenerate-don't-merge for `pnpm-lock.yaml`, the catalogs
   (`gen-tsconfig-paths`, `gen-cordis-api`, `gen-config-catalog`, `gen-tool-catalog`,
   `gen-doc-graphs`, `gen-cordis-catalog`, `gen-plugin-packages`) and the i18n pairing
   records, plus the source ports the new base required (`ToolCallId`, batch tool
   execution, jobs `owner: SessionId`, profile-entry settings, dropped `invariants`
   subsystem, new doc standard).
3. `preview/local-access` was rebased onto the new master (only 5 generated-file
   conflicts), the fork presets were re-homed into the web-app bundle patches, and the
   branch was pushed `--force-with-lease` — tip `5b75cedc2121`.
4. Gates on the result: `typecheck` 5/5, `doc-sync` 43/43, bun/tutorial tests 58/58,
   pairing 1220 consistent, `dsh nightly --only deepseek-harness` 0 red.
5. Deployment: `deepseek-harness-web` switched to `fcc0ad4`, `pnpm install && pnpm run
   build` (10/10), profile reconciled for the new bundle closure, `dsh-web` restarted
   (`runs = 10`) and the token re-minted.

Backup refs from before the resolution: tag `backup/pre-rebase-a3b0f175`, branch
`backup/preview-local-access-20261104`.

Next official move: repeat §1–§5 as-is; the regenerate-don't-merge rule is what keeps
this cheap.
