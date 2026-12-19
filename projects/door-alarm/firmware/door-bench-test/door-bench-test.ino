// Door alarm, bench test: checks the wiring before the real firmware.
// Door switch on GPIO4 and GND. Prints the door state whenever it changes. Send 'b' over serial to test the buzzer:
// 1 s steady (an active buzzer beeps), then 1 s of a 2.5 kHz tone (a passive buzzer beeps).
const int DOOR_PIN = 4;
// The buzzer module (pins -, +, S) plugs straight into three side-by-side GPIOs,
// which act as its ground, its 3.3 V supply and its signal.
const int BUZZER_GND_PIN = 25;   // module "-"
const int BUZZER_VCC_PIN = 26;   // module "+"
const int BUZZER_PIN = 27;       // module "S"

int last = -1;

void setup() {
  Serial.begin(115200);
  pinMode(DOOR_PIN, INPUT_PULLUP);
  pinMode(BUZZER_GND_PIN, OUTPUT); digitalWrite(BUZZER_GND_PIN, LOW);
  pinMode(BUZZER_VCC_PIN, OUTPUT); digitalWrite(BUZZER_VCC_PIN, HIGH);
  gpio_set_drive_capability((gpio_num_t)BUZZER_VCC_PIN, GPIO_DRIVE_CAP_3);   // strongest drive (about 40 mA)
  gpio_set_drive_capability((gpio_num_t)BUZZER_GND_PIN, GPIO_DRIVE_CAP_3);
  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, LOW);
  delay(200);
  Serial.println("door-bench-test ready: GPIO4 = door switch, GPIO25/26/27 = buzzer -, +, S");
}

void buzzerTest() {
  Serial.println("buzzer: steady ON for 1 s (active buzzer test)");
  digitalWrite(BUZZER_PIN, HIGH); delay(1000); digitalWrite(BUZZER_PIN, LOW);
  delay(700);
  Serial.println("buzzer: 2.5 kHz tone for 1 s (passive buzzer test)");
  tone(BUZZER_PIN, 2500, 1000); delay(1100); noTone(BUZZER_PIN);
  digitalWrite(BUZZER_PIN, LOW);
  Serial.println("buzzer: test done");
}

void loop() {
  int v = digitalRead(DOOR_PIN);
  if (v != last) {
    delay(30);                                   // debounce: read again after the contacts settle
    if (digitalRead(DOOR_PIN) == v) {
      last = v;
      Serial.printf("door: %s (GPIO4 %s)\n", v == LOW ? "CLOSED" : "OPEN", v == LOW ? "LOW" : "HIGH");
    }
  }
  if (Serial.available() && Serial.read() == 'b') buzzerTest();
  delay(5);
}
