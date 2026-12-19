# Door alarm: hardware and wiring

## Parts

| Part | You have | Why this one | To buy one (prices from pcbparts, 18 Dec 2026) |
|---|---|---|---|
| ESP32 classic dev board (CP2102 USB) | yes, on a breadboard | Wi-Fi built in, 3.3 V inputs with internal pull-ups, cheap | Any "ESP32-WROOM-32 DevKit" board |
| Door switch, MC-38 style (switch half + magnet half, wired) | yes | A reed switch in a case made to screw onto a door and frame; no power needed, contacts close when the magnet is near | MC-38 wired door sensors, sold in packs of 4 for about $8 (for example the [DIYables 4-pack](https://link.amazon/B05ffBOUg)\*, which come with screw tabs and adhesive pads); bare reed switch: Littelfuse FLEX-14-10-15, LCSC C5440765, about $0.50 |
| Active buzzer module, 3 pins | yes (pins `-, +, S`, beeps on HIGH; it came in the [ELEGOO 37-in-1 Sensor Modules Kit](https://link.amazon/B06YumEFm)\*, about $35, which has many other sensors for later projects) | Loud enough indoors and easy to wire | Active buzzer modules with pins `GND, I/O, VCC`, sold in packs of 5 for about $7 (for example Chiffonade on Amazon). These beep on **LOW** (the board says "低电平触发", low-level trigger, and has an S8550 transistor), so they need the firmware setting below. Bare active buzzer, 3 V: HNB09A03, LCSC C96102, about $0.23 (needs a transistor) |
| Jumper wires, breadboard | yes | | |

\* Affiliate link: the project's author may earn a small commission if you buy through it, at no cost to you. Any equivalent part works.

JLCPCB/LCSC sell bare components, not ready-made door-switch kits or buzzer modules, so the kits
above are best bought from a hobby shop.

## Mounting on a real door

Nothing needs to be made or printed. Both halves of an MC-38 door switch come with screw tabs and
a self-adhesive pad: stick or screw the switch half to the frame and the magnet half to the door,
lined up and no more than about 15 mm apart when the door is shut. Run the switch's two wires to
the ESP32, which can sit in any small ESP32 or project box nearby (a ready-made ESP32 case is
fine), powered by a USB phone charger. Test the gap before fixing it: the Node-RED "door alarm" tab
(or the panel) should show "closed" with the door shut and "open" a few centimetres in.

## Wiring

### Which buzzer do you have?

Look at the pin labels and test it once: touch the signal pin to GND, then to 3.3 V, with the
power pins connected. If it beeps on GND, it is a "beeps on LOW" module.

| Module | Wire it | In `secrets.h` |
|---|---|---|
| Pins `-, +, S`, beeps on HIGH (the first build's kit module) | Plug straight into GPIO25-26-27, see the table below | nothing |
| Pins `GND, I/O, VCC`, beeps on LOW (the 5-pack above) | VCC to **3V3**, GND to **GND**, I/O to **GPIO27** | `#define BUZZER_ACTIVE_LOW 1` and `#define BUZZER_POWER_FROM_PINS 0` |

The table below is for the first kind.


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
