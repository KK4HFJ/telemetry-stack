/*
 * door-node: the door alarm's ESP32. It reports the door and drives the buzzer; the alarm logic
 * (armed, delays, schedule, alerts) lives in Node-RED on the Pi, where it's easy to see and change.
 *
 * Topics (<p> = TOPIC_PREFIX, <id> = DEVICE_ID):
 *   <p>/<id>/door          open | closed           retained, on every change (debounced)
 *   <p>/<id>/status        online | offline        retained; "offline" is the MQTT last will
 *   <p>/<id>/buzzer        on | off | pulse        retained, what the buzzer is doing
 *   <p>/<id>/buzzer/set    on | off | pulse | chirp   commands (chirp = two short beeps)
 *   <p>/<id>/diag          {"rssi":..,"heap":..,"uptime_s":..,"boots":..}  every 60 s
 *
 * Wiring: door switch on GPIO4 and GND (closed = magnet near = door closed);
 * active buzzer module plugged into GPIO25 (-), GPIO26 (+), GPIO27 (S).
 */
#include <WiFi.h>
#include <PubSubClient.h>
#include <Preferences.h>
#include "secrets.h"   // WIFI_SSID, WIFI_PASS, MQTT_HOST, MQTT_PORT, MQTT_USER, MQTT_PASS
#ifndef TOPIC_PREFIX
#define TOPIC_PREFIX "sensors"
#endif
#ifndef DEVICE_ID
#define DEVICE_ID "door1"
#endif

const int DOOR_PIN = 4;
const int BUZZER_GND_PIN = 25, BUZZER_VCC_PIN = 26, BUZZER_PIN = 27;
const unsigned long BUZZER_MAX_MS = 3UL * 60 * 1000;   // safety: buzzer stops by itself after 3 min

WiFiClient net;
PubSubClient mqtt(net);
String base = String(TOPIC_PREFIX) + "/" + DEVICE_ID + "/";
enum Buzz { OFF, ON, PULSE, CHIRP } buzz = OFF;
unsigned long buzzSince = 0, lastDiag = 0, wifiLostAt = 0;
int doorState = -1;         // HIGH = open, LOW = closed
uint32_t boots = 0;

void pub(const char* sub, const String& msg, bool retain) {
  mqtt.publish((base + sub).c_str(), (const uint8_t*)msg.c_str(), msg.length(), retain);
}

void setBuzz(Buzz b) {
  buzz = b; buzzSince = millis();
  if (b == OFF) digitalWrite(BUZZER_PIN, LOW);
  if (mqtt.connected() && b != CHIRP) pub("buzzer", b == ON ? "on" : b == PULSE ? "pulse" : "off", true);
}

void runBuzzer() {
  unsigned long t = millis() - buzzSince;
  if ((buzz == ON || buzz == PULSE) && t > BUZZER_MAX_MS) { setBuzz(OFF); return; }
  switch (buzz) {
    case ON:    digitalWrite(BUZZER_PIN, HIGH); break;
    case PULSE: digitalWrite(BUZZER_PIN, (t % 600) < 400 ? HIGH : LOW); break;       // 0.4 s on, 0.2 s off
    case CHIRP: digitalWrite(BUZZER_PIN, (t < 80 || (t > 200 && t < 280)) ? HIGH : LOW);
                if (t > 300) { buzz = OFF; digitalWrite(BUZZER_PIN, LOW); }
                break;
    default:    digitalWrite(BUZZER_PIN, LOW);
  }
}

void onMessage(char* topic, byte* payload, unsigned int len) {
  String cmd; for (unsigned i = 0; i < len; i++) cmd += (char)payload[i];
  cmd.trim(); cmd.toLowerCase();
  Serial.printf("cmd %s = %s\n", topic, cmd.c_str());
  if (cmd == "on") setBuzz(ON);
  else if (cmd == "pulse") setBuzz(PULSE);
  else if (cmd == "chirp") setBuzz(CHIRP);
  else if (cmd == "off") setBuzz(OFF);
}

void publishDoor() {
  pub("door", doorState == LOW ? "closed" : "open", true);
  Serial.printf("door %s\n", doorState == LOW ? "closed" : "open");
}

void connectMqtt() {
  String id = String(DEVICE_ID) + "-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  Serial.printf("MQTT: connecting to %s:%d\n", MQTT_HOST, MQTT_PORT);
  if (mqtt.connect(id.c_str(), MQTT_USER, MQTT_PASS, (base + "status").c_str(), 1, true, "offline")) {
    pub("status", "online", true);
    mqtt.subscribe((base + "buzzer/set").c_str());
    if (doorState >= 0) publishDoor();
    pub("buzzer", buzz == ON ? "on" : buzz == PULSE ? "pulse" : "off", true);
    Serial.println("MQTT: connected");
  } else {
    Serial.printf("MQTT: failed, state %d\n", mqtt.state());
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(DOOR_PIN, INPUT_PULLUP);
  pinMode(BUZZER_GND_PIN, OUTPUT); digitalWrite(BUZZER_GND_PIN, LOW);
  pinMode(BUZZER_VCC_PIN, OUTPUT); digitalWrite(BUZZER_VCC_PIN, HIGH);
  gpio_set_drive_capability((gpio_num_t)BUZZER_VCC_PIN, GPIO_DRIVE_CAP_3);
  gpio_set_drive_capability((gpio_num_t)BUZZER_GND_PIN, GPIO_DRIVE_CAP_3);
  pinMode(BUZZER_PIN, OUTPUT); digitalWrite(BUZZER_PIN, LOW);

  Preferences prefs; prefs.begin("door", false);
  boots = prefs.getUInt("boots", 0) + 1; prefs.putUInt("boots", boots); prefs.end();

  Serial.printf("\ndoor-node %s starting (boot %u)\n", DEVICE_ID, boots);
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(onMessage);
  mqtt.setKeepAlive(15);   // the broker marks us offline about 20 s after we vanish
}

void loop() {
  // Door: read, debounce 50 ms, report changes.
  int v = digitalRead(DOOR_PIN);
  if (v != doorState) {
    delay(50);
    if (digitalRead(DOOR_PIN) == v) {
      doorState = v;
      if (mqtt.connected()) publishDoor(); else Serial.printf("door %s (not connected)\n", v == LOW ? "closed" : "open");
    }
  }
  runBuzzer();

  // Wi-Fi: rejoin if it has been gone for 15 s (core 3.x doesn't always do it by itself).
  if (WiFi.status() != WL_CONNECTED) {
    if (!wifiLostAt) wifiLostAt = millis();
    if (millis() - wifiLostAt > 15000) { Serial.println("WiFi: rejoining"); WiFi.disconnect(); WiFi.begin(WIFI_SSID, WIFI_PASS); wifiLostAt = millis(); }
  } else {
    if (wifiLostAt) { Serial.printf("WiFi: %s rssi %d\n", WiFi.localIP().toString().c_str(), WiFi.RSSI()); wifiLostAt = 0; }
    static unsigned long lastTry = 0;
    if (!mqtt.connected() && millis() - lastTry > 3000) { lastTry = millis(); connectMqtt(); }
    mqtt.loop();
    if (mqtt.connected() && millis() - lastDiag > 60000) {
      lastDiag = millis();
      pub("diag", "{\"rssi\":" + String(WiFi.RSSI()) + ",\"heap\":" + String(ESP.getFreeHeap()) +
                  ",\"uptime_s\":" + String(millis() / 1000) + ",\"boots\":" + String(boots) + "}", false);
    }
  }
  delay(5);
}
