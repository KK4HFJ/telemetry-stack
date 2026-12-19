#!/usr/bin/env bash
# Optional PanelWorks panel: a live "Sensors" control panel for this stack, built with PanelWorks
# (https://github.com/KK4HFJ/panelworks). It shows the demo sensor on dials and every reading
# from every device as it arrives, and you can open it on a phone.
#
#   extras/panelworks.sh install    install PanelWorks and the panel; run it as a service
#   extras/panelworks.sh open       open the panel in a window (needs the Pi's desktop or a monitor)
#   extras/panelworks.sh designer   change the panel in the PanelWorks designer (needs a desktop)
#   extras/panelworks.sh add <name> <form.json> <port> [--controls]
#                                   run another panel (a project's) as its own service; --controls
#                                   lets the phone press its buttons, otherwise it's look-only
#   extras/panelworks.sh stop <name>  stop a panel started with add
#   extras/panelworks.sh remove     stop the panels and remove PanelWorks
#
# On the phone: http://<pi>:<PANEL_PORT> (default 8090), PIN from ./manage.sh passwords. Read-only.
# Already have PanelWorks? PANELWORKS_VENV=/path/to/its/venv uses that one instead of installing it.
# No sudo (e.g. run by an AI over SSH)? The panel then starts from your crontab at boot instead of systemd.
set -euo pipefail
cd "$(dirname "$0")/.."
STACK="$PWD"
ENV_FILE="$STACK/.env"
DIR="$STACK/panelworks"
VENV="${PANELWORKS_VENV:-$DIR/venv}"
UNIT=telemetry-panel.service
PANEL_VERSION="${PANELWORKS_VERSION:-}"   # empty = latest from PyPI
. "$STACK/lib/explain.sh"

die() { printf '\033[31mxx %s\033[0m\n' "$*" >&2; exit 1; }
say() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
get_env() { [ -f "$ENV_FILE" ] && grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- || true; }
set_env() {
  touch "$ENV_FILE"; chmod 600 "$ENV_FILE"
  if grep -qE "^$1=" "$ENV_FILE"; then
    local tmp; tmp="$(mktemp)"
    awk -v k="$1" -v v="$2" 'BEGIN{FS=OFS="="} $1==k{print k"="v; next} {print}' "$ENV_FILE" >"$tmp"
    cat "$tmp" >"$ENV_FILE"; rm -f "$tmp"
  else printf '%s=%s\n' "$1" "$2" >>"$ENV_FILE"; fi
}
# an existing PanelWorks named on an earlier run (PANELWORKS_VENV in .env)
if [ -z "${PANELWORKS_VENV:-}" ] && [ -n "$(get_env PANELWORKS_VENV)" ]; then PANELWORKS_VENV="$(get_env PANELWORKS_VENV)"; VENV="$PANELWORKS_VENV"; fi

