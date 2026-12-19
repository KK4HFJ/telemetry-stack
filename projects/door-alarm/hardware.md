# Door alarm: hardware and wiring

## Parts

| Part | You have | Why this one | To buy one (prices from pcbparts, 18 Dec 2026) |
|---|---|---|---|
| ESP32 classic dev board (CP2102 USB) | yes, on a breadboard | Wi-Fi built in, 3.3 V inputs with internal pull-ups, cheap | Any "ESP32-WROOM-32 DevKit" board |
| Door switch, MC-38 style (switch half + magnet half, wired) | yes | A reed switch in a case made to screw onto a door and frame; no power needed, contacts close when the magnet is near | Hobby shops sell MC-38 kits; bare reed switch: Littelfuse FLEX-14-10-15, LCSC C5440765, about $0.50 |
| 3-pin buzzer module (VCC, GND, I/O) | yes | Loud enough on the bench and easy to wire | Bare active buzzer, 3 V: HNB09A03, LCSC C96102, about $0.23 (needs a transistor if not on a module) |
| Jumper wires, breadboard | yes | | |

JLCPCB/LCSC sell bare components, not ready-made door-switch kits or buzzer modules, so the kits
above are best bought from a hobby shop.

## Wiring

| From (ESP32 board) | To | Why |
|---|---|---|
| **GPIO 4** (silkscreen `D4` or `4`) | Door switch, either wire | An input pin that's safe at boot (not one of the ESP32's strapping pins 0, 2, 5, 12, 15) |
| **GND** | Door switch, other wire | Magnet near = switch closed = pin pulled to GND = reads LOW = **door closed**. The ESP32's internal pull-up holds the pin HIGH when the switch opens, so no resistor is needed |
| **GPIO 25** (`D25`) | Buzzer **-** | Plugged straight in, no wires. Set LOW in firmware, it acts as the buzzer's ground |
| **GPIO 26** (`D26`) | Buzzer **+** | Set HIGH at the strongest drive (about 40 mA), it powers the buzzer with 3.3 V |
| **GPIO 27** (`D27`) | Buzzer **S** | The signal: steady for an active buzzer, a tone for a passive one |

Why GPIOs instead of the real 3V3 and GND pins: the module's pins are `-, +, S` side by side, and it
plugs straight into D25-D26-D27, which aren't boot-sensitive pins. The 3V3-GND-D15 corner of the board
would put + and - the wrong way round. A pin is comfortable up to about 20 mA and a buzzer draws up to
about 30 mA while sounding, so this is fine for a bench and an alarm that rarely sounds; for the
permanent door version, use the real 3V3 and GND pins with short wires.
If the module goes in back to front, only - and S swap (+ stays in the middle): it stays silent, but
nothing is damaged.

Fail-safe by design: if a door-switch wire is cut, the pin reads HIGH, which looks like "door open",
so cutting the wire sets the alarm off instead of silencing it.
