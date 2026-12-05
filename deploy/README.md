# DeepSeek Harness — local web + tunnel deploy

Templates use `@HOME@`, `@HARNESS_WEB_ROOT@`, `@BUN_INSTALL@`. Render before install:

```sh
export CODE_ROOT="${CODE_ROOT:-$HOME/code}"   # dotfiles convention
export DSH_HARNESS_ROOT="${DSH_HARNESS_ROOT:-$CODE_ROOT/deepseek-harness-web}"
bash deploy/dsh/install.sh                      # runs render-deploy.ts, then launchd
```

| Variable                                    | Default                           |
| ------------------------------------------- | --------------------------------- |
| `CODE_ROOT`                                 | `$HOME/code`                      |
| `DSH_HARNESS_ROOT` / `DSH_HARNESS_WEB_ROOT` | `$CODE_ROOT/deepseek-harness-web` |
| `DSH_OPS_ROOT`                              | `$CODE_ROOT/dsh-ops`              |
| `BUN_INSTALL`                               | `$HOME/.bun`                      |

Edit `deploy/macos/*.template` and `deploy/cloudflared/dsh-web.yml.template`, not the rendered copies (regenerated on install).

TypeScript SSOT: `scripts/harness-paths.ts`, `scripts/harness-host.ts`. Shell wrappers: `scripts/dsh-harness`, `scripts/web.ts`.

**Public reverse proxy:** [PUBLIC-DEPLOYMENT.md](./PUBLIC-DEPLOYMENT.md) maps this Cloudflare Tunnel setup to [upstream public-deployments](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/guide/public-deployments.md).
