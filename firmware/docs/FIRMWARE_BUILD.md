# Firmware build, flash and rollback

| | Folder | Version |
|---|---|---|
| **Final (canonical)** | `firmware/arduino/PackPilot_GLYPH_C3/` | `glyphc3-3.0.0-rc2` |
| T1 rollback (T1-passed, 2026-12-18) | `firmware/legacy/t1/PackPilot_GLYPH_C3_ProtocolV1_v2/` | `glyphc3-2.0.1-t1` (commit `ca52d3f`) |

The final folder is self-contained, with no external libraries:
```
PackPilot_GLYPH_C3/
  PackPilot_GLYPH_C3.ino          entry point (setup/loop delegate to src/packpilot)
  src/packpilot/board_config.hpp   pins + output gates (H6: docs/operation/H6_APPROVAL.md)
  src/packpilot/provisional_profile.hpp   PROVISIONAL boot values (T1 defaults)
  src/packpilot/firmware.hpp / firmware.cpp   protocol, motion, inspection, sorting, faults
  src/packpilot/machine_core.hpp   pure decision logic (classification, ring maths)
```

Controller: PCBCupid GLYPH C3 (ESP32-C3-MINI-1-N4), USB-C native USB CDC,
115200 baud JSONL (`shared/protocol/protocol_v1.md`).

## Configuration as shipped
| Gate (`board_config.hpp`) | Value | Basis |
|---|---|---|
| `kAllowMotorOutputs` | **true** | H6 approval `H6-HWTEAM-2026-12-19` |
| `kAllowServoOutputs` | **true** | same |
| `kFeelerSafeDivertApproved` | **true** | same |
| `kProvisionalBootProfile` | **true** | T1 provisional defaults; supervised HOME / JOG only |

- The boot profile is PROVISIONAL (`profile_id` 0): see the table in
  `docs/operation/HARDWARE_HANDOFF.md`.
- `BATCH_START` is refused on it (`profile_provisional`). Sorting is off
  because no servo pulse has been measured.
- A batch needs a profile applied by the dashboard, and the dashboard requires
  READY, which means H7 measurements recorded.
- Always active, whatever the gates:
  - faults, BATCH_STOP and a 5 s host-link loss de-energise the coils and
    detach the servo;
  - a fault reset is refused while IR2, the feeler or a stuck home switch is
    still active;
  - motion timeout, home timeout and stuck-switch detection.

## Flash (Arduino IDE)
1. Espressif **esp32** board package, core 2.x or 3.x (both LEDC APIs are
   supported). Record the version used.
2. Open `firmware/arduino/PackPilot_GLYPH_C3/PackPilot_GLYPH_C3.ino`. The IDE
   compiles `src/packpilot/*` automatically.
3. Tools: Board **ESP32C3 Dev Module** (or the PCBCupid GLYPH C3 entry),
   **USB CDC On Boot: Enabled**. Upload over USB-C. If the upload does not
   start: hold BOOT, tap RESET, release BOOT.
4. Serial Monitor, 115200 baud. The boot line shows:
   - `DEVICE_READY` with `"fw":"glyphc3-3.0.0-rc2"`;
   - `"profile_id":0`;
   - capabilities including `motor_outputs`, `servo_outputs`, `servo_sorting`
     and `feeler_divert`.

PlatformIO alternative: `cd firmware && pio run -e glyph_c3 -t upload`.

The ESP32 compile is done by the hardware team. In this repository the same
source is compiled and tested on the host only:
- the shipped configuration;
- a host-only gates-off configuration;
- the virtual board.

## rc1 → rc2 (serial output fix)
- **rc1 problem:** the ESP32-C3 USB CDC driver has a 256-byte TX buffer by
  default, and the firmware runs it with TX timeout 0. Every line longer than
  256 bytes was cut and the next line glued to it. DEVICE_READY is such a line,
  so the HELLO ACK was lost and the dashboard reported
  `hardware_handshake_failed:ack_timeout`.
- **rc2 fix:**
  - serial output goes through a 4 KB line queue;
  - the queue hands the driver only what `Serial.availableForWrite()` allows;
  - if the host stops reading, the firmware drops whole lines and never cuts
    one;
  - the driver's TX buffer is raised to 1 KB.
- The control loop still never blocks on serial output.
- Nothing else changed: gates, profile values and safety behaviour are the
  same as rc1.

## Rollback to T1
Open the T1 `.ino` under `firmware/legacy/t1/` and upload it with the same
settings. The dashboard recognises it by its capabilities and keeps T1's limits
(no hardware fault reset).

## Host tests (no hardware)
`python firmware/test/host/run_host_tests.py [real,gatesoff,virtual,divert]`
needs g++ ≥ 10. It builds the firmware source with
`-Wall -Wextra -Werror` and runs each scenario against a simulated machine.
It also builds the `vdevice_*` real-time virtual devices used by
`scripts/virtual_t2`.
