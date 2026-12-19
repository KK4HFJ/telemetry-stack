/*
 * esp32-lab-sensor: a pretend environmental sensor for testing telemetry-mcp.
 *
 * Publishes every INTERVAL seconds to  <TOPIC_PREFIX>/<id>/env  as JSON:
 *   simulated: temp_c, humidity, battery_v
 *   real:      rssi, heap_free, uptime_s
 * Status (retained, with last will):    <TOPIC_PREFIX>/<id>/status  online | offline | paused
 * Commands (subscribe):                  <TOPIC_PREFIX>/<id>/cmd
 *   pause            stop publishing readings (simulate a dead sensor)
 *   resume           start again
 *   interval:<sec>   change the publish interval (5-3600)
 *   reboot           restart the board
 * Over-the-air updates: ArduinoOTA, hostname <id>, password OTA_PASS.
 *
 * Board: ESP32 classic (esp32:esp32:esp32). Libraries: PubSubClient, ArduinoJson.
 */
#include <WiFi.h>
#include <ArduinoOTA.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include "secrets.h"  // WIFI_SSID, WIFI_PASS, MQTT_HOST, MQTT_PORT, MQTT_USER, MQTT_PASS, OTA_PASS
#ifndef TOPIC_PREFIX
#define TOPIC_PREFIX "sensors"  // matches the telemetry stack's default flow
#endif

WiFiClient net;
PubSubClient mqtt(net);

String deviceId, topicEnv, topicStatus, topicCmd;
uint32_t intervalSec = 15;
bool paused = false;
uint32_t lastPublish = 0;
uint32_t lastMqttTry = 0;
float batteryV = 4.15;

// Smooth, plausible fake readings: slow wave + a little noise.
float simTemp() {
  float t = millis() / 1000.0;
  return 18.0 + 3.0 * sin(t / 900.0) + random(-20, 21) / 100.0;
}
float simHumidity() {
  float t = millis() / 1000.0;
  return 55.0 - 8.0 * sin(t / 900.0) + random(-50, 51) / 100.0;
}
float simBattery() {
  batteryV -= 0.0005;                 // slow discharge
  if (batteryV < 3.55) batteryV = 4.15;  // "recharged"
  return batteryV;
}

void publishStatus(const char* s) {
  mqtt.publish(topicStatus.c_str(), s, true);
}

void onMessage(char* topic, byte* payload, unsigned int len) {
  String cmd;
  for (unsigned int i = 0; i < len; i++) cmd += (char)payload[i];
  cmd.trim();
  Serial.printf("cmd: %s\n", cmd.c_str());
  if (cmd == "pause") {
    paused = true;
    publishStatus("paused");
  } else if (cmd == "resume") {
    paused = false;
    publishStatus("online");
    lastPublish = 0;  // publish right away
  } else if (cmd.startsWith("interval:")) {
    long v = cmd.substring(9).toInt();
    if (v >= 5 && v <= 3600) intervalSec = v;
  } else if (cmd == "reboot") {
    publishStatus("offline");
    delay(200);
    ESP.restart();
  }
}

void connectWifi() {
  WiFi.mode(WIFI_STA);
  WiFi.setHostname(deviceId.c_str());
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  Serial.printf("WiFi: connecting to %s", WIFI_SSID);
  uint32_t start = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - start < 20000) {
    delay(500);
    Serial.print(".");
  }
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("\nWiFi: %s rssi %d\n", WiFi.localIP().toString().c_str(), WiFi.RSSI());
  } else {
    Serial.println("\nWiFi: failed, rebooting in 10s");
    delay(10000);
    ESP.restart();
  }
}

bool connectMqtt() {
  Serial.printf("MQTT: connecting to %s:%d as %s\n", MQTT_HOST, MQTT_PORT, deviceId.c_str());
  bool ok = mqtt.connect(deviceId.c_str(), MQTT_USER, MQTT_PASS,
                         topicStatus.c_str(), 0, true, "offline");
  if (ok) {
    publishStatus(paused ? "paused" : "online");
    mqtt.subscribe(topicCmd.c_str());
    Serial.println("MQTT: connected");
  } else {
    Serial.printf("MQTT: failed, state %d\n", mqtt.state());
  }
  return ok;
}

void publishReading() {
  JsonDocument doc;
  doc["temp_c"] = roundf(simTemp() * 100) / 100;
  doc["humidity"] = roundf(simHumidity() * 10) / 10;
  doc["battery_v"] = roundf(simBattery() * 1000) / 1000;
  doc["rssi"] = WiFi.RSSI();
  doc["heap_free"] = ESP.getFreeHeap();
  doc["uptime_s"] = millis() / 1000;
  char buf[256];
  size_t n = serializeJson(doc, buf);
  // Cast to uint8_t* so this picks publish(topic, payload, length, retained):
  // with a char* payload, n would silently bind to the "retained" flag.
  bool ok = mqtt.publish(topicEnv.c_str(), (const uint8_t*)buf, n, false);
  Serial.printf("publish %s %s\n", ok ? "ok" : "FAILED", buf);
}

void setup() {
  Serial.begin(115200);
  delay(200);
  uint64_t mac = ESP.getEfuseMac();
  char id[32];
  snprintf(id, sizeof(id), "esp32-lab-%06x", (uint32_t)(mac >> 24) & 0xFFFFFF);
  deviceId = id;
  topicEnv = String(TOPIC_PREFIX) + "/" + deviceId + "/env";
  topicStatus = String(TOPIC_PREFIX) + "/" + deviceId + "/status";
  topicCmd = String(TOPIC_PREFIX) + "/" + deviceId + "/cmd";
  Serial.printf("\n%s starting\n", id);
  randomSeed(esp_random());

  connectWifi();

  ArduinoOTA.setHostname(deviceId.c_str());
  ArduinoOTA.setPassword(OTA_PASS);
  ArduinoOTA.onStart([]() { publishStatus("offline"); });
  ArduinoOTA.begin();

  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(onMessage);
  mqtt.setBufferSize(512);
}

void loop() {
  ArduinoOTA.handle();
  if (WiFi.status() != WL_CONNECTED) connectWifi();
  if (!mqtt.connected() && millis() - lastMqttTry > 5000) {
    lastMqttTry = millis();
    connectMqtt();
  }
  mqtt.loop();
  if (mqtt.connected() && !paused && (lastPublish == 0 || millis() - lastPublish >= intervalSec * 1000UL)) {
    lastPublish = millis();
    publishReading();
  }
}
