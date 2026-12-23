#!/usr/bin/env bash
# Connects GEM LABS to the Baza ERP's nginx on a server they share
# (DEPLOY.md, steps 3, 5 and 7-9). The ERP's nginx already owns ports 80/443
# and its certbot already issues certificates; GemLab adds three hostnames
# to it and nothing else.
#
#   ./scripts/shared-server.sh check                 is there room on this server?
#   ./scripts/shared-server.sh connect-nginx         let the ERP's nginx reach GemLab
#   ./scripts/shared-server.sh nginx-http            add the three hostnames (http only)
#   ./scripts/shared-server.sh issue-cert you@example.com [--dry-run]
#   ./scripts/shared-server.sh nginx-https           switch the three hostnames to https
#   ./scripts/shared-server.sh status                what is in place right now
#   ./scripts/shared-server.sh disconnect            undo everything above
#
# Safety rules this script keeps, because the ERP is a live system:
#   - it never edits a file the ERP's git repository tracks (it adds
#     docker-compose.override.yml and nginx/conf.d/gemlab.conf, both untracked);
#   - it never restarts or re-creates the ERP's nginx container: the extra
#     network is attached to the running container, and configuration
#     changes are applied with a reload (which drops no connection);
#   - every nginx change is tested with `nginx -t` BEFORE nginx is told to
#     use it, and put back automatically if the test fails - nginx keeps
#     running on its old configuration throughout;
#   - every step ends with a check and says what it verified.
#
# The ERP's folder is taken from ERP_DIR (default: ~/bazaweb):
#   ERP_DIR=/path/to/erp ./scripts/shared-server.sh check
set -euo pipefail
# shellcheck source=scripts/_common.sh
. "$(dirname "${BASH_SOURCE[0]}")/_common.sh"

ERP_DIR="${ERP_DIR:-$HOME/bazaweb}"
EDGE_NETWORK="gemlab_edge"
CERT_NAME="gemlab"
OVERRIDE_MARK="# gemlab-managed"

# The bucket name the shipped nginx files are written for (the three default
# hostnames they are written for are spelled out in render_conf below).
DEFAULT_BUCKET="gemlab-files"

erp() { ( cd "$ERP_DIR" && docker compose "$@" ); }

load_hosts() {
  require_env_file
  WEB_HOST="$(env_value WEB_HOST)"
  GEMLABOS_HOST="$(env_value GEMLABOS_HOST)"
  API_HOST="$(env_value API_HOST)"
  BUCKET="$(env_value STORAGE_BUCKET)"; BUCKET="${BUCKET:-$DEFAULT_BUCKET}"
  if [ -z "$WEB_HOST" ] || [ -z "$GEMLABOS_HOST" ] || [ -z "$API_HOST" ]; then
    die "WEB_HOST, GEMLABOS_HOST and API_HOST must be set in $GEMLAB_ENV_FILE."
  fi
  local value
  for value in "$WEB_HOST" "$GEMLABOS_HOST" "$API_HOST" "$BUCKET"; do
    case "$value" in
      *[!a-zA-Z0-9.-]*) die "\"$value\" in $GEMLAB_ENV_FILE contains characters that are not allowed in a hostname/bucket name." ;;
    esac
  done
}

require_erp() {
  [ -d "$ERP_DIR" ] || die "The ERP folder $ERP_DIR does not exist. Find it with:  docker compose ls   (the CONFIG FILES column) - then run this again as:  ERP_DIR=/that/folder $0 ${1:-}"
  [ -f "$ERP_DIR/docker-compose.yml" ] || die "$ERP_DIR has no docker-compose.yml - is ERP_DIR the ERP's folder?"
  erp config --services 2>/dev/null | grep -qx nginx \
    || die "The compose project in $ERP_DIR has no service called 'nginx'. This script only knows the Baza ERP's layout."
  [ -d "$ERP_DIR/nginx/conf.d" ] || die "$ERP_DIR/nginx/conf.d does not exist - the ERP's nginx is not set up the way its DEPLOY.md describes."
}

