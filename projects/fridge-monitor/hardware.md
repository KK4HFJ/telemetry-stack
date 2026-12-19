# Fridge monitor: hardware and wiring

## Parts

| Part | Why this one | To buy one |
|---|---|---|
| ESP32 classic dev board (USB) | Wi-Fi built in, cheap; the same board as the door alarm | Any "ESP32-WROOM-32 DevKit" board |
| Waterproof DS18B20 probe, 3-wire, about 6 ft (1.8 m) cable | Steel tip goes in the fridge, the board stays outside; accurate to ±0.5 °C, works far below freezing | [DROK 2-pack waterproof DS18B20 probes](https://link.amazon/B0fzT6p52)\* **with adapter boards and 4.7 kΩ resistors**, about $10 (the adapter board has the pull-up resistor, so no extra parts are needed). Any waterproof DS18B20 probe works |
| Pull-up resistor, 4.7 kΩ (2.2-10 kΩ works) | The probe's data wire needs it, see below. Not needed with an adapter board | Included with the DROK pack; any resistor in that range |
| USB phone charger and cable | Powers the ESP32 next to the fridge | |

\* Affiliate link: the project’s author may earn a small commission if you buy through it, at no cost to you. Any equivalent part works.

## Wiring

Without an adapter board (bare probe wires, as on the first build's bench):

| Probe wire | Goes to | Why |
|---|---|---|
| Red | ESP32 **3V3** | Power for the probe (3.3 V) |
| Black | ESP32 **GND** | |
| Yellow | ESP32 **GPIO 15** (`D15`) | The data wire. D15 sits beside 3V3 and GND on most boards |
| Resistor | between **D15** and **3V3** | Holds the data wire HIGH between pulses; without it the probe reads -127 or nothing. It also keeps D15 HIGH at boot, which this pin needs |

With an adapter board: probe into its screw terminal, then the board's VCC to 3V3, GND to GND and
DAT (or S) to D15. Check the wire colours against the probe's label: a few makers differ.

Another pin: put `#define PROBE_PIN <n>` in `secrets.h`. Avoid 0, 2, 5 and 12 (boot pins that a
pull-up or the probe could upset).

## Placing it

Feed the cable through the door seal (it's thin enough to close over) and let the steel tip hang in
the middle of a shelf, not touching the back wall, which is colder. For a steadier reading, push the
tip into a small bottle of water: it then follows the food's temperature, not each door opening.
Keep the ESP32 outside the fridge, where Wi-Fi reaches.
