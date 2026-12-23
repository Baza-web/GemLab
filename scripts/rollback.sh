#!/usr/bin/env bash
# Goes back to the version that was running before the last
# ./scripts/deploy.sh (DEPLOY.md, "Rolling back"). No rebuild: the previous
# images were kept as ":previous", so this takes seconds.
#
#   ./scripts/rollback.sh
#
# It swaps images only. The DATABASE is not rolled back: an update's
# database changes stay in place, and the previous version runs on top of
# them (updates are written so that this works). If an update damaged data,
# restore last night's backup instead - see DEPLOY.md, "Restoring a backup".
#
# The files in this folder stay at the newer version; the next
# `git pull && ./scripts/deploy.sh` (once a fix is published) moves forward again.
set -euo pipefail
# shellcheck source=scripts/_common.sh
. "$(dirname "${BASH_SOURCE[0]}")/_common.sh"

require_docker
require_env_file

for image in gemlab-api gemlab-gemlabos gemlab-web; do
  docker image inspect "$image:previous" >/dev/null 2>&1 \
    || die "There is no previous version of $image on this server (nothing has been updated yet), so there is nothing to roll back to."
done

step "Switching back to the previous images"
for image in gemlab-api gemlab-gemlabos gemlab-web; do
  # Keep the version being abandoned too, in case it needs inspecting.
  docker tag "$image:latest" "$image:rolled-back-from" 2>/dev/null || true
  docker tag "$image:previous" "$image:latest"
done
ok "':previous' is now ':latest'"

step "Restarting GEM LABS on the previous version"
dc up -d --no-build

step "Waiting for the apps to become healthy (up to 5 minutes)"
if ! wait_healthy 300 postgres redis storage api gemlabos web; then
  dc logs --tail 40 api || true
  die "The previous version did not become healthy either. See DEPLOY.md > Troubleshooting."
fi
ok "previous version is running and healthy"
dc ps --format 'table {{.Service}}\t{{.Status}}'
