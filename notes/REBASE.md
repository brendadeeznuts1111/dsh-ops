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

Keep `allowPrivilegedOnTrustedHosts` if official copies discussion #2117 literally.

## 4. Rebase domain-graph last, or discard

```sh
git checkout preview/client-domain-graph
git rebase master
```

If official edited `packages/client/runtime` or `packages/client/ui-conversation` heavily: **take theirs and drop this branch**. Do not try to win a rename war.

## 5. Re-rank

Update `notes/RANKING.md` with the new SHA, what landed, and what still conflicts.

## State 2026-11-04 — official moved to `fcc0ad4`, workflow blocked at §2

Official moved `ce7073d51254` → `fcc0ad462172` (observed 2026-11-04T13:26Z; npm unchanged
at `0.2.1-rc.5`). That is a **git** move, so §2 applies — but it is currently blocked:
`/Users/nolarose/code/deepseek-harness` is a **stopped interactive rebase** of
`preview/local-access` onto the *old* tip `ce7073d512` (9/9, `stopped-sha a3b0f175d8`,
HEAD detached `4dce684cc3`, 26 `UU` paths). `git checkout master` fails until that
rebase is resolved or aborted.

Official objects are already fetched (`git fetch origin master` in both checkouts;
`bun run ops sync-tip --dry-run` prints both trees moving `ce7073d` → `fcc0ad4`, no push).

### Danger in the stopped rebase

Evidence: [`reports/deeper/conflict-map.md`](../reports/deeper/conflict-map.md).
**20 of the 26 `UU` paths in the worktree are byte-identical to stage `:2:`** — a bulk
"take ours" checkpoint that was never staged, with no `rerere`. Continuing as-is commits
a tip where the Bun seam **files** exist but every **registration** of them is dropped:
`pnpm-lock.yaml` bun importers, generated `api-catalog.ts` `ctx.bun`, `tsconfig.base.json`
bun globs, config/tool/capability catalogs, package indexes, `.gitignore` `.1password/`,
the `AGENTS.md` bun row, and `ACCESS.md`'s `--patch` Start block. Do **not** run
`git add -u && git rebase --continue` as-is.

### Resolution recipe (if resuming)

1. Hand-merge: `ACCESS.md` (only replacement-style hunk), `.gitignore`, `AGENTS.md`,
   `tsconfig.base.json`, `packages/README.md`/`.zh.md`. The other 6 custom paths
   (`apps/cli/package.json`, `web-agent-presets.e2e.ts`, `code/subsystems/README*`,
   `project-doc-site.spec.ts`, `tsconfig.host.json`) are already correctly merged — keep.
2. `pnpm install` to regenerate `pnpm-lock.yaml` (bun importers, +98 lines).
3. Regenerate: `gen-cordis-api` (`api-catalog.ts`), `gen-config-catalog`,
   `gen-tool-catalog`, `gen-tsconfig-paths`, capability-seams docs, then re-record the
   six `*.i18n.yaml` hashes (`verify-translation-pairing`).
4. Gate: `pnpm run doc-sync` + `pnpm install --frozen-lockfile` + `pnpm run typecheck`.
5. `git add -u && git rebase --continue` (the todo is empty, so the result becomes the tip).

Cleaner fallback right now: `git rebase --abort` — returns to `a3b0f175`; branch and the
fork side stay intact, and the 20-path checkpoint carries no information worth keeping.

### After the rebase is settled — take the move

```sh
bun run ops sync-tip                       # ff both checkouts to fcc0ad4 + push fork master
cd /Users/nolarose/code/deepseek-harness-web
pnpm install --frozen-lockfile && pnpm run build   # browser assets are prebuilt (apps/web/dist)
launchctl kickstart -k gui/$(id -u)/com.nolarose.dsh-web
cd /Users/nolarose/code/dsh-ops && bun run token     # new launch token; existing cookies stay valid
```

Host code runs from source via tsx (verified: tsx resolves `@deepseek-ai/dsh-tools` to
`packages/core/tools/src/index.ts`), so host changes only need a restart — but the browser
client and `apps/cli/lib/bin.js` (used by `dsh-harness`) are build artifacts and need
`pnpm run build` after a tip change.
