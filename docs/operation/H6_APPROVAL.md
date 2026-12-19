# H6 safety approval — record

| | |
|---|---|
| Reference | `H6-HWTEAM-2026-12-19` (the value of `kH6SignoffRef` in `firmware/arduino/PackPilot_GLYPH_C3/src/packpilot/board_config.hpp`) |
| Approved by | PackPilot-Teach hardware team |
| Communicated to software | 2026-12-19, by the project owner, as "H6 is officially confirmed as APPROVED by our hardware team" |
| Scope | Motor outputs (ULN2003 / 28BYJ-48, GPIO4–7), servo output (Y-diverter, GPIO10), feeler divert (double stack routed to REJECT) |
| Firmware | Recorded against `glyphc3-3.0.0-rc1`; current build `glyphc3-3.0.0-rc2` (rc1 + serial output fix only: gates, outputs and safety behaviour unchanged). Canonical folder `firmware/arduino/PackPilot_GLYPH_C3/` |

This file records that approval so the firmware gates can be traced to it. It
is **not** the hardware team's checklist or evidence. No external certificate
or signed document is held in this repository, and none is implied. The
detailed H6 records stay with the hardware team.

H6 does not cover calibration. The profile values are PROVISIONAL until H7
measurements are recorded (`COMMISSIONING_GUIDE.md`).

The approval does not change the firmware's safety behaviour:
- every fault, BATCH_STOP and host-link loss de-energises the stepper and
  detaches the servo;
- a fault reset is refused while its cause is still sensed;
- batches need a host-applied profile.