erp_nginx_running() {
  [ -n "$(erp ps --status running -q nginx 2>/dev/null)" ]
}

erp_nginx_on_edge() {
  local id
  id="$(erp ps -q nginx 2>/dev/null | head -n 1)"
  [ -n "$id" ] && docker inspect -f '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}} {{end}}' "$id" | grep -qw "$EDGE_NETWORK"
}

# curl against this server's own nginx, whatever public DNS says.
local_http() {  # host path
  curl -sS --max-time 10 -H "Host: $1" "http://127.0.0.1$2"
}
local_https_code() {  # host path  -> HTTP status code ("000" = no connection)
  # GEMLAB_CURL_CA: a CA file to trust instead of the system's (CI only).
  local ca=()
  [ -z "${GEMLAB_CURL_CA:-}" ] || ca=(--cacert "$GEMLAB_CURL_CA")
  curl -sS --max-time 15 -o /dev/null -w '%{http_code}' ${ca[@]+"${ca[@]}"} \
    --resolve "$1:443:127.0.0.1" "https://$1$2" 2>/dev/null || true
}

# --------------------------------------------------------------------------
cmd_check() {
  local hard=0 soft=0
  step "Docker"
  require_docker
  ok "$(docker --version | cut -d, -f1), compose $(docker compose version --short)"

  step "The ERP (folder: $ERP_DIR)"
  require_erp check
  if erp_nginx_running; then ok "the ERP's nginx container is running"; else warn "the ERP's nginx container is not running"; soft=1; fi

  step "Memory"
  local avail swap_free mem_total
  avail="$(awk '/^MemAvailable:/ {print int($2/1024)}' /proc/meminfo)"
  swap_free="$(awk '/^SwapFree:/ {print int($2/1024)}' /proc/meminfo)"
  mem_total="$(awk '/^MemTotal:/ {print int($2/1024)}' /proc/meminfo)"
  say "    total ${mem_total} MB, available now ${avail} MB, free swap ${swap_free} MB"
  if [ "$avail" -ge 3000 ]; then
    ok "comfortable (GemLab needs about 1.5 GB running, and about 2 GB more while building)"
  elif [ $((avail + swap_free)) -ge 3000 ]; then
    ok "enough with swap (builds will be slower; that is fine)"
  elif [ "$avail" -ge 1500 ]; then
    warn "tight: enough to RUN GemLab, not to BUILD it safely next to the ERP. Add 4 GB of swap first (DEPLOY.md, step 3), then run this check again."
    soft=1
  else
    warn "not enough: less than 1.5 GB available. Enlarge the server (recommended: 8 GB RAM in total for ERP + GemLab) before installing."
    hard=1
  fi

  step "Disk"
  local docker_root free_gb
  docker_root="$(docker info -f '{{.DockerRootDir}}' 2>/dev/null || echo /var/lib/docker)"
  [ -d "$docker_root" ] || docker_root=/
  free_gb="$(df -Pk "$docker_root" | awk 'NR==2 {print int($4/1024/1024)}')"
  say "    free where Docker stores its data ($docker_root): ${free_gb} GB"
  if [ "$free_gb" -ge 15 ]; then ok "comfortable (images and build cache take about 6 GB; data grows with your photos)"
  elif [ "$free_gb" -ge 8 ]; then warn "enough to install, but little room to grow. Free up space soon (docker system df)."; soft=1
  else warn "not enough: at least 8 GB free is needed (15 GB recommended). Try: docker image prune -a   or enlarge the disk."; hard=1
  fi

  step "DNS"
  if [ -f "$GEMLAB_ENV_FILE" ]; then
    load_hosts
    say "    this server's addresses: $(hostname -I 2>/dev/null || echo '(unknown)')"
    local host resolved
    for host in "$WEB_HOST" "$GEMLABOS_HOST" "$API_HOST"; do
      resolved="$(getent ahostsv4 "$host" 2>/dev/null | awk '{print $1}' | sort -u | tr '\n' ' ' || true)"
      if [ -n "$resolved" ]; then say "    $host -> $resolved"; else warn "$host does not resolve yet (create its DNS A record; DEPLOY.md, step 1)"; soft=1; fi
    done
    say "    Each hostname must show this server's PUBLIC address (the one the ERP's hostname shows)."
  else
    say "    (skipped: $GEMLAB_ENV_FILE does not exist yet - DEPLOY.md, step 4)"
  fi

  say ""
  if [ "$hard" = 1 ]; then die "This server is too small for GemLab as it stands - see the warnings above. Nothing was changed."; fi
  if [ "$soft" = 1 ]; then say "Result: usable, with the warnings above. Nothing was changed."; else say "Result: ready. Nothing was changed."; fi
}