# start_panel <service-name> <form.json> <port> <readonly|controls> "<description>"
start_panel() {
  local unit="$1" form="$2" port="$3" mode="$4" desc="$5" ro=""; [ "$mode" = readonly ] && ro="--readonly"
  mkdir -p "$DIR"; echo "$form" >"$DIR/$unit.form"   # so "stop" can find the panel again
  local cmd="/usr/bin/xvfb-run -a $VENV/bin/panelworks $form --mcp none --web $port --pin $(get_env PANEL_PIN) $ro"
  if ss -ltnH "sport = :$port" 2>/dev/null | grep -q . && ! systemctl is-active -q "$unit" 2>/dev/null; then
    pgrep -f "panelworks $form " >/dev/null || die "Port $port is in use. Pick another port, then run this again."
  fi
  if sudo -n true 2>/dev/null || [ -t 0 ]; then
    say "Running $desc as a service (may ask for your password)"
    sudo tee "/etc/systemd/system/$unit" >/dev/null <<EOF
[Unit]
Description=$desc (telemetry stack)
After=network-online.target docker.service
Wants=network-online.target

[Service]
User=$USER
WorkingDirectory=$(dirname "$form")
EnvironmentFile=$DIR/panel.env
# No screen on the Pi is needed: the window draws into a virtual display, and the
# phone view (PIN-protected) is how you look at it.
ExecStart=$cmd
Restart=on-failure
RestartSec=10
Nice=5

[Install]
WantedBy=multi-user.target
EOF
    sudo systemctl daemon-reload
    sudo systemctl enable -q --now "$unit"
    sudo systemctl restart "$unit"
    STARTED_BY="systemd (/etc/systemd/system/$unit)"
  else
    say "No sudo here: starting $desc from your crontab at boot instead of systemd"
    local line="@reboot sleep 30 && cd $(dirname "$form") && set -a && . $DIR/panel.env && set +a && nohup $cmd >$DIR/$unit.log 2>&1 # $unit"
    (crontab -l 2>/dev/null | grep -v "# $unit\$" || true; echo "$line") | crontab -
    pkill -f "panelworks $form " 2>/dev/null || true; sleep 1
    ( cd "$(dirname "$form")"; set -a; . "$DIR/panel.env"; set +a
      exec setsid nohup $cmd >"$DIR/$unit.log" 2>&1 </dev/null ) &
    STARTED_BY="your crontab (@reboot; log in panelworks/$unit.log)"
  fi
  for _ in $(seq 1 30); do curl -fsS -o /dev/null "http://127.0.0.1:$port/" 2>/dev/null && break; sleep 2; done
  curl -fsS -o /dev/null "http://127.0.0.1:$port/" || die "The panel didn't start. See: journalctl -u $unit -n 50 (or panelworks/$unit.log)"
}

stop_panel() { # stop_panel <service-name>: only this stack's panel of that name, never another install's
  local f="/etc/systemd/system/$1"
  if [ -f "$f" ] && grep -qF "$DIR/" "$f"; then
    sudo systemctl disable -q --now "$1" 2>/dev/null || true
    sudo rm -f "$f"; sudo systemctl daemon-reload
  fi
  if crontab -l 2>/dev/null | grep "# $1\$" | grep -qF "$DIR/"; then
    crontab -l | awk -v u="# $1" -v d="$DIR/" '!(substr($0, length($0)-length(u)+1) == u && index($0, d))' | crontab -
  fi
  if [ -f "$DIR/$1.form" ]; then pkill -f "panelworks $(cat "$DIR/$1.form") " 2>/dev/null || true; fi
}

