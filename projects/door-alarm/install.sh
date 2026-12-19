#!/usr/bin/env bash
# Door alarm: puts the sample project on this stack, using settings.env (from the interview).
#
#   projects/door-alarm/install.sh            install, or update after changing settings.env
#   projects/door-alarm/install.sh test       arm and disarm it once; your phone should get both alerts
#   projects/door-alarm/install.sh remove     take it off again (the door log in InfluxDB is kept)
#
# Needs: the stack (./install.sh) and ntfy (extras/ntfy.sh install). Optional: PanelWorks, n8n.
# Every step is written to generated/how-it-was-installed.md, with the tool and the reason.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
STACK="$(cd "$HERE/../.." && pwd)"
. "$STACK/lib/stack.sh"
[ -f "$ENV_FILE" ] || die "The stack isn't installed yet: run ./install.sh in $STACK first."

# settings: defaults, then settings.env
DEVICE=door1 EXIT_S=60 ENTRY_S=30 NIGHT_FROM=23 NIGHT_TO=6 NTFY_TOPIC=door-alarm PANEL=yes PANEL_PORT=8091 CALENDAR=none
[ -f "$HERE/settings.env" ] && . "$HERE/settings.env"
PREFIX="$(get_env TOPIC_PREFIX)"; DEV="${PREFIX:-sensors}/$DEVICE"
GEN="$HERE/generated"; mkdir -p "$GEN"
ip="$(pi_ip)"

deploy() { # runs nodered/deploy.mjs inside the stack (in a throwaway telemetry-mcp container, which has Node.js)
  NR_PASS="$(get_env NODERED_ADMIN_PASSWORD)" NTFY_PASS="$(get_env NTFY_STACK_PASSWORD)" \
  NTFY_BUTTON_TOKEN="$(get_env NTFY_BUTTON_TOKEN)" AWAY_URL="$(get_env DOOR_AWAY_URL)" \
  dc run --rm --no-deps -T -v "$HERE:/project:ro" --entrypoint node \
    -e NR_URL=http://nodered:1880 -e NR_USER=admin -e NR_PASS \
    -e DEV="$DEV" -e NTFY_URL=http://ntfy:80 -e NTFY_PUBLIC_URL="http://$ip:$(get_env NTFY_PORT)" \
    -e NTFY_USER=stack -e NTFY_PASS -e NTFY_BUTTON_TOKEN -e NTFY_TOPIC="$NTFY_TOPIC" \
    -e INFLUX_ORG="$(get_env INFLUX_ORG)" -e INFLUX_BUCKET="$(get_env INFLUX_BUCKET)" \
    -e EXIT_S="$EXIT_S" -e ENTRY_S="$ENTRY_S" -e NIGHT_FROM="$NIGHT_FROM" -e NIGHT_TO="$NIGHT_TO" \
    -e AWAY_URL -e REMOVE="${REMOVE:-}" telemetry-mcp /project/nodered/deploy.mjs
}

mqtt() { # mqtt pub|sub args...: the broker's own tools, with the stack's login
  local t="$1"; shift
  dc exec -T mosquitto "mosquitto_$t" -u stack -P "$(get_env MQTT_STACK_PASSWORD)" "$@"
}

case "${1:-install}" in
  install)
    [ -n "$(get_env NTFY_PORT)" ] || die "The door alarm alerts your phone through ntfy: run extras/ntfy.sh install first."
    dc ps --services --status running | grep -qx ntfy || die "ntfy isn't running: ./manage.sh start"
    EXPLAIN_FILE="$GEN/how-it-was-installed.md"
    cat >"$EXPLAIN_FILE" <<EOT
# How the door alarm was installed

