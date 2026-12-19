# Smart Co-Pilot Pod (Part B)

The Co-Pilot Pod is a standalone operator-assistance unit that runs beside
the PackPilot-Teach machine. It has its own PCBCupid GLYPH C3 controller and
its own firmware, and it shares **no signal lines, GPIO pins or serial port**
with the machine controller, the backend or the dashboard.

It gives the operator two pieces of information at the machine:

- **Hopper level**: an HC-SR04 ultrasonic sensor looks down into the
  hopper. The Pod converts the distance to a 0–100 % fill level and warns
  when the level falls below 25 %.
- **Pouch status**: a microswitch detects the slide-in pouch cassette under
  the PASS outlet.

The status appears on a 0.96-inch OLED inside a 16-LED WS2812B ring.

> The Pod only gives indications. It does not stop, pause or permit the
> machine, and the pouch switch is not a safety interlock. All machine
> control, interlocks and records stay with the machine controller and the
> dashboard.

## Files

| File | Purpose |
|---|---|
| [`PackPilot_CoPilot_Pod_PartB/PackPilot_CoPilot_Pod_PartB.ino`](PackPilot_CoPilot_Pod_PartB/PackPilot_CoPilot_Pod_PartB.ino) | Pod firmware (Arduino sketch) |

## Wiring (Pod controller)

| Device | Signal | GLYPH C3 pin | Supply |
|---|---|---|---|
| 0.96" I2C OLED (SSD1306, 128 × 64) | SDA / SCL | GPIO4 / GPIO5 | 3.3 V |
| 16-LED WS2812B ring (67 mm) | DIN | GPIO6 | 5 V (USB) |
| HC-SR04 ultrasonic sensor | TRIG | GPIO0 | 5 V (USB) |
| HC-SR04 ultrasonic sensor | ECHO | GPIO1 through a 2.2 kΩ series resistor (or a 2.2 kΩ / 2.2 kΩ divider) | — |
| Pouch-detect microswitch | NO / COM | GPIO3 (`INPUT_PULLUP`, LOW = cassette in place) / GND | 3.3 V pull-up |

All grounds are common to the Pod controller. The ECHO protection resistor
is required because the HC-SR04 drives ECHO at 5 V, while the ESP32-C3 inputs
are 3.3 V only.

## Behaviour

The firmware refreshes every 200 ms.

| Condition | LED ring | OLED |
|---|---|---|
| No pouch cassette | Whole ring pulses red / amber | `POUCH : INSERT POUCH!` · `WAIT: SLIDE CASSETTE` |
| Cassette in place, hopper ≥ 25 % | Green arc proportional to the hopper level, with a cyan running dot | `POUCH : LOCKED [OK]` · `READY (dist: …cm)` |
| Cassette in place, hopper < 25 % | Blinking orange / red arc | `ALERT: REFILL (…cm)` |
| No valid ultrasonic echo | — | `HOPPER: --%` · `CHECK ULTRASONIC` |

The ultrasonic reading is smoothed with an exponential filter
(`0.7 × previous + 0.3 × new`) and has a 30 ms echo timeout. The ring
brightness is limited to 45/255 so that the ring can run from USB power.
Each refresh also prints one status line on the serial port at 115200 baud.

## Build and flash

1. Install the Arduino IDE with the Espressif **esp32** board package.
2. Install the libraries **Adafruit SSD1306** (accept *Install all*, which
   adds Adafruit GFX and Adafruit BusIO) and **Adafruit NeoPixel**.
3. Open `PackPilot_CoPilot_Pod_PartB/PackPilot_CoPilot_Pod_PartB.ino`.
4. Select the **Pcbcupid GLYPH C3** board (or **ESP32C3 Dev Module**) and set
   **USB CDC On Boot → Enabled**.
5. Connect **the Pod's own GLYPH C3** and upload. Do not upload this sketch
   to the machine controller.
6. Set `HOPPER_FULL_CM` and `HOPPER_EMPTY_CM` at the top of the sketch to
   the distances measured from the sensor to a full and to an empty hopper on
   your build.
