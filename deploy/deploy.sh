#!/usr/bin/env bash
# Deploys this web client from a laptop: build off the server, upload, release.
#
#   deploy/deploy.sh dev  [ref]     the dev server   https://swap-dev.thorchain.org
#   deploy/deploy.sh prod [ref]     production       https://swap.thorchain.org
#
# ref defaults to origin/master (fetched first). Needs Docker running and SSH access to the target: root on the dev
# server, a sudo user on production (sudo asks for the password during the release).
#
# 1. Build: `git archive` of the commit (never the working tree), linux/amd64 node:24-bookworm, the target's
#    NEXT_PUBLIC_* values from deploy/build.<target>.env (copy deploy/build.env.example). They are inlined into the
#    browser bundles, so each target needs its own build. The result is .deploy/builds/swap.thorchain-<sha12>-<target>.tgz:
#    standalone + static + public + GIT_SHA + ecosystem.config.js, no .env. An archive already there is reused;
#    REBUILD=1 builds again. BUILD_ONLY=1 stops after this step.
# 2. Upload, checked by sha256.
# 3. Release with deploy/release.sh: a new release folder, the pm2 process swap-web replaced, health on :3100, the
#    previous release started again if the new one does not answer. Production asks for a typed "yes" first
#    (YES=1 skips the question).
# The runtime settings (~deploy/swap.thorchain/.env on each server) are not touched.
#
# The SSH host of each target is an alias from ~/.ssh/config: DEV_HOST (default sto-dev), PROD_HOST (default sto-web).
set -euo pipefail
target=${1:?usage: deploy/deploy.sh <dev|prod> [ref]}; ref=${2:-origin/master}
dir=$(cd "$(dirname "$0")" && pwd)
repo=$(git -C "$dir" rev-parse --show-toplevel)
case $target in
  dev)  host=${DEV_HOST:-sto-dev};  incoming=/home/deploy/swap.thorchain-releases/incoming; url=https://swap-dev.thorchain.org/;;
  prod) host=${PROD_HOST:-sto-web}; incoming=/srv/incoming;                                  url=https://swap.thorchain.org/;;
  *) echo "unknown target $target (dev or prod)" >&2; exit 2;;
esac
envfile=$dir/build.$target.env
[ -f "$envfile" ] || { echo "no $envfile (the target's NEXT_PUBLIC_* values; see deploy/build.env.example)" >&2; exit 2; }
api=$(grep '^NEXT_PUBLIC_USWAP_API_URL=' "$envfile" | cut -d= -f2-)
[ -n "$api" ] || { echo "$envfile has no NEXT_PUBLIC_USWAP_API_URL" >&2; exit 2; }

git -C "$repo" fetch --quiet origin
full=$(git -C "$repo" rev-parse "$ref^{commit}")
sha=${full:0:12}
archive=swap.thorchain-$sha-$target.tgz
builds=$repo/.deploy/builds
out=$builds/$archive
echo "== $target: $ref = $full ($(git -C "$repo" log -1 --format=%s "$full"))"
echo "   API $api"

if [ -f "$out" ] && [ -z "${REBUILD:-}" ]; then
  echo "== build: reusing $out (REBUILD=1 to build again)"
else
  docker info >/dev/null 2>&1 || { echo "Docker is not running" >&2; exit 2; }
  W=$repo/.deploy/work-$target
  rm -rf "$W"; mkdir -p "$W/src" "$W/stage" "$builds"
  git -C "$repo" archive "$full" | tar -x -C "$W/src"
  echo "== build: $(find "$W/src" -type f | wc -l | tr -d ' ') files exported, building in linux/amd64 node:24-bookworm (several minutes)"
  docker run --rm --platform linux/amd64 -v "$W/src:/app" -w /app --env-file "$envfile" -e NEXT_TELEMETRY_DISABLED=1 node:24-bookworm \
    bash -c 'set -eo pipefail; (npm ci --no-audit --no-fund 2>&1 | tail -3) || { echo "npm ci failed, npm install instead"; npm install --no-audit --no-fund 2>&1 | tail -3; }; npm run build 2>&1 | tail -25'
  [ -f "$W/src/.next/standalone/server.js" ] || { echo "the build made no standalone server.js" >&2; exit 1; }
  cp -R "$W/src/.next/standalone/." "$W/stage/"
  mkdir -p "$W/stage/.next"; cp -R "$W/src/.next/static" "$W/stage/.next/static"
  cp -R "$W/src/public" "$W/stage/public"
  # The pm2 definition comes from this checkout, so a ref older than these deploy files can still be released.
  cp "$dir/ecosystem.config.js" "$W/stage/ecosystem.config.js"
  find "$W/stage" -maxdepth 1 -name '.env*' -exec rm -f {} +
  printf '%s\n' "$full" > "$W/stage/GIT_SHA"
  grep -rqF "$api" "$W/stage/.next/static" || { echo "the bundles do not name $api: wrong build values?" >&2; exit 1; }
  COPYFILE_DISABLE=1 tar --no-xattrs -C "$W/stage" -czf "$out.tmp" . && mv "$out.tmp" "$out"
  [ "$(tar -tzf "$out" | grep -c '^\./\.env' || true)" = 0 ] || { echo "an .env file is inside the archive" >&2; exit 1; }
  { (cd "$builds" && shasum -a 256 "$archive")
    echo "# built $(date -u +'%F %H:%MZ'): $ref $sha, NEXT_PUBLIC_USWAP_API_URL=$api, the other NEXT_PUBLIC_* from deploy/build.$target.env"
  } >> "$builds/SHA256SUMS"
  rm -rf "$W"
  echo "== build: $out ($(du -h "$out" | cut -f1))"
fi
sum=$(shasum -a 256 "$out" | cut -d' ' -f1)
[ -z "${BUILD_ONLY:-}" ] || { echo "== BUILD_ONLY: nothing uploaded or released"; exit 0; }

if [ "$target" = prod ] && [ -z "${YES:-}" ]; then
  printf 'Release %s on PRODUCTION (%s)? Type yes: ' "$sha" "$url"; read -r ok; [ "$ok" = yes ] || { echo "stopped; nothing was released"; exit 1; }
fi

echo "== upload to $host:$incoming/$archive"
scp -q "$out" "$host:$incoming/$archive"
remote=$(ssh "$host" "sha256sum $incoming/$archive | cut -d' ' -f1")
[ "$remote" = "$sum" ] || { echo "sha256 differs after the upload ($remote, expected $sum)" >&2; exit 1; }

echo "== release"
if [ "$target" = prod ]; then
  mkdir -p "$repo/.deploy/logs"
  log=$repo/.deploy/logs/prod-$(date -u +%Y%m%dT%H%M%SZ)-$sha.log
  ssh "$host" 'mkdir -p ~/release && chmod 700 ~/release'
  scp -q "$dir/release.sh" "$host:release/web-client-release.sh"
  set +e; ssh -t "$host" "sudo bash ~/release/web-client-release.sh $incoming/$archive" 2>&1 | tee "$log"; rc=${PIPESTATUS[0]}; set -e
  echo "== exit $rc; log: $log"
  [ "$rc" = 0 ] || exit "$rc"
else
  ssh "$host" "bash -s -- $incoming/$archive" < "$dir/release.sh"
fi

code=$(curl -s -o /dev/null -m 30 -w '%{http_code}' "$url" || true)
echo "== $url answers HTTP $code; $target runs $sha"
[ "$code" = 200 ]
