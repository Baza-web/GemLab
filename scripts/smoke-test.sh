#!/usr/bin/env bash
# End-to-end check of a running GEM LABS installation, through the real
# public path (proxy -> apps -> database/storage).
#
#   ./scripts/smoke-test.sh health
#       Read-only. Safe on production, any time: API health, the public home
#       page, the GemlabOS login page, security headers, http->https.
#
#   ./scripts/smoke-test.sh full
#       CREATES DATA (a customer, a sample, a gemstone, a photo, and one
#       ISSUED certificate - which permanently uses up a certificate number).
#       For CI and throw-away test installs only; it refuses to run unless
#       SMOKE_ALLOW_WRITES=yes. Signs in as the GRL Owner and the Super
#       Admin, issues a certificate, then checks that the public
#       verification page shows it and that its photo downloads through a
#       signed link.
#
#   ./scripts/smoke-test.sh verify <state file>
#       Read-only. Re-checks the certificate recorded by an earlier `full`
#       run (used after a backup/restore drill: "does it still verify?").
#
# Addresses come from .env (WEB_HOST / GEMLABOS_HOST / API_HOST), or from
# SMOKE_WEB_URL / SMOKE_GEMLABOS_URL / SMOKE_API_URL (e.g. https://host:port).
# Other settings: SMOKE_CURL_OPTS (extra curl options, e.g. "--cacert x
# --resolve host:443:127.0.0.1"), SMOKE_LAB_SLUG, SMOKE_OWNER_EMAIL,
# SMOKE_OWNER_PASSWORD, SMOKE_ADMIN_EMAIL, SMOKE_ADMIN_PASSWORD,
# SMOKE_STATE_FILE, SMOKE_EXPECT_PRIVATE_BUCKET (default yes).
set -euo pipefail
# shellcheck source=scripts/_common.sh
. "$(dirname "${BASH_SOURCE[0]}")/_common.sh"

mode="${1:-}"
command -v curl >/dev/null 2>&1 || die "curl is required."
command -v jq >/dev/null 2>&1 || die "jq is required (sudo apt-get install -y jq)."

WEB_URL="${SMOKE_WEB_URL:-}"; GEMLABOS_URL="${SMOKE_GEMLABOS_URL:-}"; API_URL="${SMOKE_API_URL:-}"
[ -n "$WEB_URL" ] || WEB_URL="https://$(env_value WEB_HOST)"
[ -n "$GEMLABOS_URL" ] || GEMLABOS_URL="https://$(env_value GEMLABOS_HOST)"
[ -n "$API_URL" ] || API_URL="https://$(env_value API_HOST)"
case "$WEB_URL$GEMLABOS_URL$API_URL" in
  *"https://https://"*|*"//"[!a-zA-Z0-9]*) die "Could not work out the addresses - set WEB_HOST/GEMLABOS_HOST/API_HOST in .env or the SMOKE_*_URL variables." ;;
esac
LAB_SLUG="${SMOKE_LAB_SLUG:-gem-research-lab-ceylon}"
STATE_FILE="${SMOKE_STATE_FILE:-}"
# Split on spaces only - no wildcard expansion (an option may contain "*").
set -f
# shellcheck disable=SC2206
CURL_OPTS=(${SMOKE_CURL_OPTS:-})
set +f

failures=0
pass() { printf '  PASS  %s\n' "$*"; }
fail() { printf '  FAIL  %s\n' "$*" >&2; failures=$((failures + 1)); }

c() { curl -sS --max-time 30 ${CURL_OPTS[@]+"${CURL_OPTS[@]}"} "$@"; }
status_of() { c -o /dev/null -w '%{http_code}' "$@" 2>/dev/null || true; }

expect_status() {  # description, expected, curl args...
  local description="$1" expected="$2" got; shift 2
  got="$(status_of "$@")"
  if [ "$got" = "$expected" ]; then pass "$description ($got)"; else fail "$description: expected HTTP $expected, got $got"; fi
}

