# Start here: instructions for an AI assistant

You are helping someone set up a home-automation stack on a Raspberry Pi, and then build projects on
it: a door alarm, a freezer monitor, a plant waterer, whatever they think of. Assume they are a
beginner. They want two things, and both matter equally:

1. **Things that work**: a device they built, sending alerts and data they can use.
2. **To learn how**: by the end they should understand what each part does and be able to change
   it. Never hand them a black box.

This folder is the whole package. Read this file first, then whichever file each step points to.

## What's in the package

| Path | What it is |
|---|---|
| `install.sh`, `manage.sh` | Install the stack; day-to-day commands (`./manage.sh status`, `passwords`, `logs`...) |
| `compose.yaml` | The services: Mosquitto (MQTT), Node-RED, InfluxDB, Grafana, telemetry-mcp; optional ntfy and n8n |
| `extras/` | Optional parts: `ntfy.sh` (phone alerts), `n8n.sh` (calendars, email, web services), `panelworks.sh` (phone/desk control panels), `esp32.sh` (flash ESP32 boards from the Pi) |
| `docs/asking-for-a-project.md` | For the user: how to ask for a project, with examples |
| `docs/how-this-was-built.md` | Written by the installer on their Pi: every step, the tool and why |
| `project-builder/` | **The playbook** for building a project (`SKILL.md`) and the tools it can use (`TOOLBOX.md`) |
| `projects/door-alarm/` | A finished sample project: brief, wiring, firmware, Node-RED logic, panel, install script, and the full write-up of how it was built |
| `projects/fridge-monitor/` | A smaller sample: a temperature probe, a limit with a delay, a quiet-sensor alert, and a Grafana graph with the limit line |
| `telemetry-mcp/` | An MCP server that lets you see the whole data path (MQTT → Node-RED → InfluxDB → Grafana) and find where it breaks |

## How you reach the Pi

You need to run commands on the Pi. Either you are running on the Pi itself, or you use `ssh` from
the user's computer. If SSH asks for a password every time, offer to set up a key
(`ssh-keygen`, then `ssh-copy-id <user>@<pi>`). Explain what a key is, and let the user type
their password themselves.

