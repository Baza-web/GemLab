#!/usr/bin/env bash
# CI ONLY: "is the ERP stand-in still exactly as it was?"
#   erp-check.sh <ERP folder> <the ERP's certificate (PEM)> <label>
# Fails unless the ERP still answers over https with its OWN, unchanged
# certificate, http still redirects, and its nginx configuration still tests clean.
set -euo pipefail
erp_dir="$1"; erp_cert="$2"; label="$3"

body="$(curl -fsS --max-time 10 --cacert "$erp_cert" https://erp.test/)" \
  || { echo "ERP CHECK FAILED ($label): https://erp.test/ did not answer" >&2; exit 1; }
[ "$body" = "erp stand-in ok" ] \
  || { echo "ERP CHECK FAILED ($label): unexpected body: $body" >&2; exit 1; }

redirect="$(curl -sS --max-time 10 -o /dev/null -w '%{http_code} %{redirect_url}' http://erp.test/x)"
[ "$redirect" = "301 https://erp.test/x" ] \
  || { echo "ERP CHECK FAILED ($label): http redirect is now '$redirect'" >&2; exit 1; }

served="$(echo | openssl s_client -connect 127.0.0.1:443 -servername erp.test 2>/dev/null | openssl x509 -noout -fingerprint -sha256)"
expected="$(openssl x509 -noout -fingerprint -sha256 -in "$erp_cert")"
[ "$served" = "$expected" ] \
  || { echo "ERP CHECK FAILED ($label): the ERP is serving a different certificate" >&2; exit 1; }

# A hostname nginx has no block for must still land on the ERP (its block is
# the default one), not on GEM LABS.
unknown="$(curl -sS --max-time 10 -o /dev/null -w '%{http_code} %{redirect_url}' -H 'Host: something-else.test' http://127.0.0.1/y)"
[ "$unknown" = "301 https://something-else.test/y" ] \
  || { echo "ERP CHECK FAILED ($label): an unknown hostname is no longer handled by the ERP block ('$unknown')" >&2; exit 1; }

( cd "$erp_dir" && docker compose exec -T nginx nginx -t ) >/dev/null 2>&1 \
  || { echo "ERP CHECK FAILED ($label): nginx -t fails" >&2; exit 1; }

echo "ERP check passed ($label): answers on https with its own certificate, redirect intact, nginx -t clean."
