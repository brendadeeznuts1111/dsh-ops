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

- **Discover URL** — set once:  
  `https://raw.githubusercontent.com/bw496915-cmyk/Sports-desk-ops/main/market/index.json`  
  Catalog updates after raw CDN (~5 min) or Discover **Refresh** (host cache up to 10 min). Install bytes follow `versions[].source.commit`.
- **`market-index-N`** — audit snapshot only; never move a published tag.
- **`market-pin-1`** → `4f847435` — historical install tree; do not delete.
- **`market-pin-3`** → `b435fc1` — current install pin for ops **0.10.1** / security **0.1.1** / watchlist **0.2.1** (`repoPath` required for market-only git installs). Tag the install SHA **before** squash-merge; index may live on a later `main` commit.
- **CI** — `main` requires job **`market-index`** (`enforce_admins: true`). Parity: `bash scripts/audit-plugins.sh`, `bun run test:market-index`.

## Waiting on upstream (format 2)

Format 1 is saturated (`license`, `maintainers` dropped by parser). Proposal: [PLUGIN-MARKET-FORMAT-2-DRAFT.md](./PLUGIN-MARKET-FORMAT-2-DRAFT.md). Harness **Issues** are disabled; route via **Discussion** or Agent Note PR when pursuing.