install_panelworks() {
  need=()
  command -v python3 >/dev/null || need+=(python3)
  python3 -c 'import venv, ensurepip' 2>/dev/null || need+=(python3-venv)
  python3 -c 'import tkinter' 2>/dev/null || need+=(python3-tk)
  command -v xvfb-run >/dev/null || need+=(xvfb)
  if [ ${#need[@]} -gt 0 ]; then
    say "Installing ${need[*]} (asks for your password)"
    sudo apt-get update -qq && sudo apt-get install -y -qq "${need[@]}"
  fi
  if [ -n "${PANELWORKS_VENV:-}" ]; then
    [ -x "$VENV/bin/panelworks" ] || die "PANELWORKS_VENV=$VENV has no panelworks in it"
    say "Using the PanelWorks already installed in $VENV"
    set_env PANELWORKS_VENV "$VENV"
  elif [ ! -x "$VENV/bin/panelworks" ]; then
    say "Installing PanelWorks ${PANEL_VERSION:-(latest)} (about 70 MB with what it needs)"
    python3 -m venv "$VENV"
    nice -n 10 "$VENV/bin/pip" install -q --upgrade "panelworks[mqtt]${PANEL_VERSION:+==$PANEL_VERSION}"
  fi
  [ -n "$(get_env PANEL_PIN)" ] || set_env PANEL_PIN "$(LC_ALL=C tr -dc '0-9' </dev/urandom | head -c 6 || true)"
}

write_panel() {
  local p; p="$(get_env TOPIC_PREFIX)"; p="${p:-sensors}"
  mkdir -p "$DIR"
  # Login for the panel, read by PanelWorks from the environment (${PW_MQTT_*} below).
  umask 077
  cat >"$DIR/panel.env" <<EOF
PW_MQTT_HOST=127.0.0.1
PW_MQTT_PORT=$(get_env MQTT_PORT)
PW_MQTT_USER=device
PW_MQTT_PASS=$(get_env MQTT_DEVICE_PASSWORD)
EOF
  umask 022
  cat >"$DIR/Sensors.json" <<EOF
{
  "name": "Sensors",
  "caption": "Sensors",
  "width": 560,
  "height": 400,
  "code": "Sensors.py",
  "mqtt": {
    "broker": "\${PW_MQTT_HOST:-127.0.0.1}",
    "port": "\${PW_MQTT_PORT:-1883}",
    "username": "\${PW_MQTT_USER}",
    "password": "\${PW_MQTT_PASS}",
    "status": false,
    "mirror": false
  },
  "objects": {
    "lblTitle": {"type": "Label", "Caption": "Demo sensor", "FontBold": true,
                 "Left": 15, "Top": 10, "Width": 300, "Height": 22},
    "gTemp":    {"type": "Gauge", "Min": 0, "Max": 40, "Units": "°C", "Title": "Temperature", "Decimals": 1,
                 "Zones": "30 40 orange",
                 "Left": 15, "Top": 36, "Width": 170, "Height": 150,
                 "subscribe": {"Value": {"topic": "$p/demo/env", "json": "temp_c"}}},
    "gHum":     {"type": "Gauge", "Min": 0, "Max": 100, "Units": "%", "Title": "Humidity", "Decimals": 0,
                 "Left": 200, "Top": 36, "Width": 170, "Height": 150,
                 "subscribe": {"Value": {"topic": "$p/demo/env", "json": "humidity"}}},
    "lblDevs":  {"type": "Label", "Caption": "Devices seen: 0",
                 "Left": 390, "Top": 40, "Width": 160, "Height": 22},
    "lblLast":  {"type": "Label", "Caption": "Waiting for readings...",
                 "Left": 390, "Top": 66, "Width": 160, "Height": 60},
    "lblLog":   {"type": "Label", "Caption": "Every reading, newest first ($p/<device>/env)", "FontBold": true,
                 "Left": 15, "Top": 196, "Width": 530, "Height": 22},
    "lstLog":   {"type": "ListBox", "Left": 15, "Top": 220, "Width": 530, "Height": 165},
    "mqttAll":  {"type": "MQTT", "Broker": "\${PW_MQTT_HOST:-127.0.0.1}", "Port": "\${PW_MQTT_PORT:-1883}",
                 "Username": "\${PW_MQTT_USER}", "Password": "\${PW_MQTT_PASS}",
                 "Subscriptions": ["$p/+/env"]}
  }
}
EOF
  cat >"$DIR/Sensors.py" <<'EOF'
# Event procedures for Sensors.json. The dials are bound to MQTT in the JSON;
# this code fills the list with every reading from every device.
import time

devices = set()


def mqttAll_MessageArrived(f, topic, payload, retained):
    device = topic.split("/")[1]
    devices.add(device)
    f.lblDevs.Caption = f"Devices seen: {len(devices)}"
    f.lblLast.Caption = f"Last: {device}\n{time.strftime('%H:%M:%S')}"
    f.lstLog.AddItem(f"{time.strftime('%H:%M:%S')}  {device:<18} {payload}", 0)
    if f.lstLog.ListCount > 200:
        f.lstLog.RemoveItem(200)
EOF
}

case "${1:-}" in
  install)
    [ -f "$ENV_FILE" ] || die "Run ./install.sh first."
    install_panelworks
    write_panel
    [ -n "$(get_env PANEL_PORT)" ] || set_env PANEL_PORT 8090
    port="$(get_env PANEL_PORT)"
    start_panel "$UNIT" "$DIR/Sensors.json" "$port" readonly "PanelWorks Sensors panel"
    ip="$(hostname -I | awk '{print $1}')"
    echo "Panel on your phone: http://$ip:$port   PIN: ./manage.sh passwords   (read-only)"
    explain_section "PanelWorks Sensors panel ($(date '+%e %b %Y' | sed 's/^ //'))" "Added by extras/panelworks.sh: a live control panel for this stack that you can open on a phone."
    explain "Installed PanelWorks" "pip, into a Python virtual environment ($VENV)" \
      "PanelWorks builds desktop control panels the Visual Basic way: a form described in JSON (named controls with properties) plus event procedures in Python. It can bind a control's property straight to an MQTT topic, and serve any running panel to a phone. $( [ ${#need[@]} -gt 0 ] && echo "First, apt installed ${need[*]}, which it needs." || true)" \
      "python3 -m venv panelworks/venv
panelworks/venv/bin/pip install 'panelworks[mqtt]'" ""
    explain "Generated the Sensors panel" "extras/panelworks.sh wrote panelworks/Sensors.json and Sensors.py" \
      "Sensors.json lays out the panel: two Gauges whose Value is bound to the demo sensor's MQTT topic ($(get_env TOPIC_PREFIX)/demo/env, the temp_c and humidity fields), and a list. Sensors.py has one event procedure, mqttAll_MessageArrived, which adds every reading from every device to the list. The MQTT login comes from panelworks/panel.env (\${PW_MQTT_USER} in the JSON), so no password is written in the panel." \
      "cat panelworks/Sensors.json panelworks/Sensors.py" \
      "./manage.sh panel designer      # change it (needs the Pi's desktop)"
    explain "Ran it as a service" "systemd, with xvfb-run" \
      "$STARTED_BY starts the panel at boot. A PanelWorks panel is a real window, and the Pi may have no screen, so xvfb-run gives it a virtual one. --web $port serves it to phones; --readonly means a phone can look but not press anything; --pin asks for the PIN first." \
      "xvfb-run -a panelworks/venv/bin/panelworks panelworks/Sensors.json --mcp none --web $port --pin <PANEL_PIN> --readonly" \
      "systemctl status $UNIT
journalctl -u $UNIT -n 30        # its log"
    ;;

  add)
    [ $# -ge 4 ] || die "Usage: $0 add <name> <form.json> <port> [--controls]"
    name="$2"; form="$(cd "$(dirname "$3")" && pwd)/$(basename "$3")"; port="$4"
    mode=readonly; [ "${5:-}" = --controls ] && mode=controls
    [ -f "$form" ] || die "No such form: $3"
    install_panelworks
    [ -f "$DIR/panel.env" ] || write_panel
    start_panel "panel-$name.service" "$form" "$port" "$mode" "PanelWorks $name panel"
    ip="$(hostname -I | awk '{print $1}')"
    echo "$name panel on your phone: http://$ip:$port   PIN: ./manage.sh passwords   ($( [ $mode = controls ] && echo "its buttons work" || echo read-only))"
    ;;

  stop) # stop <name>: stop a panel started with add
    [ -n "${2:-}" ] || die "Usage: $0 stop <name>"
    stop_panel "panel-$2.service"
    [ -f "$DIR/panel-$2.service.form" ] && { pkill -f "panelworks $(cat "$DIR/panel-$2.service.form") " 2>/dev/null || true; rm -f "$DIR/panel-$2.service.form"; }
    echo "Panel $2 stopped."
    ;;

  open)
    [ -x "$VENV/bin/panelworks" ] || die "Not installed: $0 install"
    [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] || die "No screen here. Use the phone view, or run this on the Pi's desktop."
    set -a; . "$DIR/panel.env"; set +a
    exec "$VENV/bin/panelworks" "$DIR/Sensors.json" --mcp none
    ;;

  designer)
    [ -x "$VENV/bin/panelworks" ] || die "Not installed: $0 install"
    [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] || die "The designer needs a screen: run it on the Pi's desktop."
    set -a; . "$DIR/panel.env"; set +a
    "$VENV/bin/panelworks-designer" "$DIR/Sensors.json"
    echo "Restart the phone view to pick up your changes: sudo systemctl restart $UNIT"
    ;;

  remove)
    stop_panel "$UNIT"
    for u in $(systemctl list-unit-files 'panel-*.service' --no-legend 2>/dev/null | awk '{print $1}') \
             $(crontab -l 2>/dev/null | sed -n 's/.*# \(panel-.*\.service\)$/\1/p'); do stop_panel "$u"; done
    [ -z "$(get_env PANELWORKS_VENV)" ] && rm -rf "$VENV"
    rm -f "$DIR/panel.env"
    echo "PanelWorks removed. Your panel files (panelworks/Sensors.*) are kept."
    ;;

  *) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
