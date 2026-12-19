# Fridge monitor: hardware and wiring

## Parts

| Part | Why this one | To buy one |
|---|---|---|
| ESP32 classic dev board (USB) | Wi-Fi built in, cheap; the same board as the door alarm | Any "ESP32-WROOM-32 DevKit" board |
| Waterproof DS18B20 probe, 3-wire, about 6 ft (1.8 m) cable | Steel tip goes in the fridge, the board stays outside; accurate to ±0.5 °C, works far below freezing | [DROK 2-pack waterproof DS18B20 probes](https://link.amazon/B0fzT6p52)\* **with adapter boards and 4.7 kΩ resistors**, about $10 (the adapter board has the pull-up resistor, so no extra parts are needed). Any waterproof DS18B20 probe works |
| Pull-up resistor, 4.7 kΩ (2.2-10 kΩ works) | The probe's data wire needs it, see below. Not needed with an adapter board | Included with the DROK pack; any resistor in that range |
| Breadboard and a few jumper wires (male-to-male) | Joins the probe, the resistor and the ESP32 without soldering | Any "830-point breadboard" kit with jumpers. Lever connectors (Wago 221) also work for the bare probe wires |
| USB phone charger and cable | Powers the ESP32 next to the fridge | |

\* Affiliate link: the project’s author may earn a small commission if you buy through it, at no cost to you. Any equivalent part works.

## Wiring

Without an adapter board (bare probe wires, as on the first build's bench):

| Probe wire | Goes to | Why |
|---|---|---|
| Red | ESP32 **3V3** | Power for the probe (3.3 V) |
| Black | ESP32 **GND** | |
| Yellow | ESP32 **GPIO 15** | The data wire. Its label differs by board: `D15`, `IO15`, `G15` or just `15`. On 30-pin boards it sits beside 3V3 and GND; on 38-pin boards it's at the other end, which is fine |
| Resistor | between **D15** and **3V3** | Holds the data wire HIGH between pulses; without it the probe reads -127 or nothing. It also keeps D15 HIGH at boot, which this pin needs |

**Making the joints without soldering.** Push the ESP32 into the breadboard so it straddles the
centre gap (a 30-pin board leaves one free row of holes on each side; a wider board may leave
none on one side, so use the side that has them). Each short row of 5 holes is joined inside.
So:
- plug the yellow probe wire, one resistor leg and a jumper to GPIO 15 into **one row**;
- the red wire, the other resistor leg and a jumper to 3V3 into **another row**;
- the black wire and a jumper to GND into a third.

Stranded probe wires are floppy: twist each one tight, or tin it with a dab of solder if you have
an iron, or clamp each joint in a lever connector instead of the breadboard. With the DROK-style
adapter board none of this is needed: its screw terminal takes the bare wires.

With an adapter board: probe into its screw terminal, then the board's VCC to 3V3, GND to GND and
DAT (or S) to D15. Check the wire colours against the probe's label: a few makers differ.

Another pin: put `#define PROBE_PIN <n>` in `secrets.h`. Avoid 0, 2, 5 and 12 (boot pins that a
pull-up or the probe could upset).

## Compile on your computer (instead of on the Pi)

The Pi can compile the firmware (`./manage.sh esp32 install --compile`, about 1 GB once). To save
that download, use the Arduino IDE on your own computer instead:

1. **File → Preferences → Additional boards manager URLs:**
   `https://espressif.github.io/arduino-esp32/package_esp32_index.json`, then **Tools → Board →
   Boards Manager**, install **esp32 by Espressif**.
2. **Tools → Manage Libraries:** install **OneWire**, **DallasTemperature**, **PubSubClient** and
   **ArduinoJson** (version 7).
3. Open `firmware/fridge-node/fridge-node.ino`. Copy `secrets.example.h` to `secrets.h` beside it
   and fill it in: your Wi-Fi, the Pi's address, the MQTT `device` password (`./manage.sh passwords`
   on the Pi), your topic prefix (`TOPIC_PREFIX` in the stack's `.env`, `sensors` by default) and
   `DEVICE_ID` (the same as `DEVICE` in `settings.env`).
4. **Tools → Board → ESP32 Dev Module**, then **Sketch → Export Compiled Binary**.
5. Copy the `fridge-node.ino.merged.bin` it writes (in the sketch's `build` folder) to the Pi, plug
   the ESP32 into the Pi and run `./manage.sh esp32 flash fridge-node.ino.merged.bin`.
   (Or plug the ESP32 into your computer and use **Sketch → Upload**.)

`secrets.h` holds your Wi-Fi password: don't share it or the .bin.

## Flash at the Pi, then move it

Flash with the ESP32 plugged into the Pi (or your computer). Then unplug it and move it to the
kitchen on any USB phone charger: it remembers its settings and finds the Wi-Fi and the Pi by
itself. To check it arrived: the Grafana dashboard's **Now** panel updates within a minute.

## Placing it

Feed the cable through the door seal (it's thin enough to close over) and let the steel tip hang in
the middle of a shelf, not touching the back wall, which is colder. For a steadier reading, push the
tip into a small bottle of water: it then follows the food's temperature, not each door opening.
Keep the ESP32 outside the fridge, where Wi-Fi reaches.