# --------------------------------------------------------------------------
write_override() {  # $1 = target file
  cat > "$1" <<EOF
$OVERRIDE_MARK - written by gemlab/scripts/shared-server.sh; remove with: shared-server.sh disconnect
# Docker Compose loads this file automatically next to docker-compose.yml.
# It only ADDS a second network to the nginx service, so nginx can reach the
# GEM LABS containers. "default" is listed so nginx also stays on the ERP's
# own network (without it, nginx could no longer reach the ERP app).
services:
  nginx:
    networks:
      default: {}
      $EDGE_NETWORK:
        # GemLab's own containers that call one of its public hostnames
        # reach this nginx directly instead of leaving the server.
        aliases:
          - $WEB_HOST
          - $GEMLABOS_HOST
          - $API_HOST

networks:
  $EDGE_NETWORK:
    external: true
EOF
}

cmd_connect_nginx() {
  require_docker
  require_erp connect-nginx
  load_hosts
  local override="$ERP_DIR/docker-compose.override.yml"

  step "Docker network '$EDGE_NETWORK'"
  if docker network inspect "$EDGE_NETWORK" >/dev/null 2>&1; then ok "already exists"
  else docker network create "$EDGE_NETWORK" >/dev/null; ok "created"; fi

  step "Compose override for the ERP's nginx ($override)"
  if grep -qs '^COMPOSE_FILE=' "$ERP_DIR/.env"; then
    die "The ERP's .env sets COMPOSE_FILE, so Compose will not load docker-compose.override.yml by itself. Add ':docker-compose.override.yml' to that COMPOSE_FILE line, then run this again. Nothing was changed."
  fi
  if git -C "$ERP_DIR" ls-files --error-unmatch docker-compose.override.yml >/dev/null 2>&1; then
    die "The ERP's repository now tracks its own docker-compose.override.yml; this script will not modify a tracked file. See DEPLOY.md > 'If the ERP already has a compose override'. Nothing was changed."
  fi
  if [ -f "$override" ] && ! grep -qF "$OVERRIDE_MARK" "$override"; then
    die "$override already exists and was not written by this script. Merge the 'nginx.networks' and 'networks' sections shown in DEPLOY.md > 'If the ERP already has a compose override' into it by hand. Nothing was changed."
  fi

  erp_nginx_running || die "The ERP's nginx is not running. Start the ERP first (cd $ERP_DIR && docker compose up -d), then run this again. Nothing was changed."
  local tmp had_override=0 container_before
  container_before="$(erp ps -q nginx | head -n 1)"
  tmp="$(mktemp "$ERP_DIR/.gemlab-override.XXXXXX")"
  write_override "$tmp"
  # Validate the merged result before it can affect anything.
  if ! ( cd "$ERP_DIR" && docker compose -f docker-compose.yml -f "$tmp" config -q ); then
    rm -f "$tmp"
    die "The override did not validate against the ERP's compose file. Nothing was changed."
  fi
  if [ -f "$override" ]; then had_override=1; fi
  if [ "$had_override" = 1 ] && cmp -s "$tmp" "$override" && erp_nginx_on_edge; then
    rm -f "$tmp"
    ok "already in place and nginx is already on '$EDGE_NETWORK' - nothing to do"
    return 0
  fi

  step "Attaching the ERP's running nginx to '$EDGE_NETWORK' (live: nginx is NOT restarted)"
  # Hostnames may have changed since an earlier run: re-attach with the current ones.
  if erp_nginx_on_edge; then docker network disconnect "$EDGE_NETWORK" "$container_before"; fi
  if ! docker network connect --alias "$WEB_HOST" --alias "$GEMLABOS_HOST" --alias "$API_HOST" "$EDGE_NETWORK" "$container_before"; then
    rm -f "$tmp"
    die "Docker could not attach nginx to '$EDGE_NETWORK' (message above). Nothing else was changed and nginx was not restarted."
  fi
  ok "attached"

  # The override makes the attachment permanent: without it, the next time
  # the ERP's nginx container is re-created it would come back without it.
  mv "$tmp" "$override"
  chmod 644 "$override"
  ok "wrote $override so the attachment survives ERP updates (the ERP's own docker-compose.yml is untouched)"

  step "Checks"
  erp_nginx_running || die "The ERP's nginx is not running! Undo with:  $0 disconnect   and look at:  (cd $ERP_DIR && docker compose logs --tail 30 nginx)"
  [ "$(erp ps -q nginx | head -n 1)" = "$container_before" ] || die "Unexpected: the nginx container changed during this step."
  ok "the ERP's nginx is running and was not restarted"
  erp_nginx_on_edge || die "nginx is running but not attached to '$EDGE_NETWORK'."
  ok "nginx is attached to '$EDGE_NETWORK'"
  # nginx -t looks up the ERP app's address: it only passes while nginx is
  # still on the ERP's own network too.
  erp exec -T nginx nginx -t >/dev/null 2>&1 || die "nginx -t reports a problem: (cd $ERP_DIR && docker compose exec nginx nginx -t). Undo with:  $0 disconnect"
  ok "nginx -t passes (nginx still reaches the ERP app on the ERP's own network)"
  local code
  code="$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' http://127.0.0.1/ 2>/dev/null || true)"
  if [ -n "$code" ] && [ "$code" != "000" ]; then ok "nginx answers on port 80 (HTTP $code)"
  else die "nginx does not answer on port 80. Undo with:  $0 disconnect"; fi
  say ""
  say "Now open the ERP in your browser and confirm it works as before."
}

