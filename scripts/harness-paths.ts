/**
 * Machine path SSOT. Override with env vars (dotfiles use CODE_ROOT=$HOME/code).
 */
import { join } from "node:path"

const home = process.env.HOME ?? ""

export const CODE_ROOT = process.env.CODE_ROOT ?? join(home, "code")

/** Product / WIP checkout (preview branches). */
export const HARNESS_WIP_ROOT =
  process.env.DSH_HARNESS_WIP_ROOT ?? join(CODE_ROOT, "deepseek-harness")

/** Launchd production tree (official master). */
export const HARNESS_WEB_ROOT =
  process.env.DSH_HARNESS_ROOT
  ?? process.env.DSH_HARNESS_WEB_ROOT
  ?? join(CODE_ROOT, "deepseek-harness-web")

export const DSH_OPS_ROOT = process.env.DSH_OPS_ROOT ?? join(CODE_ROOT, "dsh-ops")

export const SPORTSDESK_OPS_ROOT =
  process.env.SPORTSDESK_OPS_ROOT ?? join(CODE_ROOT, "sportsdesk-ops")

/** Optional 4C odds probes checkout (legacy stdio MCP; prefer dsh-plugin-fourc-odds). */
export const FOURC_ROOT =
  process.env.FOURC_ROOT ?? join(CODE_ROOT, "4c-odds-intergration")

export const DOTFILES_ROOT = process.env.DOTFILES_ROOT ?? join(home, "dotfiles")

export const HARNESS_OFFICIAL_REMOTE = "https://github.com/deepseek-ai/deepseek-harness.git"
export const HARNESS_FORK_REMOTE = "https://github.com/brendadeeznuts1111/deepseek-harness.git"

/** pnpm `link:` from `~/.dsh/profiles/<name>` → `$CODE_ROOT/...` (three levels up to $HOME). */
export const PROFILE_LINK_PREFIX = "../../../"

export function profileLink(...underCode: string[]): string {
  return `link:${join(PROFILE_LINK_PREFIX, "code", ...underCode)}`
}
