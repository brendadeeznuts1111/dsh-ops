# Deeper alignment checklist

Upstream layering ([architecture.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/architecture.md)):

1. Profile bundles (`package.json` → `dsh.profile.bundles`)
2. Profile patch (`$DSH_HOME/profiles/<name>/cordis.patch.yml`)
3. **Home patch** (`$DSH_HOME/cordis.patch.yml`) — shared machine prefs
4. `--patch` overlays (smoke, tests)

## Run the gate

```sh
cd "$CODE_ROOT/dsh-ops"
bun run align
```

Fails on:

- absolute `/Users/nolarose/...` in active config (not `#` comments)
- retired bundles in profile manifests
- missing `DSH_HARNESS_ROOT` / `DSH_OPS_ROOT` checkouts
- missing `~/.dsh/cordis.patch.yml`

## Path SSOT

| Var | Default |
|---|---|
| `CODE_ROOT` | `$HOME/code` |
| `DSH_HARNESS_ROOT` | `$CODE_ROOT/deepseek-harness-web` |
| `DSH_HARNESS_WIP_ROOT` | `$CODE_ROOT/deepseek-harness` |
| `DSH_OPS_ROOT` | `$CODE_ROOT/dsh-ops` |
| `FOURC_ROOT` | `$CODE_ROOT/4c-odds-intergration` |

Implementations: `scripts/harness-paths.ts`, `deploy/dsh/install.sh`.

## Profiles (this machine)

| Profile | Host | Notes |
|---|---|---|
| `web` | launchd `dsh web` :3080 | Official watch plugin; tunnel Access |
| `desktop` | DeepSeek Harness.app | Sportsdesk plugins; reconcile after edits |
| `acp` / `headless` | CLI / automation | No duplicate fourc stdio MCP (use bundle) |

Shared **session full-text index** lives in home patch: `session-index.sqlite` under `dshHomePath()`.

## Deploy

```sh
export CODE_ROOT="${CODE_ROOT:-$HOME/code}"
bash "$CODE_ROOT/dsh-ops/deploy/dsh/install.sh"
dsh-harness plugin --profile web install   # from ~/.dsh/profiles/web
```

## Sportsdesk Discover index

See [SPORTSDESK-MARKET.md](./SPORTSDESK-MARKET.md) for the public `market/index.json`, profile choice
(`desktop` + experimental **Custom plugin indexes**), and validation commands in `sportsdesk-ops`.

## Still manual

- Desktop app version vs `DSH_HARNESS_ROOT` (graceful update teardown)
- `gh repo edit` topics on private `dsh-ops` (owner `brendadeeznuts1111`)
- Commit/push dsh-ops deploy SSOT when ready