# --------------------------------------------------------------------------
# Renders one of deploy/nginx/gemlab.*.conf for the hostnames in .env.
render_conf() {  # $1 = source, $2 = destination
  sed -e "s/api\.gemlab\.baza-boutique\.com/@@API@@/g" \
      -e "s/gemlabos\.baza-boutique\.com/@@OS@@/g" \
      -e "s/gemlab\.baza-boutique\.com/@@WEB@@/g" \
      -e "s#/${DEFAULT_BUCKET}/#/@@BUCKET@@/#g" \
      -e "s/@@API@@/$API_HOST/g" -e "s/@@OS@@/$GEMLABOS_HOST/g" -e "s/@@WEB@@/$WEB_HOST/g" \
      -e "s/@@BUCKET@@/$BUCKET/g" "$1" > "$2"
}

# Installs a rendered file as nginx/conf.d/gemlab.conf: test first, put the
# old state back if the test fails, reload only when the test passes.
install_conf() {  # $1 = rendered file
  local target="$ERP_DIR/nginx/conf.d/gemlab.conf" backup="$ERP_DIR/nginx/conf.d/gemlab.conf.previous" had=0

  # Start from a configuration that is known to be good.
  erp exec -T nginx nginx -t >/dev/null 2>&1 \
    || die "The ERP's nginx configuration already fails its test BEFORE any change: (cd $ERP_DIR && docker compose exec nginx nginx -t). Fix that first. Nothing was changed."

  if [ -f "$target" ]; then had=1; cp -p "$target" "$backup"; fi
  cp "$1" "$target"
  chmod 644 "$target"

  local test_output
  if ! test_output="$(erp exec -T nginx nginx -t 2>&1)"; then
    if [ "$had" = 1 ]; then cp -p "$backup" "$target"; else rm -f "$target"; fi
    say "$test_output" >&2
    die "nginx rejected the new configuration (message above). The previous configuration was put back and nginx was NOT reloaded - both the ERP and GemLab are exactly as before."
  fi
  ok "nginx -t passes with the new file"
  erp exec -T nginx nginx -s reload
  ok "nginx reloaded (no connections dropped)"
  sleep 1
}

