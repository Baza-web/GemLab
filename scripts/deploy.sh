#!/usr/bin/env bash
# Builds and (re)starts GEM LABS - used for the first install and for every
# update (DEPLOY.md, step 6 and "Updating").
#
#   ./scripts/deploy.sh              build what is in this folder and start it
#   git pull && ./scripts/deploy.sh  update to the newest version
#
# What it does, in order:
#   1. checks the configuration (.env) before touching anything running;
#   2. takes a database backup first, if a database is already running;
#   3. builds the three images ONE AT A TIME - three Node builds at once can
#      exhaust the memory of a small server that is also serving the ERP;
#   4. keeps the images that were running as ":previous" (so
#      ./scripts/rollback.sh can go back in seconds, without rebuilding);
#   5. starts everything and waits until the apps report healthy.
# The old containers keep serving until step 5 replaces them.
#
# Options:  --no-backup   skip step 2      --no-cache   rebuild from scratch
set -euo pipefail
# shellcheck source=scripts/_common.sh
. "$(dirname "${BASH_SOURCE[0]}")/_common.sh"

do_backup=1
build_args=()
for arg in "$@"; do
  case "$arg" in
    --no-backup) do_backup=0 ;;
    --no-cache)  build_args+=(--no-cache) ;;
    -h|--help)   sed -n '2,22p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) die "Unknown option: $arg (see --help)" ;;
  esac
done

require_docker
require_env_file

step "Checking the configuration"
dc config -q || die "The configuration is not valid - fix the line named above in $GEMLAB_ENV_FILE (nothing was changed)."
docker network inspect gemlab_edge >/dev/null 2>&1 \
  || die "The Docker network 'gemlab_edge' does not exist yet. Create it once with:  docker network create gemlab_edge"
ok "configuration is valid"

commit_now="$(git -C "$GEMLAB_DIR" rev-parse --short HEAD 2>/dev/null || echo unknown)"
images=(gemlab-api gemlab-gemlabos gemlab-web)
# What an image IS (its layers and settings), independent of the id Docker
# gives it - some Docker versions give every build a new id even when
# nothing changed.
fingerprint() { docker image inspect -f '{{json .RootFS.Layers}} {{json .Config}}' "$1" 2>/dev/null | sha256sum | cut -d' ' -f1; }
# Hold on to the images that are running now under a second name BEFORE
# building: once ":latest" points at a new build, Docker may no longer be
# able to find the old one.
declare -A running_before=()
for image in "${images[@]}"; do
  running_before[$image]=""
  if docker image inspect "$image:latest" >/dev/null 2>&1; then
    running_before[$image]="$(fingerprint "$image:latest")"
    docker tag "$image:latest" "$image:rollback-candidate"
  fi
done

if [ "$do_backup" = 1 ] && [ -n "$(dc ps -q postgres 2>/dev/null)" ] \
   && dc exec -T postgres pg_isready -U gemlab -d gemlab >/dev/null 2>&1; then
  step "Backing up the database before the update"
  "$GEMLAB_DIR/scripts/backup.sh" --db-only
fi

step "Building the images, one at a time (this takes several minutes)"
for service in api gemlabos web; do
  say "    building $service ..."
  # No provenance attachment: it only makes otherwise identical builds differ.
  BUILDX_NO_DEFAULT_ATTESTATIONS=1 dc build ${build_args[@]+"${build_args[@]}"} "$service"
done
ok "images built from commit $commit_now"

step "Keeping the version that was running, for rollback"
kept=0
for image in "${images[@]}"; do
  before="${running_before[$image]}"
  # Only when this build really produced something new - re-running the
  # script without changes must not overwrite the rollback point.
  if [ -n "$before" ] && [ "$before" != "$(fingerprint "$image:latest")" ]; then kept=1; fi
done
for image in "${images[@]}"; do
  [ -n "${running_before[$image]}" ] || continue
  # All three together, even if only one changed: a rollback must bring
  # back the exact set that was running, not a mix of versions.
  if [ "$kept" = 1 ]; then docker tag "$image:rollback-candidate" "$image:previous"; fi
  docker image rm "$image:rollback-candidate" >/dev/null 2>&1 || true
done
if [ "$kept" = 1 ]; then ok "previous images kept as ':previous' (./scripts/rollback.sh)"; else ok "nothing new to keep (first install, or no change)"; fi

step "Starting GEM LABS"
dc up -d --no-build --remove-orphans

step "Waiting for the apps to become healthy (up to 5 minutes)"
if ! wait_healthy 300 postgres redis storage api gemlabos web; then
  say ""
  say "Last lines from the API log:"
  dc logs --tail 40 api || true
  die "GEM LABS did not become healthy. See DEPLOY.md > Troubleshooting. To return to the version that was running before:  ./scripts/rollback.sh"
fi
ok "postgres, redis, storage, api, gemlabos and web are healthy"

# Old, now-unreferenced build layers (not the ':previous' images).
docker image prune -f >/dev/null 2>&1 || true

say ""
say "Done. Running version: $commit_now"
dc ps --format 'table {{.Service}}\t{{.Status}}'
