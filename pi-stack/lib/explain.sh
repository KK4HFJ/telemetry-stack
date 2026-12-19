# shellcheck shell=bash
# Writes docs/how-this-was-built.md: a plain-language record of every step the installer took on
# this computer, the tool that did it, why, and the command, so the install is not a black box.
# Passwords and tokens never go in it: commands show <PLACEHOLDERS> instead.
# Sourced by install.sh and the scripts in extras/.

EXPLAIN_FILE="${EXPLAIN_FILE:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/docs/how-this-was-built.md}"

explain_begin() { # explain_begin: start a fresh record (install.sh calls this once per run)
  mkdir -p "$(dirname "$EXPLAIN_FILE")"
  cat >"$EXPLAIN_FILE" <<EOF
# How this install was built

Written by \`install.sh\` on **$(hostname)**, $(date '+%e %B %Y at %H:%M' | sed 's/^ //'). It records every step
the installer took on this computer: what it did, **which tool** did it, **why**, and the command,
using your own settings. Passwords and tokens are shown as \`<PLACEHOLDERS>\`; see them with
\`./manage.sh passwords\`.

Read it top to bottom once and you'll know what runs on this Pi, where it lives, and how to poke at
each part yourself. Running \`./install.sh\` again rewrites this file; the extras (ESP32, PanelWorks)
add their own sections when you use them.

## The map

\`\`\`
your sensors ──MQTT :$MQTT_PORT──▶ Mosquitto ──▶ Node-RED :$NODERED_PORT ──▶ InfluxDB :$INFLUX_PORT ──▶ Grafana :$GRAFANA_PORT

telemetry-mcp :$MCP_PORT  looks at every box above for your AI assistant (it never changes anything)
\`\`\`

Each box is a **Docker container**: a program packed with everything it needs, so the parts can't
interfere with each other or with the rest of the Pi. They talk to each other by name (\`mosquitto\`,
\`influxdb\`...) on a private network Docker made for them; the \`:port\` numbers are how you reach
them from outside.

Run the commands below from this folder (\`$(cd "$(dirname "$EXPLAIN_FILE")/.." && pwd)\`).
EOF
}

explain() { # explain "Title" "Tool" "Why" "command" ["try it yourself"]
  [ -f "$EXPLAIN_FILE" ] || return 0
  local n; n=$(( $(grep -c '^### ' "$EXPLAIN_FILE" || true) + 1 ))
  {
    printf '\n### %s. %s\n\n' "$n" "$1"
    printf '**Tool:** %s\n\n' "$2"
    printf '**Why:** %s\n\n' "$3"
    if [ -n "${4:-}" ]; then printf '```bash\n%s\n```\n' "$4"; fi
    if [ -n "${5:-}" ]; then printf '\n**Try it yourself:**\n\n```bash\n%s\n```\n' "$5"; fi
  } >>"$EXPLAIN_FILE"
}

explain_section() { # explain_section "Heading" "intro": start a new part (used by the extras)
  [ -f "$EXPLAIN_FILE" ] || return 0
  printf '\n## %s\n\n%s\n' "$1" "$2" >>"$EXPLAIN_FILE"
}