cmd_nginx_http() {
  require_docker
  require_erp nginx-http
  load_hosts
  erp_nginx_running || die "The ERP's nginx is not running."
  local target="$ERP_DIR/nginx/conf.d/gemlab.conf"
  if [ -f "$target" ] && grep -q "listen 443" "$target"; then
    die "The https configuration is already installed; installing the http-only one would take GemLab off https. Nothing was changed. (To really go back: $0 disconnect)"
  fi

  step "Adding GemLab's three hostnames to the ERP's nginx (http only, for the certificate)"
  local rendered
  rendered="$(mktemp)"
  render_conf "$GEMLAB_DIR/deploy/nginx/gemlab.http-only.conf" "$rendered"
  install_conf "$rendered"
  rm -f "$rendered"

  step "Checks"
  local host
  for host in "$WEB_HOST" "$GEMLABOS_HOST" "$API_HOST"; do
    [ "$(local_http "$host" /gemlab-setup-check 2>/dev/null || true)" = "gemlab nginx ok" ] \
      || die "nginx did not answer for $host. Look at: (cd $ERP_DIR && docker compose logs --tail 30 nginx)"
    ok "http://$host is answered by the GemLab block"
  done
  say ""
  say "Next: issue the certificate -  $0 issue-cert you@example.com --dry-run"
}

cmd_issue_cert() {
  local email="${1:-}" dry_run=0
  [ -n "$email" ] || die "Usage: $0 issue-cert <your e-mail address> [--dry-run]"
  case "$email" in *@*.*) ;; *) die "\"$email\" does not look like an e-mail address." ;; esac
  [ "${2:-}" != "--dry-run" ] || dry_run=1
  require_docker
  require_erp issue-cert
  load_hosts
  erp config --services | grep -qx certbot || die "The ERP's compose project has no 'certbot' service."

  step "Before asking Let's Encrypt"
  local host
  for host in "$WEB_HOST" "$GEMLABOS_HOST" "$API_HOST"; do
    [ "$(local_http "$host" /gemlab-setup-check 2>/dev/null || true)" = "gemlab nginx ok" ] \
      || die "nginx is not serving http://$host yet - run:  $0 nginx-http"
  done
  ok "nginx serves all three hostnames over http"

  # Mirrors the command in the ERP's own DEPLOY.md (same webroot, same
  # --entrypoint override), with --cert-name so the ERP's existing
  # certificate is a different, untouched lineage.
  local args=(run --rm --entrypoint certbot certbot certonly --webroot -w /var/www/certbot
              --cert-name "$CERT_NAME" -d "$WEB_HOST" -d "$GEMLABOS_HOST" -d "$API_HOST"
              --email "$email" --agree-tos --no-eff-email --non-interactive)
  if [ "$dry_run" = 1 ]; then args+=(--dry-run); fi
  # CERTBOT_EXTRA_ARGS: extra certbot flags, e.g. "--staging" (testing only).
  set -f
  # shellcheck disable=SC2206
  local extra=(${CERTBOT_EXTRA_ARGS:-})
  set +f
  args+=(${extra[@]+"${extra[@]}"})

  if [ "$dry_run" = 1 ]; then step "Rehearsal with Let's Encrypt's test service (no certificate is issued)"
  else step "Requesting the certificate from Let's Encrypt"; fi
  say "    (cd $ERP_DIR && docker compose ${args[*]})"
  erp "${args[@]}" \
    || die "certbot did not succeed (its message is above). The ERP is unaffected. Most common cause: a hostname's DNS record does not point at this server yet - see DEPLOY.md > Troubleshooting > 'Challenge failed'."

  if [ "$dry_run" = 1 ]; then
    ok "the rehearsal succeeded - now run it for real:  $0 issue-cert $email"
    return 0
  fi
  erp exec -T nginx test -s "/etc/letsencrypt/live/$CERT_NAME/fullchain.pem" \
    || die "certbot reported success but /etc/letsencrypt/live/$CERT_NAME/fullchain.pem is not visible to nginx."
  ok "certificate issued: /etc/letsencrypt/live/$CERT_NAME/ (the ERP's own certificate was not touched)"
  say ""
  say "It renews automatically with the ERP's existing certbot + weekly reload job."
  say "Next:  $0 nginx-https"
}

