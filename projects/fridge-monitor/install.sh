#!/usr/bin/env bash
# Fridge monitor: puts the sample project on this stack, using settings.env (from the interview).
#
#   projects/fridge-monitor/install.sh            install, or update after changing settings.env
#   projects/fridge-monitor/install.sh test       a test alert to your phone, and a reading through the whole pipeline
#   projects/fridge-monitor/install.sh remove     take it off again (the readings in InfluxDB are kept)
#
# Needs: the stack (./install.sh) and ntfy (extras/ntfy.sh install).
# Every step is written to generated/how-it-was-installed.md, with the tool and the reason.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
STACK="$(cd "$HERE/../.." && pwd)"
. "$STACK/lib/stack.sh"
[ -f "$ENV_FILE" ] || die "The stack isn't installed yet: run ./install.sh in $STACK first."

# settings: defaults, then settings.env
DEVICE=fridge1 LIMIT_C=7 LIMIT_MIN=15 QUIET_MIN=10 NTFY_TOPIC=fridge
[ -f "$HERE/settings.env" ] && . "$HERE/settings.env"
PREFIX="$(get_env TOPIC_PREFIX)"; DEV="${PREFIX:-sensors}/$DEVICE"
GEN="$HERE/generated"; mkdir -p "$GEN"
ip="$(pi_ip)"
DASH="$STACK/grafana/dashboards/fridge-$DEVICE.json"

deploy() { # runs nodered/deploy.mjs inside the stack (in a throwaway telemetry-mcp container, which has Node.js)
  NR_PASS="$(get_env NODERED_ADMIN_PASSWORD)" NTFY_PASS="$(get_env NTFY_STACK_PASSWORD)" \
  dc run --rm --no-deps -T -v "$HERE:/project:ro" --entrypoint node \
    -e NR_URL=http://nodered:1880 -e NR_USER=admin -e NR_PASS \
    -e DEV="$DEV" -e NTFY_URL=http://ntfy:80 -e NTFY_USER=stack -e NTFY_PASS -e NTFY_TOPIC="$NTFY_TOPIC" \
    -e INFLUX_ORG="$(get_env INFLUX_ORG)" -e INFLUX_BUCKET="$(get_env INFLUX_BUCKET)" \
    -e LIMIT_C="$LIMIT_C" -e LIMIT_MIN="$LIMIT_MIN" -e QUIET_MIN="$QUIET_MIN" \
    -e REMOVE="${REMOVE:-}" telemetry-mcp /project/nodered/deploy.mjs
}

case "${1:-install}" in
  install)
    [ -n "$(get_env NTFY_PORT)" ] || die "The fridge monitor alerts your phone through ntfy: run extras/ntfy.sh install first."
    dc ps --services --status running | grep -qx ntfy || die "ntfy isn't running: ./manage.sh start"
    EXPLAIN_FILE="$GEN/how-it-was-installed.md"
    cat >"$EXPLAIN_FILE" <<EOT
# How the fridge monitor was installed

