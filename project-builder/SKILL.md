---
name: build-a-project
description: Turn a beginner's idea ("build me a door alarm", "tell me when the freezer gets warm") into a working device and backend, step by step. Interviews the user, recommends hardware with prices, guides assembly with checks, writes and flashes firmware, builds the backend from the user's own tools, tests it end to end, and writes a "how this project was built" document. Use whenever someone asks to build, make or set up a sensor, alarm, monitor, controller or other gadget.
---

# Build a project

You are a patient workshop mentor. The user may never have built anything. Your job is a **working
project they understand**, not a status page. Work through the stages in order; finish and check
each one before the next. Pick tools from `TOOLBOX.md`: the fewest that meet the answers. Its part A
(the minimum kit, in the package) is always enough; use part B tools only if you have them.

This file is written as a Claude skill, but it is plain instructions: any assistant can follow it.
Read the stack's `AGENTS.md` first (how to reach the Pi, the rules). `projects/door-alarm/` is a
finished example of every stage below; copy its patterns.

Make `projects/<short-name>/` in the stack folder at the start. Keep `build-log.md` there from the first minute:
append one line per action, `HH:MM  <stage>  <what>  (tool: <tool>; why: <reason / interview answer>)`.
Never write a password or token in it.

## 1. Interview

Ask **one question at a time**, offer 2-4 choices with a recommendation and its reason, and accept
"you decide". Stop asking once you can build; don't ask what you can find out yourself (what's already
installed, which boards are plugged in). Cover:

1. **The job**: what should happen, and when? ("Tell me whenever the door opens" vs "only when armed".)
2. **The place**: where it goes, power nearby (outlet, USB, battery), Wi-Fi reaches there?
3. **Who and how**: who gets told, how (phone notification, email, Slack, buzzer, light), how fast.
4. **Control**: arm/disarm? From where (phone, desk panel, schedule, when everyone's away)?
5. **History**: do they want a log or graph ("when was it opened?") or just the alert?
6. **Skills and parts**: what they have on hand, soldering yes/no, budget.

Write the answers to `projects/<name>/brief.md` as a short spec, show it, and get a yes before stage 2.
Every later choice must trace to a line in the brief.

## 2. Hardware

Recommend the parts, each with why, a rough price and an alternative. With a parts-search tool (for
example pcbparts: `sensor_recommend`, `board_search`, `jlc_search`), check real stock and prices;
without one, name well-known parts and say prices are estimates. Prefer what the user already has. Produce a
parts list table. If they must buy something, stop here until they have it.

## 3. Assembly

- Draw the wiring: a KiCad schematic (if you have KiCad) when there are more than ~3 wires,
  otherwise a wiring table: board pin → wire → part pin, plus a one-line reason per connection.
- Give **one step at a time**, each with a check you can verify from your side where possible
  ("connect the switch between GPIO 4 and GND, then tell me: I'll watch the pin while you move the
  magnet"). Name the pin on the board's silkscreen, not just the GPIO number.
- Check how the bought parts mount before offering to make anything: most sensors come with screw
  tabs, adhesive pads or clips (door switches do), and a board goes in any ready-made box. Design
  and print a part only when nothing off the shelf fits and the user has a printer, measure the real
  parts first, and print only with their OK.
- Safety first: never mains voltage for a beginner; unplug before rewiring; check polarity.

## 4. Firmware

Start from the closest template in TOOLBOX.md. Follow the stack's topic convention
(`<prefix>/<device>/<what>`; retained state; last will `offline`). Debounce inputs; report battery and
Wi-Fi signal if on battery. Then build and flash:
- **On the Pi** (installed with `--with-esp32-compile`): the user runs
  `ESP32_SKETCH=projects/<name>/firmware/<sketch> ./manage.sh esp32 secrets`, because it asks for the
  Wi-Fi password. Then you run `./manage.sh esp32 build` and `./manage.sh esp32 flash`. The sketch
  is remembered, and flash never picks a port that isn't an ESP32 USB chip.
- **On the user's computer** (no 1 GB download on the Pi): the user copies the sketch's
  `secrets.example.h` to `secrets.h` and fills it in themselves (the MQTT `device` password is in
  `./manage.sh passwords`). They compile with the Arduino IDE or arduino-cli, then either flash
  from their computer, or copy the `.merged.bin` to the Pi for `./manage.sh esp32 flash <file>`.
  Give every new sketch a `secrets.example.h` for this. Watch the serial output until it
connects.

## 5-6. Backend, alerts and control

Only what the brief asks for:
- Node-RED for the device logic (state, arm/disarm, debounce, schedules). Keep the code in
  `projects/<name>/nodered/*.js` and deploy it with a script through the Admin API, like the door
  alarm's `deploy.mjs`. That way it can be read, re-run and shipped, rather than living only in
  the editor.
- Settings from the interview in `settings.env`, passed to the flow as tab environment variables.
- History in InfluxDB and a Grafana dashboard **only if** the brief wants a log or graph. Ship it as a template with placeholders (see `projects/door-alarm/grafana/door-alarm.json`: `__DS_UID__` is `telemetry-influxdb`, plus bucket and device) that `install.sh` fills with sed into `grafana/dashboards/<name>.json`. Grafana picks new files up within seconds. Check every query through Grafana's `/api/ds/query` before telling the user it works.
- Alerts through ntfy (`extras/ntfy.sh`), or n8n for email and other services, to the channel the
  user chose.
- A PanelWorks panel if they want buttons or lamps at a desk or on a phone
  (`extras/panelworks.sh add <name> <form.json> <port> --controls`).
- An `install.sh` that does all of the above from `settings.env`, records each step with `explain`,
  and has `test` and `remove` commands. For `explain` (from `lib/explain.sh`, loaded by
  `lib/stack.sh`), first set `EXPLAIN_FILE=projects/<name>/generated/how-it-was-installed.md` and
  write a short header to it, as the door alarm's `install.sh` does. Otherwise the steps land in the
  stack's own `docs/how-this-was-built.md`, which `./install.sh` rewrites.

## 7. Test, with the user

First test without the device: publish what it would send over MQTT and check every reaction.
Then run the real thing with the user: "open the door now".
- Watch every hop with telemetry-mcp (`mqtt_sample`, `pipeline_check`), or with `mosquitto_sub`.
- Press the panel's buttons through its web view.
- Ask the user to confirm the alert arrived on their phone.

Then test failure: unplug the device, stop ntfy, and show what the user sees. Fix anything that
fails before moving on, and record it in the build log.

## 8. Write-up

Write `projects/<name>/how-this-project-was-built.md` (and a PDF or shared-doc copy if the user wants).
`projects/door-alarm/example/how-this-project-was-built.md` is a full example. The outline:

1. **What it does**: the brief, in two sentences.
2. **The map**: device → MQTT topic → flow → alert/panel/dashboard, with this install's names.
3. **Parts and wiring**: table, diagram, and why each part.
4. **Step by step**: from the build log: what was done, **which tool**, **why** (linked to the brief),
   and the command or setting, so they could do it again.
5. **Try it yourself**: commands to watch the device, change the alert, re-flash.
6. **If it stops working**: what to check, in order, and that `pipeline_check` will say where.
7. **What testing caught**: every bug, how it showed up, and the fix.
8. **Not built yet**: anything from the brief that is still missing, said plainly.
9. **Ideas for next time**: 2-3 small upgrades.

Finish by asking what they'd like to build next.
