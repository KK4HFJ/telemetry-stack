# The toolbox

These are the tools the project builder can reach for, which stage each one serves, and when to
pick it. Pick the **fewest** tools that meet the brief, and say in the write-up why each one was
chosen.

Stages: **1 Interview → 2 Hardware → 3 Assembly → 4 Firmware → 5 Backend → 6 Alerts and control →
7 Test → 8 Write-up**

Everything in **part A** comes with the package, so every user has it: that is the minimum kit, and
a complete project can be built with it alone. **Part B** lists tools some users and assistants
have. Check which ones you can actually call, use them when they help, and otherwise use part B's
"Instead" column. Say which you're using; never stop because a part-B tool is missing.

## A. The minimum kit (in the package)

| Tool | Stage | Use it for | Pick it when |
|---|---|---|---|
| **A shell on the Pi** (SSH, or you run on the Pi) | all | Run the scripts below, read logs, check ports and USB devices | Always |
| **Mosquitto (MQTT)** | 4-5 | Everything talks through it: devices publish `<prefix>/<device>/<what>`, logic subscribes. Retained state, last will `offline` | Every project with a device |
| **Node-RED** | 5-6 | Device logic close to the hardware: state machines, debounce, arm/disarm, schedules, writing history, sending alerts. Deploy code through its Admin API (see `projects/door-alarm/nodered/deploy.mjs`) | Logic is about device messages, which is most of it |
| **InfluxDB + Grafana** | 5 | History and graphs: "when was the door opened?", "how warm was the freezer overnight?" | The brief asks for a log, a graph or trends. Skip it otherwise |
| **telemetry-mcp** | 5, 7 | `pipeline_check` follows data through every hop and says where it stops; `mqtt_sample` watches a device; `flux_query` reads history | Always at test time. Without MCP: `mosquitto_sub`, the Node-RED debug sidebar, InfluxDB's Data Explorer |
| **ntfy** (`extras/ntfy.sh`) | 6 | Phone notifications from the Pi, with buttons that send commands back (`*-cmd` topics, the `button` token) | Anyone should be told anything. The default alert channel |
| **n8n** (`extras/n8n.sh`) | 6 | The outside world: Google Calendar, email, Telegram, web APIs, AI steps. Talks to devices over MQTT (host `mosquitto`, login `stack`) | The brief mentions a calendar, email or another service. Big download: ask |
| **PanelWorks** (`extras/panelworks.sh`) | 6-7 | A control panel on a phone or desk: lamps, buttons, gauges, a countdown. A form in JSON plus event code in Python; controls bind straight to MQTT topics. `add <name> <form> <port> --controls` runs a project's panel | The user wants to see or control it, not just be told |
| **ESP32 tools** (`extras/esp32.sh`) | 4 | Write `secrets.h` from the stack's settings, compile (if installed with `--compile`), flash over USB from the Pi, watch the serial output. `ESP32_SKETCH=` picks a project's firmware | The device is an ESP32. Compiling on the Pi is a 1 GB download: offer to compile on the user's computer instead (Arduino IDE or arduino-cli) |
| **Firmware templates** | 4 | `firmware/esp32-lab-sensor` (periodic readings as JSON); `projects/door-alarm/firmware/door-node` (an input with debounce, an output driven by commands, last will, reconnect); `projects/fridge-monitor/firmware/fridge-node` (a real sensor: DS18B20 on OneWire, bad readings rejected, a `probe-error` status) | Start from the closest one. For another sensor (BME280, PIR...) keep the fridge node's skeleton and swap the reading code and library |
| **The door alarm project** | all | A complete worked example of every stage, and patterns to copy: `settings.env` → tab environment variables, secrets in Node-RED credentials, an `install.sh` that logs with `explain`, a test command | Read it before a first project |
| **The fridge monitor project** | all | The smaller worked example: a threshold that must hold for N minutes, a recovery message, a "sensor went quiet" alert, a Grafana graph with the limit as a line, logging through the stack's starter flow with no extra nodes | Copy it for any "tell me when X goes past Y" project |
| **`explain` (`lib/explain.sh`) and the build log** | all, 8 | Record each step, its tool and why, so the write-up is a by-product | Always |

## B. Tools you may also have

| Tool | Stage | Use it for | Instead, from the minimum kit |
|---|---|---|---|
| **Parts search** (a pcbparts, JLCPCB, Mouser or DigiKey MCP) | 2 | Real parts, prices, stock, alternatives, lifecycle | Recommend well-known parts by name (MC-38 reed switch, DS18B20, BME280, HC-SR501 PIR, active buzzer module) and say prices are estimates |
| **KiCad** (MCP or the app) | 3 | A schematic as the wiring diagram, ERC to catch mistakes; later a real circuit board | A wiring table: board pin → wire → part pin, with a reason per wire |
| **A 3D-part generator and a printer** (OpenSCAD, a CAD MCP, OctoPrint) | 3 | A custom mount or case when nothing off the shelf fits | An off-the-shelf project box and double-sided tape. **Always ask before starting a print, and never touch the printer's serial port** |
| **Email, Slack, Telegram** (an MCP, or through n8n) | 6-7 | Alerts where the user already looks; confirming a test alert arrived | ntfy |
| **A calendar MCP** | 6-7 | Creating a test event, with the user's OK | Ask the user to create it |
| **Document tools** (a docs MCP, PDF, Word) | 8 | A shareable or printable write-up | Markdown in the project folder |
| **Video tools** | 3 | Showing the exact moment in a how-to video (soldering, crimping) | Link to a guide and describe the step |
| **git / GitHub** | 8 | Keeping the project's history; sharing it | A zip of the project folder |
| **An n8n or server the user already runs elsewhere** | 6 | Reusing logins they already have there (`projects/door-alarm/AGENTS.md`, method B) | n8n on the Pi |

## Rules the builder follows

1. **Least tools:** don't add InfluxDB to a project that only needs an alert, or KiCad for two wires.
2. **Test before anything real:** simulate the device over MQTT first, then the real device on the
   bench, then the real place. Never test on a service the user calls "production" without asking.
3. **Every tool use is logged** in the build log with its reason.
4. **No secrets in documents:** placeholders only. Credentials stay in `.env`, `secrets.h` and
   Node-RED's encrypted credentials.
5. **Say when a tool is missing** and use the "Instead" column rather than stopping.