cmd_nginx_https() {
  require_docker
  require_erp nginx-https
  load_hosts
  erp_nginx_running || die "The ERP's nginx is not running."
  erp_nginx_on_edge || die "The ERP's nginx is not attached to '$EDGE_NETWORK' yet - run:  $0 connect-nginx"

  step "Certificate"
  if ! erp exec -T nginx test -s "/etc/letsencrypt/live/$CERT_NAME/fullchain.pem" \
     || ! erp exec -T nginx test -s "/etc/letsencrypt/live/$CERT_NAME/privkey.pem"; then
    die "No certificate at /etc/letsencrypt/live/$CERT_NAME/ yet - run:  $0 issue-cert you@example.com   (nginx refuses to start with a missing certificate file, so the https configuration is NOT installed without it). Nothing was changed."
  fi
  ok "certificate files are present"

  step "Switching GemLab's three hostnames to https"
  local rendered
  rendered="$(mktemp)"
  render_conf "$GEMLAB_DIR/deploy/nginx/gemlab.ssl.conf" "$rendered"
  install_conf "$rendered"
  rm -f "$rendered"

  step "Checks"
  local code
  [ "$(local_http "$WEB_HOST" /gemlab-setup-check 2>/dev/null || true)" = "gemlab nginx ok" ] \
    || die "nginx no longer answers http://$WEB_HOST after the reload."
  ok "http still answers (used for certificate renewals and the redirect to https)"
  code="$(local_https_code "$API_HOST" /api/v1/health)"
  case "$code" in
    200) ok "https://$API_HOST/api/v1/health -> 200 (certificate valid, API reachable)" ;;
    502|504) warn "https://$API_HOST answers $code: nginx and the certificate are fine, but the GemLab API container is not reachable. Is GemLab running?  docker compose -f docker-compose.prod.yml ps" ;;
    000) die "https://$API_HOST could not be reached or its certificate was not accepted. Check: curl -v https://$API_HOST/api/v1/health" ;;
    *) warn "https://$API_HOST/api/v1/health answered HTTP $code (expected 200)." ;;
  esac
  code="$(local_https_code "$WEB_HOST" /)"
  if [ "$code" = "200" ]; then ok "https://$WEB_HOST/ -> 200"; else warn "https://$WEB_HOST/ answered HTTP $code (expected 200)."; fi
  code="$(local_https_code "$GEMLABOS_HOST" /login)"
  if [ "$code" = "200" ]; then ok "https://$GEMLABOS_HOST/login -> 200"; else warn "https://$GEMLABOS_HOST/login answered HTTP $code (expected 200)."; fi
  say ""
  say "Open https://$GEMLABOS_HOST in your browser - and the ERP once more, to confirm it is unchanged."
}

