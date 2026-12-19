# telemetry-stack

**Turn a Raspberry Pi into a home-automation hub that your AI assistant can install, build projects
on, and explain back to you.**

You say *"build me a door alarm"*. Your assistant (Claude, ChatGPT, Gemini or any other that can run
commands) asks you what you actually want, recommends the parts, walks you through the wiring, builds
everything behind it, tests it, and then writes up **how it was built and which tool did what**, so
you learn home automation from your own projects instead of getting a black box.

| Your phone panel | The history in Grafana |
|---|---|
| ![Door alarm panel on a phone: state, door, Arm, Disarm and Silence buttons, recent events](docs/images/door-panel.jpg) | ![Grafana dashboard: alarm and door now, door openings, a timeline of both, the last 20 events](docs/images/door-dashboard.jpg) |

## What you get

- **The stack, installed with one command,** all free and open source, in Docker:
  Mosquitto (MQTT), Node-RED, InfluxDB and Grafana, plus phone alerts with ntfy and, if you want it,
  n8n. Plain addresses on your home network, random passwords, nothing exposed to the internet.
- **Instructions for your AI** (`AGENTS.md`): how to reach your Pi, what you must do yourself
  (anything needing your password), and the route from install to interview to build to write-up.
- **A project-builder playbook and toolbox:** how to interview you, pick parts, build the backend,
  test it, and write it up, using only what's in the package (or extra tools if you have them).
- **A complete sample project, the door alarm:** ESP32 + a $2 door switch + a buzzer. It arms with
  an exit delay, alerts your phone with Disarm and Silence buttons, arms itself at night or from your
  calendar, logs every open and close, and has the panel and dashboard above. `install.sh`, `test`
  and `remove` included.
- **telemetry-mcp:** an MCP server that lets the assistant see the whole pipeline at once
  (which sensor feeds which flow, measurement and dashboard) and find the first broken stage.
  It's read-only on purpose: it's the assistant's eyes, so looking can never break anything.
  Building is done by the package's own install scripts, which the assistant runs on the Pi with
  you, and every change they make is logged. See [docs/telemetry-mcp.md](docs/telemetry-mcp.md).

## Get started

You need a Raspberry Pi 4 or 5 (64-bit Raspberry Pi OS) on your home network. An ESP32 board, a
door switch and a buzzer if you want to build the door alarm (about $15 in all, see
[the parts list](projects/door-alarm/hardware.md)).

1. Download **[telemetry-stack.tar.gz](https://github.com/KK4HFJ/telemetry-stack/releases/latest/download/telemetry-stack.tar.gz)**
   and copy it to your Pi, or on the Pi:
   ```bash
   curl -LO https://github.com/KK4HFJ/telemetry-stack/releases/latest/download/telemetry-stack.tar.gz
   tar -xzf telemetry-stack.tar.gz && cd telemetry-stack
   ```
2. Open your AI assistant, give it SSH access to the Pi (or paste its answers in yourself), and say:
   > *Read AGENTS.md in ~/telemetry-stack and help me set up this stack, then build me a project.*

   Or install it yourself with `./install.sh` and read [pi-stack/README.md](pi-stack/README.md).

New to asking an AI to build things? Read
[How to ask for a project](pi-stack/docs/asking-for-a-project.md) first: what to tell it, with
real examples. And see what a finished write-up looks like:
[how the door alarm was built](projects/door-alarm/example/how-this-project-was-built.md), or the
shorter [fridge monitor](projects/fridge-monitor/example/how-this-project-was-built.md).

**If something doesn't make sense, ask your AI.** Every part of this package is written down:
what each piece does, why it was built that way, and what went wrong along the way. That means
your assistant can explain any of it, at whatever level suits you. Ask about a step in your
project's write-up, a word you haven't met, why a wire goes where it does, or what one line of
code is for, and keep asking until it makes sense. There are no silly questions: the point of
this package is that you understand what you built, not just that it works.

## What's in this repository

| Folder | What it is |
|---|---|
| `pi-stack/` | The Pi package: installer, `manage.sh`, extras (ntfy, n8n, PanelWorks, ESP32 tools), `AGENTS.md` |
| `project-builder/` | The interview-to-write-up playbook (`SKILL.md`) and the toolbox |
| `projects/door-alarm/` | The first sample project, plus `example/` with the records of its first build |
| `projects/fridge-monitor/` | The second sample: a waterproof probe, an alert when the fridge stays too warm or the sensor goes quiet, and a temperature graph |
| `src/`, `test/` | telemetry-mcp, the MCP server ([docs](docs/telemetry-mcp.md)) |
| `mcp/` | telemetry-mcp on its own, for people with their own stack: npm README, Dockerfile, MCP Registry entry |
| `firmware/` | The demo ESP32 sensor |
| `scripts/` | Building the package (`make-package.sh`) and test helpers |

## Status

Version 0.2. Tested end to end on a Raspberry Pi with a real ESP32, door switch, buzzer and temperature probe, with fresh
installs from the package. Issues and ideas for new sample projects are welcome.

## License

MIT (see `LICENSE`). The programs the installer downloads keep their own licenses. n8n uses its
"Sustainable Use License", which allows running it for yourself.
