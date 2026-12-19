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
| Alert logic | Node-RED tab "fridge monitor (<device>)", one per device, `nodered/fridge-logic.js` | Remembers when the temperature first went over `LIMIT_C`; on every reading and a tick every 30 s it alerts once when that was `LIMIT_MIN` ago, and once more when a reading is back under. Alerts once when nothing has arrived for `QUIET_MIN`, and when readings return. Alerts at once on `probe-error`, and when the probe answers again (no "no readings" alert meanwhile). Logs each alert to `fridge_events` |
| Dashboard | `grafana/fridge.json` (made by `scripts/make-fridge-dashboard.cjs` in the GitHub repository) | Now, today's low and high (from midnight in the Pi's time zone), the graph with the limit as a red line, the alerts table |

The firmware only measures; every number the user may want to change lives in `settings.env` and
reaches Node-RED as the tab's environment variables. So changing "7 °C for 15 minutes" is one line
and `projects/fridge-monitor/install.sh` again: no reflashing.

## Working with the user

- **Interview first**, then write `brief.md` and get a yes. The questions that matter: fridge or
  freezer (limits: fridge 7 °C for 15 min; freezer -12 °C for 10 min), which probe, how long a
  silence means trouble, whether they want a graph. And the hardware: do they have an ESP32 board
  (any "ESP32 DevKit"), and how will they join the wires: breadboard and jumpers, lever connectors,
  an adapter board, or soldering (see `hardware.md`, "Making the joints")?
- **Teach as you go:** one or two sentences before each step on what it does and why.
- **No fridge needed to test.** A glass of ice water is a cold fridge; a warm hand or warm water
  takes it over the limit. For the bench test, set `LIMIT_MIN=1` and `QUIET_MIN=2` in
  `settings.env`, run `projects/fridge-monitor/install.sh`, and set them back afterwards.
- **Firmware, from the stack folder.** First, once: `./manage.sh esp32 install --compile` (about
  1 GB; the user runs it, because it uses sudo to add them to the `dialout` group, and they log out
  and in once afterwards). The build installs the sketch's libraries (OneWire, DallasTemperature)
  by itself. Then the user runs, since it asks for their Wi-Fi password:
  `ESP32_SKETCH=projects/fridge-monitor/firmware/fridge-node DEVICE_ID=<device> ./manage.sh esp32 secrets`.
  Then `./manage.sh esp32 build` and `./manage.sh esp32 flash`, with the ESP32 plugged into the Pi.
  Short of bandwidth: `./manage.sh esp32 install` (no compiler) and compile in the Arduino IDE on
  their computer, as `hardware.md` "Compile on your computer" describes, then flash the .bin here.
- **After flashing,** the board moves to the kitchen on a USB charger; the dashboard's Now panel
  shows it has arrived.
- **Log every step** in the user's own `build-log.md` (`HH:MM  <stage>  <what>  (tool: ...; why: ...)`).

The test helper used on the first build (`scripts/fridge-sim.mjs`) and the dashboard generator are in
the GitHub repository, not in this package: to test without a board, publish readings yourself, e.g.
`mosquitto_pub -t <prefix>/<device>/env -m '{"temp_c":9.5}'` inside the mosquitto container with
the `device` login.

## Things that go wrong

- **-127 °C, or the board says `probe-error`:** no pull-up resistor, or the yellow wire is loose.
  A bare probe needs 4.7 kΩ (2.2-10 kΩ) from data to 3.3 V; adapter boards have one.
- **85 °C:** the probe lost power during a reading; the firmware ignores it. If it repeats, check
  the red wire.
- **A short spike on the graph but no alert:** a door opening. That's what `LIMIT_MIN` is for.
- **Alerts don't arrive:** `projects/fridge-monitor/install.sh test` sends one; check the phone is subscribed to
  `NTFY_TOPIC`, then Node-RED's "ntfy reply" node (it shows the HTTP status).
- **Two fridges:** copy this folder (`cp -r projects/fridge-monitor projects/fridge-2`), set
  `DEVICE=fridge2` in the copy's `settings.env` and run its `install.sh`: each device gets its own
  Node-RED tab and dashboard. Flash the second board with `DEVICE_ID=fridge2`. Or extend the firmware to read every
  probe on the wire (a DS18B20 bus takes several; each has its own serial number).
