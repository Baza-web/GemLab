#!/usr/bin/env bash
# Shared helpers for the GEM LABS operations scripts. Sourced, not run.
# shellcheck shell=bash

GEMLAB_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GEMLAB_COMPOSE_FILE="$GEMLAB_DIR/docker-compose.prod.yml"
GEMLAB_ENV_FILE="$GEMLAB_DIR/.env"

say()  { printf '%s\n' "$*"; }
step() { printf '\n==> %s\n' "$*"; }
ok()   { printf '    OK: %s\n' "$*"; }
warn() { printf '    WARNING: %s\n' "$*" >&2; }
die()  { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

# docker compose, always against the production file and this folder's .env,
# wherever the script was called from.
dc() {
  docker compose --project-directory "$GEMLAB_DIR" -f "$GEMLAB_COMPOSE_FILE" "$@"
}

require_docker() {
  command -v docker >/dev/null 2>&1 || die "Docker is not installed (DEPLOY.md, step 1)."
  docker compose version >/dev/null 2>&1 || die "The 'docker compose' plugin is missing (DEPLOY.md, step 1)."
  docker info >/dev/null 2>&1 || die "Cannot talk to Docker. Is it running, and is your user in the 'docker' group? (try: sudo usermod -aG docker \$USER, then log out and in)"
}

require_env_file() {
  [ -f "$GEMLAB_ENV_FILE" ] || die "$GEMLAB_ENV_FILE does not exist. Create it first: cp .env.production.example .env  (DEPLOY.md, step 4)"
}

# Reads one KEY from .env without executing the file (values may contain
# characters a shell would interpret). Prints nothing if the key is absent.
env_value() {
  local key="$1" line
  [ -f "$GEMLAB_ENV_FILE" ] || return 0
  line="$(grep -E "^${key}=" "$GEMLAB_ENV_FILE" | tail -n 1 || true)"
  line="${line#*=}"
  # strip one pair of surrounding quotes, and a trailing carriage return
  line="${line%$'\r'}"
  line="${line%\"}"; line="${line#\"}"
  line="${line%\'}"; line="${line#\'}"
  printf '%s' "$line"
}

# Waits until every listed service reports "healthy". $1 = timeout (seconds).
wait_healthy() {
  local timeout="$1"; shift
  local deadline=$(( $(date +%s) + timeout )) service id status pending
  while :; do
    pending=""
    for service in "$@"; do
      id="$(dc ps -q "$service" 2>/dev/null | head -n 1)"
      if [ -z "$id" ]; then
        status="not created"
      else
        status="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id" 2>/dev/null || echo unknown)"
      fi
      [ "$status" = "healthy" ] || pending="$pending $service($status)"
    done
    if [ -z "$pending" ]; then
      return 0
    fi
    if [ "$(date +%s)" -ge "$deadline" ]; then
      printf '    still not healthy after %ss:%s\n' "$timeout" "$pending" >&2
      return 1
    fi
    sleep 3
  done
}
