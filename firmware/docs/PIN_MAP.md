# Pin map — GLYPH C3 (source: `src/packpilot/board_config.hpp`)

Source: the hardware team's GLYPH C3 sketch v2.0 ("as-built, breadboard
verified"), unchanged through the T1 build. There is no schematic, PCB, BOM or
datasheet in this repository; the hardware team owns the final wiring record.
3.3 V logic only.

| Signal | GPIO | Direction / level | Status |
|---|---|---|---|
| IR1 pocket inspection | 0 | input | T1: reacts (2026-12-18) |
| Green PASS LED | 1 | output, active-HIGH | not checked |
| Feeler / double-stack switch | 2 | INPUT_PULLUP + external 2.2 k (strapping pin) | T1: reacts |
| IR2 exit | 3 | input | T1: reacts |
| ULN2003 IN1–IN4 (28BYJ-48) | 4, 5, 6, 7 | output | enabled (H6 approved 2026-12-19); first supervised motion pending |
| Red REJECT/FAULT LED | 8 | output, active-LOW (strapping pin) | not checked |
| Y-diverter servo signal | 10 | LEDC PWM output | enabled (H6 approved 2026-12-19); PASS/REJECT pulses not yet measured |
| Home switch | 20 | INPUT_PULLUP | T1: reacts |
| Active buzzer | 21 | output, active-HIGH (UART0 TX: chirps at boot) | not checked |

Active levels: the firmware boots with T1's provisional active-LOW for all four
inputs (`provisional_profile.hpp`). The measured levels are recorded in H7 and
sent in the profile (`*_active_level` = `LOW`/`HIGH`).

The H6 approval (reference `H6-HWTEAM-2026-12-19`, gates in
[`FIRMWARE_BUILD.md`](FIRMWARE_BUILD.md#configuration-as-shipped)) covers these outputs. Still to
observe and record at H7, during the first supervised motion:
- which way the wheel turns for "CW" (the IN1→IN4 sequence);
- that indexing is free of missed steps.
