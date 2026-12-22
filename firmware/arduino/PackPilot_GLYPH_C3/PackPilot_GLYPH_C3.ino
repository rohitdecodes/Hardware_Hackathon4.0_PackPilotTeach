// PackPilot-Teach GLYPH C3 firmware: canonical final-demo sketch.
// Firmware version: glyphc3-3.0.0-rc2 (see src/packpilot/firmware.hpp).
//
// All behaviour lives in src/packpilot/ (compiled automatically by the
// Arduino IDE / arduino-cli). Pins and output gates: src/packpilot/board_config.hpp.
// Protocol: shared/protocol/protocol_v1.md. Build/flash: firmware/docs/FIRMWARE_BUILD.md.
//
// Arduino IDE settings: board "ESP32C3 Dev Module" (or the PCBCupid GLYPH C3
// entry if installed), USB CDC On Boot: Enabled, upload over the USB-C port.
//
// SAFETY: motor, servo and feeler-divert outputs are enabled under the hardware
// team's H6 approval (reference H6-HWTEAM-2026-12-19, board_config.hpp). The
// board boots with the PROVISIONAL T1 defaults (src/packpilot/provisional_profile.hpp)
// for supervised HOME / JOG only; batches need a profile applied by the host.
// Every fault, stop and link loss still de-energises the coils and the servo.
// Rollback: firmware/legacy/t1/ holds the T1-passed build (glyphc3-2.0.1-t1).
#include "src/packpilot/firmware.hpp"

void setup() { packpilot::fw::setup(); }

void loop() { packpilot::fw::loop(); }