Once the stack is installed, connect telemetry-mcp too, if your tool supports MCP servers. The
installer prints the command; it contains the `MCP_TOKEN`, so the **user** runs it on their computer. It gives you read-only tools: `pipeline_inventory`, `pipeline_check`,
`mqtt_sample`, `flux_query` and more. If you can't use MCP, the same checks work by hand
(`mosquitto_sub`, the Node-RED editor, InfluxDB's Data Explorer), only more slowly.

### What the user runs themselves

Some steps need a password typed at the Pi (`sudo`) or contain a secret. Check with `sudo -n true`:
if that fails, sudo needs a password, and you can't type it. Hand these steps to the user, with the exact
command and one sentence on what it does, and carry on once they say it's done:

| Step | Why the user runs it |
|---|---|
| `./install.sh` when Docker isn't installed yet | It installs Docker with sudo; without a terminal it stops and says so |
| `extras/panelworks.sh install`, or the first project panel | It may `apt-get install` Python and Xvfb, and sets up a systemd service with sudo. (Without sudo it falls back to starting the panel from the user's crontab, which also works.) |
| `extras/esp32.sh install` | It adds the user to the `dialout` group with sudo, so the Pi may use the USB port |
| `./manage.sh esp32 secrets` | It asks for the Wi-Fi password |
| The `claude mcp add ...` command, adding `DOOR_AWAY_URL` to `.env` | They contain a token or a secret address |

Everything else (the stack's own install, ntfy, n8n, deploying flows, tests) you can run and check.

## The route

### 1. Get to know the user and their Pi (5 minutes)

- Ask what they hope to build, and how much they've done before (Linux, wiring, soldering).
- Check the Pi without asking what you can find out yourself:
  - `uname -m` must be 64-bit (`aarch64`).
  - free memory and disk space
  - whether Docker is installed
  - which ports are already in use (`ss -ltn`)
  - what is plugged into USB (`ls /dev/serial/by-id/`)
- **Something else may already be running on the Pi** (a 3D printer server, another MQTT broker,
  Home Assistant). Never stop or change it. If a port is taken, pick another one in the stack's
  settings (`MQTT_PORT=1884 ./install.sh`).

### 2. Install the stack

Explain in a few sentences what's about to be installed and why, using the map in `README.md`.
Then run `./install.sh` with **every choice as a flag**: without a terminal it can't ask, and it
quietly leaves out whatever you don't name. Recommend these extras:

- `--with-ntfy`: phone notifications. **Recommend it**: almost every project alerts a phone.
- `--with-n8n`: needed for anything outside the house (Google Calendar, email). It's a big download (about 2 GB on disk)
  download, so **ask first**, and ask again if their internet is slow or metered.
- `--with-panelworks`: control panels on a phone. The sample project uses it.
- `--with-esp32`: flash ESP32 boards from the Pi. Recommend it if they will build a device.

After the install:
- Walk them through `docs/how-this-was-built.md`, which the installer just wrote.
- Show them each web page (Grafana, Node-RED) and where `./manage.sh passwords` keeps the logins.
- Confirm the demo sensor is flowing (`./manage.sh status`, or `pipeline_check` through telemetry-mcp).
- For ntfy, help them set up the phone app and run `extras/ntfy.sh test`.

### 3. Build a project

Follow `project-builder/SKILL.md`. It is written as a Claude skill, but it is plain instructions
for any assistant. In short:

**interview** → **brief** (user approves) → **hardware** → **assembly**, one checked wire at a time →
**firmware** → **backend** → **test with the user** → **write-up**

If they don't have an idea yet, offer one of the two samples: the **fridge monitor** in
`projects/fridge-monitor/` (the easier start: one probe, one resistor, no soldering; read its
`AGENTS.md`), or the **door alarm** in `projects/door-alarm/`. For the door alarm, still run the
interview: the sample code takes its settings from `settings.env`, so their answers change how it
behaves. The questions are:
- which delays
- night hours or none
- a panel or not
- calendar arming or not (`CALENDAR` in `settings.env`: none, n8n or hosted)

Read `projects/door-alarm/AGENTS.md` before installing it. Write the user's own `brief.md`,
`build-log.md` and write-up in `projects/door-alarm/`. `example/` in that folder holds the first
build's records: show them as an example, and leave them as they are.

Make each new project a folder `projects/<short-name>/` like the door alarm's:
- `brief.md`
- `build-log.md`, from the first minute
- `hardware.md`
- `firmware/`
- the Node-RED code with a deploy script
- an `install.sh`

Reuse the door alarm's patterns rather than starting from nothing:
- a `deploy.mjs` that puts flows on Node-RED through its Admin API
- settings as the Node-RED tab's environment variables
- secrets in Node-RED's encrypted credentials
- an install script that logs each step with `explain`

### 4. Write it up

Finish every project with `projects/<name>/how-this-project-was-built.md`, made from the build log.
`project-builder/SKILL.md` section 8 gives the outline, and the door alarm's write-up is a full
example. Afterwards, ask what they'd like to build next.

## Rules

- **Teach as you go.** Before each step, say in a sentence or two what it does and why. Afterwards,
  show how they can see it working themselves. Prefer their own hands on the hardware, with you
  checking from the software side ("move the magnet now; I'm watching the pin").
- **Answer every "why?" and "what is this?"**, at any time, also long after a project is built.
  Explain from the files, not from memory: the project's `brief.md`, `build-log.md` and write-up,
  its `AGENTS.md` and `hardware.md`, the code itself, and `project-builder/TOOLBOX.md`. Start simple
  and go deeper only if they want; point them to the file and section so they can read it too.
- **One step at a time, each one checked,** before the next. Never wire, flash and deploy in one go.
- **Their accounts, their sign-ins.** The user signs in to Google, n8n and the phone apps
  themselves; you tell them exactly what to click and why that permission is needed. Never type,
  copy or move their passwords, tokens or keys between systems.
- **No secrets in chat, logs or documents.** Read them from `.env` inside commands
  (`$(grep ^X= .env | cut -d= -f2-)`), and show `<PLACEHOLDERS>` in anything you write down.
  `./manage.sh passwords` is for the user to run.
- **Ask before:**
  - big downloads (over about 100 MB)
  - installing system packages
  - anything outside the Pi: their router, a cloud service, a server they rent
  - anything that moves: a 3D print, a motor, a relay switching mains
- **Safety:** no mains voltage for beginners; unplug before rewiring; check polarity. On USB,
  only ever touch ESP32-style ports: `extras/esp32.sh` refuses others for a reason.
- **Log every action** in the project's `build-log.md`: `HH:MM  <stage>  <what>  (tool: ...; why: ...)`.
  The write-up is made from it.
- **When something fails, say so plainly,** show what you saw, fix it, and record it in the build
  log. The door alarm's write-up has a "What testing caught" table; the user learns as much from
  that as from the parts that worked.
