# PackPilot-Teach

**A tabletop machine that counts, checks and routes small fasteners, and
keeps a trustworthy record of every batch.**

PackPilot-Teach combines an indexing machine with a local operator
dashboard. The machine runs on an ESP32-C3 controller mounted on a custom
carrier PCB.

- **The machine** feeds parts one at a time through an 8-pocket wheel. It
  inspects each pocket, detects double-stacked parts, and routes every part
  to a PASS or REJECT path with a servo diverter.
- **The dashboard** teaches the machine a product, runs batches with
  explicit operator confirmations, and records every item from inspection to
  exit.
- **The Smart Co-Pilot Pod** is an optional standalone unit. It shows the
  hopper level and the pouch status at the machine.

The first supported product is the **M3 hex nut**.

[![CI](https://github.com/rohitdecodes/Hardware_Hackathon4.0_PackPilotTeach/actions/workflows/ci.yml/badge.svg)](https://github.com/rohitdecodes/Hardware_Hackathon4.0_PackPilotTeach/actions/workflows/ci.yml)

| Fabricated carrier PCB with the GLYPH C3 | Indexing wheel under the acrylic top plate | Fusion 360 machine assembly |
|---|---|---|
| ![Carrier PCB with the GLYPH C3 controller fitted and the machine wiring connected](media/photos/pcb_populated_glyph_c3.jpg) | ![8-pocket indexing wheel under the clear acrylic top plate](media/photos/wheel_acrylic_top_assembly.jpg) | ![Fusion 360 model of the machine assembly](cad/screenshots/fusion360_assembly.jpg) |

### Demo video

https://youtu.be/6TQI9dSOs6k

### The team

![The PackPilot-Teach team with the machine and the operator dashboard at the hackathon](media/photos/team_with_machine.jpg)

---

## Table of contents

1. [Overview](#overview)
2. [The problem](#the-problem)
3. [Our solution](#our-solution)
4. [Target users and use cases](#target-users-and-use-cases)
5. [Key features](#key-features)
6. [How it works](#how-it-works)
7. [System architecture](#system-architecture)
8. [Hardware architecture](#hardware-architecture)
9. [Carrier PCB](#carrier-pcb)
10. [Components (BOM)](#components-bom)
11. [Wiring and pin mapping](#wiring-and-pin-mapping)
12. [Mechanical design and CAD](#mechanical-design-and-cad)
13. [Smart Co-Pilot Pod (Part B)](#smart-co-pilot-pod-part-b)
14. [Software architecture](#software-architecture)
15. [Firmware and USB protocol](#firmware-and-usb-protocol)
16. [Build and installation](#build-and-installation)
17. [Operating procedure](#operating-procedure)
18. [Safety mechanisms and fault handling](#safety-mechanisms-and-fault-handling)
19. [Project scope and operating boundaries](#project-scope-and-operating-boundaries)
20. [Hardware photographs](#hardware-photographs)
21. [Dashboard screenshots](#dashboard-screenshots)
22. [Testing and verification](#testing-and-verification)
23. [Repository structure](#repository-structure)
24. [Further documentation](#further-documentation)

---

## Overview

| | |
|---|---|
| **Machine (Part A)** | Hopper with slide gate → 8-pocket indexed wheel (28BYJ-48 stepper) → inspection station (IR sensor + feeler switch) → exit sensor → servo Y-diverter (PASS / REJECT) |
| **Controller** | PCBCupid GLYPH C3 (ESP32-C3-MINI-1-N4), USB-C |
| **Carrier PCB** | `PackPilot_Carrier_V1`: custom 2-layer board, 75 × 65 mm, with a separate 5 V supply for the actuators |
| **Firmware** | C++ (Arduino framework), `glyphc3-3.0.0-rc2`, non-blocking control loop |
| **Link** | USB serial, 115200 baud, versioned JSON Lines protocol (protocol v1) |
| **Backend** | Python, FastAPI, SQLAlchemy, SQLite, PySerial, WebSocket |
| **Dashboard** | React 19, TypeScript, Vite, Tailwind CSS |
| **Co-Pilot Pod (Part B)** | Second GLYPH C3 with an OLED, an LED ring, an ultrasonic hopper-level sensor and a pouch-detect switch. Fully independent of the machine controller. |
| **Runs** | Locally on one PC: no cloud service, and no internet needed at runtime |

---

## The problem

Packing small fasteners in small batches is still largely manual. An operator
moves between storage bins, picks parts, counts them by hand, looks for
defective or double-stacked parts, and separates them into the right
container.

This is slow and error-prone:

- **Counts drift.** Hand counting small parts is easy to get wrong.
- **Defects are found late.** A double-stacked or damaged part is often only
  noticed after packing.
- **Sorting is manual.** Good and rejected parts are separated by hand.
- **There is no trustworthy record.** Nothing proves what was actually packed
  in a batch, so a customer or reviewer has to take the count on trust.

## Our solution

PackPilot-Teach turns that workflow into an organised, machine-assisted
process:

1. The operator **selects a taught product** and enters how many items to
   process.
2. The machine **feeds parts one at a time** from a hopper into an 8-pocket
   wheel.
3. Each pocket is **inspected**. An IR sensor detects whether a part is
   present, and a feeler switch detects a double stack.
4. Every part is **classified PASS or REJECT**. The firmware positions a
   **servo diverter** to route the part before it leaves the wheel.
5. An **exit sensor confirms** that each part actually left the machine.
6. The dashboard **validates the batch from evidence** and stores a complete,
   exportable record.

The guiding rule is that **a result is never inferred.** A batch is reported
as good only when every inspection, every exit and every operator
confirmation agrees. Reaching the target count alone is not enough.

At the machine, the optional **Smart Co-Pilot Pod** shows the hopper fill
level and whether a pouch is in place under the PASS outlet. The operator
does not need to look at the PC screen for these.

## Target users and use cases

| User | Use case |
|---|---|
| Small workshops and assembly lines | Counting and packing small batches of identical fasteners |
| Kit builders and electronics/hardware makers | Preparing counted part kits with defects separated out |
| Quality and traceability roles | A per-batch record with item-level history, CSV export and a printable batch certificate |
| Training and education | A safe, observable teaching machine: every sensor, decision and fault is visible live in the dashboard |

---

## Key features

**Machine and firmware**
- Homing on a home switch, with timeout and stuck-switch detection.
- Pocket-by-pocket indexing. The position error is bounded per pocket, so
  rounding errors never accumulate.
- Item detection (IR1), double-stack detection (feeler) and exit
  confirmation (IR2). The exit check uses a pulse-length window that rejects
  glitches and detects jams.
- Automatic **PASS / REJECT routing** with a servo Y-diverter. The servo
  moves and settles before the part is released.
- Green PASS LED on the machine. Every state and fault is shown live on the
  dashboard.
- Structured faults with evidence, latched until a verified reset.
- Host-link watchdog: the machine stops if the PC stops talking to it.

**Electronics**
- Custom **2-layer carrier PCB** (`PackPilot_Carrier_V1`). The GLYPH C3 plugs
  into sockets, and every sensor and actuator has its own header.
- **Separate actuator supply.** The stepper and the servo run from their own
  5 V 2 A adapter with a 220 µF bulk capacitor. The controller's USB 5 V pin
  is not connected to that rail.
- Boot-safe wiring on the ESP32-C3 strapping pins: an external pull-up on
  the feeler input and an active-LOW red-LED output.

**Dashboard and backend**
- Six-step guided workflow: select profile → set target → home → create
  batch → confirm gate open → start.
- Live machine view: P1–P8 pocket wheel, per-item classification and route,
  inspected vs. exited counters, heartbeat and device identity.
- **Teach / commissioning wizard.** Each machine value is stored with its
  status, method, evidence and technician. A product is marked READY only
  when every required value is recorded.
- Live sensor diagnostics stream for set-up and troubleshooting.
- Batch history with per-item timelines, analytics, CSV exports and a
  printable batch certificate.
- Built-in **simulator** that speaks the same protocol as the firmware, for
  demonstrations and training without hardware. Simulator results are always
  labelled SIMULATOR and never mixed with hardware records.

**Smart Co-Pilot Pod (Part B)**
- 0.96-inch OLED inside a 16-LED WS2812B ring, showing hopper level and
  pouch status at a glance.
- Ultrasonic hopper-level measurement with a low-hopper warning below 25 %.
- Slide-in pouch cassette with a pouch-detect microswitch.
- Runs on its own controller with no electrical or software connection to
  the machine.

---

## How it works

```mermaid
flowchart TD
  A[Select taught product and target N] --> B[Home the wheel]
  B --> C[Create batch]
  C --> D[Operator opens hopper slide gate and confirms]
  D --> E[Start batch]
  E --> F[Index one pocket]
  F --> G{IR1: part in pocket?}
  G -- no --> H[Empty pocket counted]
  H --> I{Too many empty pockets in a row?}
  I -- yes --> X[FAULT: hopper empty]
  I -- no --> F
  G -- yes --> J{Feeler: double stack?}
  J -- no --> K[Classify PASS]
  J -- yes --> L[Classify REJECT]
  K --> M[Servo to PASS position, settle]
  L --> N[Servo to REJECT position, settle]
  M --> O[Part leaves the wheel]
  N --> O
  O --> P{IR2 exit seen in time?}
  P -- no --> Y[FAULT: no exit / jam]
  P -- yes --> Q{Inspected = target?}
  Q -- no --> F
  Q -- yes --> R[Prompt: close hopper gate]
  R --> S[Operator closes gate and confirms]
  S --> T[Final part drains]
  T --> U[Backend validates evidence and stores the batch record]
  X --> Z[Motor and servo stopped, fault reported with evidence]
  Y --> Z
```

1. **Teach.** A product profile holds every machine value the firmware
   needs:
   - steps per revolution, home offset and step timing;
   - sensor active levels and debounces;
   - the exit-pulse window and exit timeout;
   - servo PASS / REJECT positions, and settle and clear times.

   The dashboard applies the profile to the controller.
2. **Home.** The wheel backs off the home switch if needed, seeks the switch
   (at most 1.25 revolutions), then moves to the taught offset so pocket P1
   is at the inspection station.
3. **Feed and inspect.** With the hopper gate confirmed open, the wheel
   indexes one pocket at a time. IR1 decides *empty* or *part present*. The
   feeler decides *single* or *double stack*.
4. **Classify and route.** A single part is PASS, and a double stack is
   REJECT. The firmware moves the diverter to the matching position and waits
   for it to settle before the part is released.
5. **Confirm the exit.** IR2 must see the part leave within the taught
   window. Each exit is matched to exactly one inspected item, even when
   pockets are reused for targets above 8.
6. **Finish safely.** At the target count the operator closes the hopper gate
   and confirms. The last part in the wheel drains, and the backend validates
   the whole batch and stores the record.

---

## System architecture

```mermaid
flowchart LR
  subgraph PC["Operator PC (local)"]
    UI["React dashboard<br/>Overview · Run Batch · Live State · Recent Batches"]
    subgraph BE["FastAPI backend · 127.0.0.1:8000"]
      API["REST API /api/*"]
      WS["WebSocket /ws<br/>live snapshots"]
      SVC["Batch service<br/>rules · validation · interlocks"]
      LINK["Serial link<br/>PySerial · ACK correlation · PING"]
      SIM["Simulator<br/>(same protocol)"]
      DB[("SQLite<br/>products · batches · item cycles · events")]
    end
  end
  subgraph MC["PackPilot machine (Part A)"]
    FW["GLYPH C3 #1 on the carrier PCB<br/>firmware glyphc3-3.0.0-rc2"]
    SENS["Sensors<br/>IR1 · feeler · IR2 · home switch"]
    ACT["Actuators<br/>stepper · servo diverter · green LED"]
  end
  subgraph POD["Smart Co-Pilot Pod (Part B, standalone)"]
    PFW["GLYPH C3 #2<br/>Pod firmware"]
    PIO["OLED · LED ring<br/>ultrasonic · pouch switch"]
  end

  UI -- "HTTP / JSON" --> API
  WS -- "live state" --> UI
  API --> SVC
  SVC --> DB
  SVC <--> SIM
  SVC <--> LINK
  LINK <-- "USB serial · JSONL protocol v1 · 115200 baud" --> FW
  SENS --> FW
  FW --> ACT
  PIO <--> PFW
```

- **One device source at a time.** The operator explicitly chooses Simulator
  or Hardware, and the backend never switches automatically.
- **Event-sourced records.** Device events are stored as received, then
  folded into item cycles, counters and batch outcomes. The dashboard only
  displays what the backend derived.
- **Single protocol contract.** The firmware, the backend and the simulator
  all implement [`shared/protocol/protocol_v1.md`](shared/protocol/protocol_v1.md).
- **Two independent controllers.** The Co-Pilot Pod has no signal, GPIO or
  serial connection to the machine controller or the PC software. It can be
  powered off without affecting the machine.

---

## Hardware architecture

**Machine controller (Part A)**, with the carrier PCB headers in brackets:

```mermaid
flowchart LR
  PCUSB["Operator PC"] <-->|"USB-C · CDC serial · logic power"| MCU["GLYPH C3 #1<br/>ESP32-C3-MINI-1-N4<br/>(H2 / H3 sockets)"]

  IR1["IR1 · pocket inspection [H7]"] -->|GPIO0| MCU
  FEEL["Feeler switch · double stack [H11]"] -->|GPIO2| MCU
  IR2["IR2 · exit [H8]"] -->|GPIO3| MCU
  HOME["Home switch [H10]"] -->|GPIO20| MCU

  MCU -->|GPIO4–7| DRV["ULN2003 driver [H4]"] --> STEP["28BYJ-48 stepper<br/>8-pocket wheel"]
  MCU -->|"GPIO10 · 50 Hz PWM"| SERVO["Servo Y-diverter [H5]<br/>PASS / REJECT"]
  MCU -->|GPIO1| LEDG["Green PASS LED [H13]"]
  MCU -.->|"GPIO8 (optional)"| LEDR["Red LED [H14]"]
  MCU -.->|"GPIO21 (optional)"| BUZ["Active buzzer [H12]"]

  PSU["5 V 2 A adapter [H9]<br/>+5V_EXT · C1 220 µF"] --> DRV
  PSU --> SERVO
```

**Smart Co-Pilot Pod (Part B)**, a separate controller with its own USB power:

```mermaid
flowchart LR
  USB["USB-C 5 V"] --> POD["GLYPH C3 #2<br/>Co-Pilot Pod"]
  US["HC-SR04 ultrasonic<br/>hopper level"] -->|"TRIG GPIO0 · ECHO GPIO1 (2.2 kΩ)"| POD
  SW["Pouch-detect switch"] -->|GPIO3| POD
  POD -->|"I2C GPIO4 / GPIO5"| OLED["0.96-inch OLED"]
  POD -->|"GPIO6"| RING["16-LED WS2812B ring"]
```

The physical flow of a part is: **hopper → slide gate → 8-pocket wheel →
inspection station (IR1 + feeler) → exit (IR2) → servo Y-diverter → PASS
outlet or REJECT bin.**

**Power.** USB-C from the PC powers the GLYPH C3 logic, and the controller's
3.3 V output supplies the IR sensors and the switch pull-ups. The stepper
driver and the servo run from a separate 5 V 2 A adapter (`+5V_EXT`) with a
220 µF bulk capacitor. All grounds are common. The firmware never drives the
stepper coils and the servo at the same time.

---

## Carrier PCB

The machine controller sits on **`PackPilot_Carrier_V1`**, a custom
through-hole carrier board that replaces breadboard wiring. Two boards were
fabricated.

| | |
|---|---|
| Board | 2-layer FR4, 75 × 65 mm, 1.6 mm, 1 oz copper, ground pour on the bottom layer, 4 × M3 mounting holes |
| Design | EasyEDA Pro. Manufacturing files: [`hardware/wiring/`](hardware/wiring/) |
| Controller | PCBCupid GLYPH C3 in 1×16 (H2) and 1×12 (H3) female headers, so the controller can be removed |
| Connectors | One pluggable male header per module (H4–H14). See [Wiring and pin mapping](#wiring-and-pin-mapping). |
| Power | `+5V_EXT` from H9, through C1 (220 µF 50 V), to the servo (H5) and the stepper driver (H4). The USB 5 V pin is not connected to `+5V_EXT`. |
| Passives | R1 2.2 kΩ (green LED), R2 2.2 kΩ (optional red LED), R3 2.2 kΩ (GPIO2 boot-safe pull-up) |

| Top side | Bottom side | Controller fitted |
|---|---|---|
| ![Fabricated carrier PCB, top side, showing headers H2 to H14, R1 to R3 and C1](media/photos/pcb_fabricated_front.jpg) | ![Fabricated carrier PCB, bottom side, with the ground pour](media/photos/pcb_fabricated_back.jpg) | ![Carrier PCB with the GLYPH C3 controller and the module wiring connected](media/photos/pcb_populated_glyph_c3.jpg) |

PCB details and the header pin-outs are in [`hardware/`](hardware/). The
wiring schematic and the PCB manufacturing files (Gerbers, drill files and a
ready-to-order zip) are in [`hardware/wiring/`](hardware/wiring/).

---

## Components (BOM)

The full bill of materials, with ratings and connections, is in
[`hardware/bom/PackPilotTeach_BOM.csv`](hardware/bom/PackPilotTeach_BOM.csv).

**Machine (Part A)**

| Component | Model / specification | Qty | Role |
|---|---|---|---|
| Controller | PCBCupid GLYPH C3 (ESP32-C3-MINI-1-N4) | 1 | Machine control and USB-C serial link to the PC |
| Carrier PCB | `PackPilot_Carrier_V1`, 2-layer FR4, 75 × 65 mm | 1 | Connects controller, sensors, driver, servo and power |
| Stepper motor | 28BYJ-48, 5 V | 1 | Drives the 8-pocket wheel |
| Stepper driver | ULN2003 driver board | 1 | Drives the stepper coils |
| Diverter servo | Hobby servo, 5 V, 50 Hz PWM | 1 | Y-diverter, PASS / REJECT routing |
| IR sensors | FC-51 IR obstacle module (LM393), 3.3 V | 2 | IR1 pocket inspection, IR2 exit confirmation |
| Limit switches | 3-pin lever microswitch | 2 | Home switch; feeler (double-stack) switch |
| Actuator supply | 5 V 2 A DC adapter | 1 | Separate supply for stepper and servo |
| Capacitor C1 | 220 µF 50 V electrolytic | 1 | Bulk decoupling on `+5V_EXT` |
| Resistors R1, R3 | 2.2 kΩ, 1/4 W | 2 | Green LED current limit; GPIO2 pull-up |
| Green LED | 5 mm | 1 | PASS / ready indicator |
| Red LED + R2, active buzzer | 5 mm red LED + 2.2 kΩ; active buzzer | optional | Local fault indication (H14 / H12) |
| Headers | 2.54 mm female 1×16 + 1×12, male headers | 1 set | Controller sockets and module connectors |
| Mechanical | Custom PLA prints; 3 mm laser-cut clear acrylic top cover | 1 set | Wheel, hopper, Y-chute, enclosure, top cover |
| USB-C data cable | USB 2.0 data | 1 | PC link |

**Smart Co-Pilot Pod (Part B)**

| Component | Model / specification | Qty | Role |
|---|---|---|---|
| Controller | PCBCupid GLYPH C3 (ESP32-C3-MINI-1-N4) | 1 | Runs the Pod firmware |
| OLED display | 0.96-inch I2C, SSD1306, 128 × 64 | 1 | Hopper level and pouch status |
| LED ring | 16-LED WS2812B, 67 mm OD / 53 mm ID | 1 | Status dial around the OLED |
| Ultrasonic sensor | HC-SR04 + 2.2 kΩ ECHO protection resistor | 1 | Hopper fill level |
| Pouch-detect switch | 3-pin lever microswitch | 1 | Detects the pouch cassette |
| Pouches | 2 × 3 inch zip-lock | 1 pack | Packaging pouches for the cassette |
| USB-C data cable | USB 2.0 data | 1 | Pod power and programming |

---

## Wiring and pin mapping

Machine controller, as wired on the carrier PCB. The source of truth in the
firmware is
[`board_config.hpp`](firmware/arduino/PackPilot_GLYPH_C3/src/packpilot/board_config.hpp).
The ESP32-C3 uses 3.3 V logic only.

| Signal | GPIO | PCB header | Direction / level |
|---|---|---|---|
| IR1 pocket inspection | 0 | H7 (3.3 V, GND, OUT) | Input |
| Green PASS LED | 1 | H13 (through R1) | Output, active-HIGH |
| Feeler (double-stack) switch | 2 | H11 (R3 pull-up) | Input, `INPUT_PULLUP` + external 2.2 kΩ (strapping pin) |
| IR2 exit | 3 | H8 (3.3 V, GND, OUT) | Input |
| ULN2003 IN1–IN4 (28BYJ-48) | 4, 5, 6, 7 | H4 (pins 1–4; 5 `+5V_EXT`, 6 GND) | Outputs |
| Red LED (optional) | 8 | H14 (through R2) | Output, active-LOW (strapping pin) |
| Servo Y-diverter signal | 10 | H5 (1 GND, 2 `+5V_EXT`, 3 signal) | 50 Hz PWM output |
| Home switch | 20 | H10 | Input, `INPUT_PULLUP` |
| Active buzzer (optional) | 21 | H12 | Output, active-HIGH (shared with UART0 TX) |
| 5 V 2 A actuator supply | — | H9 (1 `+5V_EXT`, 2 GND) | Power input |

The IR sensors are powered from 3.3 V so their outputs are safe for the
ESP32-C3 inputs.

Sensor active levels (HIGH or LOW) are not hard-coded. They are part of the
taught product profile, so the same firmware works with either sensor
polarity.

Wiring documents:
- [`hardware/wiring/PackPilotTeach_Wiring_Schematic.pdf`](hardware/wiring/PackPilotTeach_Wiring_Schematic.pdf):
  wiring schematic, pin-to-pin connection table, power budget and the
  pre-power-on checklist.
- [`hardware/README.md`](hardware/README.md#header-map-machine-controller):
  header map of the fabricated board.

The Co-Pilot Pod wiring is listed in
[Smart Co-Pilot Pod (Part B)](#smart-co-pilot-pod-part-b).

---

## Mechanical design and CAD

The machine is a tabletop indexing feeder:

- **Hopper with a manual slide gate.** The operator opens it to start
  feeding and closes it when the target count is reached.
- **8-pocket indexing wheel** driven by the 28BYJ-48 stepper and indexed one
  pocket at a time. A tab on the wheel rim actuates the home switch once per
  revolution, giving the wheel an absolute reference.
- **Clear acrylic top plate** over the wheel, so every pocket stays visible.
- **Inspection station** with IR1 (part present) and a feeler switch that a
  double-stacked part presses.
- **Exit chute** with IR2 confirming that each part left the wheel.
- **Servo Y-diverter** that sends each part to the PASS outlet or the REJECT
  bin.
- **Base enclosure** for the motor, the carrier PCB and the wiring.

| Fusion 360 assembly | Y-chute and diverter servo | Indexing wheel (Fusion 360) |
|---|---|---|
| ![Fusion 360 model of the machine with hopper, top plate, wheel, Y-chute and servo](cad/screenshots/fusion360_assembly.jpg) | ![Fusion 360 detail of the Y-chute with the diverter servo](cad/screenshots/fusion360_y_chute_diverter.png) | ![Fusion 360 model of the 8-pocket indexing wheel with its home tab](cad/screenshots/fusion360_indexing_wheel.jpg) |

**CAD files** ([`cad/`](cad/)):

| File | Contents |
|---|---|
| [`cad/fusion360/PackPilotTeach_Assembly.f3z`](cad/fusion360/PackPilotTeach_Assembly.f3z) | Editable Fusion 360 archive of the machine assembly |
| [`cad/step/`](cad/step/) | STEP exports of the Fusion 360 parts (19 files), for any CAD tool |
| [`cad/drawings/PackPilotTeach_Design_Drawings.pdf`](cad/drawings/PackPilotTeach_Design_Drawings.pdf) | Parametric design drawings of the wheel, base deck, motor hub, hopper, Y-chute, enclosure and assembly order |
| [`cad/stl/`](cad/stl/) | Parametric reference models of the main parts and the full assembly (STL) |
| [`cad/dxf/`](cad/dxf/) | Laser-cutting outlines for 3 mm acrylic (wheels, top frame, tolerance test strip) |
| [`cad/scripts/packpilot_fusion360_generator.py`](cad/scripts/packpilot_fusion360_generator.py) | Fusion 360 script that rebuilds the parametric reference parts |

---

## Smart Co-Pilot Pod (Part B)

The Co-Pilot Pod is a standalone operator-assistance unit for the packing
station. It answers two questions at the machine, without looking at the PC
screen:

- **Is there enough material in the hopper?**
- **Is a pouch in place under the PASS outlet?**

The Pod runs on **its own GLYPH C3** with its own firmware
([`hardware/copilot_pod/`](hardware/copilot_pod/)). It shares no signal
lines, GPIO pins or serial port with the machine controller, the backend or
the dashboard. The machine firmware, the protocol and the software are the
same whether or not the Pod is present.

| Function | Hardware | Behaviour |
|---|---|---|
| Hopper level | HC-SR04 ultrasonic sensor looking down into the hopper | Distance is smoothed and mapped to 0–100 %, with a refill warning below 25 % |
| Pouch detection | Slide-in pouch cassette that presses a microswitch | The switch reads LOW when the cassette is in place |
| Local display | 0.96-inch OLED inside a 16-LED WS2812B ring | Shows the hopper %, a level bar, pouch status and distance |

| Condition | LED ring | OLED |
|---|---|---|
| No pouch cassette | Whole ring pulses red / amber | `INSERT POUCH!` |
| Cassette in place, hopper ≥ 25 % | Green arc proportional to the hopper level, with a cyan running dot | `LOCKED [OK]` · `READY` |
| Cassette in place, hopper < 25 % | Blinking orange / red arc | `ALERT: REFILL` |
| No valid ultrasonic echo | — | `CHECK ULTRASONIC` |

**Pod wiring (GLYPH C3 #2)**

| Device | Signal | GPIO | Supply |
|---|---|---|---|
| OLED (SSD1306, I2C 0x3C / 0x3D) | SDA / SCL | 4 / 5 | 3.3 V |
| WS2812B LED ring | DIN | 6 | 5 V (USB) |
| HC-SR04 | TRIG | 0 | 5 V (USB) |
| HC-SR04 | ECHO | 1, through a 2.2 kΩ series resistor | — |
| Pouch-detect switch | NO / COM | 3 (`INPUT_PULLUP`) / GND | — |

The Pod gives indications only. It does not stop, pause or enable the
machine, and the pouch switch is not a safety interlock. The machine's
safety behaviour is entirely in the machine firmware and the dashboard
interlocks.

Build and flashing steps:
[`hardware/copilot_pod/README.md`](hardware/copilot_pod/README.md).

---

## Software architecture

| Layer | Technology | Responsibilities |
|---|---|---|
| Dashboard | React 19, TypeScript, Vite, Tailwind CSS 4, lucide icons | Overview, Run Batch, Live State and Recent Batches pages; Teach / commissioning wizard; live updates over WebSocket with REST reconciliation. No business rule is recomputed in the browser. |
| Backend | Python, FastAPI, Pydantic, SQLAlchemy | REST API and WebSocket hub; batch lifecycle; evidence-based PASS validation; execution and quality outcomes; commissioning and readiness gates; interlocks for every machine control. |
| Device link | PySerial, USB CDC | Handshake (`HELLO` → `DEVICE_READY` → ACK); one serialised writer; ACK correlation by sequence number; 1 s keep-alive `PING`; duplicate-event protection; link-loss detection. No automatic command retry, because a motion command may already have run. |
| Storage | SQLite (local file) | Products with versioned profiles; batches with an immutable profile snapshot and SHA-256 hash; item cycles; device, item and fault events. |
| Simulator | Python, in-process | Speaks protocol v1 with normal, sorting and fault scenarios, for demonstrations and training without hardware. |

Main API groups (full interactive docs at `http://127.0.0.1:8000/docs`):

| Group | Endpoints |
|---|---|
| Device | `GET /api/device`, `GET /api/device/ports`, `POST /api/device/connect`, `/disconnect`, `/home`, `/jog`, `/reset`, `/diag`, `GET /api/device/diagnostics` |
| Products | `GET/POST /api/products`, `GET/PUT /api/products/{id}`, `POST /api/products/{id}/commission`, `POST /api/products/{id}/apply` |
| Batches | `POST /api/batches/start`, `/{id}/begin`, `/{id}/gate-open-confirm`, `/{id}/gate-closed-confirm`, `/{id}/stop`; `GET /api/batches`, `/summary`, `/{id}`, `/{id}/events` |
| Records | `GET /api/batches/{id}/export` (CSV), `GET /api/batches/{id}/certificate`, `GET /api/analytics` |
| Live | `WS /ws`: machine snapshots and events |

---

## Firmware and USB protocol

The machine firmware is in
[`firmware/arduino/PackPilot_GLYPH_C3/`](firmware/arduino/PackPilot_GLYPH_C3/).
It is a single cooperative, non-blocking loop: serial input, sensor sampling,
motion, the batch state machine, heartbeat and diagnostics never block one
another.

| File | Purpose |
|---|---|
| `PackPilot_GLYPH_C3.ino` | Arduino entry point (`setup()` / `loop()`) |
| `src/packpilot/firmware.cpp` | Protocol, homing, indexing, inspection, sorting, faults, batches |
| `src/packpilot/firmware.hpp` | Firmware version and interface |
| `src/packpilot/board_config.hpp` | Pin assignments and compile-time output safety gates |
| `src/packpilot/machine_core.hpp` | Pure decision logic: classification, pocket targets, exit-pulse window |
| `src/packpilot/provisional_profile.hpp` | Start-up profile for supervised homing and jogging |

**Protocol v1 at a glance** ([full specification](shared/protocol/protocol_v1.md)):

- JSON Lines over USB serial at **115200 baud**. Every message carries
  `"v": 1`, and lines are limited to 1024 bytes.
- Every host command has a sequence number and receives exactly one ACK:
  `ok: true`, or `ok: false` with a reason.
- Device events carry their own sequence number and uptime timestamp, so the
  backend can detect duplicates and gaps.
- Main commands: `HELLO`, `PING`, `SET_PROFILE`, `HOME`, `JOG`,
  `BATCH_START`, `GATE_OPEN_CONFIRM`, `GATE_CLOSED_CONFIRM`, `BATCH_STOP`,
  `RESET_FAULT`, `DIAG_STREAM`.
- Main events: `DEVICE_READY`, `HB` (every 2 s), `STATE`, `HOME_DONE`,
  `INSPECT_PRESENT`, `ITEM_CLASSIFIED`, `SERVO_ROUTE`, `EXIT_CONFIRMED`,
  `GATE_CLOSE_REQUIRED`, `BATCH_PROGRESS`, `BATCH_PASS` / `BATCH_REJECT`,
  `FAULT`, `SENSOR_RAW`.

```mermaid
sequenceDiagram
  participant UI as Dashboard
  participant BE as Backend
  participant FW as ESP32-C3 firmware

  UI->>BE: Connect hardware (COM port)
  BE->>FW: HELLO
  FW-->>BE: DEVICE_READY (firmware, board, capabilities)
  FW-->>BE: ACK ok
  loop every 1 s
    BE->>FW: PING (keeps the host watchdog satisfied)
  end
  UI->>BE: Start batch
  BE->>FW: SET_PROFILE (taught product)
  FW-->>BE: ACK ok
  BE->>FW: BATCH_START (batch, target)
  FW-->>BE: ACK ok
  loop each part
    FW-->>BE: INSPECT_PRESENT · ITEM_CLASSIFIED · SERVO_ROUTE
    FW-->>BE: EXIT_CONFIRMED
    BE-->>UI: live snapshot (WebSocket)
  end
  FW-->>BE: GATE_CLOSE_REQUIRED
  UI->>BE: Gate closed (operator)
  BE->>FW: GATE_CLOSED_CONFIRM
  FW-->>BE: BATCH_PASS / BATCH_REJECT
  BE-->>UI: validated batch record
```

The host never sends servo angles or motor steps directly. It sends
high-level commands, and the firmware decides every physical movement within
its own safety rules.

---

## Build and installation

### Prerequisites

| Tool | Version |
|---|---|
| Python | 3.12 or newer |
| Node.js / npm | Node 22 or newer |
| Git | any recent version |
| Arduino IDE with the Espressif **esp32** board package (core 2.x or 3.x), or PlatformIO | for flashing the firmware |

### 1. Hardware preparation

1. Plug the GLYPH C3 into the H2 / H3 sockets of the carrier PCB.
2. Connect each module to its header as listed in
   [Wiring and pin mapping](#wiring-and-pin-mapping). Power the IR sensors
   from 3.3 V only.
3. Before connecting any power, run the pre-power-on checks:
   - **Short check:** confirm with a multimeter that there is no continuity
     between `+5V_EXT` and GND, or between 3.3 V and GND.
   - **Adapter polarity:** confirm the 5 V adapter's polarity.
   - **C1 orientation:** confirm the orientation of C1.
4. Connect the 5 V 2 A adapter to H9.
5. Connect the GLYPH C3 to the PC with a USB-C data cable.

The full checklist and power budget are in the
[wiring schematic](hardware/wiring/PackPilotTeach_Wiring_Schematic.pdf).

### 2. Flash the machine firmware

**Arduino IDE**

1. Install the Espressif **esp32** board package.
2. Open `firmware/arduino/PackPilot_GLYPH_C3/PackPilot_GLYPH_C3.ino`. Keep the
   whole `PackPilot_GLYPH_C3` folder together: the IDE compiles
   `src/packpilot/` automatically.
3. Select **Tools → Board → ESP32C3 Dev Module** and set
   **USB CDC On Boot → Enabled**.
4. Upload over USB-C. If the upload does not start, hold **BOOT**, tap
   **RESET**, then release **BOOT**.
5. Open the Serial Monitor at **115200 baud**. The board reports
   `DEVICE_READY` with `"fw":"glyphc3-3.0.0-rc2"` and its capabilities.

**PlatformIO (alternative)**

```bash
cd firmware
pio run -e glyph_c3 -t upload
```

Full details: [`firmware/docs/FIRMWARE_BUILD.md`](firmware/docs/FIRMWARE_BUILD.md).

### 3. Backend

Windows PowerShell:

```powershell
cd backend
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8000
```

On macOS / Linux, create the environment with
`python3 -m venv .venv && source .venv/bin/activate`, then run the same
`pip install` and `uvicorn` commands.

Check: <http://127.0.0.1:8000/api/health> · API docs: <http://127.0.0.1:8000/docs>

Configuration is optional; see [`backend/.env.example`](backend/.env.example).
It covers the host, port, SQLite path (default `backend/data/packpilot.db`),
simulator delay and serial baud rate (115200).

### 4. Dashboard

In a second terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open **<http://127.0.0.1:5173>**. The API address is set by `VITE_API_BASE`.
The default is `http://127.0.0.1:8000`; see
[`frontend/.env.example`](frontend/.env.example).

On Windows, `scripts/dev.ps1` starts both servers in separate windows. On
macOS / Linux, use `scripts/dev.sh`.

### 5. Smart Co-Pilot Pod (optional)

Wire the Pod's own GLYPH C3 as listed in
[Smart Co-Pilot Pod (Part B)](#smart-co-pilot-pod-part-b). Then flash
`hardware/copilot_pod/PackPilot_CoPilot_Pod_PartB/PackPilot_CoPilot_Pod_PartB.ino`
with the Adafruit SSD1306 and Adafruit NeoPixel libraries installed. Full
steps, including the hopper distance settings, are in
[`hardware/copilot_pod/README.md`](hardware/copilot_pod/README.md).

Flash the Pod sketch only to the Pod's controller, never to the machine
controller.

---

## Operating procedure

**Connect**
1. In the dashboard header choose **Hardware** and click **Refresh ports**.
   Select the controller's COM port and click **Connect hardware**.
2. The header shows the firmware version, board, device identity and a live
   heartbeat.

**Teach a product** (Run Batch → Teach wizard / commissioning)
1. Use **Home**, **Jog ±1 pocket** and the **Live sensor stream** to observe
   the machine and read each sensor.
2. Enter each machine value with its record status, method and evidence.
   Save, then click **Apply to device**.
3. When every required value is recorded, mark the product **READY**.

**Run a batch** (Run Batch)
1. Select the READY product and set the number of items to process.
2. Click **Home**, then **Create batch**. Open the hopper gate and
   **confirm**, then click **Start batch**.
3. Watch Inspected and Exited, and each item's classification and route, on
   the Run Batch and Live State pages. With the Co-Pilot Pod installed, keep a
   pouch cassette in place and watch the hopper level on the Pod.
4. When prompted, **close the hopper gate and confirm**. The final part
   drains and the batch result is recorded.
5. Review the batch in **Recent Batches**, where you can export it as CSV or
   print its certificate.

**Simulator demonstration.** Choose **Simulator**, pick a scenario (for
example `sort_mixed` or `sort_feeler_reject`), connect, and run the same
workflow. Every simulator record is labelled SIMULATOR.

Operator runbook and troubleshooting:
[`docs/operation/OPERATOR_GUIDE.md`](docs/operation/OPERATOR_GUIDE.md).

---

## Safety mechanisms and fault handling

| Mechanism | Behaviour |
|---|---|
| Compile-time output gates | Motor, servo and feeler-divert outputs are enabled only by build-time gates that must reference a recorded safety sign-off. The build fails otherwise. |
| Safe output states | Every fault, stop and link loss de-energises the stepper coils and detaches the servo *before* the event is reported. |
| Host-link watchdog | If the PC stops communicating for 5 s while the machine is moving or in a batch, the firmware stops all outputs and raises `HOST_LINK_LOST`. |
| Interlocks | Every dashboard control shows why it is unavailable (not connected, not homed, fault active, product not READY, …). Batches require a homed machine and a READY product profile. |
| Motion limits | Homing gives up after 1.25 revolutions, and a jog is at most 8 pockets. Any move that overruns its schedule (2 × nominal + 250 ms) faults. |
| Verified fault reset | A reset is refused while the cause is still sensed (exit sensor blocked, feeler pressed, home switch stuck). After a reset the wheel must be homed again. |
| No automatic resume | A stopped, faulted or disconnected batch is never resumed automatically. It is recorded as such. |
| Unknown is never PASS | A double stack that cannot be safely diverted is held as UNKNOWN and faults. It is never routed as PASS. |
| Electrical separation | Actuators run from a separate 5 V supply with bulk decoupling. The USB 5 V pin is isolated from it. Sensors run at 3.3 V, and the strapping pins are held boot-safe. |
| Independent Co-Pilot Pod | The Pod runs on its own controller and cannot command the machine. |

Structured fault codes, each reported with evidence:

| Code | Meaning |
|---|---|
| `HOME_TIMEOUT` | Home switch not found within 1.25 revolutions |
| `HOME_SWITCH_STUCK` | Home switch never released |
| `HOME_DRIFT` | Home edge outside tolerance during a batch (lost steps) |
| `HOPPER_EMPTY` | Too many empty pockets in a row |
| `FEELER_TRIP` | Double stack that cannot be safely diverted |
| `SENSOR_CONTRADICTION` | Feeler active with no part detected |
| `EXIT_JAM` | Exit sensor blocked longer than the allowed pulse |
| `NO_EXIT_TIMEOUT` | Part not seen leaving in time |
| `EXTRA_EXIT` | Exit pulse that no inspected part accounts for |
| `MOTION_TIMEOUT` | A move overran its schedule |
| `HOST_LINK_LOST` | PC link silent for 5 s during motion or a batch |

---

## Project scope and operating boundaries

- **One product type per batch.** Profiles are taught per product, and the
  first taught product is the M3 hex nut.
- **Two-way classification.** Parts are classified by presence and by
  single / double stack. Dimensional or weight-based inspection is outside
  the project scope.
- **PC-connected operation.** The machine runs with the dashboard connected
  over USB. The PC keeps the record, and the watchdog stops the machine if
  the link is lost.
- **Operator-controlled feeding.** The operator opens and closes the hopper
  slide gate and confirms each step in the dashboard.
- **Route, not destination.** The firmware commands and settles the diverter
  route and confirms each exit. There is no sensor inside the PASS outlet or
  the REJECT bin.
- **Supervised commissioning.** A technician at the machine teaches each new
  product: homing, jogging and measuring.
- **Advisory Co-Pilot Pod.** The Pod reports hopper level and pouch presence
  for the operator. It is not part of the batch record, and it does not
  interlock the machine.

---

## Hardware photographs

All photographs show the real hardware.

| Carrier PCB, top | Carrier PCB, bottom |
|---|---|
| ![Fabricated PackPilot_Carrier_V1, top side](media/photos/pcb_fabricated_front.jpg) | ![Fabricated PackPilot_Carrier_V1, bottom side](media/photos/pcb_fabricated_back.jpg) |
| **Carrier PCB with the GLYPH C3 fitted and wired** | **Indexing wheel under the acrylic top plate** |
| ![Carrier PCB with the GLYPH C3 controller and module wiring](media/photos/pcb_populated_glyph_c3.jpg) | ![8-pocket indexing wheel with home tab and sensor mount under the clear acrylic top plate](media/photos/wheel_acrylic_top_assembly.jpg) |

More photographs: [`media/photos/`](media/photos/). CAD views of the design
are in [Mechanical design and CAD](#mechanical-design-and-cad).

---

## Dashboard screenshots

These screenshots were captured with the built-in simulator (records
labelled SIMULATOR).

| Overview during a batch | Run Batch: gate-close step |
|---|---|
| ![Overview during a 10-item run](docs/operation/judging-screenshots/01-overview-running_1366.png) | ![Run Batch workflow with gate-close prompt](docs/operation/judging-screenshots/02-run-batch-gate-close_1366.png) |
| **Live State: P1–P8 pocket wheel** | **Recent Batches: analytics and item timeline** |
| ![Live State with pocket wheel](docs/operation/judging-screenshots/03-live-state-wheel-running_1366.png) | ![Recent batches, analytics and batch detail](docs/operation/judging-screenshots/04-recent-batches-analytics-detail_1366.png) |

More screenshots, including fault recovery and mobile layouts, are in
[`docs/operation/judging-screenshots/`](docs/operation/judging-screenshots/).

---

## Testing and verification

### Automated tests

Automated checks run on every push and pull request (see the CI badge
above):

| Suite | Command | Covers |
|---|---|---|
| Backend | `cd backend; python -m pytest -q` | API, batch rules, PASS validation, serial link, commissioning, sorting |
| Dashboard | `cd frontend; npm run lint; npm run typecheck; npm run test -- --run; npm run build` | Components, workflow, wording, type safety, production build |
| Firmware (host) | `python firmware/test/host/run_host_tests.py` (needs g++ ≥ 10) | The real firmware source compiled for the PC and run against a simulated machine, in four build configurations |
| End-to-end | `python -m pytest scripts/virtual_t2 -q` (after the firmware host build) | Backend API against the firmware running as a virtual device |

### Hardware verification

| Item | Evidence |
|---|---|
| Carrier PCB | Two boards fabricated; one populated with the GLYPH C3 and wired to the machine modules (photographs above). |
| Power and inputs on the carrier PCB | Checked during the hardware team's bench bring-up:<br/>• `+5V_EXT` measured at 5.2 V on H9, H5 and H4.<br/>• USB 5 V confirmed isolated from `+5V_EXT`.<br/>• IR1, IR2, home and feeler inputs react active-LOW.<br/>• Green LED switches.<br/>• The stepper turns and triggers the home switch. |
| USB link with firmware `glyphc3-3.0.0-rc2` | On the real GLYPH C3: complete `HELLO` → `DEVICE_READY` → ACK handshake with all capabilities reported, steady heartbeat, and the live sensor stream received in the dashboard. |
| Indexing wheel and top plate | Assembled (photograph above). |

The batch results in the dashboard screenshots come from the built-in
simulator. The Co-Pilot Pod's firmware and wiring are documented above, but
none of the verification records above cover its operation.

---

## Repository structure

```
.
├── backend/                     FastAPI backend, simulator, SQLite persistence, tests
├── frontend/                    React dashboard (Vite, TypeScript, Tailwind)
├── firmware/
│   ├── arduino/PackPilot_GLYPH_C3/   Machine firmware (open the .ino)
│   ├── legacy/t1/               Earlier stage build, kept as a rollback
│   ├── docs/                    Flashing guide and pin map
│   ├── test/host/               Firmware host tests and virtual device
│   └── platformio.ini           PlatformIO build (alternative to Arduino IDE)
├── hardware/
│   ├── wiring/                  Wiring schematic, block diagram and PCB Gerber files
│   ├── bom/                     Bill of materials (CSV)
│   └── copilot_pod/             Smart Co-Pilot Pod (Part B): firmware and guide
├── cad/
│   ├── fusion360/               Editable Fusion 360 assembly archive
│   ├── step/                    STEP exports of the Fusion 360 parts
│   ├── drawings/                Design drawings (PDF)
│   ├── stl/                     Parametric reference models (STL)
│   ├── dxf/                     Laser-cutting outlines (DXF)
│   ├── scripts/                 Fusion 360 generator script
│   └── screenshots/             Fusion 360 views
├── media/photos/                Photographs of the hardware
├── shared/protocol/             USB protocol v1 specification and examples
├── docs/
│   ├── development/             Local setup
│   └── operation/               Operator, commissioning and hardware guides, screenshots
├── scripts/                     Dev / test launchers and end-to-end tests
└── design-references/           UI concept images (illustrative only)
```

## Further documentation

| Document | Contents |
|---|---|
| [`hardware/README.md`](hardware/README.md) | Carrier PCB, header map and wiring files |
| [`hardware/copilot_pod/README.md`](hardware/copilot_pod/README.md) | Smart Co-Pilot Pod: wiring, behaviour, build and flash |
| [`cad/README.md`](cad/README.md) | CAD files and how to open them |
| [`shared/protocol/protocol_v1.md`](shared/protocol/protocol_v1.md) | Complete USB protocol specification |
| [`firmware/docs/FIRMWARE_BUILD.md`](firmware/docs/FIRMWARE_BUILD.md) | Firmware build, flash and rollback |
| [`firmware/docs/PIN_MAP.md`](firmware/docs/PIN_MAP.md) | Firmware pin map |
| [`docs/development/LOCAL_SETUP.md`](docs/development/LOCAL_SETUP.md) | Developer setup, database and simulator scenarios |
| [`docs/operation/OPERATOR_GUIDE.md`](docs/operation/OPERATOR_GUIDE.md) | Operator runbook and fault codes |
| [`docs/operation/COMMISSIONING_GUIDE.md`](docs/operation/COMMISSIONING_GUIDE.md) | Teaching a product on the machine |
| [`docs/operation/HARDWARE_HANDOFF.md`](docs/operation/HARDWARE_HANDOFF.md) | Hardware-team handoff |
