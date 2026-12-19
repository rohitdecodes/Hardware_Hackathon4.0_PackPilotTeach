// ============================================================================
// PackPilot-Teach — Part B: Standalone Smart Co-Pilot Pod (GLYPH C3 #2)
// Updated to match Shriraj's exact wiring:
//   - OLED (0.96" I2C) : VCC -> 3V3, GND -> GND, SDA -> IO4 (SDA), SCL -> IO5 (SCL)
//   - Ultrasonic HC-SR04: VCC -> USB (5V), GND -> GND, TRIG -> IO0 (D0),
//                         ECHO -> IO1 (D1, via 2.2 kOhm resistor)
//   - Pouch Limit Switch: COM -> GND, NO -> IO3 (D3, INPUT_PULLUP)
//   - 16-LED Ring (67mm): 5V -> USB (5V), GND -> GND, DIN -> IO6 (MO)
//
// Required Arduino IDE Libraries (Sketch -> Include Library -> Manage Libraries):
//   1. Adafruit SSD1306  (click "Install All" to include Adafruit GFX + BusIO)
//   2. Adafruit NeoPixel
//
// Board Settings:
//   Board: Pcbcupid GLYPH C3 (or ESP32C3 Dev Module) | USB CDC On Boot: Enabled
// ============================================================================

#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <Adafruit_NeoPixel.h>

// -------------------- EXACT PIN DEFINITIONS (GLYPH C3 #2) -------------------
constexpr int PIN_OLED_SDA = 4;   // Left Pin 2  (SDA)
constexpr int PIN_OLED_SCL = 5;   // Left Pin 1  (SCL)
constexpr int PIN_US_TRIG  = 0;   // Left Pin 9  (D0) - Ultrasonic TRIG
constexpr int PIN_US_ECHO  = 1;   // Left Pin 8  (D1) - Ultrasonic ECHO (via 2.2k)
constexpr int PIN_POUCH_SW = 3;   // Left Pin 6  (D3) - Limit Switch (LOW = Pouch Locked)
constexpr int PIN_LED_RING = 6;   // Right Pin 5 (MO) - 16-LED Ring DIN

// -------------------- HOPPER & LED SETTINGS ---------------------------------
constexpr int   NUM_LEDS        = 16;
constexpr int   LED_BRIGHTNESS  = 45;     // Safe on USB 5V, bright for judges
constexpr float HOPPER_FULL_CM  = 4.0f;   // Distance when hopper is 100% FULL (cm)
constexpr float HOPPER_EMPTY_CM = 16.0f;  // Distance when hopper is 0% EMPTY (cm)
constexpr int   LOW_HOPPER_PCT  = 25;     // Below 25% -> Low Hopper alert

Adafruit_SSD1306 display(128, 64, &Wire, -1);
Adafruit_NeoPixel ring(NUM_LEDS, PIN_LED_RING, NEO_GRB + NEO_KHZ800);

bool     oledReady    = false;
float    smoothedCm   = HOPPER_EMPTY_CM;
uint32_t lastUpdateMs = 0;
uint8_t  animStep     = 0;

