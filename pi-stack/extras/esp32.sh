#!/usr/bin/env bash
# Optional ESP32 tools: flash the sample sensor firmware onto an ESP32 plugged into this computer.
#
#   extras/esp32.sh install            esptool for flashing (a few MB)
#   extras/esp32.sh install --compile  also arduino-cli and the ESP32 compiler (about 1 GB, once)
#   extras/esp32.sh ports              list USB ports that look like an ESP32
#   extras/esp32.sh secrets            write the firmware's secrets.h (Wi-Fi, MQTT login) from your settings
#   extras/esp32.sh build              compile firmware/esp32-lab-sensor (needs --compile)
#   extras/esp32.sh flash [file.bin]   flash a compiled image (default: the one build made)
#   extras/esp32.sh monitor [seconds]  show what the board prints (default 30 s)
#
# Another sketch (a project's firmware): ESP32_SKETCH=projects/<name>/firmware/<sketch> before the
# first command (it is remembered for build and flash),
# and DEVICE_ID=<name> with "secrets" to set the device name it publishes under.
#
# Port choice: set ESP32_PORT=/dev/serial/by-id/... to pick one. Otherwise only USB-serial chips used
# on ESP32 boards (CP210x, CH340/CH9102, FTDI, Espressif native USB) are considered, so a 3D printer
# or other serial device is never touched.
set -euo pipefail
cd "$(dirname "$0")/.."
STACK="$PWD"
ENV_FILE="$STACK/.env"
TOOLS="$STACK/tools"
VENV="$TOOLS/esp32-venv"
CLI="$TOOLS/bin/arduino-cli"
BUILD="$STACK/firmware/build"
FQBN="${ESP32_FQBN:-esp32:esp32:esp32}"
. "$STACK/lib/explain.sh"

