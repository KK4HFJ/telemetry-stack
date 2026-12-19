// For compiling on your own computer: copy this to secrets.h next to door-node.ino and fill it in.
// (On the Pi, "./manage.sh esp32 secrets" writes secrets.h for you.) secrets.h is never shared or committed.
#pragma once
#define WIFI_SSID "your-wifi-name"
#define WIFI_PASS "your-wifi-password"
#define MQTT_HOST "<the Pi's address, e.g. 192.168.1.50>"
#define MQTT_PORT 1883                       // MQTT_PORT in the stack's .env
#define MQTT_USER "device"
#define MQTT_PASS "<MQTT device password: ./manage.sh passwords>"
#define TOPIC_PREFIX "sensors"               // TOPIC_PREFIX in the stack's .env
#define DEVICE_ID "door1"                    // DEVICE in projects/door-alarm/settings.env
// Buzzer with pins GND, I/O, VCC that beeps on LOW? Uncomment both (see hardware.md):
// #define BUZZER_ACTIVE_LOW 1
// #define BUZZER_POWER_FROM_PINS 0
