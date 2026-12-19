# shellcheck shell=bash
# Shared helpers for the scripts in extras/ and projects/: settings in .env, Docker Compose, messages.
# Source it after setting STACK to the stack folder.
ENV_FILE="$STACK/.env"
die()  { printf '\033[31mxx %s\033[0m\n' "$*" >&2; exit 1; }
say()  { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[33m!! %s\033[0m\n' "$*"; }
get_env() { [ -f "$ENV_FILE" ] && grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- || true; }
set_env() { # set_env KEY VALUE
  touch "$ENV_FILE"; chmod 600 "$ENV_FILE"
  if grep -qE "^$1=" "$ENV_FILE"; then
    local tmp; tmp="$(mktemp)"
    awk -v k="$1" -v v="$2" 'BEGIN{FS=OFS="="} $1==k{print k"="v; next} {print}' "$ENV_FILE" >"$tmp"
    cat "$tmp" >"$ENV_FILE"; rm -f "$tmp"
  else printf '%s=%s\n' "$1" "$2" >>"$ENV_FILE"; fi
}
secret() { LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c "${1:-24}" || true; }
ensure_secret() { [ -n "$(get_env "$1")" ] || set_env "$1" "$(secret "${2:-24}")"; }
ask() { # ask "question" default(y|n) → y or n; --yes or no terminal → the default
  local a; if [ "${ASSUME_YES:-no}" = yes ] || [ ! -t 0 ]; then echo "$2"; return; fi
  read -r -p "$1 [$2] " a </dev/tty || a=""; a="${a:-$2}"; case "$a" in [Yy]*) echo y ;; *) echo n ;; esac
}
pi_ip() { hostname -I 2>/dev/null | awk '{print $1}'; }
add_profile() { # add_profile ntfy: the optional service starts with the rest of the stack from now on
  local p; p="$(get_env COMPOSE_PROFILES)"
  case ",$p," in *",$1,"*) ;; *) set_env COMPOSE_PROFILES "${p:+$p,}$1" ;; esac
}
if docker info >/dev/null 2>&1; then DOCKER=docker; else DOCKER="sudo docker"; fi
dc() { COMPOSE_PROFILES="$(get_env COMPOSE_PROFILES)" $DOCKER compose --env-file "$ENV_FILE" -f "$STACK/compose.yaml" "$@"; }
. "$STACK/lib/explain.sh"