Written by \`projects/fridge-monitor/install.sh\` on $(date '+%e %B %Y at %H:%M' | sed 's/^ //'), with the settings in
\`settings.env\`: device **$DEV**, alert above **$LIMIT_C °C for $LIMIT_MIN min**, quiet alert after
**$QUIET_MIN min** without readings, phone topic **$NTFY_TOPIC**.
For the whole story of how this project was first designed and tested, read \`example/how-this-project-was-built.md\`.
EOT
    explain "Logging the readings" "nothing to install: the stack's starter flow" \
      "The ESP32 publishes JSON like {\"temp_c\":4.3} to $DEV/env once a minute. The stack's 'telemetry stack' tab in Node-RED already writes everything on $PREFIX/+/env to InfluxDB (measurement env, tagged device=$DEVICE), so the fridge's history needs no extra flow." \
      "" ""

    say "Putting the fridge logic on Node-RED (tab \"fridge monitor ($DEVICE)\")"
    deploy
    explain "Put the alert logic on Node-RED" "nodered/deploy.mjs, through Node-RED's Admin API (the same thing as dragging nodes in its editor)" \
      "A tab called 'fridge monitor ($DEVICE)' now holds: the readings and the device's status coming in, a tick every 30 s, the 'fridge logic' function, the ntfy alert, and a log of each alert in InfluxDB (measurement fridge_events). The function remembers when the temperature first went over $LIMIT_C °C; on every reading and every tick it checks whether that was $LIMIT_MIN min ago or more, and if so alerts once, and when a reading is back under the limit it says so. It also alerts once if no reading has arrived for $QUIET_MIN min. Your settings are the tab's environment variables; change settings.env and run projects/fridge-monitor/install.sh again to change them." \
      "projects/fridge-monitor/install.sh" \
      "# open http://$ip:$(get_env NODERED_PORT) → tab 'fridge monitor ($DEVICE)' (the function shows the temperature under it)"

    say "Adding the Grafana dashboard"
    sed "s|__DS_UID__|telemetry-influxdb|g; s|__BUCKET__|$(get_env INFLUX_BUCKET)|g; s|__DEVICE__|$DEVICE|g; s|__LIMIT__|$LIMIT_C|g; s|__TZ__|$(get_env TZ)|g" \
      "$HERE/grafana/fridge.json" >"$DASH"
    explain "Added the Grafana dashboard" "sed, filling your bucket, device and limit into grafana/fridge.json" \
      "Grafana reads every file in grafana/dashboards/ and checks for new ones every few seconds. 'Fridge ($DEVICE)' shows the temperature now, today's lowest and highest (from midnight in $(get_env TZ)), the temperature over time with the $LIMIT_C °C limit as a red line, and the alerts that were sent. Each panel is a Flux query on InfluxDB: open a panel and choose Edit to read it." \
      "projects/fridge-monitor/install.sh" \
      "# open http://$ip:$(get_env GRAFANA_PORT) → Dashboards → Telemetry → Fridge ($DEVICE)"

    cat <<EOT

  The fridge monitor is on. Next:
   1. Phone: in the ntfy app, subscribe to the topic  $NTFY_TOPIC
   2. Test without the device:  projects/fridge-monitor/install.sh test
   3. The device: wire the probe (projects/fridge-monitor/hardware.md), then, from the stack folder:
        ./manage.sh esp32 install --compile     # once: the ESP32 tools and compiler (about 1 GB)
        ESP32_SKETCH=projects/fridge-monitor/firmware/fridge-node DEVICE_ID=$DEVICE ./manage.sh esp32 secrets
        ./manage.sh esp32 build && ./manage.sh esp32 flash
      Short of bandwidth? Compile on your computer instead: hardware.md, "Compile on your computer"
   4. History: Grafana http://$ip:$(get_env GRAFANA_PORT) → Dashboards → Telemetry → Fridge ($DEVICE)
  What was done and why: projects/fridge-monitor/generated/how-it-was-installed.md
EOT
    ;;

  test)
    say "Sending a test alert to the ntfy topic $NTFY_TOPIC"
    dc exec -T ntfy ntfy publish -u "stack:$(get_env NTFY_STACK_PASSWORD)" --title "Fridge monitor test" \
      "http://localhost/$NTFY_TOPIC" "If you can read this, fridge alerts reach your phone." >/dev/null
    say "Sending one pretend reading through MQTT → Node-RED → InfluxDB (as device $DEVICE-test)"
    dc exec -T mosquitto mosquitto_pub -u stack -P "$(get_env MQTT_STACK_PASSWORD)" -t "$PREFIX/$DEVICE-test/env" -m '{"temp_c":4.2}'
    sleep 4
    B="$(get_env INFLUX_BUCKET)"
    if dc exec -T influxdb influx query "from(bucket: \"$B\") |> range(start: -1m) |> filter(fn: (r) => r.device == \"$DEVICE-test\" and r._field == \"temp_c\")" 2>/dev/null | grep -q "4.2"; then
      dc exec -T influxdb influx delete --bucket "$B" --start 1970-01-01T00:00:00Z --stop "$(date -u +%Y-%m-%dT%H:%M:%SZ -d '+1 min')" \
        --predicate "device=\"$DEVICE-test\"" >/dev/null 2>&1 || true
      echo "PASS: a reading reached InfluxDB (then removed again), and your phone should show 'Fridge monitor test'."
    else
      die "The reading didn't reach InfluxDB. Check Node-RED's 'telemetry stack' tab, then ./manage.sh logs nodered"
    fi
    ;;

  remove)
    REMOVE=1 deploy
    rm -f "$DASH"
    echo "Fridge monitor removed from Node-RED and Grafana. The readings in InfluxDB are kept."
    ;;

  *) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
