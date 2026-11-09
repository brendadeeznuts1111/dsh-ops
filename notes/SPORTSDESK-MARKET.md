# Sportsdesk plugin market index (Discover)

Public catalog: [`bw496915-cmyk/Sports-desk-ops`](https://github.com/bw496915-cmyk/Sports-desk-ops) → `market/index.json`.

Authoritative edit/runbook: `$CODE_ROOT/sportsdesk-ops/market/README.md`.

## Harness prerequisites

1. **Profile** — Install bundles on **`desktop`** (or link from profile `package.json`). The **`web`** profile on `:3080` has plugin-market service but does not ship sportsdesk bundles ([PROFILES.md](./PROFILES.md)).
2. **Experimental bundle** — In **Plugins**, enable **Custom plugin indexes** (`plugin-market-bundle`). Discover tab appears ([upstream guide](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/plugin-market.md)).
3. **Index source URL** — Paste the HTTPS URL of one `index.json` (no `#` fragment, no credentials). Pre-merge: tag URL (`…/market-index-3/market/index.json`). Post-merge to `main`: prefer `…/main/market/index.json` (set once; refresh Discover after catalog edits).

## Contract (upstream agent notes)

| Topic | Source |
|---|---|
| Format 1 fields (`author`, `metadata.category`, git `source.commit`) | [plugin-market-index-format](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-10-02-plugin-market-index-format.md) |
| Format 2 draft (`license`, `maintainers`) — blocked on upstream | [PLUGIN-MARKET-FORMAT-2-DRAFT.md](./PLUGIN-MARKET-FORMAT-2-DRAFT.md) |
| Discover UI, cache, install confirmation | [plugin-market-discover](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-10-02-plugin-market-discover.md) |
| `parseMarketIndex` / `marketInstallTarget` | `@deepseek-ai/dsh-plugin-market-index@0.2.2-rc.1` |

**Publisher line** = plugin `author` string (not derived from GitHub owner).

**Install lock** = `versions[].source.commit` + `path` → `git+https://…git#<sha>&path:/…` (index URL only selects the catalog document).

## Validation before push

From `sportsdesk-ops`:

```sh
bun install --frozen-lockfile
bun run test:market-index
```

CI job **Validate market index** on `sportsdesk-ops-ci` must stay green before merging `market/**` to `main`.

## Tags vs `main`

- **Discover URL (after `main` has `market/`)** — set once:  
  `https://raw.githubusercontent.com/bw496915-cmyk/Sports-desk-ops/main/market/index.json`  
  Catalog updates appear after raw CDN (~5 min) or Discover **Refresh** (host cache up to 10 min). Install bytes still follow `source.commit`.
- **`market-index-N`** — audit snapshot of the index file; never move a published tag; not required for Discover once on `main`.
- **`market-pin-1`** → `4f847435…` — **do not delete**; required for git installs if that SHA is not on `main` after squash-merge. Tag new SHAs as `market-pin-N+1` before changing pins and squash-merging.
