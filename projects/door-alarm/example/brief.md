# Door alarm: the brief

*From the interview, 19 Dec 2026. Every build choice must trace to a line here.*

## What it does

An ESP32 watches a door switch. When the alarm is **armed** and the door opens, your phone gets an
ntfy notification at once, and after 30 seconds the buzzer sounds unless you disarm. While
**disarmed**, openings are only logged.

## Behaviour

| State | Means | Moves to |
|---|---|---|
| Disarmed | Door openings are logged only | **Exit delay** when armed from the panel; **Armed** directly when the schedule arms |
| Exit delay (60 s) | Time to leave after arming from the panel | Armed |
| Armed | Watching | **Entry delay** when the door opens |
| Entry delay (30 s) | Phone alert already sent; time to disarm | **Alarm** if not disarmed |
| Alarm | Buzzer on, phone alerted again | Disarmed (Disarm) or Armed (Silence: buzzer off, stays armed) |

## Alerts

- **ntfy** on the phone, self-hosted on the Pi: immediate on opening while armed, again when the alarm
  sounds. The notification carries **Disarm** and **Silence buzzer** buttons.
- **Buzzer** at the door (3-pin module on the ESP32), only after the entry delay.

## Arming and disarming

- **PanelWorks phone panel**: Arm and Disarm buttons, a state lamp, door open/closed, behind the PIN.
- **Buttons on the ntfy alert**: Disarm, Silence buzzer.
- **Schedule**: armed nightly **23:00 to 06:00**, and during any event in the main Google Calendar
  whose title contains **"Away"** (n8n checks every 5 minutes). The panel overrides the schedule until
  its next change.

## History

Every open, close, arm, disarm, alarm and silence is saved to InfluxDB, with a Grafana timeline and a
"last 20 events" table.

## Hardware (on hand)

- ESP32 classic (CP2102) on a breadboard, USB-powered from the Pi
- MC-38 style door switch: two plastic halves, wired (switch half + magnet half)
- 3-pin buzzer module, **active** (tested: beeps on a steady signal), pins -, +, S on D25, D26, D27

## Not in this version

- Battery power and deep sleep; the real door (the switch screws or sticks on; the ESP32 goes in any small box) comes after the
  bench test passes.
