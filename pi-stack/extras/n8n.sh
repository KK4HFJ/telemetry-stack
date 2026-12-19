#!/usr/bin/env bash
# Optional n8n: workflows that reach outside the house (Google Calendar, email, Telegram, web
# services) and talk to your devices over MQTT. Runs on this Pi; nothing needs a server elsewhere.
#
#   extras/n8n.sh install    download and start n8n, then print how to sign in
#   extras/n8n.sh tunnel     print the SSH command for signing in to Google from your computer
#   extras/n8n.sh remove     stop n8n (your workflows and logins are kept)
#
# Download: several hundred MB once (the n8n image; about 2 GB once unpacked). It's asked for first unless you pass --yes.
set -euo pipefail
STACK="$(cd "$(dirname "$0")/.." && pwd)"
. "$STACK/lib/stack.sh"
[ -f "$ENV_FILE" ] || die "Run ./install.sh first."
[ "${2:-}" = --yes ] && ASSUME_YES=yes

tunnel_help() {
  local port; port="$(get_env N8N_PORT)"
  cat <<EOT

  Signing in to Google (Calendar, Gmail, Sheets) from n8n:
  Google only sends you back to an https:// address or to http://localhost, and this Pi has
  neither. So open n8n through a "tunnel" that makes it appear as localhost on your computer.
  On your computer (not the Pi), run:

      ssh -L 5678:localhost:$port $USER@$(pi_ip)

  leave that window open, and browse to  http://localhost:5678  . Google's redirect then
  works, because n8n's address in the browser is http://localhost:5678.
EOT
}

case "${1:-}" in
  install)
    [ -n "$(get_env N8N_PORT)" ] || set_env N8N_PORT "${N8N_PORT:-5678}"
    [ -z "${N8N_IMAGE:-}" ] || set_env N8N_IMAGE "$N8N_IMAGE"
    port="$(get_env N8N_PORT)"
    if ss -ltnH "sport = :$port" 2>/dev/null | grep -q . && ! dc ps --services --status running 2>/dev/null | grep -qx n8n; then
      die "Port $port is in use (another n8n?). Set N8N_PORT=5679 in .env and run this again."
    fi
    if ! $DOCKER image inspect "$(get_env N8N_IMAGE || true)" >/dev/null 2>&1 && ! $DOCKER image inspect docker.n8n.io/n8nio/n8n:latest >/dev/null 2>&1; then
      [ "$(ask "n8n is a download of several hundred MB (about 2 GB on disk, once). Download it now?" y)" = y ] || die "Not installed."
    fi
    ensure_secret N8N_ENCRYPTION_KEY 32
    add_profile n8n
    say "Starting n8n (the first start takes a minute or two on a Pi)"
    dc up -d n8n
    for _ in $(seq 1 90); do curl -fsS "http://127.0.0.1:$port/healthz" >/dev/null 2>&1 && break; sleep 2; done
    curl -fsS "http://127.0.0.1:$port/healthz" >/dev/null || die "n8n didn't start: ./manage.sh logs n8n"
    cat <<EOT

  n8n is running: http://$(pi_ip):$port
  1. Open it and create your owner account (this login stays on your Pi).
  2. To talk to your devices, add a credential of type "MQTT":
       Host  mosquitto    Port  1883    User  stack    Password  the MQTT 'stack' one from ./manage.sh passwords
     (inside the stack, n8n reaches the broker by its service name, mosquitto)
EOT
    tunnel_help
    explain_section "n8n workflows ($(date '+%e %b %Y' | sed 's/^ //'))" "Added by extras/n8n.sh: a workflow tool on this Pi for jobs that reach outside the house."
    explain "Started n8n" "Docker Compose (service n8n, profile n8n)" \
      "n8n connects services with workflows you draw: a trigger (every 5 minutes, an email arrives, a webhook is called) followed by steps (read Google Calendar, check a condition, publish to MQTT). Node-RED is best for logic close to your devices; n8n is best for the outside world, because it has ready-made, signed-in connections to hundreds of services. Its logins to those services are encrypted with N8N_ENCRYPTION_KEY from .env: keep that key, or n8n can't read them after a reinstall. N8N_SECURE_COOKIE=false lets you sign in over plain http on your home network." \
      "docker compose up -d n8n" \
      "curl http://127.0.0.1:$port/healthz
./manage.sh logs n8n"
    ;;

  tunnel) tunnel_help ;;

  remove)
    dc stop n8n; dc rm -f n8n >/dev/null
    set_env COMPOSE_PROFILES "$(get_env COMPOSE_PROFILES | tr ',' '\n' | grep -vx n8n | paste -sd, -)"
    echo "n8n stopped. Workflows and logins are kept in the n8n-data volume; extras/n8n.sh install brings it back."
    ;;

  *) sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
