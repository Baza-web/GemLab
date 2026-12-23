#!/usr/bin/env bash
# Prints a fresh, strong value for every secret GEM LABS needs, as ready-to-
# paste KEY=value lines for the `.env` file (see .env.production.example).
#
#   ./scripts/generate-secrets.sh
#
# Nothing is written to disk and nothing is sent anywhere: the values exist
# only in your terminal until you paste them. Run it again and you get
# different values - so paste once, save `.env`, and keep a copy of `.env`
# in your password manager.
#
#   ./scripts/generate-secrets.sh --write .env
# fills the EMPTY lines of an existing .env in place instead of printing
# (lines that already have a value are never overwritten).
set -euo pipefail

command -v openssl >/dev/null 2>&1 || {
  echo "This script needs 'openssl' (install it with: sudo apt-get install -y openssl)." >&2
  exit 1
}

# URL-safe (letters and digits only): these two are embedded in connection URLs.
alnum() { openssl rand -hex "$1"; }
# 48 random bytes, base64 without the characters that need quoting in .env.
token() { openssl rand -base64 48 | tr -d '\n=' | tr '+/' '-_'; }

generate() {
  cat <<EOT
POSTGRES_PASSWORD=$(alnum 24)
REDIS_PASSWORD=$(alnum 24)
MINIO_ROOT_PASSWORD=$(alnum 24)
STORAGE_SECRET_ACCESS_KEY=$(alnum 24)
JWT_ACCESS_SECRET=$(token)
JWT_REFRESH_SECRET=$(token)
JWT_PLATFORM_ACCESS_SECRET=$(token)
JWT_PLATFORM_REFRESH_SECRET=$(token)
DRIVE_TOKEN_ENCRYPTION_KEY=$(openssl rand -base64 32 | tr -d '\n')
EOT
}

if [ "${1:-}" = "--write" ]; then
  target="${2:-}"
  if [ -z "$target" ] || [ ! -f "$target" ]; then
    echo "Usage: $0 --write <existing .env file>   (create it first: cp .env.production.example .env)" >&2
    exit 1
  fi
  umask 077
  tmp="$(mktemp "${target}.XXXXXX")"
  trap 'rm -f "$tmp"' EXIT
  cp "$target" "$tmp"
  filled=""
  while IFS= read -r line; do
    # Split on the FIRST "=" only: a base64 value may itself end in "=".
    key="${line%%=*}"
    value="${line#*=}"
    if grep -q "^${key}=$" "$tmp"; then
      # Rewrite only an empty KEY= line. awk, not sed: no escaping pitfalls.
      awk -v k="$key" -v v="$value" '$0 == k"=" {print k"="v; next} {print}' "$tmp" > "${tmp}.new"
      mv "${tmp}.new" "$tmp"
      filled="$filled $key"
    elif ! grep -q "^${key}=" "$tmp"; then
      printf '%s=%s\n' "$key" "$value" >> "$tmp"
      filled="$filled $key"
    fi
  done < <(generate)
  chmod 600 "$tmp"
  mv "$tmp" "$target"
  trap - EXIT
  if [ -n "$filled" ]; then
    echo "Filled in $target:$filled"
    echo "(values not shown; lines that already had a value were left alone)"
  else
    echo "Nothing to do: every secret in $target already has a value."
  fi
  exit 0
fi

if [ $# -gt 0 ]; then
  echo "Usage: $0            print fresh values to the terminal" >&2
  echo "       $0 --write .env   fill the empty secret lines of .env in place" >&2
  exit 1
fi

cat <<'EOT'
# ---------------------------------------------------------------------------
# Fresh GEM LABS secrets - paste these lines over the matching EMPTY lines
# in your .env file (nano .env). They are shown only here, only once.
# ---------------------------------------------------------------------------
EOT
generate
cat <<'EOT'
# ---------------------------------------------------------------------------
# Afterwards: clear the screen (type: clear) and keep a copy of .env in your
# password manager. Never e-mail it or commit it to git.
# ---------------------------------------------------------------------------
EOT
