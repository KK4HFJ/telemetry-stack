#!/usr/bin/env bash
# Telemetry stack installer: Mosquitto (MQTT) → Node-RED → InfluxDB → Grafana,
# plus telemetry-mcp so an AI assistant can see and diagnose the whole pipeline.
#
#   ./install.sh            install, or update an existing install in this folder
#   ./install.sh --no-demo  skip the pretend sensor
#   ./install.sh --yes      don't ask questions (use defaults)
#
# Optional extras (you're asked at the end if you don't say):
#   --with-esp32            tools to flash the sample sensor firmware onto an ESP32 over USB
#   --with-esp32-compile    ...and compile it on this computer too (about 1 GB, downloaded once)
#   --with-panelworks       a live Sensors control panel (PanelWorks) you can open on a phone
#   --with-ntfy             phone notifications from this Pi (ntfy, about 40 MB download)
#   --with-n8n              n8n workflows: calendars, email, web services (several hundred MB download, about 2 GB on disk)
#   --no-extras             don't ask about the extras (then add --with-... after it for the ones you want)
#   --no-ntfy --no-n8n --no-esp32 --no-panelworks   leave out one extra without asking
# Projects use ntfy for phone alerts, so most people want it. n8n is only needed for calendars, email and web services.
#
# Settings you can override (also saved in .env for next time):
#   MQTT_PORT=1883 NODERED_PORT=1880 INFLUX_PORT=8086 GRAFANA_PORT=3000 MCP_PORT=3100
#   INFLUX_ORG=home INFLUX_BUCKET=sensors TOPIC_PREFIX=sensors TZ=<this Pi's own time zone>
#   NTFY_PORT=2586 N8N_PORT=5678
#   COMPOSE_PROJECT_NAME=telemetry   change it to run a second, separate copy on the same computer
set -euo pipefail

cd "$(dirname "$0")"
HERE="$(pwd)"
ENV_FILE="$HERE/.env"
. "$HERE/lib/explain.sh"
ASSUME_YES=no
DEMO=yes
ESP32=ask
PANEL=ask
NTFY=ask
N8N=ask
for arg in "$@"; do
  case "$arg" in
    --yes|-y) ASSUME_YES=yes ;;
    --no-demo) DEMO=no ;;
    --with-esp32) ESP32=yes ;;
    --with-esp32-compile) ESP32=compile ;;
    --with-panelworks) PANEL=yes ;;
    --with-ntfy) NTFY=yes ;;
    --with-n8n) N8N=yes ;;
    --no-extras) ESP32=no; PANEL=no; NTFY=no; N8N=no ;;
    --no-ntfy) NTFY=no ;;
    --no-n8n) N8N=no ;;
    --no-esp32) ESP32=no ;;
    --no-panelworks) PANEL=no ;;
    -h|--help) awk 'NR>1 && !/^#/ {exit} NR>1' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $arg (try --help)"; exit 1 ;;
  esac
done

