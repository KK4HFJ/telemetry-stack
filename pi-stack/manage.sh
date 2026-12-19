#!/usr/bin/env bash
# Day-to-day commands for the telemetry stack.
#   ./manage.sh status       what's running, and is data flowing?
#   ./manage.sh passwords    show logins and tokens
#   ./manage.sh logs [part]  recent logs (parts: mosquitto nodered influxdb grafana telemetry-mcp ntfy n8n)
#   ./manage.sh stop | start | restart
#   ./manage.sh update       download newer images and restart
#   ./manage.sh uninstall    remove the containers; asks before deleting your data
#   ./manage.sh esp32 ...    ESP32 tools: ports, secrets, build, flash, monitor (see extras/esp32.sh)
#   ./manage.sh panel ...    PanelWorks panels: install, add, open, designer, remove (see extras/panelworks.sh)
#   ./manage.sh ntfy ...     phone notifications: install, test, remove (see extras/ntfy.sh)
#   ./manage.sh n8n ...      n8n workflows: install, tunnel, remove (see extras/n8n.sh)
set -euo pipefail
cd "$(dirname "$0")"
ENV_FILE="$PWD/.env"
[ -f "$ENV_FILE" ] || { echo "Not installed yet: run ./install.sh first."; exit 1; }
get_env() { grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2-; }
if docker info >/dev/null 2>&1; then D=docker; else D="sudo docker"; fi
dc() { COMPOSE_PROFILES="$(get_env COMPOSE_PROFILES)" $D compose --env-file "$ENV_FILE" -f compose.yaml "$@"; }

case "${1:-status}" in
  status)
    for p in $(pgrep -af "bin/panelworks .*--web" 2>/dev/null | grep -F "$PWD/" | sed -n "s/.*panelworks \([^ ]*\) .*--web \([0-9]*\).*/\1:\2/p" | sort -u); do echo "PanelWorks panel $(basename "${p%%:*}" .json): port ${p##*:}"; done
    dc ps --format 'table {{.Service}}\t{{.Status}}\t{{.Ports}}'
    echo
    port="$(get_env MCP_PORT)"; tok="$(get_env MCP_TOKEN)"
    body='{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"pipeline_inventory","arguments":{}}}'
    out="$(curl -fsS -X POST "http://127.0.0.1:$port/mcp" -H "Authorization: Bearer $tok" \
      -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d "$body" 2>/dev/null || true)"
    if [ -z "$out" ]; then echo "telemetry-mcp isn't answering; try ./manage.sh logs telemetry-mcp"; exit 1; fi
    # The answer is JSON inside an SSE "data:" line; show each pipeline's id and status.
    printf '%s' "$out" | sed -n 's/^data: //p' | grep -o '\\"id\\": \\"[^\\]*\\"\|\\"status\\": \\"[^\\]*\\"' \
      | sed 's/\\"//g' | paste - - | awk -F'\t' '{sub("id: ","",$1); sub("status: ","",$2); if (!seen[$1]++) printf "  pipeline %-28s %s\n", $1, $2}'
    ;;
  passwords)
    cat <<EOT
Grafana     admin / $(get_env GRAFANA_ADMIN_PASSWORD)
Node-RED    admin / $(get_env NODERED_ADMIN_PASSWORD)
InfluxDB    admin / $(get_env INFLUX_ADMIN_PASSWORD)
MQTT        device / $(get_env MQTT_DEVICE_PASSWORD)     (for your sensors)
MQTT        stack / $(get_env MQTT_STACK_PASSWORD)      (used by Node-RED and telemetry-mcp)
MCP_TOKEN   $(get_env MCP_TOKEN)
$( [ -n "$(get_env NTFY_PORT)" ] && echo "ntfy        phone / $(get_env NTFY_PHONE_PASSWORD)     (the phone app; server http://<pi>:$(get_env NTFY_PORT))
ntfy        stack / $(get_env NTFY_STACK_PASSWORD)     (Node-RED and projects)" )
$( [ -n "$(get_env N8N_PORT)" ] && echo "n8n         you made its owner login yourself, at http://<pi>:$(get_env N8N_PORT)" )
$( [ -n "$(get_env PANEL_PIN)" ] && echo "Panel PIN   $(get_env PANEL_PIN)     (phone view, port $(get_env PANEL_PORT))" )
EOT
    ;;
  logs) dc logs --tail 100 ${2:-} ;;
  stop) dc stop ;;
  start) dc start ;;
  restart) dc restart ;;
  update) dc pull && dc up -d ;;
  esp32) shift; exec extras/esp32.sh "$@" ;;
  panel) shift; exec extras/panelworks.sh "$@" ;;
  ntfy) shift; exec extras/ntfy.sh "$@" ;;
  n8n) shift; exec extras/n8n.sh "$@" ;;
  uninstall)
    [ -f panelworks/panel.env ] && extras/panelworks.sh remove
    dc down
    read -r -p "Also delete all stored data (readings, dashboards, flows)? This can't be undone. Type DELETE to confirm: " a </dev/tty 2>/dev/null || a=""
    if [ "$a" = DELETE ]; then dc down -v; rm -f mosquitto/config/passwd grafana/dashboards/*.json; echo "Data deleted. .env (passwords) kept; delete it yourself if you want."
    else echo "Containers removed; your data is kept. Run ./install.sh to bring it back."; fi
    ;;
  *) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
