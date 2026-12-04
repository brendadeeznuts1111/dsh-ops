#!/usr/bin/env bash
# Install the DeepSeek Harness public Web UI on this Mac: LaunchAgents for the
# web profile (127.0.0.1:3080) and the Cloudflare tunnel.
#
#   bash deploy/dsh/install.sh
#
# Re-run after edits to deploy/cloudflared/dsh-web.yml or deploy/macos/*.plist.
# Matches upstream public-deployments flags (see deepseek-harness
# docs/user/guide/public-deployments.md).
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
home="${HOME:?}"
export HOME CODE_ROOT="${CODE_ROOT:-$home/code}"
export DSH_HARNESS_ROOT="${DSH_HARNESS_ROOT:-$CODE_ROOT/deepseek-harness-web}"
export DSH_HARNESS_WEB_ROOT="${DSH_HARNESS_WEB_ROOT:-$DSH_HARNESS_ROOT}"
export DSH_OPS_ROOT="${DSH_OPS_ROOT:-$CODE_ROOT/dsh-ops}"
export BUN_INSTALL="${BUN_INSTALL:-$home/.bun}"
bun run "$root/scripts/render-deploy.ts"
gui="gui/$(id -u)"
agents="$home/Library/LaunchAgents"
logs="$home/Library/Logs"
cloudflared="$home/.cloudflared"
web_label=com.nolarose.dsh-web
tunnel_label=com.nolarose.dsh-tunnel

test -f "$root/deploy/cloudflared/dsh-web.yml"
test -f "$root/deploy/macos/$web_label.plist"
test -f "$root/deploy/macos/$tunnel_label.plist"

install -d -m 755 "$agents" "$logs" "$cloudflared"
for log in dsh-web.out.log dsh-web.err.log dsh-tunnel.out.log dsh-tunnel.err.log; do
  [[ -e "$logs/$log" ]] || : > "$logs/$log"
  chmod 600 "$logs/$log"
done
if [[ -f "$cloudflared/config-dsh.yml" ]] && ! cmp -s "$root/deploy/cloudflared/dsh-web.yml" "$cloudflared/config-dsh.yml"; then
  backup="$cloudflared/config-dsh.yml.bak-$(date +%Y%m%d-%H%M%S)"
  install -m 600 "$cloudflared/config-dsh.yml" "$backup"
  echo "  tunnel config backed up to $backup"
fi
install -m 644 "$root/deploy/cloudflared/dsh-web.yml" "$cloudflared/config-dsh.yml"
install -m 644 "$root/deploy/macos/$web_label.plist" "$agents/$web_label.plist"
install -m 644 "$root/deploy/macos/$tunnel_label.plist" "$agents/$tunnel_label.plist"

if lsof -nP -iTCP:3080 -sTCP:LISTEN >/dev/null 2>&1 && ! launchctl print "$gui/$web_label" >/dev/null 2>&1; then
  echo "port 3080 is held outside launchd; stop the hand-started dsh web first" >&2
  exit 1
fi
if pgrep -f "config-dsh.yml tunnel run" >/dev/null 2>&1 && ! launchctl print "$gui/$tunnel_label" >/dev/null 2>&1; then
  echo "a hand-started cloudflared tunnel is running; stop it first" >&2
  exit 1
fi

for label in "$web_label" "$tunnel_label"; do
  launchctl bootout "$gui/$label" 2>/dev/null || true
  for _ in $(seq 1 25); do
    launchctl print "$gui/$label" >/dev/null 2>&1 || break
    sleep 0.2
  done
done

bootstrap() {
  local label="$1" attempt out=""
  for attempt in 1 2 3 4 5; do
    if out=$(launchctl bootstrap "$gui" "$agents/$label.plist" 2>&1); then return 0; fi
    sleep 1
  done
  echo "launchctl bootstrap $label failed: $out" >&2
  return 1
}
bootstrap "$web_label"
bootstrap "$tunnel_label"

status=0
for _ in $(seq 1 60); do
  status=$(curl -s -o /dev/null -w '%{http_code}' --max-time 2 http://127.0.0.1:3080/ || true)
  [[ "$status" == 200 || "$status" == 303 || "$status" == 401 ]] && break
  sleep 1
done
launchctl print "$gui/$web_label" >/dev/null
launchctl print "$gui/$tunnel_label" >/dev/null
host=$(grep -E '^\s+-\s+hostname:' "$root/deploy/cloudflared/dsh-web.yml" | head -1 | awk '{print $3}')
echo "  origin  http://127.0.0.1:3080 (HTTP $status)"
echo "  hosts   https://${host}"
echo "  redeem  cd $root && bun run token"
