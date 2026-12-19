#!/usr/bin/env bash
# Optional ntfy: push notifications to your phone, sent from your own Pi (no cloud account).
# Your projects send an alert with one web request; the free ntfy app shows it on your phone,
# and alerts can carry buttons (Disarm, Silence...) that send a command back.
#
#   extras/ntfy.sh install     start ntfy, make its logins, print what to type in the phone app
#   extras/ntfy.sh test        send a test notification to the topic "test"
#   extras/ntfy.sh remove      stop ntfy (its logins and stored messages are kept)
#
# Logins (passwords in .env, shown by ./manage.sh passwords):
#   phone   the ntfy app on your phone: can read every topic
#   stack   Node-RED and your projects: can send to and read every topic
#   button  a token inside alert buttons: can only send to topics ending in -cmd
set -euo pipefail
STACK="$(cd "$(dirname "$0")/.." && pwd)"
. "$STACK/lib/stack.sh"
[ -f "$ENV_FILE" ] || die "Run ./install.sh first."

nt() { dc exec -T ntfy ntfy "$@"; }
user() { # user NAME PASSWORD ROLE: create, or reset the password if it exists
  if nt user list 2>&1 | grep -q "^user $1 "; then dc exec -T -e NTFY_PASSWORD="$2" ntfy ntfy user change-pass "$1" >/dev/null
  else dc exec -T -e NTFY_PASSWORD="$2" ntfy ntfy user add --role="$3" "$1" >/dev/null; fi
}

case "${1:-}" in
  install)
    [ -n "$(get_env NTFY_PORT)" ] || set_env NTFY_PORT "${NTFY_PORT:-2586}"
    [ -z "${NTFY_IMAGE:-}" ] || set_env NTFY_IMAGE "$NTFY_IMAGE"
    port="$(get_env NTFY_PORT)"; ip="$(pi_ip)"
    ensure_secret NTFY_PHONE_PASSWORD 16; ensure_secret NTFY_STACK_PASSWORD
    say "Writing ntfy/server.yml"
    mkdir -p "$STACK/ntfy"
    cat >"$STACK/ntfy/server.yml" <<EOT
# ntfy settings (written by extras/ntfy.sh; run it again after changing the Pi's address).
base-url: "http://$ip:$port"
listen-http: ":80"
cache-file: "/var/lib/ntfy/cache.db"
cache-duration: "72h"
auth-file: "/var/lib/ntfy/user.db"
# Nobody gets in without a login.
auth-default-access: "deny-all"
behind-proxy: false
# ntfy limits how often one address may send. The Pi itself (and its Docker containers) is
# exempt, or a project that checks for button presses every few seconds uses the limit up
# and its alerts get refused.
visitor-request-limit-exempt-hosts: "127.0.0.1,$ip,172.16.0.0/12"
EOT
    add_profile ntfy
    if ! $DOCKER image inspect "$(get_env NTFY_IMAGE || true)" >/dev/null 2>&1 && ! $DOCKER image inspect binwiederhier/ntfy:latest >/dev/null 2>&1; then
      say "Downloading ntfy (about 40 MB; 120 MB once unpacked)"
    fi
    dc up -d ntfy
    for _ in $(seq 1 30); do curl -fsS "http://127.0.0.1:$port/v1/health" 2>/dev/null | grep -q healthy && break; sleep 2; done
    curl -fsS "http://127.0.0.1:$port/v1/health" | grep -q healthy || die "ntfy didn't start: ./manage.sh logs ntfy"
    say "Making the logins: phone, stack, button"
    user phone "$(get_env NTFY_PHONE_PASSWORD)" user
    user stack "$(get_env NTFY_STACK_PASSWORD)" user
    nt user list 2>&1 | grep -q "^user button " || dc exec -T -e NTFY_PASSWORD="$(secret 24)" ntfy ntfy user add --role=user button >/dev/null
    nt access phone '*' read-only >/dev/null
    nt access stack '*' read-write >/dev/null
    nt access button '*-cmd' write-only >/dev/null
    if [ -z "$(get_env NTFY_BUTTON_TOKEN)" ]; then
      tok="$(nt token add button 2>&1 | grep -o 'tk_[A-Za-z0-9]*' | head -1)"
      [ -n "$tok" ] || die "Couldn't make the button token"
      set_env NTFY_BUTTON_TOKEN "$tok"
    fi
    cat <<EOT

  ntfy is running: http://$ip:$port

  On your phone: install the "ntfy" app (Android or iPhone), then
    1. Settings → Manage users → Add user: server http://$ip:$port, user  phone,
       password from ./manage.sh passwords
    2. Settings → Default server: http://$ip:$port
    3. + → Subscribe to topic:  test
  Then run  extras/ntfy.sh test  and a notification should pop up.
  (The phone only gets alerts while it's on your home Wi-Fi, unless you make ntfy reachable from outside.)
EOT
    explain_section "ntfy phone notifications ($(date '+%e %b %Y' | sed 's/^ //'))" "Added by extras/ntfy.sh: a push-notification server on this Pi, so projects can alert your phone."
    explain "Started ntfy" "Docker Compose (service ntfy, profile ntfy) with ntfy/server.yml" \
      "ntfy is a small notification server. Anything that can make a web request can send an alert: curl -d 'hello' http://$ip:$port/<topic>. The ntfy phone app listens to topics and pops each message up. It runs here, not in someone's cloud, so nothing leaves your network. auth-default-access deny-all means only the logins below can send or read. The 'ntfy' profile in COMPOSE_PROFILES (.env) makes it start with the rest of the stack." \
      "docker compose up -d ntfy" \
      "curl http://127.0.0.1:$port/v1/health"
    explain "Made three ntfy logins" "the ntfy command inside its container (ntfy user add, ntfy access, ntfy token add)" \
      "Each login can do only what it needs. phone can read every topic (your app). stack can send and read every topic (Node-RED and your projects). button can only send to topics ending in -cmd: its token goes inside alert buttons, so pressing Disarm on the phone sends a command back, and even if someone copied the token it couldn't read your alerts or send fake ones." \
      "docker compose exec ntfy ntfy user list
docker compose exec ntfy ntfy access" \
      "curl -u stack:<NTFY_STACK_PASSWORD> -d 'Hello from the Pi' http://127.0.0.1:$port/test"
    ;;

  test)
    port="$(get_env NTFY_PORT)"
    curl -fsS -u "stack:$(get_env NTFY_STACK_PASSWORD)" -H "Title: Test from your Pi" -H "Tags: wave" \
      -d "If you can read this on your phone, notifications work." "http://127.0.0.1:$port/test" >/dev/null && echo "Sent to topic 'test'."
    ;;

  remove)
    dc stop ntfy; dc rm -f ntfy >/dev/null
    set_env COMPOSE_PROFILES "$(get_env COMPOSE_PROFILES | tr ',' '\n' | grep -vx ntfy | paste -sd, -)"
    echo "ntfy stopped. Its logins and messages are kept in the ntfy-data volume; extras/ntfy.sh install brings it back."
    ;;

  *) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