Written by \`projects/door-alarm/install.sh\` on $(date '+%e %B %Y at %H:%M' | sed 's/^ //'), with the settings in
\`settings.env\`: device **$DEV**, exit delay **$EXIT_S s**, entry delay **$ENTRY_S s**,
$( [ "$NIGHT_FROM" = "$NIGHT_TO" ] && echo "no night arming" || echo "armed nightly **$NIGHT_FROM:00-$NIGHT_TO:00**"), phone topic **$NTFY_TOPIC**.
For the whole story of how this project was first designed and tested, read \`example/how-this-project-was-built.md\`.
EOT
    say "Putting the alarm on Node-RED (tab \"door alarm\")"
    deploy
    explain "Put the alarm logic on Node-RED" "nodered/deploy.mjs, through Node-RED's Admin API (the same thing as dragging nodes in its editor)" \
      "A tab called 'door alarm' now holds: the door log (every open/close to InfluxDB, measurement door_events), the 'alarm logic' function (states disarmed → exit delay → armed → entry delay → alarm), phone alerts through ntfy with Disarm/Silence buttons, a reader that picks up those button presses every 2 seconds, and the schedule. Your settings are the tab's environment variables (DEV, EXIT_S, ENTRY_S, NIGHT_FROM, NIGHT_TO); the ntfy password and button token are stored encrypted, never in the flow. Running it again replaces only its own nodes (ids starting alarm-)." \
      "projects/door-alarm/install.sh" \
      "# open http://$ip:$(get_env NODERED_PORT) → tab 'door alarm' (each function node shows its state under it)"

    if [ "$CALENDAR" = n8n ]; then
    sed "s|@DEV@|$DEV|g" "$HERE/n8n/away-from-calendar.json" >"$GEN/away-from-calendar.json"
    explain "Prepared the n8n calendar workflow" "sed, filling your device's topic into n8n/away-from-calendar.json" \
      "If you want the alarm armed during 'Away' events in Google Calendar, import generated/away-from-calendar.json into n8n (Workflows → Import from file). It checks the calendar every 5 minutes and publishes on/off to $DEV/schedule/away, the one topic the schedule listens to. See AGENTS.md for this and the other ways to feed that topic." "" ""
    elif [ "$CALENDAR" = hosted ] && [ -z "$(get_env DOOR_AWAY_URL)" ]; then
      warn "CALENDAR=hosted, but DOOR_AWAY_URL isn't in the stack's .env yet. Add it (nano .env), then run this again."
    fi

    say "Adding the Grafana dashboard"
    sed "s|__DS_UID__|telemetry-influxdb|g; s|__BUCKET__|$(get_env INFLUX_BUCKET)|g; s|__DEVICE__|$DEVICE|g" \
      "$HERE/grafana/door-alarm.json" >"$STACK/grafana/dashboards/door-alarm-$DEVICE.json"
    explain "Added the Grafana dashboard" "sed, filling your bucket and device into grafana/door-alarm.json" \
      "Grafana reads every file in grafana/dashboards/ and checks for new ones every few seconds, so no restart is needed. The dashboard 'Door alarm ($DEVICE)' shows the alarm and the door now, how often the door opened, a timeline of both (hover over a bar to see when it started), and the last 20 events with who armed or disarmed. Every panel is a Flux query on the door_events measurement that the Node-RED tab writes: open a panel and choose Edit to read it. Changes you make in Grafana's editor are kept until this script runs again; to keep them for good, use Save as → a new name." \
      "projects/door-alarm/install.sh" \
      "# open http://$ip:$(get_env GRAFANA_PORT) → Dashboards → Telemetry → Door alarm ($DEVICE)"

    if [ "$PANEL" = yes ]; then
      say "Making the panel"
      for f in DoorAlarm.json DoorAlarm.py; do sed "s|@DEV@|$DEV|g; s|@EXIT_S@|$EXIT_S|g" "$HERE/panel/$f" >"$GEN/$f"; done
      "$STACK/extras/panelworks.sh" add door-alarm "$GEN/DoorAlarm.json" "$PANEL_PORT" --controls
      explain "Started the panel" "PanelWorks (extras/panelworks.sh add ... --controls)" \
        "panel/DoorAlarm.json lays out the panel and binds each control to an MQTT topic: the lamp's colour follows $DEV/alarm/state, and the Arm, Disarm and Silence buttons publish to $DEV/alarm/set. DoorAlarm.py adds the countdown and the recent-events list. --controls lets the phone press the buttons; the PIN keeps others out." \
        "extras/panelworks.sh add door-alarm projects/door-alarm/generated/DoorAlarm.json $PANEL_PORT --controls" \
        "# open http://$ip:$PANEL_PORT on your phone (PIN: ./manage.sh passwords)"
    fi

    cat <<EOT

  The door alarm is on. Next:
   1. Phone: in the ntfy app, subscribe to the topic  $NTFY_TOPIC
   2. Test without the device:  projects/door-alarm/install.sh test
   3. The device: wire it (hardware.md), then
        ESP32_SKETCH=projects/door-alarm/firmware/door-node DEVICE_ID=$DEVICE ./manage.sh esp32 secrets
        ... build (or compile on your computer), then ./manage.sh esp32 flash
   4. History: Grafana http://$ip:$(get_env GRAFANA_PORT) → Dashboards → Telemetry → Door alarm ($DEVICE)
$( [ "$PANEL" = yes ] && echo "   5. Panel: http://$ip:$PANEL_PORT  (PIN: ./manage.sh passwords)" )
  What was done and why: projects/door-alarm/generated/how-it-was-installed.md
EOT
    ;;

  test)
    say "Arming (no exit delay) and disarming $DEV; watch your phone"
    # watch the state while we send the commands
    mqtt sub -R -t "$DEV/alarm/state" -C 2 -W 20 -v >"$GEN/test.log" 2>&1 &
    sleep 1
    mqtt pub -t "$DEV/alarm/set" -m "arm_now:test"; sleep 3
    mqtt pub -t "$DEV/alarm/set" -m "disarm:test"; wait || true
    cat "$GEN/test.log"
    if grep -q "armed$" "$GEN/test.log" && tail -1 "$GEN/test.log" | grep -q "disarmed$"; then
      echo "PASS: the alarm armed and disarmed. Your phone should show 'Armed by test' and 'Disarmed by test'."
    else
      die "The alarm didn't answer. Check Node-RED's 'door alarm' tab, then ./manage.sh logs nodered"
    fi
    ;;

  remove)
    REMOVE=1 deploy
    [ "$PANEL" = yes ] && "$STACK/extras/panelworks.sh" stop door-alarm
    rm -f "$STACK/grafana/dashboards/door-alarm-$DEVICE.json"
    echo "Door alarm removed from Node-RED$( [ "$PANEL" = yes ] && echo ", the panel") and Grafana. The door log in InfluxDB is kept."
    ;;

  *) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