# The address on its own shows the sales pages (SALES_SITE_ENABLED=true) or,
# while those are hidden, sends people to the certificate check on this same
# address. A redirect anywhere else - an internal host name, plain http - fails.
expect_home_page() {
  local got target
  got="$(status_of "$WEB_URL/")"
  case "$got" in
    200) pass "public home page (200, sales pages are on)" ;;
    307|308)
      target="$(c -o /dev/null -w '%{redirect_url}' "$WEB_URL/" 2>/dev/null || true)"
      if [ "$target" = "$WEB_URL/verify" ]; then pass "public home page goes to the certificate check ($got)"
      else fail "public home page: redirects to '$target', expected $WEB_URL/verify"; fi
      expect_status "sales pages are hidden" 404 "$WEB_URL/pricing"
      ;;
    *) fail "public home page: expected HTTP 200, or a redirect to /verify, got $got" ;;
  esac
}

expect_header() {  # description, url, header-name, expected-substring
  local headers
  headers="$(c -I "$2" 2>/dev/null | tr -d '\r' || true)"
  if printf '%s\n' "$headers" | grep -i "^$3:" | grep -qi -- "$4"; then pass "$1"
  else fail "$1: header '$3' containing '$4' not found on $2"; fi
}

expect_no_header() {  # description, url, header-name
  local headers
  headers="$(c -I "$2" 2>/dev/null | tr -d '\r' || true)"
  if printf '%s\n' "$headers" | grep -qi "^$3:"; then fail "$1: header '$3' is present on $2"; else pass "$1"; fi
}

run_health() {
  say "Health (read-only): $API_URL | $WEB_URL | $GEMLABOS_URL"
  local body
  body="$(c "$API_URL/api/v1/health" 2>/dev/null || true)"
  if [ "$(printf '%s' "$body" | jq -r '.status' 2>/dev/null || true)" = "ok" ]; then pass "API health reports ok"
  else fail "API health: unexpected answer from $API_URL/api/v1/health: ${body:0:200}"; fi
  expect_home_page
  expect_status "public verification search page" 200 "$WEB_URL/verify"
  expect_status "GemlabOS login page" 200 "$GEMLABOS_URL/login"
  expect_status "API host serves nothing outside /api and the file bucket" 404 "$API_URL/"
  expect_status "storage admin/health endpoints are not exposed" 404 "$API_URL/health"
  expect_status "unknown certificate number is answered, not an error" 200 "$WEB_URL/verify/NO-SUCH-CERTIFICATE"

  local url
  for url in "$WEB_URL/" "$GEMLABOS_URL/login" "$API_URL/api/v1/health"; do
    case "$url" in
      https://*)
        expect_header "HSTS on $url" "$url" strict-transport-security "max-age="
        ;;
    esac
    expect_header "nosniff on $url" "$url" x-content-type-options nosniff
    expect_header "anti-framing on $url" "$url" x-frame-options ""
    expect_no_header "no X-Powered-By on $url" "$url" x-powered-by
  done

  # http:// must redirect to https:// (only meaningful on the standard port).
  case "$GEMLABOS_URL" in
    https://*:*) : ;;
    https://*)
      local plain="http://${GEMLABOS_URL#https://}/login" redirect
      redirect="$(c -o /dev/null -w '%{redirect_url}' "$plain" 2>/dev/null || true)"
      case "$redirect" in
        https://*) pass "http:// redirects to https://" ;;
        *) fail "http:// did not redirect to https:// ($plain -> '$redirect')" ;;
      esac
      ;;
  esac

  # CORS: the staff app's origin is allowed, a stranger's is not.
  local allowed foreign
  allowed="$(c -i -X OPTIONS -H "Origin: $GEMLABOS_URL" -H "Access-Control-Request-Method: POST" "$API_URL/api/v1/auth/login" 2>/dev/null | tr -d '\r' | grep -i '^access-control-allow-origin:' || true)"
  foreign="$(c -i -X OPTIONS -H "Origin: https://not-gemlab.example" -H "Access-Control-Request-Method: POST" "$API_URL/api/v1/auth/login" 2>/dev/null | tr -d '\r' | grep -i '^access-control-allow-origin:' || true)"
  if printf '%s' "$allowed" | grep -qF "$GEMLABOS_URL"; then pass "CORS allows the GemlabOS origin"; else fail "CORS does not allow $GEMLABOS_URL (got: '$allowed')"; fi
  if [ -z "$foreign" ]; then pass "CORS does not allow a foreign origin"; else fail "CORS allowed a foreign origin: $foreign"; fi
}