# --------------------------------------------------------------------------
cmd_status() {
  require_docker
  require_erp status
  local target="$ERP_DIR/nginx/conf.d/gemlab.conf" override="$ERP_DIR/docker-compose.override.yml"
  say "ERP folder            : $ERP_DIR"
  if docker network inspect "$EDGE_NETWORK" >/dev/null 2>&1; then say "Network $EDGE_NETWORK   : exists"; else say "Network $EDGE_NETWORK   : missing"; fi
  if [ -f "$override" ]; then say "Compose override      : present"; else say "Compose override      : not present"; fi
  if erp_nginx_running; then
    if erp_nginx_on_edge; then say "ERP nginx             : running, attached to $EDGE_NETWORK"; else say "ERP nginx             : running, NOT attached to $EDGE_NETWORK"; fi
    if erp exec -T nginx nginx -t >/dev/null 2>&1; then say "nginx -t              : passes"; else say "nginx -t              : FAILS"; fi
    if erp exec -T nginx test -s "/etc/letsencrypt/live/$CERT_NAME/fullchain.pem" 2>/dev/null; then
      say "Certificate '$CERT_NAME'  : present ($(erp exec -T nginx sh -c "openssl x509 -noout -enddate -in /etc/letsencrypt/live/$CERT_NAME/fullchain.pem 2>/dev/null || echo 'expiry unknown'"))"
    else say "Certificate '$CERT_NAME'  : not issued"; fi
  else
    say "ERP nginx             : NOT running"
  fi
  if [ ! -f "$target" ]; then say "GemLab nginx config   : not installed"
  elif grep -q "listen 443" "$target"; then say "GemLab nginx config   : https (step 2 of 2)"
  else say "GemLab nginx config   : http only (step 1 of 2)"; fi
}

cmd_disconnect() {
  require_docker
  require_erp disconnect
  local target="$ERP_DIR/nginx/conf.d/gemlab.conf" override="$ERP_DIR/docker-compose.override.yml"

  step "Removing GemLab's hostnames from the ERP's nginx"
  if [ -f "$target" ]; then
    mv "$target" "$ERP_DIR/nginx/conf.d/gemlab.conf.removed"
    if erp exec -T nginx nginx -t >/dev/null 2>&1; then
      erp exec -T nginx nginx -s reload
      ok "removed and nginx reloaded (kept as gemlab.conf.removed, which nginx ignores)"
    else
      mv "$ERP_DIR/nginx/conf.d/gemlab.conf.removed" "$target"
      die "nginx -t fails without the file too - something else is wrong; put back, nothing changed."
    fi
  else ok "no GemLab nginx config was installed"; fi

  step "Detaching the ERP's nginx from '$EDGE_NETWORK' (live: nginx is NOT restarted)"
  if erp_nginx_running && erp_nginx_on_edge; then
    docker network disconnect "$EDGE_NETWORK" "$(erp ps -q nginx | head -n 1)"
    ok "detached"
  else ok "nginx was not attached"; fi
  if [ -f "$override" ] && grep -qF "$OVERRIDE_MARK" "$override"; then
    rm -f "$override"
    ok "override removed (the next time the ERP re-creates its nginx container it is exactly the ERP's own definition again)"
  elif [ -f "$override" ]; then
    warn "$override was not written by this script - left alone. Remove the $EDGE_NETWORK lines from it by hand."
  else ok "no override was present"; fi

  erp_nginx_running || die "The ERP's nginx is not running after the change: (cd $ERP_DIR && docker compose up -d nginx)"
  ok "the ERP's nginx is running"
  say ""
  say "The certificate (if issued) and the '$EDGE_NETWORK' network were left in place; they are harmless."
}

case "${1:-}" in
  check)          cmd_check ;;
  connect-nginx)  cmd_connect_nginx ;;
  nginx-http)     cmd_nginx_http ;;
  issue-cert)     shift; cmd_issue_cert "$@" ;;
  nginx-https)    cmd_nginx_https ;;
  status)         cmd_status ;;
  disconnect)     cmd_disconnect ;;
  -h|--help|"")   sed -n '2,25p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//' ;;
  *) die "Unknown command: $1 (see --help)" ;;
esac
