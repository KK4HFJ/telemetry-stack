/*
 * fridge-node: the fridge monitor's ESP32. It reads a DS18B20 probe and reports the temperature;
 * the alert logic runs in Node-RED, so limits change without reflashing.
 *
 * MQTT (<p> = TOPIC_PREFIX, <id> = DEVICE_ID):
 *   <p>/<id>/env       {"temp_c":4.31,"rssi":-61,"uptime_s":3600}   every 60 s (the stack logs it)
 *   <p>/<id>/status    online | offline | probe-error               retained; offline is the last will
 *   <p>/<id>/cmd       interval:<sec> (5-3600) | now (read and send at once) | reboot
 *
 * Wiring: probe red to 3V3, black to GND, yellow to GPIO15 (D15), and a pull-up resistor
 * (4.7 kΩ standard; 2.2-10 kΩ works) from D15 to 3V3. GPIO15 must be HIGH at boot, which the
 * pull-up guarantees. Another pin: #define PROBE_PIN <n> in secrets.h.
 *
 * Board: ESP32 classic (esp32:esp32:esp32). Libraries: PubSubClient, ArduinoJson, OneWire,
 * DallasTemperature.
 */
#include <WiFi.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include "secrets.h"   // WIFI_SSID, WIFI_PASS, MQTT_HOST, MQTT_PORT, MQTT_USER, MQTT_PASS
#ifndef TOPIC_PREFIX
#define TOPIC_PREFIX "sensors"
#endif
#ifndef DEVICE_ID
#define DEVICE_ID "fridge1"
#endif
#ifndef PROBE_PIN
#define PROBE_PIN 15
#endif

OneWire oneWire(PROBE_PIN);
DallasTemperature probes(&oneWire);
WiFiClient net;
PubSubClient mqtt(net);

const String base = String(TOPIC_PREFIX) + "/" + DEVICE_ID + "/";
uint32_t intervalSec = 60, lastPublish = 0, lastMqttTry = 0;
bool probeOk = true;

void status(const char* s) { mqtt.publish((base + "status").c_str(), s, true); }

// One reading. A DS18B20 answers -127 when it can't be reached (wire loose, no pull-up) and
// 85 when it lost power mid-reading; neither is a real fridge temperature, so both count as errors.
bool readProbe(float& c) {
  probes.requestTemperatures();
  c = probes.getTempCByIndex(0);
  return c != DEVICE_DISCONNECTED_C && c != 85.0f && c > -55 && c < 125;
}

void publishReading() {
  float c;
  if (!readProbe(c)) {
    Serial.println("probe: no valid reading (check the yellow wire and the pull-up resistor)");
    if (probeOk) { probeOk = false; status("probe-error"); }
    return;
  }
  if (!probeOk) { probeOk = true; status("online"); }
  JsonDocument doc;
  doc["temp_c"] = roundf(c * 100) / 100;
  doc["rssi"] = WiFi.RSSI();
  doc["uptime_s"] = millis() / 1000;
  char buf[128];
  size_t n = serializeJson(doc, buf);
  bool ok = mqtt.publish((base + "env").c_str(), (const uint8_t*)buf, n, false);  // uint8_t*: see esp32-lab-sensor
  Serial.printf("publish %s %s\n", ok ? "ok" : "FAILED", buf);
}

void onMessage(char* topic, byte* payload, unsigned int len) {
  String cmd; for (unsigned int i = 0; i < len; i++) cmd += (char)payload[i];
  cmd.trim();
  Serial.printf("cmd: %s\n", cmd.c_str());
  if (cmd.startsWith("interval:")) { long v = cmd.substring(9).toInt(); if (v >= 5 && v <= 3600) intervalSec = v; }
  else if (cmd == "now") lastPublish = 0;
  else if (cmd == "reboot") { status("offline"); delay(200); ESP.restart(); }
}

void connectWifi() {
  WiFi.mode(WIFI_STA); WiFi.setHostname(DEVICE_ID); WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.printf("WiFi: connecting to %s", WIFI_SSID);
  uint32_t start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 20000) { delay(500); Serial.print("."); }
  if (WiFi.status() == WL_CONNECTED) { Serial.printf("\nWiFi: %s rssi %d\n", WiFi.localIP().toString().c_str(), WiFi.RSSI()); return; }
  Serial.println("\nWiFi: failed, rebooting in 10 s"); delay(10000); ESP.restart();
}

void connectMqtt() {
  if (mqtt.connect(DEVICE_ID, MQTT_USER, MQTT_PASS, (base + "status").c_str(), 0, true, "offline")) {
    status(probeOk ? "online" : "probe-error");
    mqtt.subscribe((base + "cmd").c_str());
    Serial.println("MQTT: connected");
  } else Serial.printf("MQTT: failed, state %d\n", mqtt.state());
}

void setup() {
  Serial.begin(115200); delay(200);
  Serial.printf("\nfridge-node %s starting, probe on GPIO%d\n", DEVICE_ID, PROBE_PIN);
  probes.begin();
  Serial.printf("probe: %d DS18B20 found\n", probes.getDeviceCount());
  connectWifi();
  mqtt.setServer(MQTT_HOST, MQTT_PORT); mqtt.setCallback(onMessage); mqtt.setBufferSize(256);
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) connectWifi();
  if (!mqtt.connected() && millis() - lastMqttTry > 5000) { lastMqttTry = millis(); connectMqtt(); }
  mqtt.loop();
  if (mqtt.connected() && (lastPublish == 0 || millis() - lastPublish >= intervalSec * 1000UL)) {
    lastPublish = millis(); publishReading();
  }
}
