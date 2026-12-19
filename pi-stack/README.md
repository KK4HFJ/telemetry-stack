# Telemetry stack for Raspberry Pi

One download that turns a Raspberry Pi into a home sensor hub:

```
sensors ──MQTT──▶ Mosquitto ──▶ Node-RED ──▶ InfluxDB ──▶ Grafana
                                                 ▲
                         telemetry-mcp ──────────┘  (lets an AI assistant see and check all of it)
```

Everything runs in Docker, uses plain ports on your home network, and is set up for you:
logins, a flow that stores every sensor's readings, a dashboard, and a demo sensor so you
see data straight away.

## The easiest way: let your AI assistant drive

Download it on your Pi (the commands are under [Install](#install) below), open your AI assistant (Claude Code, or any assistant that can run
commands on the Pi), and say:

> Read AGENTS.md in this folder, then help me set up this stack and build my first project.

It will check your Pi, install the stack with you, interview you about a project (or offer the
samples: the **fridge monitor** in `projects/fridge-monitor/`, the easier start, or the
**door alarm** in `projects/door-alarm/`), help you wire and flash the device, build the
backend, test it with you, and write up **how your project was built**, so you learn each part
instead of getting a black box. `docs/asking-for-a-project.md` shows how to ask for a good project.

**If something doesn't make sense, ask your AI.** Every part of this package is written down:
what each piece does, why it was built that way, and what went wrong along the way. That means
your assistant can explain any of it, at whatever level suits you. Ask about a step in your
project's write-up, a word you haven't met, why a wire goes where it does, or what one line of
code is for, and keep asking until it makes sense. There are no silly questions: the point of
this package is that you understand what you built, not just that it works.

Optional extras the projects use: **ntfy** (phone notifications), **n8n** (calendars, email, web
services), **PanelWorks** (control panels on your phone) and **ESP32 tools** (flash boards from the Pi).
`./install.sh --help` lists them.

## Learn from it

- **`docs/how-this-was-built.md`** is written by the installer on your Pi: every step it took, the tool
  that did it, why, and the command, with your own ports and names (passwords left out). Read it once and
  nothing here is a black box.
- **`docs/asking-for-a-project.md`** is a beginner's guide to asking an AI assistant to build a project
  like this one, with real examples from how this stack was built.

## What you need

- A Raspberry Pi 4 or 5 (2 GB memory or more) running **Raspberry Pi OS 64-bit**, or any 64-bit Debian/Ubuntu computer
- About 4 GB of free disk space
- An internet connection for the first install (about 1.5 GB of downloads if Docker isn't installed yet)

## Install

On the Pi:

```bash
curl -LO https://github.com/KK4HFJ/telemetry-stack/releases/latest/download/telemetry-stack.tar.gz
tar -xzf telemetry-stack.tar.gz
cd telemetry-stack
./install.sh
```

If Docker isn't installed, the installer offers to install it. When it finishes it prints the
addresses to open, for example `http://192.168.1.50:3000` for Grafana.

Show your passwords at any time with:

```bash
./manage.sh passwords
```

| Part | Address | What it's for |
|---|---|---|
| Grafana | `http://<pi>:3000` | Dashboards. Open **Dashboards → Telemetry → Sensors**. |
| Node-RED | `http://<pi>:1880` | The flows that move data around. |
| InfluxDB | `http://<pi>:8086` | The database. You rarely need to open it. |
| MQTT | `<pi>` port `1883` | Where sensors send readings. Login: `device`. |
| telemetry-mcp | `http://<pi>:3100/mcp` | For AI assistants (see below). |

If one of those ports is already taken, the installer stops and tells you; run it again with a
different port, e.g. `GRAFANA_PORT=3001 ./install.sh`.

## Add a sensor

Any device that can send MQTT works (ESP32, ESP8266, Shelly, Tasmota, a script...). Have it publish
JSON to:

```
sensors/<device-name>/env        {"temp_c": 21.5, "humidity": 48}
```

using the `device` login from `./manage.sh passwords`. Any numeric fields are stored; the device
name comes from the topic. It appears in the dashboard's "Latest reading" table within seconds.

### Flash the sample ESP32 sensor

There's ready-made firmware in `firmware/esp32-lab-sensor`: it joins your Wi-Fi, logs in to MQTT and
sends a reading every 15 seconds. Install the ESP32 tools with `./install.sh --with-esp32` (or answer
yes at the end of the install), plug an ESP32 into the Pi, then:

```bash
./manage.sh esp32 ports      # is the board there?
./manage.sh esp32 secrets    # asks for your Wi-Fi; fills in the MQTT login for you
./manage.sh esp32 build      # compile (needs --with-esp32-compile, about 1 GB once)
./manage.sh esp32 flash
./manage.sh esp32 monitor    # watch it connect
```

Short of bandwidth? Skip the compiler: compile in the Arduino IDE on your PC (board *ESP32 Dev Module*,
the libraries listed at the top of the sketch: PubSubClient and ArduinoJson 7, plus OneWire
and DallasTemperature for the fridge monitor; *Sketch → Export Compiled Binary*), copy the `.merged.bin` to the
Pi and run `./manage.sh esp32 flash file.merged.bin`. Only USB chips used on ESP32 boards are picked
automatically, so a 3D printer or other serial device on the Pi is never touched.

Once your own sensors are reporting, turn off the demo sensor: in Node-RED, double-click the
**Demo sensor** tab, set it to *Disabled*, and click **Deploy**.

## A control panel on your phone (PanelWorks)

`./install.sh --with-panelworks` adds a live **Sensors** panel made with
[PanelWorks](https://github.com/KK4HFJ/panelworks): dials for the demo sensor and a running list of every
reading from every device. It runs on the Pi with no screen attached; open `http://<pi>:8090` on your
phone and enter the PIN from `./manage.sh passwords`. The phone view is read-only.

With the Pi's desktop (or a monitor) you can open it as a window with `./manage.sh panel open`, and
change it in the PanelWorks designer with `./manage.sh panel designer`.

## Let an AI assistant check your sensors

telemetry-mcp is a read-only [MCP](https://modelcontextprotocol.io) server: your assistant's eyes.
It can't change anything, so looking can never break anything. (When your assistant builds a
project, it does that through this package's install scripts, which you can read and which log
every change, not through telemetry-mcp.) It can answer questions like *"is the garage sensor still reporting?"* or *"why is the
humidity graph empty?"* by checking MQTT, Node-RED, InfluxDB and Grafana in turn.

For Claude Code, run on your computer (use the `MCP_TOKEN` from `./manage.sh passwords`):

```bash
claude mcp add --transport http telemetry http://<pi>:3100/mcp --header "Authorization: Bearer <MCP_TOKEN>"
```

## Everyday commands

```bash
./manage.sh status       # is everything running, and is data arriving?
./manage.sh logs nodered # recent logs from one part
./manage.sh stop         # stop everything (start brings it back)
./manage.sh update       # download newer versions and restart
./manage.sh uninstall    # remove it; asks before deleting your data
```

Running `./install.sh` again is safe: it keeps your passwords, flows and data.

## Good to know

- **Security.** Every part needs a login, and passwords are random. It's meant for your home
  network: don't forward these ports on your router. For remote access, use a VPN such as Tailscale.
- **Your data** lives in Docker volumes and survives restarts, updates and re-installs.
- **Settings** (ports, bucket name, topic prefix, how long data is kept) are in `.env`. Change one,
  then run `./install.sh` again.

## License

These scripts and docs are MIT licensed (see `LICENSE`). Each program they install keeps its own
license; n8n's "Sustainable Use License" allows running it for yourself at home.
