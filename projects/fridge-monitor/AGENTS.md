# Fridge monitor: notes for an AI assistant

This is a sample project for the telemetry stack. A beginner wants to know when their fridge (or
freezer) gets too warm, and to learn the skills it is built from: a real sensor on an ESP32, MQTT,
a threshold with a delay in Node-RED, phone alerts with ntfy, and a Grafana graph.

The user's own `brief.md`, `build-log.md` and write-up go in this folder as you build. `example/`
holds the records of the first build: read them to see what finished records look like, and don't
edit them.

## How it works

| Part | Where | What it does |
|---|---|---|
| ESP32 + DS18B20 probe | `firmware/fridge-node` | Reads the probe once a minute and publishes `{"temp_c":4.3,...}` to `<prefix>/<device>/env`. Status `online`, `offline` (last will) or `probe-error` (retained) on `<prefix>/<device>/status`. Commands on `.../cmd`: `interval:<s>`, `now`, `reboot` |
| Logging | the stack's starter flow | Everything on `<prefix>/+/env` already goes to InfluxDB (measurement `env`, tag `device`). Nothing to add |
| Alert logic | Node-RED tab "fridge monitor", `nodered/fridge-logic.js` | Remembers when the temperature first went over `LIMIT_C`; a tick every 30 s alerts once when that was `LIMIT_MIN` ago, and once more when a reading is back under. Alerts once when nothing has arrived for `QUIET_MIN`, and when readings return. Alerts at once on `probe-error`. Logs each alert to `fridge_events` |
| Dashboard | `grafana/fridge.json` (made by `scripts/make-fridge-dashboard.cjs` in the GitHub repository) | Now, today's low and high, the graph with the limit as a red line, the alerts table |

The firmware only measures; every number the user may want to change lives in `settings.env` and
reaches Node-RED as the tab's environment variables. So changing "7 °C for 15 minutes" is one line
and `./install.sh` again: no reflashing.

## Working with the user

- **Interview first**, then write `brief.md` and get a yes. The questions that matter: fridge or
  freezer (limits: fridge 7 °C for 15 min; freezer -12 °C for 10 min), which probe, how long a
  silence means trouble, whether they want a graph.
- **Teach as you go:** one or two sentences before each step on what it does and why.
- **No fridge needed to test.** A glass of ice water is a cold fridge; a warm hand or warm water
  takes it over the limit. For the bench test, set `LIMIT_MIN=1` and `QUIET_MIN=2` in
  `settings.env`, run `./install.sh`, and set them back afterwards.
- **The user flashes with their Wi-Fi password themselves:** `ESP32_SKETCH=projects/fridge-monitor/firmware/fridge-node DEVICE_ID=<device> ./manage.sh esp32 secrets`
  asks for it. Then `./manage.sh esp32 build` and `./manage.sh esp32 flash` (or compile on their
  computer from `secrets.example.h`).
- **Log every step** in the user's own `build-log.md` (`HH:MM  <stage>  <what>  (tool: ...; why: ...)`).

## Things that go wrong

- **-127 °C, or the board says `probe-error`:** no pull-up resistor, or the yellow wire is loose.
  A bare probe needs 4.7 kΩ (2.2-10 kΩ) from data to 3.3 V; adapter boards have one.
- **85 °C:** the probe lost power during a reading; the firmware ignores it. If it repeats, check
  the red wire.
- **A short spike on the graph but no alert:** a door opening. That's what `LIMIT_MIN` is for.
- **Alerts don't arrive:** `install.sh test` sends one; check the phone is subscribed to
  `NTFY_TOPIC`, then Node-RED's "ntfy reply" node (it shows the HTTP status).
- **Two fridges:** give each its own `DEVICE` and folder copy, or extend the firmware to read every
  probe on the wire (a DS18B20 bus takes several; each has its own serial number).
