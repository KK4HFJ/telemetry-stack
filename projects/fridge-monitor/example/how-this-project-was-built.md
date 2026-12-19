# How this project was built: the fridge monitor

> **A worked example.** This is the record of the first build, on a lab Pi whose topics start with
> `lab/`. On your stack they start with your own prefix (`sensors/` unless you changed it), and the
> project is installed by `install.sh` with your `settings.env`, so some names below differ.
> Your own build gets its own write-up like this one.

*Built on 19 December 2026, on a bench with no fridge, in about an hour. Everything below comes
from `build-log.md`, which recorded each step as it happened. No passwords or keys appear here.*

## 1. What it does

A waterproof temperature probe sits inside the fridge; its cable runs out under the door seal to
an ESP32 outside. Once a minute the ESP32 sends the temperature to the Pi. Your phone gets:

- **"too warm"** when the fridge stays above **7 °C for 15 minutes** (a door opened for a minute
  warms it briefly, and the 15 minutes keeps that from waking you)
- **"back to normal"** when it's under the limit again
- **"no readings"** when nothing has arrived for **10 minutes** (power cut, Wi-Fi, a dead board),
  and **"readings are back"** when it recovers
- **"probe not reading"** when the ESP32 is on but the probe isn't answering

A Grafana dashboard shows the temperature over time with the limit as a red line, the
temperature now, today's lowest and highest, and every alert that was sent.

## 2. The map

```
 probe (DS18B20) ── 3 wires ── ESP32
                                 │  publishes lab/fridge1/env = {"temp_c":4.3,...} every minute
                                 │  and lab/fridge1/status = online | offline | probe-error
                                 ▼
                         Mosquitto (MQTT on the Pi)
                         │                         │
                         ▼                         ▼
   Node-RED, the stack's starter flow      Node-RED, tab "fridge monitor"
   writes every reading to InfluxDB        fridge logic: the limit, the wait,
   (measurement env)                       the quiet timer → ntfy → your phone
                         │                 and a log of each alert (fridge_events)
                         ▼                         │
                     InfluxDB  ◄───────────────────┘
                         │
                         ▼
                     Grafana dashboard "Fridge (fridge1)"
```

The ESP32 only measures. Every number you might want to change (the limit, the wait, the quiet
time) lives in `settings.env` on the Pi. Change one, run `install.sh` again, and no reflashing is
needed.

## 3. The interview

The questions, and why they mattered:

| Question | Answer | Why it was asked |
|---|---|---|
| Fridge or freezer? | Fridge | Sets the limit: a fridge runs at 2-5 °C, a freezer at about -18 °C |
| Which sensor? | Waterproof DS18B20 probe (already owned) | A sealed steel tip survives the damp; the cable lets the board stay outside |
| What should happen? | Phone alert past a limit, plus "back to normal" | You want to know when to act, and when you can stop worrying |
| How warm, for how long? | Above 7 °C for 15 minutes | Above 7-8 °C food spoils faster; 15 minutes ignores door openings |
| Alert if it goes quiet? | Yes, after 10 minutes | A monitor that died silently is worse than none |
| A graph? | Yes, with the limit line | To see how the fridge behaves day to day |

## 4. Hardware

| Part | Notes |
|---|---|
| ESP32 dev board | Any classic ESP32 |
| Waterproof DS18B20 probe, 3 wires, 6 ft | Red = power, black = ground, yellow = data |
| A 4.7 kΩ resistor (a 5.1 kΩ was used) | The *pull-up*: see below |

**Wiring:** red to 3V3, black to GND, yellow to D15, and the resistor from D15 to 3V3.

Two lessons from this step:

- **The pull-up resistor.** The DS18B20 talks on one data wire that something must hold "high"
  when nobody is talking. Without the resistor the ESP32 reads -127 °C (no probe found). Anything
  from 2.2 to 10 kΩ works; 5.1 kΩ was what was in the drawer. Kits that come with a small adapter
  board have the resistor on the board.
- **Choosing the pin.** D15 was picked because it sits right beside 3V3 and GND, so the wiring is
  short. D15 is a *strapping pin*: the ESP32 checks it at power-up. It must be high then, and the
  pull-up resistor makes sure it is, so it's a good choice here (it wouldn't be for a switch that
  pulls it low).

## 5. Firmware

`firmware/fridge-node/fridge-node.ino` reads the probe every 60 seconds and publishes JSON. It
throws away readings that can't be real: **-127** (probe not found), **85** (the value a DS18B20
reports if it lost power mid-reading) and anything outside -55 to 125 °C. If the probe stops
answering, the status turns to `probe-error` so the Pi can tell you. If the ESP32 itself loses
power, the broker publishes `offline` for it (MQTT's *last will*).

It also listens for commands on `lab/fridge1/cmd`: `now` (read at once), `interval:15` (read every
15 seconds, used for the bench test) and `reboot`.

Because it publishes on `<prefix>/<device>/env`, the stack's starter flow logs every reading with
nothing added: that's why there's no "save to database" step in this project.

## 6. The backend: Node-RED

The tab **"fridge monitor"** has three inputs (readings, the device status, a tick every 30
seconds) feeding one function, **"fridge logic"**. It remembers:

- the last temperature and when it arrived
- **when the temperature first went over the limit** (not just *that* it's over)
- which alerts are already out, so each is sent once

On every message it asks: *has it been over the limit for 15 minutes?* → "too warm". *Is a reading
back under?* → "back to normal". On the tick only: *has nothing arrived for 10 minutes?* → "no
readings". Alerts go to ntfy with an HTTP request; each one is also written to InfluxDB
(`fridge_events`) so the dashboard can list them.

## 7. Testing without a fridge

1. **A simulation first** (`scripts/fridge-sim.mjs`, in the GitHub repository): pretend readings
   of 3.8 °C, then 9.2 °C, then cold again, then silence. With the wait shortened to 1 minute and
   the quiet time to 2, the whole cycle takes 5 minutes.
2. **The real probe:** the desk was at 26 °C, which is a "broken fridge". Ice water was the
   "working fridge"; a hand warmed it up again.

### What testing caught

| What happened | Why | The fix |
|---|---|---|
| The first simulation got only a "no readings" alert, with no last temperature | Node-RED had lost its MQTT connection: the lab's connections were tied to a test tab that had been switched off earlier | Shared the connections between all tabs again. Lesson: a "no readings" alert with no reading at all means the input is broken, not the logic |
| "Too warm" never came in one test | The 1-minute wait was only checked every 30 s, and the reading dropped back first | The wait is now checked on every reading too |
| The alerts table showed 0.0 °C for "no readings" | That event had no temperature | Every event now carries the last known temperature |
| A cold bottle on the probe cooled it from 26 to 20 °C in two minutes, and slowing | Air and a thin contact carry heat poorly | Ice water reached 6.8 °C in one 15-second reading. In a real fridge, the probe tip in a small bottle of water gives steadier readings for the same reason |

## 8. Changing it later

- A different limit or wait: edit `settings.env`, run `projects/fridge-monitor/install.sh`.
- A freezer: `LIMIT_C=-12`, `LIMIT_MIN=10`.
- A second fridge: copy the project folder, set `DEVICE=fridge2` in the copy's `settings.env` and run its `install.sh` (it gets its own Node-RED tab and dashboard), and flash another board with `DEVICE_ID "fridge2"`.

## Skills you used

MQTT topics and JSON messages; a real sensor library (OneWire, DallasTemperature); rejecting bad
readings; a threshold with a delay and a recovery message; a watchdog for a silent sensor; phone
alerts with ntfy; a Grafana graph with a threshold line; testing with a simulation before the
real hardware.
