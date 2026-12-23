#!/usr/bin/env bash
# GEM LABS nightly backup (DEPLOY.md, "Backups").
#
#   ./scripts/backup.sh            database + uploaded files
#   ./scripts/backup.sh --db-only  database only (used before each update)
#
# Writes to ~/gemlab-backups by default - on the server's own disk, OUTSIDE
# Docker's volumes, so removing a container or a volume cannot take the
# backups with it. (Still the same machine: see DEPLOY.md for an off-site copy.)
#
#   db/gemlab-db-YYYY-MM-DD_HHMMSS.dump   PostgreSQL dump (pg_dump custom format)
#   files/current/                        every uploaded file, as plain files
#   files/snapshots/YYYY-MM-DD/           that day's view of the files (hard
#                                         links: a snapshot costs almost no space)
#   config/gemlab.env                     copy of .env (the secrets a restore needs)
#
# Dumps and snapshots older than GEMLAB_BACKUP_RETENTION_DAYS (default 14)
# are deleted - but only after today's backup has succeeded.
#
# Settings (environment variables):
#   GEMLAB_BACKUP_DIR              default: ~/gemlab-backups
#   GEMLAB_BACKUP_RETENTION_DAYS   default: 14
set -euo pipefail
# shellcheck source=scripts/_common.sh
. "$(dirname "${BASH_SOURCE[0]}")/_common.sh"

db_only=0
case "${1:-}" in
  "") ;;
  --db-only) db_only=1 ;;
  -h|--help) sed -n '2,24p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) die "Unknown option: $1 (see --help)" ;;
esac

BACKUP_DIR="${GEMLAB_BACKUP_DIR:-$HOME/gemlab-backups}"
RETENTION_DAYS="${GEMLAB_BACKUP_RETENTION_DAYS:-14}"
case "$RETENTION_DAYS" in
  ''|*[!0-9]*) die "GEMLAB_BACKUP_RETENTION_DAYS must be a whole number of days." ;;
esac

require_docker
require_env_file

# Backups hold personal data and password hashes: owner-only.
umask 077
mkdir -p "$BACKUP_DIR/db" "$BACKUP_DIR/files/current" "$BACKUP_DIR/files/snapshots" "$BACKUP_DIR/config"

stamp="$(date +%F_%H%M%S)"
today="$(date +%F)"
say "[$(date '+%F %T')] GEM LABS backup starting -> $BACKUP_DIR"

# --- database ----------------------------------------------------------------
db_file="$BACKUP_DIR/db/gemlab-db-$stamp.dump"
tmp_file="$db_file.partial"
trap 'rm -f "$tmp_file"' EXIT

dc exec -T postgres pg_dump -U gemlab -d gemlab --format=custom --no-owner --no-privileges > "$tmp_file" \
  || die "pg_dump failed - no backup was written. Is the database running?  (docker compose -f docker-compose.prod.yml ps)"
[ -s "$tmp_file" ] || die "The database dump is empty - no backup was written."
# A dump that cannot be listed cannot be restored: check it now, not on the bad day.
dc exec -T postgres pg_restore --list < "$tmp_file" > /dev/null \
  || die "The database dump did not pass verification (pg_restore --list) - no backup was written."
mv "$tmp_file" "$db_file"
trap - EXIT
say "    database: $db_file ($(du -h "$db_file" | cut -f1))"

# --- uploaded files ------------------------------------------------------------
if [ "$db_only" = 0 ]; then
  bucket="$(env_value STORAGE_BUCKET)"; bucket="${bucket:-gemlab-files}"
  # A throw-away MinIO client container on the private network; it runs as
  # the calling user so the files it writes belong to you, not to root.
  # (The script below runs inside the container; its variables are the container's.)
  # shellcheck disable=SC2016
  dc run --rm --no-deps -T \
      --user "$(id -u):$(id -g)" \
      -e MC_CONFIG_DIR=/tmp/.mc \
      -e GEMLAB_BUCKET="$bucket" \
      -v "$BACKUP_DIR/files/current:/backup" \
      --entrypoint /bin/sh minio-init -c '
        set -eu
        mc alias set gemlab http://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null
        mc mirror --quiet --overwrite --preserve "gemlab/$GEMLAB_BUCKET" /backup
      ' || die "Copying the uploaded files failed. The database dump above was written; the file copy is incomplete."

  # Dated snapshot. Files are never modified once uploaded, so hard links
  # are a faithful copy that costs no extra space.
  rm -rf "$BACKUP_DIR/files/snapshots/$today"
  cp -al "$BACKUP_DIR/files/current" "$BACKUP_DIR/files/snapshots/$today"
  file_count="$(find "$BACKUP_DIR/files/current" -type f | wc -l)"
  say "    files:    $BACKUP_DIR/files/snapshots/$today ($file_count files)"

  # The secrets a restore on a new server needs (notably
  # DRIVE_TOKEN_ENCRYPTION_KEY, without which the stored Google connection
  # cannot be read).
  cp "$GEMLAB_ENV_FILE" "$BACKUP_DIR/config/gemlab.env"
  chmod 600 "$BACKUP_DIR/config/gemlab.env"
fi

# --- retention (only reached when everything above succeeded) --------------------
find "$BACKUP_DIR/db" -maxdepth 1 -name 'gemlab-db-*.dump' -mtime "+$RETENTION_DAYS" -delete
find "$BACKUP_DIR/db" -maxdepth 1 -name '*.partial' -mtime +1 -delete
if [ "$db_only" = 0 ]; then
  find "$BACKUP_DIR/files/snapshots" -mindepth 1 -maxdepth 1 -type d -mtime "+$RETENTION_DAYS" -exec rm -rf {} +
fi

kept="$(find "$BACKUP_DIR/db" -maxdepth 1 -name 'gemlab-db-*.dump' | wc -l)"
say "[$(date '+%F %T')] Backup complete. Database dumps kept: $kept (retention: $RETENTION_DAYS days)."
