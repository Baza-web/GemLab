#!/bin/sh
# One-shot MinIO setup, run by the `minio-init` service on every
# `docker compose up` (docker-compose.prod.yml). Idempotent.
#
#   - creates the bucket and makes sure it is PRIVATE (no anonymous access:
#     files are only ever served through short-lived signed URLs);
#   - creates the API's own storage user, limited to that one bucket, so the
#     API never holds MinIO's root credentials.
set -eu

: "${MINIO_ROOT_USER:?}" "${MINIO_ROOT_PASSWORD:?}" "${STORAGE_BUCKET:?}"
: "${STORAGE_ACCESS_KEY_ID:?}" "${STORAGE_SECRET_ACCESS_KEY:?}"

if [ "$STORAGE_ACCESS_KEY_ID" = "$MINIO_ROOT_USER" ]; then
  echo "minio-init: STORAGE_ACCESS_KEY_ID must be different from MINIO_ROOT_USER (the API must not use the root account)." >&2
  exit 1
fi
if [ "${#STORAGE_SECRET_ACCESS_KEY}" -lt 16 ] || [ "${#MINIO_ROOT_PASSWORD}" -lt 16 ]; then
  echo "minio-init: MINIO_ROOT_PASSWORD and STORAGE_SECRET_ACCESS_KEY must be at least 16 characters (run ./scripts/generate-secrets.sh)." >&2
  exit 1
fi

export MC_CONFIG_DIR="${MC_CONFIG_DIR:-/tmp/.mc}"

mc alias set gemlab http://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null

mc mb --ignore-existing "gemlab/$STORAGE_BUCKET"
mc anonymous set none "gemlab/$STORAGE_BUCKET"

cat > /tmp/gemlab-app-policy.json <<JSON
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:GetBucketLocation", "s3:ListBucket"],
      "Resource": ["arn:aws:s3:::$STORAGE_BUCKET"]
    },
    {
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": ["arn:aws:s3:::$STORAGE_BUCKET/*"]
    }
  ]
}
JSON

# `policy create` replaces an existing policy of that name; `user add`
# creates the user or updates its secret (this is how a rotated
# STORAGE_SECRET_ACCESS_KEY takes effect).
mc admin policy create gemlab gemlab-app /tmp/gemlab-app-policy.json
mc admin user add gemlab "$STORAGE_ACCESS_KEY_ID" "$STORAGE_SECRET_ACCESS_KEY"

if ! attach_output="$(mc admin policy attach gemlab gemlab-app --user "$STORAGE_ACCESS_KEY_ID" 2>&1)"; then
  case "$attach_output" in
    *"already in effect"*) : ;;  # attached on an earlier run
    *) echo "$attach_output" >&2; exit 1 ;;
  esac
fi

echo "minio-init: bucket \"$STORAGE_BUCKET\" is private; storage user \"$STORAGE_ACCESS_KEY_ID\" is limited to it."