float readUltrasonicCm() {
  digitalWrite(PIN_US_TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(PIN_US_TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(PIN_US_TRIG, LOW);

  unsigned long dur = pulseIn(PIN_US_ECHO, HIGH, 30000UL);  // 30 ms timeout
  if (dur == 0) return -1.0f;
  return (dur * 0.0343f) * 0.5f;
}

int computeHopperPercent(float distCm) {
  if (distCm <= HOPPER_FULL_CM)  return 100;
  if (distCm >= HOPPER_EMPTY_CM) return 0;
  float ratio = (HOPPER_EMPTY_CM - distCm) / (HOPPER_EMPTY_CM - HOPPER_FULL_CM);
  return constrain((int)(ratio * 100.0f + 0.5f), 0, 100);
}

void updateLedRing(bool pouchInserted, int hopperPct) {
  ring.clear();

  if (!pouchInserted) {
    // Pouch Cassette Missing -> Pulsing RED/AMBER alert
    bool on = ((animStep / 2) % 2 == 0);
    uint32_t col = on ? ring.Color(255, 35, 0) : ring.Color(40, 0, 0);
    for (int i = 0; i < NUM_LEDS; i++) ring.setPixelColor(i, col);
  } else if (hopperPct < LOW_HOPPER_PCT) {
    // Low Hopper -> Blinking ORANGE/RED warning arc
    int lit = max(1, (hopperPct * NUM_LEDS + 50) / 100);
    bool blink = (animStep % 2 == 0);
    uint32_t col = blink ? ring.Color(255, 90, 0) : ring.Color(180, 0, 0);
    for (int i = 0; i < lit; i++) ring.setPixelColor(i, col);
  } else {
    // Pouch Locked + Hopper Healthy -> GREEN level arc + cyan runner dot
    int lit = constrain((hopperPct * NUM_LEDS + 50) / 100, 1, NUM_LEDS);
    for (int i = 0; i < lit; i++) {
      ring.setPixelColor(i, ring.Color(0, 220, 60));
    }
    ring.setPixelColor(animStep % lit, ring.Color(0, 255, 220));
  }

  ring.show();
}

void updateOled(bool pouchInserted, int hopperPct, float distCm, bool sensorOk) {
  if (!oledReady) return;
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);

  // Title Bar
  display.setTextSize(1);
  display.setCursor(0, 0);
  display.print(F("PACKPILOT CO-PILOT"));
  display.drawLine(0, 10, 127, 10, SSD1306_WHITE);

  // Hopper Fill %
  display.setCursor(0, 14);
  display.print(F("HOPPER:"));
  display.setTextSize(2);
  display.setCursor(48, 12);
  if (sensorOk) {
    display.printf("%3d%%", hopperPct);
  } else {
    display.print(F(" --%"));
  }

  // Progress Bar
  display.drawRect(0, 31, 128, 9, SSD1306_WHITE);
  int barW = sensorOk ? map(hopperPct, 0, 100, 0, 124) : 0;
  if (barW > 0) display.fillRect(2, 33, barW, 5, SSD1306_WHITE);

  // Pouch Cassette Status
  display.setTextSize(1);
  display.setCursor(0, 44);
  display.print(F("POUCH : "));
  display.print(pouchInserted ? F("LOCKED [OK]") : F("INSERT POUCH!"));

  // Bottom Live Status
  display.setCursor(0, 55);
  if (!pouchInserted) {
    display.print(F("WAIT: SLIDE CASSETTE"));
  } else if (sensorOk && hopperPct < LOW_HOPPER_PCT) {
    display.printf("ALERT: REFILL (%.1fcm)", distCm);
  } else if (sensorOk) {
    display.printf("READY  (dist: %.1fcm)", distCm);
  } else {
    display.print(F("CHECK ULTRASONIC"));
  }

  display.display();
}

void setup() {
  pinMode(PIN_US_TRIG,  OUTPUT);
  pinMode(PIN_US_ECHO,  INPUT);
  pinMode(PIN_POUCH_SW, INPUT_PULLUP);
  digitalWrite(PIN_US_TRIG, LOW);

  Serial.begin(115200);
  delay(400);

  ring.begin();
  ring.setBrightness(LED_BRIGHTNESS);
  ring.clear();
  ring.show();

  Wire.begin(PIN_OLED_SDA, PIN_OLED_SCL);
  if (display.begin(SSD1306_SWITCHCAPVCC, 0x3C) ||
      display.begin(SSD1306_SWITCHCAPVCC, 0x3D)) {
    oledReady = true;
    display.clearDisplay();
    display.setTextSize(1);
    display.setTextColor(SSD1306_WHITE);
    display.setCursor(10, 24);
    display.println(F("PackPilot Co-Pilot"));
    display.setCursor(28, 38);
    display.println(F("Starting..."));
    display.display();
    Serial.println("OLED initialized OK.");
  } else {
    Serial.println("OLED not found on 0x3C/0x3D (check SDA=IO4, SCL=IO5, 3V3, GND).");
  }

  Serial.println("Part B Smart Co-Pilot Pod Ready!");
}

void loop() {
  if (millis() - lastUpdateMs < 200) return;
  lastUpdateMs = millis();
  animStep++;

  bool pouchInserted = (digitalRead(PIN_POUCH_SW) == LOW);
  float rawCm = readUltrasonicCm();
  bool sensorOk = (rawCm > 0.5f && rawCm < 200.0f);

  if (sensorOk) {
    smoothedCm = 0.7f * smoothedCm + 0.3f * rawCm;
  }
  int hopperPct = sensorOk ? computeHopperPercent(smoothedCm) : 0;

  updateLedRing(pouchInserted, hopperPct);
  updateOled(pouchInserted, hopperPct, smoothedCm, sensorOk);

  Serial.printf("POUCH:%s | DIST:%.1f cm | HOPPER:%d%%\n",
                pouchInserted ? "LOCKED" : "OPEN",
                sensorOk ? smoothedCm : -1.0f,
                hopperPct);
}
