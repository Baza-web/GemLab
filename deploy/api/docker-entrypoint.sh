#!/bin/sh
# GEM LABS API container entrypoint.
#
#   1. refuse to start on missing / placeholder / reused secrets
#   2. apply pending database migrations (prisma migrate deploy)
#   3. sync reference data (plans, permission catalogue, built-in roles)
#   4. hand over to the server (exec, so it receives stop signals)
#
# Steps 1-3 only run for the server command; `docker compose run api <other>`
# goes straight to the command. Nothing here prints a secret's value.
set -eu

log()  { printf '[gemlab-api] %s\n' "$*"; }
die()  {
  printf '\n' >&2
  printf '[gemlab-api] ============================================================\n' >&2
  printf '[gemlab-api] STARTUP ABORTED: %s\n' "$1" >&2
  shift
  for line in "$@"; do printf '[gemlab-api]   %s\n' "$line" >&2; done
  printf '[gemlab-api] ============================================================\n' >&2
  exit 1
}

if [ "${1:-}" != "node" ] || [ "${2:-}" != "dist/main.js" ]; then
  exec "$@"
fi

# --- 1. configuration ------------------------------------------------------
if [ "${NODE_ENV:-}" = "production" ]; then
  for name in DATABASE_URL CORS_ORIGIN \
              JWT_ACCESS_SECRET JWT_REFRESH_SECRET \
              JWT_PLATFORM_ACCESS_SECRET JWT_PLATFORM_REFRESH_SECRET \
              STORAGE_ENDPOINT STORAGE_BUCKET \
              STORAGE_ACCESS_KEY_ID STORAGE_SECRET_ACCESS_KEY; do
    eval "value=\${$name:-}"
    [ -n "$value" ] || die "$name is not set." \
      "Set it in the .env file next to docker-compose.prod.yml (see .env.production.example)."
  done

  for name in JWT_ACCESS_SECRET JWT_REFRESH_SECRET \
              JWT_PLATFORM_ACCESS_SECRET JWT_PLATFORM_REFRESH_SECRET; do
    eval "value=\${$name}"
    [ "${#value}" -ge 32 ] || die "$name is too short (it must be at least 32 characters)." \
      "Generate fresh values with ./scripts/generate-secrets.sh"
    case "$value" in
      *replace-me*|*REPLACE_ME*|*change-me*|*changeme*|*dev-only-insecure*)
        die "$name still holds a placeholder value." \
          "Generate fresh values with ./scripts/generate-secrets.sh" ;;
    esac
  done

  [ "${#STORAGE_SECRET_ACCESS_KEY}" -ge 16 ] || die "STORAGE_SECRET_ACCESS_KEY is too short (it must be at least 16 characters)." \
    "Generate fresh values with ./scripts/generate-secrets.sh"

  # A token signed for one purpose must never verify for another
  # (docs/security-plan.md): all four secrets must differ.
  distinct="$(printf '%s\n%s\n%s\n%s\n' \
      "$JWT_ACCESS_SECRET" "$JWT_REFRESH_SECRET" \
      "$JWT_PLATFORM_ACCESS_SECRET" "$JWT_PLATFORM_REFRESH_SECRET" | sort -u | wc -l)"
  [ "$distinct" -eq 4 ] || die "The four JWT_*_SECRET values must all be different." \
    "Generate fresh values with ./scripts/generate-secrets.sh"

  case "$CORS_ORIGIN" in
    *\**) die "CORS_ORIGIN must list exact origins, not a wildcard." ;;
  esac
fi

# --- 2. migrations ---------------------------------------------------------
if [ "${SKIP_MIGRATIONS:-0}" = "1" ]; then
  log "SKIP_MIGRATIONS=1 - not applying database migrations."
else
  log "Applying database migrations (prisma migrate deploy)..."
  if ! node /opt/prisma-cli/node_modules/prisma/build/index.js migrate deploy \
        --schema /app/prisma/schema.prisma; then
    die "DATABASE MIGRATION FAILED - the API was not started." \
      "The database was left as the failed migration left it; nothing is served from it." \
      "Read the Prisma error above, then see DEPLOY.md > Troubleshooting >" \
      "\"DATABASE MIGRATION FAILED\". To go back to the previous version: ./scripts/rollback.sh"
  fi
fi

# --- 3. reference data -----------------------------------------------------
if [ "${SKIP_REFERENCE_DATA_SYNC:-0}" = "1" ]; then
  log "SKIP_REFERENCE_DATA_SYNC=1 - not syncing reference data."
else
  log "Syncing reference data (plans, permissions, built-in roles)..."
  if ! node /app/dist-prisma/bootstrap.js sync; then
    die "REFERENCE DATA SYNC FAILED - the API was not started." \
      "See DEPLOY.md > Troubleshooting > \"REFERENCE DATA SYNC FAILED\"."
  fi
fi

# --- 4. server -------------------------------------------------------------
log "Starting server."
exec "$@"
