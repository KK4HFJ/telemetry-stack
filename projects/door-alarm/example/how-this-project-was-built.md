# How this project was built: the door alarm

> **A worked example.** This is the record of the first build, on a lab Pi whose topics start with
> `lab/`. On your stack they start with your own prefix (`sensors/` unless you changed it), and the
> project is installed by `install.sh` with your `settings.env`, so some paths below differ.
> Your own build gets its own write-up like this one.

*Built on 19 December 2026, on a bench, in about 3½ hours of back and forth. Everything below
comes from `build-log.md`, which recorded each step as it happened. No passwords, PINs or keys
appear here: where you need one, this page says which file it is in.*

## 1. What it does

An ESP32 watches a door switch. When the alarm is **armed** and the door opens, your phone gets
an alert straight away, and 30 seconds later a buzzer sounds unless someone disarms it. While
**disarmed**, openings are only logged.

You can arm and disarm it four ways:
- from a panel on your phone or laptop
- from buttons on the phone alert itself
- by a nightly schedule
- by an "Away" event in your Google Calendar

The full wish list from the interview is in `brief.md`.

## 2. The map

Every piece talks to every other piece through one message board: **MQTT** (the Mosquitto broker
on the Pi). A device or program *publishes* a message on a *topic*, a name like
`lab/door1/door`, and anything *subscribed* to that topic receives it. Nothing talks to anything
else directly, which is why each piece could be built and tested on its own.

```
 ESP32 (door switch + buzzer)
   │  publishes lab/door1/door = open|closed       ◄── lab/door1/buzzer/set = on|off|pulse|chirp
   ▼
 Mosquitto (MQTT broker on the Pi)
   │
   ▼
 Node-RED, tab "door alarm" ─────────────────────────────────────────────┐
   • alarm logic: the five states, the delays, what to do                │
   • door log ──────────────────────► InfluxDB  (bucket panelworks,     │
   • schedule (23:00-06:00 + Away)                 measurement door_events)
   • away check: every 5 min asks n8n ◄── n8n reads Google Calendar     │
   • button reader: every 2 s asks ntfy                                  │
   │                                                                     │
   ├─► ntfy (push server on the Pi) ──► the ntfy app on your phone ─────┘
   │                                     (Disarm / Silence buttons send back through ntfy)
   └─► lab/door1/alarm/state ──► PanelWorks panel (web page, PIN) ──► lab/door1/alarm/set
```

**The topics, in one table:**

