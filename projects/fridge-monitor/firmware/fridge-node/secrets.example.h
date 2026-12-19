// For compiling on your own computer: copy this to secrets.h next to fridge-node.ino and fill it in.
// (On the Pi, "./manage.sh esp32 secrets" writes secrets.h for you.) secrets.h is never shared or committed.
#pragma once
#define WIFI_SSID "your-wifi-name"
#define WIFI_PASS "your-wifi-password"
#define MQTT_HOST "<the Pi's address, e.g. 192.168.1.50>"
#define MQTT_PORT 1883                       // MQTT_PORT in the stack's .env
#define MQTT_USER "device"
#define MQTT_PASS "<MQTT device password: ./manage.sh passwords>"
#define TOPIC_PREFIX "sensors"               // TOPIC_PREFIX in the stack's .env
#define DEVICE_ID "fridge1"                  // DEVICE in projects/fridge-monitor/settings.env
// #define PROBE_PIN 15                      // the probe's data pin, if not GPIO15 (D15)
