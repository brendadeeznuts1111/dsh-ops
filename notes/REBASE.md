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