| Topic | Who publishes | What it carries |
|---|---|---|
| `lab/door1/door` | ESP32 | `open` / `closed` (saved by the broker, "retained") |
| `lab/door1/status` | ESP32 (and the broker, if it vanishes) | `online` / `offline` |
| `lab/door1/buzzer/set` | alarm logic | `on`, `off`, `pulse`, `chirp` |
| `lab/door1/alarm/set` | panel, phone buttons, schedule | `arm`, `arm_now`, `disarm`, `silence`, plus `:who` |
| `lab/door1/alarm/state` | alarm logic | `disarmed`, `exit_delay`, `armed`, `entry_delay`, `alarm` |
| `lab/door1/alarm/ends` | alarm logic | when the running delay ends (for the panel's countdown) |
| `lab/door1/schedule/away` | away check | `on` / `off` from the calendar |

## 3. Parts and wiring

| Part | Why this one |
|---|---|
| ESP32 classic dev board (USB, CP2102) | Wi-Fi built in; its inputs have built-in pull-up resistors, so the switch needs no extra parts |
| Door switch, MC-38 style (switch half with wires + magnet half) | A reed switch in a case made to screw onto a door and frame. It needs no power: the magnet closes it |
| 3-pin buzzer module, pins `-  +  S` | Loud enough for a bench. Turned out to be an *active* buzzer (it beeps by itself when switched on) |

| ESP32 pin | Goes to | Why |
|---|---|---|
| **D4** | door switch, either wire | Safe at boot (pins 0, 2, 5, 12, 15 change how the ESP32 starts) |
| **GND** | door switch, other wire | Magnet near → switch closed → D4 reads LOW → "closed". A cut wire reads as "open", so it fails safe |
| **D25** | buzzer `-` | The module plugs straight into three pins in a row; D25 is set LOW, so it acts as ground |
| **D26** | buzzer `+` | Set HIGH at maximum drive, so it acts as a 3.3 V supply |
| **D27** | buzzer `S` | The on/off signal |

Using GPIO pins as power is fine on a bench, but a pin is near its limit there. On a real door,
wire the buzzer to the proper **3V3** and **GND** pins instead (see `hardware.md`).

## 4. Step by step

Each step names the tool used and why, so you could do it again.

### Interview → brief (13:16-13:24)
Eight questions, one at a time:
- what the alarm is for
- how it should tell you
- how you arm it
- the schedule and the delays
- what to remember
- where it lives
- what parts you already have

The answers became `brief.md`, and nothing was built until you said "Brief looks right".
**Why:** every later choice had to trace back to something you asked for.

### Hardware (13:27)
**Tool: pcbparts.** It checked your parts and found buyable equivalents (for example the LCSC
part numbers for a reed switch and an active buzzer), so someone without your parts box can build
this too. The wiring stayed a table, not a schematic: five wires on a breadboard don't need a CAD
drawing yet.

### Assembly: test each wire before writing the real firmware (13:29-13:43)
**Tools: arduino-cli** compiled a tiny test program on the laptop, and **esptool** flashed it
from the Pi over USB. The ESP32's toolchain is about 1 GB, so it stays on the laptop and only the
small firmware file travels to the Pi.

- **Door switch:** you moved the magnet and the ESP32 reported each move. That was four clean
  cycles and no "bounce" (the jitter a mechanical contact can make).
- **Buzzer:** the test played one second of steady signal, then one second of a tone. You heard
  both, so it's an active buzzer, and plain on/off is enough to drive it.

To flash a firmware file from the Pi yourself:
```sh
ESP32_SKETCH=projects/door-alarm/firmware/door-node ./manage.sh esp32 flash
```

### Firmware: the ESP32 only reports and obeys (13:46)
`firmware/door-node/door-node.ino`:
- **Door reports:** it publishes the door state on every change (filtered for 50 ms so contact
  jitter is ignored).
- **Online/offline:** it says `online` when it connects. It also leaves a "last will" with the
  broker, so the broker announces `offline` for it if it drops off Wi-Fi.
- **Buzzer:** it obeys buzzer commands, and switches the buzzer off by itself after 3 minutes as a
  safety cut-off.

**Why so little logic on the ESP32?** The rules (armed, delays, schedule) live in Node-RED, where
you can read and change them without re-flashing anything.

**Check:** the stack's own tool, **telemetry-mcp**, read the topics from the Pi's side and saw
`online`, the door state and the buzzer state. A `chirp` sent from the laptop gave two beeps.

### Door log (13:51)
**Tool: Node-RED** (through its Admin API, the same thing as dragging nodes in the editor). A
small flow turns every door message into a row in **InfluxDB**, a database built for timestamped
readings. telemetry-mcp then read your magnet test back from the database: four cycles, in order.

### Phone alerts: ntfy (13:54-14:02)
**Tool: ntfy**, a push-notification server, running as a small container on the Pi, so nothing
goes through anyone else's cloud. It refuses everyone by default. There are three logins, each
allowed only what it needs:

| Login | Allowed to | Used by |
|---|---|---|
| `phone` | read the `door-alarm` topic | the ntfy app on your phone |
| `alarm` | send to `door-alarm`, read `door-alarm-cmd` | Node-RED |
| `button` (a token) | send to `door-alarm-cmd` only | the buttons inside the alerts |

The passwords are in the stack's `.env`, which only your user can read (`./manage.sh passwords` shows them).

### The alarm logic (14:02)
`nodered/alarm-logic.js` is a single Node-RED function holding the whole state machine, so you can
read it top to bottom:

```
disarmed ──arm──► exit delay (60 s) ──► armed ──door opens──► entry delay (30 s) ──► ALARM
    ▲                                    ▲                       │                  │
    └────────────── disarm ──────────────┴───── silence (from ALARM) ────────────────┘
```

It also warns your phone if the door sensor goes offline while armed, because a dead sensor
would otherwise leave the alarm silently blind.

### Buttons on the alert (14:11)
An ntfy alert can carry buttons that make your phone send a web request. Your phone can't reach
Node-RED directly, so the buttons send the command to ntfy, on topic `door-alarm-cmd`, and
Node-RED collects it every 2 seconds. Each button carries the time its alert was made, and presses
on alerts more than 30 minutes old are ignored. That way an old notification can't disarm the
house days later.

### The panel (14:22-14:29)
**Tool: PanelWorks.** The form is described in `panel/DoorAlarm.json`:
- **Display:** a lamp whose colour follows `alarm/state`, the door state and the sensor state.
- **Buttons:** three of them, each sending a command to `alarm/set`.
- **Code:** `DoorAlarm.py` only does two things: the "Recent events" list, and the countdown on
  the Arm and Disarm buttons, which you asked for after trying it.

The Pi has no screen, so PanelWorks runs behind an invisible one (`xvfb`) and serves the panel as
a web page. That page is at `http://<pi>:8091` (the `PANEL_PORT` setting), and `./manage.sh passwords` shows the PIN.
It starts at boot from your user's crontab.

### Schedule and calendar (14:30-14:41)
`nodered/schedule.js` checks once a minute whether the alarm *should* be armed: between 23:00 and
06:00, or while you're Away. It only sends a command when that answer changes, so a button press
wins until the next change.

The calendar part:
- Your **n8n** (the workflow tool, here on your server) already had a read-only Google Calendar
  login, but it can't reach the Pi.
- So the Pi asks n8n every 5 minutes. n8n answers only `on` or `off`, and no event details leave
  it.
- The tested path: an "Away test" event armed the alarm, and deleting the event disarmed it.

For a new user, `AGENTS.md` recommends running n8n on the Pi itself, and explains three other
ways.

## 5. What testing caught

Every piece was tested by a script before you tried it, then by you. Testing found four real
problems, which is the point of testing:

| Problem | How it showed up | Fix |
|---|---|---|
| Every door move logged twice | The door log after the first automated test | Two Node-RED subscriptions overlapped (`lab/+/door` and `lab/door1/+`). Now there's one subscription, split by topic |
| Phone alerts stopped after about 2 minutes | **You** noticed the missing "Armed" alert | The 2-second button check used up ntfy's request limit, which then refused the alarm's alerts too. The Pi is now exempt from the limit. A safeguard was added as well: failed alerts are retried, logged as `alert_failed`, and reported once ntfy is back |
| n8n refused the Pi | 403 "user agent matches a bot" | n8n's "Ignore Bots" option treated Node-RED's web client as a bot, so it was turned off. The random key in the address is the protection |
| The panel's restart script stopped the command that started it | A dropped SSH session | Its `pkill` pattern matched its own caller. It was made precise |

## 6. Try it yourself

| To... | Do this |
|---|---|
| See the logic | Open Node-RED, then the **door alarm** tab. Each function node shows its state underneath it |
| Watch the door live | `mosquitto_sub -h <pi> -u <user> -P <pass> -t 'lab/door1/#' -v` |
| Arm with a short exit delay | Publish `arm:me:20` to `lab/door1/alarm/set` |
| Change the delays or the night hours | Edit `settings.env`, then run `projects/door-alarm/install.sh` again |
| Change the panel | Edit `panel/DoorAlarm.json` (or open it in the PanelWorks designer), then run `install.sh` again |
| See the history | Ask the AI to run `flux_query` on `door_events`, or query it in InfluxDB's Data Explorer |
| Test it | `projects/door-alarm/install.sh test` arms and disarms once; your phone gets both alerts |

## 7. If it stops working

Check in this order:
1. **Is the ESP32 online?** The panel shows "Sensor: online". If it says offline, check its USB
   power and Wi-Fi.
2. **Is the door reaching the Pi?** Ask the AI to run `pipeline_check` on `door_events`. It names
   the stage where data stops.
3. **Is Node-RED running the logic?** The "alarm logic" node's status shows the current state.
4. **Are alerts getting out?** The "alert delivery check" node turns red and counts lost alerts.
   Check the ntfy container with `docker ps | grep ntfy`.
5. **Is the calendar check working?** The "away check" node shows its last answer and time. After
   30 minutes of failures it sends your phone one note.

## 7b. Looking back: the Grafana dashboard

The brief asked for a door log you could look back through. The log was already in InfluxDB (every
open, close, arm and disarm, as measurement `door_events`), so the last step was a view of it in
Grafana, the stack's graphing tool.

- **Why a file instead of clicking it together:** Grafana's login for telemetry-mcp is a read-only
  Viewer and can't create dashboards. Grafana also reads dashboards from files in
  `grafana/dashboards/`, so the dashboard became a file, `grafana/door-alarm.json`, with blanks
  for your bucket and device name. `install.sh` fills them in with `sed`, and Grafana notices the
  new file within seconds.
- **What's on it:** the alarm and the door right now, how many times the door opened in the chosen
  time range, a timeline of both (each coloured bar is one state, and its width is how long it
  lasted), and the last 20 events with who armed or disarmed (panel, phone, schedule, calendar).
- **The tool behind each panel is Flux,** InfluxDB's query language. Open a panel, choose Edit, and
  you can read it step by step: which bucket, which time range, keep only `door_events` for this
  device, then sort, count or keep the last one.
- **How it was tested:** each query was run through Grafana itself (not just InfluxDB) on the lab's
  real log and on a fresh stack where an arm → door → disarm cycle was simulated. That caught two
  event names the table had no label for (sensor offline and back online).

## 8. Not built yet

- **The real door:** the switch and magnet just screw or stick on (they come with tabs and
  adhesive pads), and the ESP32 goes in any small box with a USB charger. Left to do: the buzzer on real power pins,
  and a check of Wi-Fi strength at the door.

## 9. Ideas for next time

- **A second door or a window:** flash the same firmware with `DEVICE_ID "door2"`. The topics
  then become `lab/door2/...`, and the alarm logic needs only its device name changed.
- **A keypad or RFID tag at the door,** so you can disarm without a phone.
- **A battery version** that sleeps between door movements, so it can go where there's no socket.

---

What would you like to build next?
