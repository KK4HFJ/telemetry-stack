# Fridge monitor: brief

## What it should do

- Watch the temperature inside a fridge with a waterproof DS18B20 probe on an ESP32. The ESP32 sits
  outside the fridge; only the probe's cable goes in (the door seal closes over a thin cable).
- **Phone alert** (ntfy) when the fridge stays **above 7 °C for 15 minutes**, and a second alert when
  it is back under the limit. A fridge normally runs at 2-5 °C; a door opened for a minute warms it
  briefly, so the 15 minutes keeps that from causing alerts.
- **Quiet alert:** a phone alert if no reading arrives for 10 minutes (power cut, Wi-Fi down, dead
  board), and one when readings come back.
- **Grafana graph:** the temperature over time with the 7 °C limit drawn as a line, the current
  temperature, and today's minimum and maximum.
- Every reading (once a minute) kept in InfluxDB.

## Settings (settings.env)

| Setting | Default | Meaning |
|---|---|---|
| `DEVICE` | `fridge1` | Device name, so topics are `<prefix>/fridge1/...` |
| `LIMIT_C` | `7` | Alert above this temperature |
| `LIMIT_MIN` | `15` | ...for this many minutes |
| `QUIET_MIN` | `10` | Alert when no reading for this long |
| `NTFY_TOPIC` | `fridge` | Phone topic |

## Hardware

- ESP32 dev board (the one on the bench), USB power from a phone charger.
- Waterproof DS18B20 probe (the user has one): bare 3-wire cable, about 6 ft (1.8 m), no adapter
  board. Red = 3V3, black = GND, yellow = GPIO 15 (D15, beside 3V3 and GND), with the 5.1 kΩ
  resistor from D15 to 3V3. Check the colours against the probe's label: a few
  makers differ.
- A pull-up on the data wire, because the bare probe has none. Any one of these:
  1. A resistor from data to 3.3 V: 4.7 kΩ is standard; anything from 2.2 kΩ to 10 kΩ works on a
     6 ft cable.
  2. The kit's DS18B20 module, which has its pull-up on its board: wire the probe's yellow to the
     module's S pin, and the module's S to the ESP32. The module's own chip then reads the room
     temperature as a bonus (the firmware tells the two apart by their serial numbers).
  3. Last resort: the ESP32's built-in pull-up. It is weak, so readings may fail on a 6 ft cable.

## Not in this version

- A buzzer at the fridge, a daily summary, a second probe for the freezer (same wire, easy to add
  later), a phone panel.

## Why it's a good second sample

It teaches the other common kind of project: a real sensor, readings over time, a threshold with a
delay, and noticing when a device goes silent. The door alarm teaches states and buttons.
