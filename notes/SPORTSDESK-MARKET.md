# Sportsdesk plugin market index (Discover)

Public catalog: [`bw496915-cmyk/Sports-desk-ops`](https://github.com/bw496915-cmyk/Sports-desk-ops) → `market/index.json`.

Authoritative edit/runbook: `$CODE_ROOT/sportsdesk-ops/market/README.md`.

## Harness prerequisites

1. **Profile** — the live **`web`** profile on `:3080` carries the plugin-market service, this index source, and all five sportsdesk bundles as git pins, so its Discover tab both lists and installs the catalog; **`desktop`** links the same bundles from the local checkout ([PROFILES.md](./PROFILES.md)).
2. **Experimental bundle** — In **Plugins**, enable **Custom plugin indexes** (`plugin-market-bundle`). Discover tab appears ([upstream guide](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/plugin-market.md)).
3. **Index source URL** — Paste the HTTPS URL of one `index.json` (no `#` fragment, no credentials). Pre-merge: tag URL (`…/market-index-3/market/index.json`). Post-merge to `main`: prefer `…/main/market/index.json` (set once; refresh Discover after catalog edits).

## Contract (upstream agent notes)

| Topic                                                                | Source                                                                                                                                                               |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Format 1 fields (`author`, `metadata.category`, git `source.commit`) | [plugin-market-index-format](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-10-02-plugin-market-index-format.md) |
| Format 2 draft (`license`, `maintainers`) — blocked on upstream      | [PLUGIN-MARKET-FORMAT-2-DRAFT.md](./PLUGIN-MARKET-FORMAT-2-DRAFT.md)                                                                                                 |
| Discover UI, cache, install confirmation                             | [plugin-market-discover](https://github.com/deepseek-ai/deepseek-harness/blob/master/.agents/notes/implemented/feature/2026-10-02-plugin-market-discover.md)         |
| `parseMarketIndex` / `marketInstallTarget`                           | `@deepseek-ai/dsh-plugin-market-index@0.2.2-rc.1`                                                                                                                    |

**Publisher line** = plugin `author` string (not derived from GitHub owner).

**Install lock** = `versions[].source.commit` + `path` → `git+https://…git#<sha>&path:/…` (index URL only selects the catalog document).

## Validation before push

From `sportsdesk-ops`:

```sh
bun install --frozen-lockfile
bun run test:market-index
```

CI job **Validate market index** on `sportsdesk-ops-ci` must stay green before merging `market/**` to `main`.

Fast pre-push check from this workspace (no install, uses the harness's own parser):

```sh
bun run market:index                      # published URL
bun run market:index <url|file>           # any index source
bun run --silent market:index --json      # machine-readable (--silent drops bun's banner)
```

Exit 0 valid, 1 invalid document (first violated rule + JSON path), 2 parser unusable/missing checkout.

## Tags vs `main`

- **Discover URL** — set once:  
  `https://raw.githubusercontent.com/bw496915-cmyk/Sports-desk-ops/main/market/index.json`  
  Catalog updates after raw CDN (~5 min) or Discover **Refresh** (host cache up to 10 min). Install bytes follow `versions[].source.commit`.
- **`market-index-N`** — audit snapshot only; never move a published tag.
- **`market-pin-1`** → `4f847435` — historical install tree; do not delete.
- **Current pin** → `2201255c` (a protected-`main` commit, 2026-11-22) — ops **0.10.2** / security **0.1.2** / desk-status **0.1.2** / desk-panel **0.5.1** / watchlist-autobet **0.2.1**. The pin is a commit that contains the advertised code, so both the install spec (`git+…#2201255c&path:/…`) and the `homepage` tree link resolve; no tag is needed while that commit stays reachable from `main`.
- **`market-pin-3`** → `b435fc1` — historical pin (ops **0.10.1** / security **0.1.1** / watchlist **0.2.1**); kept for already-installed trees, do not delete.
- **CI** — `main` requires job **`market-index`** (`enforce_admins: true`). Parity: `bash scripts/audit-plugins.sh`, `bun run test:market-index`.

## Verify what the host serves

A valid document and the host's view are separate facts — the host may still hold a cached copy. `pluginMarket` is an RPC on the `:3080` host: redeem the launch token for a cookie, then ask the host itself.

```sh
tok=$(grep -ao 'token=[A-Za-z0-9_-]*' ~/Library/Logs/dsh-web.out.log | tail -1 | cut -d= -f2)
curl -s -c /tmp/dsh.jar -o /dev/null "http://127.0.0.1:3080/?token=$tok"
curl -s -b /tmp/dsh.jar -X POST http://127.0.0.1:3080/api/pluginMarket/search \
  -H 'content-type: application/json' \
  -d '{"type":"client-request","rpcId":"1b4e28ba-2fa1-41d2-883f-0016d3cca427","method":"pluginMarket/search","payload":{"args":{"url":"<index-url>","query":{"sort":{"kind":"index"},"offset":0,"limit":25,"refresh":true}}}}'
```

`listIndexes` (payload `{"args":{}}`) returns the configured sources with any read error; `search` with `refresh: true` bypasses `cacheTtlMs` (10 min). Each entry carries `compatibility` (engines against the host runtime), `install.spec`, and `update` — `update: true` means the installed version differs from the listed one.

## Verify the desk bridge (WebSocket)

The panel's socket carries a small frame protocol, not raw UI traffic. `bun run smoke:desk` runs
it against both paths — the daemon directly (`ws://127.0.0.1:4020/api/live-bets`) and the Host
tunnel (`ws://127.0.0.1:52840/api/sportsdesk-desk/ws`):

- subprotocol `sportsdesk.bridge.v1` echoed
- `PING -> PONG`, `SUBSCRIBE -> SUBSCRIBED`, `UNSUBSCRIBE -> UNSUBSCRIBED`
- `ERROR` codes `invalid_json`, `invalid_channel`, `invalid_message`
- `close()` without a code reported as **1005**

Exit 0 pass, 1 a protocol expectation failed, 2 both targets unreachable. `--json` for tooling,
`--target direct|proxy` for a single host.

## Verify desk delivery (ranges, validators)

`bun run smoke:desk-http` probes the file-backed endpoints against the JSON ones. The daemon has
two delivery paths, and they trade properties:

- **no `Accept-Encoding`** -> `new Response(Bun.file(...))`: ranged (`206` + `Content-Range`) but
  **no ETag or Last-Modified**, so `If-Range` has nothing to validate
- **`gzip`/`zstd` accepted** -> `encodedResponse`: content-derived ETag, but **Range is dropped**
  (`200` full body)

Browsers always send `Accept-Encoding`, so the path they land on is the one without ranges. The
smoke reports `compression-drops-range` and `no-validator` as warnings (`--strict` fails the run);
a ranged endpoint that ignores Range is a hard failure. Fixing it is daemon-side: serve those three
assets as a file route value, which emits validators, on Bun >= 1.4.5 (If-Range support).

## Waiting on upstream (format 2)

Format 1 is saturated (`license`, `maintainers` dropped by parser). Proposal: [PLUGIN-MARKET-FORMAT-2-DRAFT.md](./PLUGIN-MARKET-FORMAT-2-DRAFT.md). Harness **Issues** are disabled; route via **Discussion** or Agent Note PR when pursuing.
