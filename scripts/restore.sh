#!/usr/bin/env bash
# Restores a GEM LABS backup made by backup.sh (DEPLOY.md, "Restoring a backup").
#
#   ./scripts/restore.sh <database dump> [<files folder>]
#
#   ./scripts/restore.sh ~/gemlab-backups/db/gemlab-db-2026-12-23_020000.dump \
#                        ~/gemlab-backups/files/snapshots/2026-12-23
#
# WARNING: this REPLACES the current database (and, if a files folder is
# given, puts every file in it back into storage). What it does:
#   1. stops the three apps, so nothing is written during the restore;
#   2. saves the database as it is right now to
#      ~/gemlab-backups/db/pre-restore-<time>.dump - your way back;
#   3. recreates the database and loads the dump;
#   4. copies the files back (files already in storage are kept);
#   5. starts the apps again; the API brings an older dump up to the current
#      version's database layout by itself (prisma migrate deploy).
#
# Add --yes as the last argument to skip the confirmation question.
set -euo pipefail
# shellcheck source=scripts/_common.sh
. "$(dirname "${BASH_SOURCE[0]}")/_common.sh"

assume_yes=0
args=()
for arg in "$@"; do
  case "$arg" in
    --yes) assume_yes=1 ;;
    -h|--help) sed -n '2,21p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) args+=("$arg") ;;
  esac
done
if [ "${#args[@]}" -lt 1 ] || [ "${#args[@]}" -gt 2 ]; then
  die "Usage: $0 <database dump> [<files folder>] [--yes]"
fi

db_file="${args[0]}"
files_dir="${args[1]:-}"
[ -s "$db_file" ] || die "Database dump not found or empty: $db_file"
if [ -n "$files_dir" ]; then
  [ -d "$files_dir" ] || die "Files folder not found: $files_dir"
  if [ ! -d "$files_dir/buckets" ] || [ ! -d "$files_dir/meta" ]; then
    die "$files_dir is not a files backup (it has no buckets/ and meta/ folders). Use ~/gemlab-backups/files/current or one of files/snapshots/<date>."
  fi
  files_dir="$(cd "$files_dir" && pwd)"
fi

require_docker
require_env_file
BACKUP_DIR="${GEMLAB_BACKUP_DIR:-$HOME/gemlab-backups}"

if [ -z "$(dc ps -q postgres 2>/dev/null)" ] || ! dc exec -T postgres pg_isready -U gemlab -d postgres >/dev/null 2>&1; then
  die "The database container is not running. Start the stack first:  docker compose -f docker-compose.prod.yml up -d postgres storage"
fi

# Refuse a file that is not a readable dump BEFORE touching the live database.
dc exec -T postgres pg_restore --list < "$db_file" > /dev/null \
  || die "$db_file is not a readable PostgreSQL dump (pg_restore --list failed). Nothing was changed."

if [ "$assume_yes" != 1 ]; then
  say "This will REPLACE the current GEM LABS database with:"
  say "    $db_file"
  [ -z "$files_dir" ] || say "and copy the files in $files_dir back into storage."
  read -r -p "Type RESTORE (in capitals) to continue: " answer
  [ "$answer" = "RESTORE" ] || die "Not confirmed - nothing was changed."
fi

step "Stopping the apps"
dc stop api gemlabos web
ok "api, gemlabos and web stopped (database and storage keep running)"

step "Saving the database as it is now (your way back)"
umask 077
mkdir -p "$BACKUP_DIR/db"
safety_file="$BACKUP_DIR/db/pre-restore-$(date +%F_%H%M%S).dump"
if dc exec -T postgres psql -U gemlab -d postgres -Atc "select 1 from pg_database where datname='gemlab'" | grep -q 1; then
  dc exec -T postgres pg_dump -U gemlab -d gemlab --format=custom --no-owner --no-privileges > "$safety_file" \
    || die "Could not save the current database - stopping before anything is replaced. Start the apps again with:  docker compose -f docker-compose.prod.yml up -d"
  ok "saved to $safety_file"
else
  ok "there is no current database to save"
fi

step "Loading the dump"
dc exec -T postgres dropdb -U gemlab --maintenance-db=postgres --if-exists --force gemlab
dc exec -T postgres createdb -U gemlab --maintenance-db=postgres -O gemlab gemlab
if ! dc exec -T postgres pg_restore -U gemlab -d gemlab --no-owner --no-privileges --exit-on-error < "$db_file"; then
  die "pg_restore failed part-way; the database is incomplete. Put the previous state back with:  $0 $safety_file --yes"
fi
ok "database restored from $(basename "$db_file")"

if [ -n "$files_dir" ]; then
  step "Copying the files back into storage"
  dc up -d storage
  wait_healthy 120 storage || die "The storage container did not become healthy. The database WAS restored; fix storage (docker compose logs storage) and run the command again."
  # -o: the files become the storage service's own, whoever owned the backup copy.
  tar -C "$files_dir" -cf - buckets meta | dc exec -T storage tar -C /data -xof - \
    || die "Copying the files back failed. The database WAS restored; run the command again to retry the files."
  ok "files restored from $files_dir"
fi

step "Starting the apps"
dc up -d --no-build
if ! wait_healthy 300 postgres redis storage api gemlabos web; then
  dc logs --tail 40 api || true
  die "The apps did not become healthy after the restore. See DEPLOY.md > Troubleshooting."
fi
ok "GEM LABS is running on the restored data"
say ""
say "Check it: sign in to GemlabOS, and open a known certificate's verification page."