die() { printf '\033[31mxx %s\033[0m\n' "$*" >&2; exit 1; }
say() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
get_env() { [ -f "$ENV_FILE" ] && grep -E "^$1=" "$ENV_FILE" | tail -1 | cut -d= -f2- || true; }
set_env() {
  touch "$ENV_FILE"; chmod 600 "$ENV_FILE"
  if grep -qE "^$1=" "$ENV_FILE"; then
    local tmp; tmp="$(mktemp)"
    awk -v k="$1" -v v="$2" 'BEGIN{FS=OFS="="} $1==k{print k"="v; next} {print}' "$ENV_FILE" >"$tmp"
    cat "$tmp" >"$ENV_FILE"; rm -f "$tmp"
  else printf '%s=%s\n' "$1" "$2" >>"$ENV_FILE"; fi
}
# Which sketch: ESP32_SKETCH=projects/<name>/firmware/<sketch> picks one and is remembered in .env,
# so build and flash afterwards use the same one. ESP32_SKETCH=firmware/esp32-lab-sensor goes back.
if [ -n "${ESP32_SKETCH:-}" ]; then set_env ESP32_SKETCH "$ESP32_SKETCH"; SKETCH="$ESP32_SKETCH"; else SKETCH="$(get_env ESP32_SKETCH)"; fi
SKETCH="${SKETCH:-firmware/esp32-lab-sensor}"
case "$SKETCH" in /*) ;; *) SKETCH="$STACK/$SKETCH" ;; esac
NAME="$(basename "$SKETCH")"
cli() { "$CLI" --config-file "$TOOLS/arduino-cli.yaml" "$@"; }

ports() {
  [ -d /dev/serial/by-id ] || return 0
  ls /dev/serial/by-id/ 2>/dev/null \
    | grep -iE 'CP210|Silicon_Labs|CH34|CH910|CH9102|1a86|wch|FTDI|FT232|Espressif|USB_JTAG' \
    | sed 's#^#/dev/serial/by-id/#' || true
}
pick_port() {
  if [ -n "${ESP32_PORT:-}" ]; then echo "$ESP32_PORT"; return; fi
  local found n; found="$(ports)"; n=$(grep -c . <<<"$found" || true)
  [ "$n" -ge 1 ] || die "No ESP32 found. Plug one in with a data USB cable, or set ESP32_PORT=/dev/..."
  [ "$n" -eq 1 ] || die "More than one possible ESP32:
$found
Choose one with ESP32_PORT=<path> $0 $*"
  echo "$found"
}

case "${1:-}" in
  install)
    say "Installing esptool"
    command -v python3 >/dev/null || die "python3 is needed: sudo apt install python3 python3-venv"
    python3 -m venv "$VENV" 2>/dev/null || die "Python venv support is missing: sudo apt install python3-venv"
    nice -n 10 "$VENV/bin/pip" install -q --upgrade esptool
    echo "esptool $("$VENV/bin/esptool" version 2>/dev/null | tail -1)"
    explain_section "ESP32 tools ($(date '+%e %b %Y' | sed 's/^ //'))" "Added by extras/esp32.sh, so you can put the sample sensor firmware on an ESP32 plugged into this computer."
    explain "Installed esptool" "pip, into a Python virtual environment (tools/esp32-venv)" \
      "esptool is Espressif's own program for writing firmware onto ESP32 chips over USB. A virtual environment is a private folder of Python packages, so nothing is installed system-wide and removing it is just deleting the folder. You were also added to the 'dialout' group, which Linux requires to use USB serial ports." \
      "python3 -m venv tools/esp32-venv
tools/esp32-venv/bin/pip install esptool" \
      "./manage.sh esp32 ports      # ESP32-style USB ports on this computer"
    if ! id -nG | grep -qw dialout; then
      echo "Adding you to the dialout group so you can use USB serial ports (log out and in once afterwards)."
      sudo usermod -aG dialout "$USER"
    fi
    if [ "${2:-}" = --compile ]; then
      say "Installing arduino-cli and the ESP32 compiler (about 1 GB, downloaded once)"
      mkdir -p "$TOOLS/bin"
      if [ ! -x "$CLI" ]; then
        curl -fsSL https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | BINDIR="$TOOLS/bin" sh
      fi
      cat >"$TOOLS/arduino-cli.yaml" <<EOF
board_manager:
  additional_urls: [https://espressif.github.io/arduino-esp32/package_esp32_index.json]
directories:
  data: $TOOLS/arduino15
  downloads: $TOOLS/arduino15/staging
  user: $TOOLS/arduino
EOF
      nice -n 19 "$CLI" --config-file "$TOOLS/arduino-cli.yaml" core update-index
      nice -n 19 "$CLI" --config-file "$TOOLS/arduino-cli.yaml" core install esp32:esp32
      nice -n 19 "$CLI" --config-file "$TOOLS/arduino-cli.yaml" lib install PubSubClient ArduinoJson OneWire DallasTemperature
      rm -rf "$TOOLS/arduino15/staging"
      explain "Installed the ESP32 compiler" "arduino-cli, the command-line version of the Arduino IDE" \
        "Firmware is written in C++ and has to be compiled for the ESP32's processor. arduino-cli downloaded Espressif's ESP32 'core' (the compiler and libraries, about 1 GB) and the libraries the sample projects use: PubSubClient (MQTT), ArduinoJson, and OneWire with DallasTemperature (for DS18B20 temperature probes). A sketch that needs another library gets it at build time. Everything lives under tools/, not in your home folder." \
        "tools/bin/arduino-cli core install esp32:esp32
tools/bin/arduino-cli lib install PubSubClient ArduinoJson OneWire DallasTemperature" ""
    else
      echo "To compile on this computer later: $0 install --compile (about 1 GB)."
      echo "Or compile in the Arduino IDE on your PC and flash the .bin here with: $0 flash file.bin"
    fi
    ;;

  ports)
    found="$(ports)"
    if [ -n "$found" ]; then echo "$found"; else echo "No ESP32-style USB serial ports found."; fi
    ;;

  secrets)
    [ -f "$ENV_FILE" ] || die "Run ./install.sh first."
    ssid="${WIFI_SSID:-$(get_env WIFI_SSID)}"; wpass="${WIFI_PASS:-$(get_env WIFI_PASS)}"
    if [ -z "$ssid" ]; then read -r -p "Wi-Fi name for the ESP32: " ssid </dev/tty; fi
    if [ -z "$wpass" ]; then read -r -s -p "Wi-Fi password: " wpass </dev/tty; echo; fi
    [ -n "$ssid" ] || die "A Wi-Fi name is needed."
    set_env WIFI_SSID "$ssid"; set_env WIFI_PASS "$wpass"
    ota="$(get_env ESP32_OTA_PASS)"
    [ -n "$ota" ] || { ota="$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 16 || true)"; set_env ESP32_OTA_PASS "$ota"; }
    host="${MQTT_HOST:-$(hostname -I | awk '{print $1}')}"
    esc() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }
    devline=""; [ -n "${DEVICE_ID:-}" ] && devline="#define DEVICE_ID \"$DEVICE_ID\""
    umask 077
    cat >"$SKETCH/secrets.h" <<EOF
// Written by extras/esp32.sh from .env. Don't share this file.
#pragma once
#define WIFI_SSID "$(esc "$ssid")"
#define WIFI_PASS "$(esc "$wpass")"
#define MQTT_HOST "$host"
#define MQTT_PORT $(get_env MQTT_PORT)
#define MQTT_USER "device"
#define MQTT_PASS "$(get_env MQTT_DEVICE_PASSWORD)"
#define OTA_PASS  "$ota"
#define TOPIC_PREFIX "$(get_env TOPIC_PREFIX)"
$devline
EOF
    echo "Wrote $SKETCH/secrets.h (Wi-Fi $ssid, broker $host:$(get_env MQTT_PORT), topics $(get_env TOPIC_PREFIX)/<device>/env)"
    explain "Wrote the firmware's secrets.h" "extras/esp32.sh, from your .env" \
      "The firmware needs to know your Wi-Fi, where the MQTT broker is ($host port $(get_env MQTT_PORT)) and its login ('device'). Those go in ${SKETCH#$STACK/}/secrets.h, which is compiled into the firmware. It is readable only by you and is never included in the package, because it holds your Wi-Fi password. The board will publish to $(get_env TOPIC_PREFIX)/<its-name>/env, which the Node-RED 'Sensors' flow already listens to." \
      "./manage.sh esp32 secrets" ""
    ;;

  build)
    [ -x "$CLI" ] || die "The compiler isn't installed: $0 install --compile (about 1 GB). Or compile on your PC and use: $0 flash file.bin"
    [ -f "$SKETCH/secrets.h" ] || "$0" secrets
    # libraries: install any the sketch #includes that are missing (the header name is the library name,
    # except a few that differ); anything else, install with tools/bin/arduino-cli lib install <name>
    for h in $(grep -ho "^#include *<[A-Za-z0-9_]*\.h>" "$SKETCH"/*.ino | sed "s/.*<//; s/\.h>//" | sort -u); do
      case "$h" in WiFi|Arduino|Wire|SPI|Preferences|ArduinoOTA|ESPmDNS|WebServer|HTTPClient|Update|esp_*) continue ;; esac
      "$CLI" --config-file "$TOOLS/arduino-cli.yaml" lib list 2>/dev/null | grep -q "^$h " && continue
      say "Installing the library $h, which the sketch uses"
      nice -n 19 "$CLI" --config-file "$TOOLS/arduino-cli.yaml" lib install "$h" || echo "Could not install $h by that name: search with tools/bin/arduino-cli lib search $h"
    done
    say "Compiling (a few minutes the first time)"
    nice -n 19 "$CLI" --config-file "$TOOLS/arduino-cli.yaml" compile --fqbn "$FQBN" --output-dir "$BUILD" "$SKETCH" | grep -E "Sketch uses|rror" || true
    [ -f "$BUILD/$NAME.ino.merged.bin" ] || die "Compile failed."
    chmod 600 "$BUILD"/*.bin   # the image contains your Wi-Fi password
    echo "Built $BUILD/$NAME.ino.merged.bin"
    explain "Compiled the firmware" "arduino-cli compile" \
      "Compiling turns ${SKETCH#$STACK/}/$NAME.ino into a binary image the chip runs. The 'merged' .bin holds everything the chip needs (bootloader, partition table and the program), so it's written to address 0x0 in one go." \
      "tools/bin/arduino-cli compile --fqbn $FQBN --output-dir ${BUILD#$STACK/} ${SKETCH#$STACK/}" ""
    ;;

  flash)
    bin="${2:-$BUILD/$NAME.ino.merged.bin}"
    [ -f "$bin" ] || die "No firmware image at $bin. Build one ($0 build) or give a .bin file."
    [ -x "$VENV/bin/esptool" ] || die "esptool isn't installed: $0 install"
    port="$(pick_port flash "${2:-}")"
    say "Flashing $(basename "$bin") to $port"
    case "$bin" in
      *merged*) addr=0x0 ;;
      *) addr="${ESP32_FLASH_ADDR:-0x10000}"; echo "Not a merged image; writing the app at $addr (set ESP32_FLASH_ADDR to change)." ;;
    esac
    log="$(mktemp)"
    if "$VENV/bin/esptool" --port "$port" --baud 460800 write-flash "$addr" "$bin" >"$log" 2>&1 \
       && grep -q "Hash of data verified" "$log"; then
      grep -E "Chip is|Detected|Wrote|verified|resetting" "$log" || true; rm -f "$log"
      echo "Flashed. Watch it start with: $0 monitor"
      explain "Flashed an ESP32" "esptool write-flash" \
      "esptool reset the board into its download mode (using the USB chip's control lines), wrote $(basename "$bin") at $addr, checked it by reading it back (the hash), then reset the board to run it. It picked $port because ESP32 boards use that kind of USB chip; other serial devices, such as a 3D printer, are never chosen automatically." \
      "tools/esp32-venv/bin/esptool --port $port --baud 460800 write-flash $addr $(basename "$bin")" \
      "./manage.sh esp32 monitor     # see it join Wi-Fi and MQTT"
    else
      tail -15 "$log"; rm -f "$log"
      die "Flashing failed (see above). Check the cable, close anything else using the port, or hold BOOT while it connects."
    fi
    ;;

  monitor)
    [ -x "$VENV/bin/python" ] || die "esptool isn't installed: $0 install"
    port="$(pick_port monitor)"
    secs="${2:-30}"
    say "Reading $port for $secs s (resets the board first)"
    "$VENV/bin/python" - "$port" "$secs" <<'EOF'
import sys, time, serial
port, secs = sys.argv[1], float(sys.argv[2])
p = serial.Serial(port, 115200, timeout=0.5)
p.dtr = False; p.rts = True; time.sleep(0.1); p.rts = False
end = time.time() + secs
while time.time() < end:
    line = p.readline().decode(errors="replace").rstrip()
    if line and not line.startswith(("ets ", "rst:", "configsip", "clk_drv", "mode:", "load:", "entry ", "ho ")):
        print(line, flush=True)
EOF
    ;;

  *) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