# ---------- helpers ----------
bold() { printf '\033[1m%s\033[0m\n' "$*"; }
step() { printf '\n\033[1;34m==>\033[0m \033[1m%s\033[0m\n' "$*"; }
warn() { printf '\033[33m!! %s\033[0m\n' "$*"; }
die()  { printf '\033[31mxx %s\033[0m\n' "$*" >&2; exit 1; }
ask()  { # ask "question" default → echoes answer
  local q="$1" def="${2:-}" a
  if [ "$ASSUME_YES" = yes ] || [ ! -t 0 ]; then echo "$def"; return; fi
  read -r -p "$q [$def] " a </dev/tty || true
  echo "${a:-$def}"
}
secret() { # random letters and digits
  local s
  s="$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom 2>/dev/null | head -c "${1:-24}" || true)"
  [ ${#s} -ge "${1:-24}" ] || die "Could not generate a random secret"
  echo "$s"
}
get_env() { [ -f "$ENV_FILE" ] && grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- || true; }
set_env() { # set_env KEY VALUE
  touch "$ENV_FILE"; chmod 600 "$ENV_FILE"
  if grep -qE "^$1=" "$ENV_FILE"; then
    local tmp; tmp="$(mktemp)"
    awk -v k="$1" -v v="$2" 'BEGIN{FS=OFS="="} $1==k{print k"="v; next} {print}' "$ENV_FILE" >"$tmp"
    cat "$tmp" >"$ENV_FILE"; rm -f "$tmp"
  else
    printf '%s=%s\n' "$1" "$2" >>"$ENV_FILE"
  fi
}
setting() { # setting KEY default: shell value wins, then .env, then default
  local v="${!1:-}"; [ -n "$v" ] || v="$(get_env "$1")"; [ -n "$v" ] || v="$2"
  set_env "$1" "$v"; printf -v "$1" '%s' "$v"; export "${1?}"
}
secret_setting() { local v; v="$(get_env "$1")"; [ -n "$v" ] || v="$(secret "${2:-24}")"; set_env "$1" "$v"; printf -v "$1" '%s' "$v"; export "${1?}"; }
dc() { COMPOSE_PROFILES="$(get_env COMPOSE_PROFILES)" $COMPOSE --env-file "$ENV_FILE" -f "$HERE/compose.yaml" "$@"; }
port_busy() { # is something other than this stack listening on the port?
  local p="$1"
  if command -v ss >/dev/null; then ss -ltnH "sport = :$p" 2>/dev/null | grep -q . ; else return 1; fi
}
wait_for() { # wait_for "what" command...
  local what="$1"; shift
  for _ in $(seq 1 90); do "$@" >/dev/null 2>&1 && return 0; sleep 2; done
  die "$what did not come up within 3 minutes. Check: ./manage.sh logs"
}

# ---------- 1. checks ----------
step "Checking this computer"
[ "$(uname -s)" = Linux ] || die "This installer is for Linux (Raspberry Pi OS, Debian, Ubuntu)."
case "$(uname -m)" in aarch64|arm64|x86_64|amd64) ;; armv7l|armv6l)
  die "This is a 32-bit system. InfluxDB 2 needs 64-bit: install Raspberry Pi OS (64-bit) and try again." ;;
  *) warn "Untested CPU type $(uname -m); continuing." ;; esac
[ -f "$HERE/telemetry-mcp/telemetry-mcp.mjs" ] || die "telemetry-mcp/telemetry-mcp.mjs is missing. Download the full package, not just this script."

mem_mb=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
[ "$mem_mb" -ge 1800 ] || warn "Only ${mem_mb} MB of memory. 2 GB or more is recommended; it may be slow."
free_gb=$(df -Pk "$HERE" | awk 'NR==2 {print int($4/1048576)}')
[ "$free_gb" -ge 4 ] || die "Only ${free_gb} GB free disk space here; at least 4 GB is needed."

