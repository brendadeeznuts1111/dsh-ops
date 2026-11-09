# Profile layout (upstream model)

DeepSeek stores each running app under `$DSH_HOME/profiles/<name>` as ordered
bundles + `cordis.patch.yml` + optional `dsh plugin` deps. See
[architecture.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/architecture.md#profiles-and-bundles).

## This machine

| Profile | Launcher | Purpose |
|---------|----------|---------|
| `web` | `com.nolarose.dsh-web` | Ops / tunnel UI: official-watch, inspector, plugin-market — **no sportsdesk bundles** |
| `desktop` | DeepSeek Harness.app | Local GUI: sportsdesk, polymarket, terminal, session-search; **Discover** index for sportsdesk bundles ([SPORTSDESK-MARKET.md](./SPORTSDESK-MARKET.md)) |

Shared: sessions, credentials, workspaces in `~/.dsh`. **Different Hosts** — tools
in one profile do not appear in the other.

## Commands

```sh
dsh-harness --profile web --dump-config    # resolved web tree
dsh-harness plugin --profile web install     # after editing web package.json

Profile `package.json` uses `link:../../../code/...` (relative to `~/.dsh/profiles/<name>`).
Paths resolve via `$HOME` + `CODE_ROOT` (default `~/code`), not `/Users/...` literals.

# Desktop 0.2.1 app has no bundled `dsh` bin yet; after editing desktop
# package.json run `pnpm install --no-frozen-lockfile` in the profile dir,
# then fully quit and reopen DeepSeek Harness (or update the app to 0.2.2+).
```

Do not install `dsh-official-watch` into `desktop` (native recovery risk on failed
load). See [DEPLOYMENT.md](./DEPLOYMENT.md).

Retired bundles (0.2.2+): remove `@deepseek-ai/dsh-experimental-agent-team-profile`
from manifests; Agent Teams ships in core bundles instead.
