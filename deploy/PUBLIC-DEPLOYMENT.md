# Web UI behind Cloudflare Tunnel (upstream-aligned)

Upstream contract: [public-deployments.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/public-deployments.md) and [@deepseek-ai/dsh-web-app § Public deployments](https://github.com/deepseek-ai/deepseek-harness/blob/master/packages/bundle/web-app/README.md#public-deployments).

This machine uses a **root mount** (`https://dsh.bookdeskops.com/`), not a path prefix like `https://app.example/ui/`. The listener still serves origin-root routes; the tunnel maps hostname → loopback with no strip step.

## Harness flags (launchd `com.nolarose.dsh-web`)

Equivalent to:

```sh
dsh web --no-open --port 3080 \
  --public-url https://dsh.bookdeskops.com/ \
  --trusted-host dsh.bookdeskops.com
```

(`dsh web` = `dsh --profile web`.)

Runtime: the **bundled CLI** at
`/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh` (0.2.2-rc.3,
Electron-as-Node) — the upstream `README.md#run` npm shape, not the source checkout.
Nothing in the service path needs `/opt/homebrew/bin/node`, `tsx`, or a built checkout.

| Flag             | Role here                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--public-url`   | Printed redemption URL, `DSH_WEB_URL`, agent context — **display/advertisement only**                                                                                                                                                                                                                                                                                        |
| `--trusted-host` | Host/Origin fence admits `dsh.bookdeskops.com` (required for API + WebSocket from the browser). **Not sufficient alone:** a profile `connection` row that sets any config replaces the CLI-supplied `trustedHosts`, so mirror it in that row (`trustedHosts: [dsh.bookdeskops.com]`). Without the mirror, `/` loads but every `/api` call and WebSocket upgrade answers 403. |
| Loopback `:3080` | No `--tls-cert`; TLS terminates at Cloudflare                                                                                                                                                                                                                                                                                                                                |

SSOT: `deploy/macos/com.nolarose.dsh-web.plist.template`, `scripts/harness-host.ts`, hand-start `scripts/web.ts`.

## Proxy (cloudflared) vs upstream checklist

| Upstream requirement                               | This deployment                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Preserve browser `Host`                            | `originRequest.httpHostHeader: dsh.bookdeskops.com`; measured: `Host: dsh.bookdeskops.com` → 401 (fence admits), not 403                                                                                                                                                                                                                                |
| Strip mount prefix                                 | N/A (root mount)                                                                                                                                                                                                                                                                                                                                        |
| Forward WebSocket upgrades                         | Default cloudflared HTTP origin behavior to `127.0.0.1:3080`                                                                                                                                                                                                                                                                                            |
| Rewrite cookie `Path` / `Secure` for subpath HTTPS | `Path=/` needs no rewrite (root mount). The HTTP listener issues `Path=/; HttpOnly; SameSite=Strict` **without `Secure`** — exactly what the upstream guide says a plain-HTTP listener does; the browser leg is HTTPS behind Access. To get `Secure`, add it at the edge (Transform Rule) or terminate TLS on the listener with `--tls-cert/--tls-key`. |
| Restrict who can reach the listener                | Measured `127.0.0.1:3080` (loopback, not `*`); the tunnel is the only off-machine path                                                                                                                                                                                                                                                                  |
| Redirect bare mount                                | N/A (root mount)                                                                                                                                                                                                                                                                                                                                        |

Tunnel SSOT: `deploy/cloudflared/dsh-web.yml.template` → `~/.cloudflared/config-dsh.yml`.
Outbound network: no `HTTP(S)_PROXY`/`ALL_PROXY` in the launchd environment and no
`$DSH_HOME/.env` in either home, so the Host egresses directly; loopback bypass rules
from the network-proxy guide are therefore moot here.

## Auth layers (do not confuse)

1. **Cloudflare Access** — identity in front of the hostname (organization policy).
2. **Harness browser auth** — per-process launch token in the printed URL → signed session cookie on redeem (`bun run token` in dsh-ops).

`--trusted-host` is not authentication; it only allows the fence to accept the public authority. Access + launch token are still required for a working session.

## State home (separated from `~/.dsh`)

`com.nolarose.dsh-web` boots with `DSH_HOME=~/dsh-web-home`, so the public deployment
owns its `profiles/`, `sessions/`, `storages/` and the browser-cookie signing secret.
`~/.dsh` stays with the Desktop app and ad-hoc TUI/headless runs. Knob:
`DSH_WEB_HOME` (default `~/dsh-web-home`) in `scripts/render-deploy.ts` → `@DSH_WEB_HOME@`.

- **Depth is load-bearing.** The home must sit one directory below `$HOME`, like `~/.dsh`,
  because profile `link:` targets are relative (`../../../../code/…`). `~/.config/dsh-web`
  would break every linked bundle.
- **Provision** by copying `~/.dsh/profiles/*` (minus `desktop`, ~528 MB of app deps),
  `.credentials.yaml`, `.anonymous-user-id`, `web-hosts.json`. The signing secret in
  `.credentials.yaml` is what keeps already-redeemed browser cookies valid.
- **Sessions are not copied** (593 MB): the public instance starts with an empty session list.
- **Depth is verifiable, not just documented.** `readlink ~/dsh-web-home/profiles/web/node_modules/dsh-official-watch`
  must resolve to `~/code/dsh-ops`. A home one level deeper (the live plist pointed at
  `~/.local/share/dsh-web` until 2026-12-03) resolves every `../../../` link to `~/.local/…`
  instead and silently dangles the whole linked-plugin set.
- Logs stay at `~/Library/Logs/dsh-web.*.log` — `scripts/token.ts` reads the launch token
  from there, so that path must not move with `DSH_HOME`.

## Install / verify

```sh
bash "$CODE_ROOT/dsh-ops/deploy/dsh/install.sh"
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3080/    # expect 401 without cookie
cd "$CODE_ROOT/dsh-ops" && bun run token
cd "$CODE_ROOT/dsh-ops" && bun run cf verify                        # expect exit 0: edge → tunnel → origin
```

## Cloudflare control plane (machine checks)

Loopback probes cannot see the edge, and that blindness is what let a slow origin
start look like a dead service on 2026-12-03. `scripts/cloudflare.ts` and
`bun run cf` close the gap using a Cloudflare Access **service token**:

- Credentials: `~/.cloudflared/dsh-access-token.env` (0600), `CF_ACCESS_CLIENT_ID` / `CF_ACCESS_CLIENT_SECRET`.
- DNS credentials: `CLOUDFLARE_DNS_TOKEN` in `~/.cloudflared/dsh-deploy.env` (0600), a zone-scoped
  `DNS:Read` token for `bookdeskops.com` (id `c47e4a8e7735836363608891f4646757`). It is separate
  because the account token that drives tunnels and Access deliberately carries no DNS permission.
- Access policy: `Service auth: dsh-web-healthcheck` (`non_identity`) alongside `Allow owner emails`
  on app `DeepSeek Harness`. Keep both: the allow policy is for humans, the service auth is for checks.
- Contract: `GET https://dsh.bookdeskops.com/` **with** the token headers must answer `401`
  (the harness auth fence). That single response proves Access admitted the token, the tunnel
  delivered, and the origin is listening. A `302` to `cloudflareaccess.com` means the service-token
  policy is missing; `5xx` or a timeout means the edge or tunnel.

```sh
bun run cf status              # origin, edge, /api fence, WebSocket handshake, tunnel, Access app, drift
bun run cf verify              # exit 0 only when edge, /api grant and the WS handshake all pass
bun run cf verify --strict     # also fails on tunnel-config drift
bun run cf dns                 # zone records + the hostname-to-tunnel check
bun run cf audit               # Access coverage, unmatched-host default, tunnels, WAF, token hygiene
bun run cf drift               # rendered local ingress vs the account's tunnel config
bun run cf sync-config --apply # push the rendered ingress to the account
```

`heal` runs the edge probe once per tick and logs only when the verdict changes
(`DSH_HEAL_PUBLIC_CHECK=0` disables it; a missing token skips it silently).

The account also holds a remote copy of the tunnel ingress. The local
`~/.cloudflared/config-dsh.yml` wins while cloudflared runs with `--config`, but a
disagreeing remote config is a silent takeover if that flag is ever dropped —
`cf drift` reports it, `cf sync-config --apply` removes it.

## Subpath deployment (not used here)

If you ever mount under e.g. `/ui/`, you must:

- Set `--public-url https://dsh.bookdeskops.com/ui/`
- Configure the reverse proxy to strip `/ui` before forwarding to the listener
- Apply cookie `Path` / redirect rules from the upstream guide

That is a different ingress shape; do not copy this root-mount tunnel config blindly.

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