if ! command -v docker >/dev/null; then
  warn "Docker isn't installed. It runs every part of this stack."
  [ -t 0 ] || die "Docker needs installing with sudo. Run ./install.sh yourself in a terminal on the Pi (an AI assistant without a terminal cannot answer the questions)."
  [ "$(ask "Install Docker now with Docker's official script (about 300 MB)?" y)" = y ] || die "Docker is required."
  curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
  sudo sh /tmp/get-docker.sh
  sudo usermod -aG docker "$USER" || true
fi
if docker info >/dev/null 2>&1; then DOCKER=docker
elif sudo -n docker info >/dev/null 2>&1 || sudo docker info >/dev/null 2>&1; then DOCKER="sudo docker"
  warn "Using sudo for Docker. Log out and back in once to use it without sudo."
else die "Docker is installed but not running. Try: sudo systemctl start docker"; fi
if $DOCKER compose version >/dev/null 2>&1; then COMPOSE="$DOCKER compose"
else die "Docker Compose v2 is missing. Install the docker-compose-plugin package."; fi
echo "Docker: $($DOCKER --version | cut -d, -f1), memory ${mem_mb} MB, ${free_gb} GB free"

# ---------- 2. settings ----------
step "Settings"
setting COMPOSE_PROJECT_NAME telemetry
setting MQTT_PORT 1883
setting NODERED_PORT 1880
setting INFLUX_PORT 8086
setting GRAFANA_PORT 3000
setting MCP_PORT 3100
setting INFLUX_ORG home
setting INFLUX_BUCKET sensors
setting INFLUX_RETENTION 365d
setting TOPIC_PREFIX sensors
setting TELEMETRY_STALE_AFTER 1h
setting TZ "$(cat /etc/timezone 2>/dev/null || timedatectl show -p Timezone --value 2>/dev/null || echo Etc/UTC)"
[ -n "$(get_env DEMO_SENSOR)" ] || set_env DEMO_SENSOR "$DEMO"
DEMO_SENSOR="$(get_env DEMO_SENSOR)"; [ "$DEMO" = no ] && { set_env DEMO_SENSOR no; DEMO_SENSOR=no; }
for k in INFLUX_ADMIN_PASSWORD GRAFANA_ADMIN_PASSWORD NODERED_ADMIN_PASSWORD NODERED_READER_PASSWORD \
         NODERED_CREDENTIAL_SECRET MQTT_STACK_PASSWORD MQTT_DEVICE_PASSWORD; do secret_setting "$k"; done
secret_setting INFLUX_ADMIN_TOKEN 48
secret_setting MCP_TOKEN 40
for k in INFLUX_READ_TOKEN INFLUX_WRITE_TOKEN GRAFANA_MCP_TOKEN; do grep -qE "^$k=" "$ENV_FILE" || set_env "$k" ""; done

running="$(dc ps --services --status running 2>/dev/null || true)"
for pair in "MQTT_PORT:mosquitto" "NODERED_PORT:nodered" "INFLUX_PORT:influxdb" "GRAFANA_PORT:grafana" "MCP_PORT:telemetry-mcp"; do
  k="${pair%%:*}"; svc="${pair##*:}"; p="${!k}"
  if port_busy "$p" && ! grep -qx "$svc" <<<"$running"; then
    die "Port $p (for $svc) is already used by something else on this computer.
   Pick another, e.g.:  $k=$((p + 10000)) ./install.sh"
  fi
done
echo "Ports: MQTT $MQTT_PORT, Node-RED $NODERED_PORT, InfluxDB $INFLUX_PORT, Grafana $GRAFANA_PORT, telemetry-mcp $MCP_PORT"

explain_begin
explain_section "Where things live" "| What | Where |
|---|---|
| Your settings and passwords | \`.env\` (only you can read it) |
| Which containers run, and how | \`compose.yaml\` |
| Readings, dashboards, flows | Docker volumes: \`docker volume ls \| grep $COMPOSE_PROJECT_NAME\` |
| MQTT settings and logins | \`mosquitto/config/\` |
| Node-RED settings, starter flows | \`nodered/settings.js\`, \`nodered/seed.mjs\` |
| Grafana data source and dashboard | \`grafana/provisioning/\`, \`grafana/dashboards/\` |
| Logs | \`./manage.sh logs <part>\` |

Want to learn how to ask an AI assistant to build projects like this? See \`docs/asking-for-a-project.md\`."
explain_section "The steps" "In the order the installer ran them."
explain "Checked this computer and chose settings" "the installer itself (bash)" \
  "Before installing anything it checked for 64-bit Linux, enough memory and disk, and Docker ($($DOCKER --version | cut -d, -f1)). Then it wrote your settings to .env: the ports, the database names, and a random password for every part. .env is readable only by you (chmod 600) and is kept when you re-run the installer, so your passwords never change by surprise. It also checked that each port was free, so nothing clashes with programs already on this Pi." \
  "cat .env            # your settings (passwords too: don't share it)
ls -l .env          # -rw------- means only you can read it" \
  "./manage.sh passwords"

# ---------- 3. MQTT logins ----------
step "Creating MQTT logins"
mkdir -p mosquitto/config
pwfile="mosquitto/config/passwd"
$DOCKER run --rm -v "$HERE/mosquitto/config:/c" -e U1="$MQTT_STACK_PASSWORD" -e U2="$MQTT_DEVICE_PASSWORD" \
  "${MOSQUITTO_IMAGE:-eclipse-mosquitto:2}" sh -c '
    rm -f /c/passwd && touch /c/passwd && chmod 0700 /c/passwd &&
    mosquitto_passwd -b /c/passwd stack "$U1" &&
    mosquitto_passwd -b /c/passwd device "$U2" &&
    chown 1883:1883 /c/passwd && chmod 0700 /c/passwd' >/dev/null
echo "Logins: 'stack' (Node-RED and telemetry-mcp), 'device' (your sensors)"
explain "Created the MQTT logins" "mosquitto_passwd, run once in a throwaway Docker container" \
  "The MQTT broker refuses anyone without a login (allow_anonymous false in mosquitto/config/mosquitto.conf), so a stranger on your Wi-Fi can't read or fake your readings. Two logins: 'stack' for the stack's own parts, 'device' for your sensors. mosquitto_passwd stores only a hash of each password in mosquitto/config/passwd. The container is thrown away afterwards (--rm): Docker is used here as a tool you don't have to install." \
  "docker run --rm -v \$PWD/mosquitto/config:/c eclipse-mosquitto:2 \\
  mosquitto_passwd -b /c/passwd device <MQTT_DEVICE_PASSWORD>" \
  "# watch every message on the broker (Ctrl+C to stop):
docker compose exec mosquitto mosquitto_sub -u device -P <MQTT_DEVICE_PASSWORD> -t '#' -v"

# ---------- 4. MQTT and InfluxDB ----------
step "Starting MQTT and InfluxDB (first run downloads images; this can take a while)"
dc up -d mosquitto influxdb
wait_for "InfluxDB" dc exec -T influxdb influx ping

influx() { dc exec -T influxdb influx "$@"; }
if [ -z "$(get_env INFLUX_READ_TOKEN)" ] || [ -z "$(get_env INFLUX_WRITE_TOKEN)" ]; then
  bucket_id="$(influx bucket list --org "$INFLUX_ORG" --name "$INFLUX_BUCKET" --hide-headers | awk '{print $1}')"
  [ -n "$bucket_id" ] || die "InfluxDB bucket $INFLUX_BUCKET wasn't created."
  tok() { influx auth create --org "$INFLUX_ORG" "$@" --json | grep -o '"token": *"[^"]*"' | cut -d'"' -f4; }
  set_env INFLUX_READ_TOKEN  "$(tok --read-bucket "$bucket_id" --description "Grafana and telemetry-mcp (read only)")"
  set_env INFLUX_WRITE_TOKEN "$(tok --write-bucket "$bucket_id" --description "Node-RED (write $INFLUX_BUCKET)")"
fi
INFLUX_READ_TOKEN="$(get_env INFLUX_READ_TOKEN)"; INFLUX_WRITE_TOKEN="$(get_env INFLUX_WRITE_TOKEN)"
export INFLUX_READ_TOKEN INFLUX_WRITE_TOKEN
[ -n "$INFLUX_READ_TOKEN" ] && [ -n "$INFLUX_WRITE_TOKEN" ] || die "Couldn't create InfluxDB tokens."
echo "InfluxDB: org $INFLUX_ORG, bucket $INFLUX_BUCKET, read and write tokens ready"
explain "Started Mosquitto and InfluxDB" "Docker Compose (compose.yaml)" \
  "compose.yaml describes every container: which image, which ports, which settings. 'docker compose up -d' starts the named ones in the background and restarts them after a reboot (restart: unless-stopped). Your data lives in Docker volumes (${COMPOSE_PROJECT_NAME}_influxdb-data and friends), so it survives restarts and updates. On its first start InfluxDB set itself up from the DOCKER_INFLUXDB_INIT_* settings: an admin login, the organisation '$INFLUX_ORG' and the bucket '$INFLUX_BUCKET' (a bucket is a database), keeping data for $INFLUX_RETENTION." \
  "docker compose up -d mosquitto influxdb" \
  "docker compose ps                 # what's running
docker volume ls | grep $COMPOSE_PROJECT_NAME   # where your data lives"
explain "Made two InfluxDB tokens: one to write, one to read" "the influx command-line tool, inside the InfluxDB container" \
  "A token is a password for a program. Node-RED gets one that can only write to '$INFLUX_BUCKET'; Grafana and telemetry-mcp share one that can only read it. If one of them leaked, it couldn't delete your data or see anything else. This is the 'least privilege' rule, and it's used for every part of this stack." \
  "docker compose exec influxdb influx auth create --org $INFLUX_ORG --write-bucket <bucket-id> --description 'Node-RED'
docker compose exec influxdb influx auth create --org $INFLUX_ORG --read-bucket <bucket-id> --description 'Grafana and telemetry-mcp'" \
  "docker compose exec influxdb influx auth list     # every token and what it may do
# the newest readings, in InfluxDB's query language (Flux):
docker compose exec influxdb influx query 'from(bucket:\"$INFLUX_BUCKET\") |> range(start: -5m) |> last()'"

# ---------- 5. Grafana and Node-RED ----------
step "Starting Grafana and Node-RED"
mkdir -p grafana/dashboards
for f in grafana/dashboard-templates/*.json; do
  sed "s/__BUCKET__/$INFLUX_BUCKET/g" "$f" >"grafana/dashboards/$(basename "$f")"
done
dc up -d grafana nodered
wait_for "Grafana" curl -fsS "http://127.0.0.1:$GRAFANA_PORT/api/health"
echo "Setting up the starter flows (installs the InfluxDB nodes from npm)..."
dc exec -T nodered node /seed/seed.mjs
explain "Started Grafana with its data source and dashboard ready" "Grafana provisioning files" \
  "Instead of clicking through Grafana's settings, the installer gave it files it reads at start-up: grafana/provisioning/datasources/influxdb.yaml (how to reach InfluxDB, with the read-only token) and grafana/dashboards/sensors.json (the 'Sensors' dashboard: temperature, humidity, and the latest reading from every device). The dashboard's queries are in Flux; open a panel and choose Edit to see one." \
  "docker compose up -d grafana" \
  "# open http://<this-pi>:$GRAFANA_PORT, log in as admin, then Dashboards → Telemetry → Sensors"
explain "Created the Node-RED flows" "Node-RED's Admin API, called by nodered/seed.mjs inside the Node-RED container" \
  "Node-RED moves data between the parts. nodered/seed.mjs logged in as admin, installed the InfluxDB nodes (node-red-contrib-influxdb, from npm), then deployed the 'Sensors' flow: listen to MQTT '$TOPIC_PREFIX/+/env' (+ matches any device name) → turn the text into JSON → add a 'device' tag taken from the topic → write to InfluxDB measurement 'env'.$( [ "$DEMO_SENSOR" = no ] || echo " It also added the 'Demo sensor' flow, which publishes a made-up reading every 15 seconds so you see data straight away.") Node-RED itself needs a login (nodered/settings.js); telemetry-mcp has its own login that can look but not change anything." \
  "docker compose exec nodered node /seed/seed.mjs    # safe to run again: it skips flows that exist" \
  "# open http://<this-pi>:$NODERED_PORT, log in as admin, and double-click a box to see its settings"

if [ -z "$(get_env GRAFANA_MCP_TOKEN)" ]; then
  g() { curl -fsS -u "admin:$GRAFANA_ADMIN_PASSWORD" -H 'Content-Type: application/json' "http://127.0.0.1:$GRAFANA_PORT$1" "${@:2}"; }
  sa_id="$(g /api/serviceaccounts/search?query=telemetry-mcp | grep -o '"id":[0-9]*' | head -1 | cut -d: -f2 || true)"
  [ -n "$sa_id" ] || sa_id="$(g /api/serviceaccounts -X POST -d '{"name":"telemetry-mcp","role":"Viewer"}' | grep -o '"id":[0-9]*' | head -1 | cut -d: -f2)"
  key="$(g "/api/serviceaccounts/$sa_id/tokens" -X POST -d "{\"name\":\"telemetry-mcp-$(date +%s)\"}" | grep -o '"key":"[^"]*"' | cut -d'"' -f4)"
  [ -n "$key" ] || die "Couldn't create the Grafana token for telemetry-mcp."
  set_env GRAFANA_MCP_TOKEN "$key"
fi
echo "Grafana: dashboard 'Sensors', read-only login for telemetry-mcp ready"
explain "Gave telemetry-mcp a read-only Grafana login" "Grafana's HTTP API, called with curl" \
  "telemetry-mcp checks that dashboards actually show data, so it needs to read Grafana. The installer created a 'service account' (a login for a program) with the Viewer role, and a token for it." \
  "curl -u admin:<GRAFANA_ADMIN_PASSWORD> -X POST http://127.0.0.1:$GRAFANA_PORT/api/serviceaccounts \\
  -H 'Content-Type: application/json' -d '{\"name\":\"telemetry-mcp\",\"role\":\"Viewer\"}'" ""

# ---------- 6. telemetry-mcp ----------
step "Starting telemetry-mcp"
dc up -d telemetry-mcp
wait_for "telemetry-mcp" curl -fsS "http://127.0.0.1:$MCP_PORT/healthz"
explain "Started telemetry-mcp" "Docker Compose, reusing the Node-RED image (it already contains Node.js)" \
  "telemetry-mcp is an MCP server: a standard way for an AI assistant such as Claude to use tools. It follows each sensor's data through every part (MQTT → Node-RED → InfluxDB → Grafana) and says where it stops. It only reads. It listens on port $MCP_PORT at /mcp and needs the MCP_TOKEN, so nothing else on your network can use it. Reusing the Node-RED image means nothing extra to download." \
  "docker compose up -d telemetry-mcp" \
  "curl http://127.0.0.1:$MCP_PORT/healthz        # {\"ok\":true,...} when it's up
./manage.sh status                            # asks telemetry-mcp about every pipeline"

# ---------- optional extras ----------
if [ "$ESP32" = ask ]; then
  [ "$(ask "Also install the ESP32 flashing tools (a few MB)?" n)" = y ] && ESP32=yes || ESP32=no
  if [ "$ESP32" = yes ] && [ "$(ask "Compile ESP32 firmware on this computer too? Downloads about 1 GB once (n = compile on your PC instead)" n)" = y ]; then ESP32=compile; fi
fi
if [ "$NTFY" = ask ]; then
  [ "$(ask "Also install ntfy, for phone notifications from your projects (about 40 MB)?" y)" = y ] && NTFY=yes || NTFY=no
fi
if [ "$N8N" = ask ]; then
  [ "$(ask "Also install n8n, for workflows with calendars, email and web services (several hundred MB, about 2 GB on disk)?" n)" = y ] && N8N=yes || N8N=no
fi
if [ "$PANEL" = ask ]; then
  [ "$(ask "Also install the PanelWorks Sensors panel (about 30 MB, viewable on a phone)?" n)" = y ] && PANEL=yes || PANEL=no
fi
case "$ESP32" in
  yes) step "ESP32 tools"; extras/esp32.sh install ;;
  compile) step "ESP32 tools and compiler"; extras/esp32.sh install --compile ;;
esac
if [ "$NTFY" = yes ]; then step "ntfy phone notifications"; extras/ntfy.sh install; fi
if [ "$N8N" = yes ]; then step "n8n workflows"; extras/n8n.sh install --yes; fi
if [ "$PANEL" = yes ]; then step "PanelWorks Sensors panel"; extras/panelworks.sh install; fi


# ---------- done ----------
ip="$(hostname -I 2>/dev/null | awk '{print $1}')"; ip="${ip:-$(hostname).local}"
step "Done"
cat <<EOF

  Grafana (dashboards)   http://$ip:$GRAFANA_PORT      login: admin
  Node-RED (flows)       http://$ip:$NODERED_PORT      login: admin
  InfluxDB (database)    http://$ip:$INFLUX_PORT      login: admin
  MQTT broker            $ip port $MQTT_PORT        login for devices: device
  telemetry-mcp (AI)     http://$ip:$MCP_PORT/mcp

  Passwords:  ./manage.sh passwords      (they're stored in .env, readable only by you)
  Status:     ./manage.sh status
  How it was built, step by step:  docs/how-this-was-built.md

  Sensors publish JSON to  $TOPIC_PREFIX/<device-name>/env  e.g. {"temp_c": 21.5, "humidity": 48}
EOF
[ "$DEMO_SENSOR" = no ] || echo "  A demo sensor is already sending readings, so the Grafana 'Sensors' dashboard has data within a minute."
cat <<EOF

  Connect Claude Code to telemetry-mcp (run this on your computer, not the Pi):
    claude mcp add --transport http telemetry http://$ip:$MCP_PORT/mcp --header "Authorization: Bearer YOUR-MCP-TOKEN"
  replacing YOUR-MCP-TOKEN with the MCP_TOKEN shown by ./manage.sh passwords (keep the quotes)
EOF
if [ -x tools/esp32-venv/bin/esptool ]; then echo "
  ESP32: plug one in, then  ./manage.sh esp32 secrets, build (or compile on your PC), flash"; fi
if [ -n "$(get_env NTFY_PORT)" ]; then echo "  ntfy (phone alerts): http://$ip:$(get_env NTFY_PORT)   phone login: phone (see ./manage.sh passwords)"; fi
if [ -n "$(get_env N8N_PORT)" ]; then echo "  n8n (workflows):     http://$ip:$(get_env N8N_PORT)   Google sign-in: extras/n8n.sh tunnel"; fi
echo "
  Next: point your AI assistant at AGENTS.md in this folder and ask it to help you build a project."
if [ -f panelworks/panel.env ]; then echo "  Sensors panel on a phone: http://$ip:$(get_env PANEL_PORT)  PIN: ./manage.sh passwords"; fi
