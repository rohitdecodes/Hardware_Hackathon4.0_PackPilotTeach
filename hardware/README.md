# PackPilot-Teach hardware

This folder holds the electronics documentation for PackPilot-Teach: the
custom carrier PCB, the wiring, the bill of materials and the standalone
Smart Co-Pilot Pod.

| Path | Contents |
|---|---|
| [`wiring/PackPilotTeach_Wiring_Schematic.pdf`](wiring/PackPilotTeach_Wiring_Schematic.pdf) | Wiring schematic, pin-to-pin connection table and power budget of the machine controller |
| [`wiring/PackPilotTeach_Dual_Controller_Architecture.png`](wiring/PackPilotTeach_Dual_Controller_Architecture.png) | Block diagram of the machine controller and the separate Co-Pilot Pod controller |
| [`wiring/gerber/`](wiring/gerber/) | Carrier PCB manufacturing files: Gerber layers, drill files and the pin / net list |
| [`wiring/PackPilot_Carrier_V1_Gerber.zip`](wiring/PackPilot_Carrier_V1_Gerber.zip) | The same files as one zip, ready to upload to a PCB manufacturer |
| [`bom/PackPilotTeach_BOM.csv`](bom/PackPilotTeach_BOM.csv) | Bill of materials (machine, Co-Pilot Pod and test parts) |
| [`copilot_pod/`](copilot_pod/) | Smart Co-Pilot Pod (Part B): wiring, behaviour and firmware |

The machine firmware is in
[`../firmware/arduino/PackPilot_GLYPH_C3/`](../firmware/arduino/PackPilot_GLYPH_C3/).
Its pin assignments are in
[`board_config.hpp`](../firmware/arduino/PackPilot_GLYPH_C3/src/packpilot/board_config.hpp).

## Carrier PCB: PackPilot_Carrier_V1

| | |
|---|---|
| Board | 2-layer FR4, 75 × 65 mm, 1.6 mm, 1 oz copper, through-hole |
| Design | EasyEDA Pro (Gerbers generated 2026-12-17) |
| Controller | PCBCupid GLYPH C3 plugged into female headers (H2 1×16, H3 1×12) |
| Power | USB-C powers the controller's logic. A separate 5 V 2 A adapter on H9 feeds the stepper driver and servo (`+5V_EXT`). The USB 5 V pin is not connected to `+5V_EXT`, and the grounds are common. |
| Decoupling | C1 220 µF 50 V across `+5V_EXT` and GND |
| Passives | R1 2.2 kΩ (green LED), R2 2.2 kΩ (optional red LED), R3 2.2 kΩ (GPIO2 boot-safe pull-up) |
| Ground | Ground pour on the bottom copper layer |
| Mounting | 4 × M3 holes |

| Fabricated board, top | Fabricated board, bottom | Board with the GLYPH C3 fitted |
|---|---|---|
| ![Fabricated carrier PCB, top side](../media/photos/pcb_fabricated_front.jpg) | ![Fabricated carrier PCB, bottom side](../media/photos/pcb_fabricated_back.jpg) | ![Carrier PCB with the GLYPH C3 and wiring connected](../media/photos/pcb_populated_glyph_c3.jpg) |

### Header map (machine controller)

| Header | Connects to | GLYPH C3 GPIO | Pins |
|---|---|---|---|
| H4 (1×6) | ULN2003 stepper driver | GPIO4, 5, 6, 7 (IN1–IN4) | 1–4 IN1–IN4, 5 `+5V_EXT`, 6 GND |
| H5 (1×3) | Diverter servo | GPIO10 (50 Hz PWM) | 1 GND, 2 `+5V_EXT`, 3 signal |
| H6 (1×3) | Spare servo-style header (shares GPIO1 with H13) | GPIO1 | 1 GND, 2 `+5V_EXT`, 3 GPIO1; not used |
| H7 (1×3) | IR1, pocket inspection | GPIO0 | 1 3.3 V, 2 GND, 3 OUT |
| H8 (1×3) | IR2, exit | GPIO3 | 1 3.3 V, 2 GND, 3 OUT |
| H9 (1×2) | 5 V 2 A actuator supply | — | 1 `+5V_EXT`, 2 GND |
| H10 (1×2) | Home switch | GPIO20 | 1 signal (NO), 2 GND (COM) |
| H11 (1×2) | Feeler (double-stack) switch, with R3 pull-up | GPIO2 | 1 signal (NO), 2 GND (COM) |
| H12 (1×2) | Active buzzer (optional) | GPIO21 | +, − |
| H13 (1×2) | Green PASS LED, through R1 | GPIO1 (active-HIGH) | +, − |
| H14 (1×2) | Red LED (optional), through R2 | GPIO8 (active-LOW) | +, − |

This table follows the board's own design data: the pin and net list
exported with the Gerbers ([`wiring/gerber/FlyingProbeTesting.json`](wiring/gerber/FlyingProbeTesting.json)).
It agrees with the wiring schematic and with the firmware pin map.

The IR sensors are powered from 3.3 V, never from 5 V, so that their outputs
stay safe for the ESP32-C3 inputs. GPIO2 and GPIO8 are ESP32-C3 strapping
pins. The R3 pull-up and the active-LOW wiring of the red LED keep both pins
HIGH at reset.
