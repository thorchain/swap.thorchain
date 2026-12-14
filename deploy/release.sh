#!/usr/bin/env bash
# The server half of deploy/deploy.sh. Runs as root (directly, or through sudo). Arg 1 = the archive's path on this
# server. Unpacks it into ~deploy/swap.thorchain-releases/<sha12>-<utc>/, replaces the pm2 process swap-web (delete +
# start: a reload would keep running from the old release's directory), waits for :3100, re-points `current` and keeps
# the newest 3 releases. If the new release does not answer, the previous one is started again.
# The runtime ~deploy/swap.thorchain/.env is left as it is.
set -euo pipefail
f=${1:?the archive path on this server}
[ -f "$f" ] || { echo "no $f" >&2; exit 2; }
[ -f /home/deploy/swap.thorchain/.env ] || { echo "no /home/deploy/swap.thorchain/.env (the runtime settings)" >&2; exit 2; }
chmod a+r "$f"
sudo -iu deploy bash -s "$f" <<'EOS'
set -euo pipefail; umask 022
[ -s ~/.nvm/nvm.sh ] && . ~/.nvm/nvm.sh >/dev/null
f="$1"; R=~/swap.thorchain-releases; mkdir -p "$R"
prev=$(readlink -f "$R/current" 2>/dev/null || true)
tmp=$(mktemp -d "$R/.unpack-XXXXXX"); tar -C "$tmp" -xzf "$f"
[ -f "$tmp/server.js" ] && [ -f "$tmp/ecosystem.config.js" ] && [ -f "$tmp/GIT_SHA" ] || { echo "bad archive: no server.js / ecosystem.config.js / GIT_SHA" >&2; rm -rf "$tmp"; exit 1; }
sha=$(cat "$tmp/GIT_SHA"); release="$R/${sha:0:12}-$(date -u +%Y%m%dT%H%M%SZ)"; mv "$tmp" "$release"; chmod 755 "$release"
echo "release:  $release"
echo "previous: ${prev:-none}"
start() { pm2 delete swap-web >/dev/null 2>&1 || true; pm2 start "$1/ecosystem.config.js" >/dev/null; pm2 save >/dev/null; }
answers() { for _ in $(seq 1 30); do curl -fs -o /dev/null http://127.0.0.1:3100/ && return 0; sleep 2; done; return 1; }
start "$release"
if ! answers; then
  echo "swap-web did not answer within 60 s" >&2; pm2 logs swap-web --lines 40 --nostream || true
  if [ -n "$prev" ] && [ -f "$prev/ecosystem.config.js" ]; then
    start "$prev"; answers && echo "ROLLED BACK to $prev" >&2 || echo "the previous release does not answer either: $prev" >&2
  fi
  exit 1
fi
ln -sfn "$release" "$R/current"
echo "swap-web is up at ${sha:0:12}: HTTP $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3100/)"
find "$R" -mindepth 1 -maxdepth 1 -type d -name '*-*T*Z' -printf '%f\n' | sort -t- -k2 -r | tail -n +4 | while read -r old; do [ "$R/$old" = "$release" ] || rm -rf "${R:?}/$old"; done
echo "kept: $(find "$R" -mindepth 1 -maxdepth 1 -type d -name '*-*T*Z' -printf '%f ' )"
echo "roll back: pm2 delete swap-web && pm2 start <older release>/ecosystem.config.js && pm2 save && ln -sfn <older release> $R/current"
EOS
