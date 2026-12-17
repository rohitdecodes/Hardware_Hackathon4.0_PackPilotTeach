# Pin map — PROPOSED / NOT BENCH VERIFIED

Status: **unverified**. No standalone hardware handoff file exists in this
repository; the only source is the summary in the Phase 3 Execution Plan
§2.1 (17 Dec handoff). The hardware team owns final schematic, connector,
voltage, strapping-pin and bench verification.

| Signal | Proposed GPIO | Notes |
|---|---|---|
| MG90S servo (Y-diverter) | GPIO10 | Proposed only; verify PCB + power budget |
| Feeler / double-stack switch | GPIO2 | Strapping pin — review reset/boot behaviour |
| Red REJECT LED | GPIO8 | Strapping pin — review reset/boot behaviour |
| Stepper (28BYJ-48/ULN2003), IR1, IR2, home, buzzer, green LED | **not recorded** | Do not invent; obtain from hardware team |

Gates in `include/packpilot/board_config.hpp` remain false
(`kBoardPinsVerified`, `kAllowMotorOutputs`, `kAllowServoOutputs`) until
bench evidence is signed off. No pulse widths, angles, steps/rev, sensor
levels or timings are recorded here — all remain NOT_MEASURED.
