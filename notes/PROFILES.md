# Profile layout (upstream model)

DeepSeek stores each running app under `$DSH_HOME/profiles/<name>` as ordered
bundles + `cordis.patch.yml` + optional `dsh plugin` deps. See
[architecture.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/architecture.md#profiles-and-bundles).

## This machine

| Profile   | Launcher                                    | Live port                                                                        | Purpose                                                                                                                                                                                                                                                   |
| --------- | ------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `web`     | `com.nolarose.dsh-web` (launchd, KeepAlive) | **`127.0.0.1:3080`**, fixed by the plist                                         | Ops / tunnel UI at **`~/dsh-web-home/profiles/web`** (`DSH_HOME=~/dsh-web-home`): official-watch, inspector, plugin-market, and **all five sportsdesk bundles installed from git pins** (`market-pin-3`) — its Discover lists _and_ installs the catalog. |
| `desktop` | DeepSeek Harness.app                        | **OS-assigned, changes every launch** (53269 on 2026-11-04, 61626 on 2026-11-27) | Local GUI: sportsdesk (linked from the local checkout), polymarket, terminal, session-search; **Discover** index for sportsdesk bundles ([SPORTSDESK-MARKET.md](./SPORTSDESK-MARKET.md)). Lives at `~/.dsh/profiles/desktop`.                             |

There are **two `web` profiles** on this machine: the live one under
`~/dsh-web-home` and a stale copy under `~/.dsh`. Config edits to the `~/.dsh`
copy do not reach `:3080` — check which home the process runs with before
editing `cordis.patch.yml` (`launchctl` plist → `EnvironmentVariables.DSH_HOME`).

**Separate homes, not shared state.** `~/.dsh` belongs to the Desktop app; the web
Host keeps its own `sessions/`, `storages/`, `.credentials.yaml` and cookie-signing
secret under `~/dsh-web-home`, provisioned once by copy
([PUBLIC-DEPLOYMENT.md](../deploy/PUBLIC-DEPLOYMENT.md#state-home-separated-from-dsh)).
**Different Hosts** — tools in one profile do not appear in the other.

## Which host is this tab?

Port is not identity: `:3080` is the launchd `web` Host forever, while the desktop
app's port is chosen at launch and looks different every time. Resolve a listener to
its home and profile instead of guessing from a port number:

```sh
lsof -nP -iTCP:3080 -sTCP:LISTEN            # -> PID
lsof -p <pid> | grep -oE '/Users/[^ ]*/(dsh-web-home|\.dsh)(/profiles/[a-z]+)?' | sort -u
#   ~/dsh-web-home + .../profiles/web        -> launchd web Host (:3080)
#   ~/.dsh         + .../profiles/desktop    -> Desktop app (OS-assigned port)
```

Inside a running session the answer is already in the environment: `DSH_PROFILE`,
`DSH_HOME`, `DSH_WEB_URL`.

`~/dsh-web-home/web-hosts.json` is a **convenience index, not live state** — on
2026-11-27 it advertised `desktop: http://127.0.0.1:49154` while the app was
listening on `:61626`. Trust `lsof`.

Browser cookies are **per authority**: `localhost:3080` and `127.0.0.1:3080` are
different cookie hosts, so one tab can read “authentication required” while another
is signed in. Redeem the token URL on the exact origin you are browsing; recovery
steps are in [DEPLOYMENT.md](./DEPLOYMENT.md#recovering-a-401-tab).

## Commands

```sh
dsh-harness --profile web --dump-config    # resolved web tree
dsh-harness plugin --profile web install     # after editing web package.json

Profile `package.json` uses profile-relative specs (`link:../../../code/...`): three
levels up from `$DSH_HOME/profiles/<name>` is `$HOME`, so the same string works
under `~/.dsh` and `~/dsh-web-home`. Paths resolve via `$HOME` + `CODE_ROOT`
(default `~/code`), never `/Users/...` literals.

# Desktop 0.2.1 app has no bundled `dsh` bin yet; after editing desktop
# package.json run `pnpm install --no-frozen-lockfile` in the profile dir,
# then fully quit and reopen DeepSeek Harness (or update the app to 0.2.2+).
```

Do not install `dsh-official-watch` into `desktop` (native recovery risk on failed
load). See [DEPLOYMENT.md](./DEPLOYMENT.md).

Retired bundles (0.2.2+): remove `@deepseek-ai/dsh-experimental-agent-team-profile`
from manifests; Agent Teams ships in core bundles instead.