api_json() {  # method path token [json-body]  -> prints body; HTTP status in $api_status
  local method="$1" path="$2" token="$3" body="${4:-}" out
  local args=(-X "$method" -H "Content-Type: application/json")
  [ -z "$token" ] || args+=(-H "Authorization: Bearer $token")
  [ -z "$body" ] || args+=(--data "$body")
  out="$(c -w '\n%{http_code}' "${args[@]}" "$API_URL/api/v1$path")"
  api_status="${out##*$'\n'}"
  printf '%s' "${out%$'\n'*}"
}

need() {  # description, value
  if [ -n "$2" ] && [ "$2" != "null" ]; then pass "$1"; else fail "$1"; say "Stopping: later steps depend on this one." >&2; exit 1; fi
}

check_certificate() {  # number, qr, photo-sha (may be empty)
  local number="$1" qr="$2" photo_sha="$3" body page photo_url got_sha put_status
  body="$(c "$API_URL/api/v1/public/verify/$number")"
  if [ "$(printf '%s' "$body" | jq -r '.status')" = "VALID" ]; then pass "API verifies $number as VALID"
  else fail "API verification of $number: $(printf '%s' "$body" | jq -c '.' 2>/dev/null | cut -c1-200)"; fi

  page="$(c "$WEB_URL/verify/$number")"
  if printf '%s' "$page" | grep -qF "$number"; then pass "public page /verify/$number shows the certificate"
  else fail "public page /verify/$number does not show the certificate number"; fi

  page="$(c "$WEB_URL/verify/qr/$qr")"
  if printf '%s' "$page" | grep -qF "$number"; then pass "QR link /verify/qr/<code> shows the certificate"
  else fail "QR link /verify/qr/$qr does not show certificate $number"; fi

  if [ -n "$photo_sha" ]; then
    # The page embeds a signed, short-lived storage link for each photo.
    photo_url="$(printf '%s' "$page" | grep -o '<img[^>]*src="[^"]*"' | sed 's/.*src="//; s/"$//; s/&amp;/\&/g' | grep -F "X-Amz-Signature" | head -n 1 || true)"
    if [ -z "$photo_url" ]; then
      fail "the verification page has no signed photo link"
    else
      case "$photo_url" in
        "$API_URL"/*) pass "the photo link points at the public API hostname" ;;
        *) fail "the photo link does not point at $API_URL: ${photo_url%%\?*}" ;;
      esac
      got_sha="$(c "$photo_url" | sha256sum | cut -d' ' -f1)"
      if [ "$got_sha" = "$photo_sha" ]; then pass "the photo downloads through its signed link, byte for byte"
      else fail "photo download mismatch (expected sha256 $photo_sha, got $got_sha)"; fi
      if [ "${SMOKE_EXPECT_PRIVATE_BUCKET:-yes}" = "yes" ]; then
        expect_status "the same file WITHOUT its signature is refused" 403 "${photo_url%%\?*}"
        expect_status "the bucket cannot be listed anonymously" 403 "$API_URL/$(printf '%s' "${photo_url#"$API_URL"/}" | cut -d/ -f1)/"
        # Refused by the proxy (403/404/405 depending on which proxy) - never accepted.
        put_status="$(status_of -X PUT --data x "${photo_url%%\?*}.evil")"
        case "$put_status" in
          403|404|405) pass "uploading straight to storage is refused ($put_status)" ;;
          *) fail "uploading straight to storage: expected a refusal, got HTTP $put_status" ;;
        esac
      fi
    fi
  fi
}

run_full() {
  [ "${SMOKE_ALLOW_WRITES:-}" = "yes" ] \
    || die "'full' creates data, including an ISSUED certificate. It is for CI and test installs. Set SMOKE_ALLOW_WRITES=yes to confirm."
  : "${SMOKE_OWNER_EMAIL:?}" "${SMOKE_OWNER_PASSWORD:?}" "${SMOKE_ADMIN_EMAIL:?}" "${SMOKE_ADMIN_PASSWORD:?}"

  run_health
  say "Sign-in"
  local body token admin_token
  body="$(api_json POST /auth/login "" "$(jq -nc --arg s "$LAB_SLUG" --arg e "$SMOKE_OWNER_EMAIL" --arg p "$SMOKE_OWNER_PASSWORD" '{laboratorySlug:$s,email:$e,password:$p}')")"
  token="$(printf '%s' "$body" | jq -r '.accessToken // empty')"
  need "GRL Owner signs in (laboratory $LAB_SLUG)" "$token"

  body="$(api_json POST /platform/auth/login "" "$(jq -nc --arg e "$SMOKE_ADMIN_EMAIL" --arg p "$SMOKE_ADMIN_PASSWORD" '{email:$e,password:$p}')")"
  admin_token="$(printf '%s' "$body" | jq -r '.accessToken // empty')"
  need "Super Admin signs in" "$admin_token"

  api_json POST /auth/login "" "$(jq -nc --arg s "$LAB_SLUG" --arg e "$SMOKE_OWNER_EMAIL" '{laboratorySlug:$s,email:$e,password:"definitely-not-the-password"}')" >/dev/null
  if [ "$api_status" = "401" ]; then pass "a wrong password is refused (401)"; else fail "wrong password: expected 401, got $api_status"; fi
  api_json POST /auth/login "" '{"laboratorySlug":"gem-research-lab-ceylon","email":"owner@grl.lk","password":"ChangeMe123!"}' >/dev/null
  if [ "$api_status" = "401" ]; then pass "the development seed's default login does not exist (401)"; else fail "DEFAULT DEV CREDENTIALS WORK (status $api_status)"; fi
  api_json POST /platform/auth/login "" '{"email":"admin@baza-boutique.com","password":"ChangeMe123!"}' >/dev/null
  if [ "$api_status" = "401" ]; then pass "the development seed's default Super Admin does not exist (401)"; else fail "DEFAULT DEV SUPER ADMIN WORKS (status $api_status)"; fi

  say "Access control"
  api_json GET /samples "" >/dev/null
  if [ "$api_status" = "401" ]; then pass "no token -> 401"; else fail "unauthenticated /samples: expected 401, got $api_status"; fi
  api_json GET /platform/laboratories "$token" >/dev/null
  if [ "$api_status" = "401" ]; then pass "a staff token is refused on Super Admin routes (401)"; else fail "staff token on /platform/laboratories: expected 401, got $api_status"; fi
  api_json GET /samples "$admin_token" >/dev/null
  if [ "$api_status" = "401" ]; then pass "a Super Admin token is refused on laboratory routes (401)"; else fail "platform token on /samples: expected 401, got $api_status"; fi
  body="$(api_json GET /platform/laboratories "$admin_token")"
  if printf '%s' "$body" | jq -e --arg s "$LAB_SLUG" 'map(select(.slug == $s and .certificateNumberPrefix == "GRL")) | length == 1' >/dev/null 2>&1; then
    pass "Super Admin sees the laboratory, certificate prefix GRL"
  else fail "laboratory $LAB_SLUG with prefix GRL not found via the Super Admin API"; fi
  body="$(api_json GET /laboratory/me "$token")"
  if [ "$(printf '%s' "$body" | jq -r '.slug // empty')" = "$LAB_SLUG" ]; then pass "authenticated call /laboratory/me"; else fail "/laboratory/me: $api_status"; fi

  say "Issue a certificate"
  local customer_id sample_id gemstone_id document_id certificate_id number qr tmp photo_sha
  body="$(api_json POST /customers "$token" '{"fullName":"Smoke Test Customer","country":"LK"}')"
  customer_id="$(printf '%s' "$body" | jq -r '.id // empty')"; need "create customer" "$customer_id"
  body="$(api_json POST /samples "$token" "$(jq -nc --arg c "$customer_id" '{customerId:$c,description:"Smoke test sample"}')")"
  sample_id="$(printf '%s' "$body" | jq -r '.id // empty')"; need "register sample" "$sample_id"
  body="$(api_json POST /gemstones "$token" "$(jq -nc --arg s "$sample_id" '{sampleId:$s,species:"Natural corundum",variety:"Sapphire",color:"Blue",weightCarats:1.23}')")"
  gemstone_id="$(printf '%s' "$body" | jq -r '.id // empty')"; need "register gemstone" "$gemstone_id"

  tmp="$(mktemp -d)"
  # A real (1x1) PNG plus random bytes, so every run uploads a unique file.
  printf 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==' | base64 -d > "$tmp/photo.png"
  head -c 2048 /dev/urandom >> "$tmp/photo.png"
  photo_sha="$(sha256sum "$tmp/photo.png" | cut -d' ' -f1)"
  body="$(c -X POST -H "Authorization: Bearer $token" -F "category=PHOTO" -F "file=@$tmp/photo.png;type=image/png" "$API_URL/api/v1/documents")"
  document_id="$(printf '%s' "$body" | jq -r '.id // empty')"; need "upload a photo (through the proxy, into storage)" "$document_id"
  api_json POST "/gemstones/$gemstone_id/photos" "$token" "$(jq -nc --arg d "$document_id" '{documentId:$d}')" >/dev/null
  if [ "$api_status" = "201" ] || [ "$api_status" = "200" ]; then pass "attach the photo to the gemstone"; else fail "attach photo: HTTP $api_status"; fi

  body="$(api_json POST /certificates "$token" "$(jq -nc --arg g "$gemstone_id" '{type:"GEMSTONE_IDENTIFICATION",gemstoneId:$g,data:{species:"Natural corundum",variety:"Sapphire",color:"Blue",weightCarats:1.23}}')")"
  certificate_id="$(printf '%s' "$body" | jq -r '.id // empty')"; need "draft a certificate" "$certificate_id"
  body="$(api_json POST "/certificates/$certificate_id/issue" "$token")"
  number="$(printf '%s' "$body" | jq -r '.certificateNumber // empty')"; need "issue the certificate" "$number"
  qr="$(printf '%s' "$body" | jq -r '.qrIdentifier.qrCode // empty')"; need "the certificate has a QR code" "$qr"
  case "$number" in
    GRL*) pass "certificate number $number carries the GRL prefix" ;;
    *) fail "certificate number $number does not start with GRL" ;;
  esac

  say "Public verification"
  check_certificate "$number" "$qr" "$photo_sha"

  if [ -n "$STATE_FILE" ]; then
    cp "$tmp/photo.png" "$STATE_FILE.photo"
    jq -nc --arg n "$number" --arg q "$qr" --arg p "$photo_sha" '{certificateNumber:$n,qrCode:$q,photoSha256:$p}' > "$STATE_FILE"
    say "  (recorded in $STATE_FILE for a later 'verify')"
  fi
  rm -rf "$tmp"
}

run_verify() {
  local file="${1:-$STATE_FILE}"
  if [ -z "$file" ] || [ ! -s "$file" ]; then
    die "Usage: $0 verify <state file written by an earlier 'full' run>"
  fi
  say "Re-checking the certificate recorded in $file"
  check_certificate "$(jq -r .certificateNumber "$file")" "$(jq -r .qrCode "$file")" "$(jq -r .photoSha256 "$file")"
}

case "$mode" in
  health) run_health ;;
  full)   run_full ;;
  verify) run_verify "${2:-}" ;;
  -h|--help|"") sed -n '2,27p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) die "Unknown mode: $mode (use: health | full | verify <file>)" ;;
esac

say ""
if [ "$failures" -gt 0 ]; then
  say "RESULT: $failures check(s) FAILED." >&2
  exit 1
fi
say "RESULT: all checks passed."
