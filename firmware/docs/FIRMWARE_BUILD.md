# Firmware build, flash and rollback

| | Folder | Version |
|---|---|---|
| **Final (canonical)** | `firmware/arduino/PackPilot_GLYPH_C3/` | `glyphc3-3.0.0-rc2` |
| T1 rollback (T1-passed, 2026-12-18) | `firmware/legacy/t1/PackPilot_GLYPH_C3_ProtocolV1_v2/` | `glyphc3-2.0.1-t1` (commit `ca52d3f`) |

The final folder is self-contained, with no external libraries:
```
PackPilot_GLYPH_C3/
  PackPilot_GLYPH_C3.ino          entry point (setup/loop delegate to src/packpilot)
  src/packpilot/board_config.hpp   pins + output gates (H6 sign-off reference: kH6SignoffRef)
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

- The boot profile is PROVISIONAL (`profile_id` 0): see
  [PROVISIONAL boot profile](#provisional-boot-profile) below.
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

## PROVISIONAL boot profile
Source: `src/packpilot/provisional_profile.hpp`. All values come unchanged
from the T1 sketch's "PROVISIONAL DEFAULTS". **None is measured.** They are
for supervised HOME / JOG only. Batches are refused on them, and sorting is
off. The first valid `SET_PROFILE` replaces them; only a reboot restores them.

| Parameter | Provisional value | Source |
|---|---|---|
| steps_per_rev | 4096 | T1 (labelled "nominal") |
| home_offset_steps | 0 | T1 |
| index_direction | CW (IN1→IN4 sequence) | T1 |
| step_interval_us | 1500 | T1 fixed step timing |
| index_settle_ms | 120 | T1 |
| IR1 / IR2 / home / feeler active level | LOW / LOW / LOW / LOW | T1 |
| ir1 / home / feeler debounce | 0 ms (none) | T1 had no debounce |
| ir2_min_pulse_ms / ir2_max_pulse_ms | 15 / 500 | T1 |
| exit_timeout_ms | 1200 | T1 |
| max_empty_run | 10 | T1 |
| sort_pwm_hz / sort_clear_ms | 50 / 150 | T1 (recorded; sorting off) |
| home_drift_tolerance_steps | **not set** | drift checks run only in batches |
| sort PASS / REJECT pulse, sort settle | **not set** | servo not driven |

Measuring and recording the real values (H7) is described in
[`docs/operation/COMMISSIONING_GUIDE.md`](../../docs/operation/COMMISSIONING_GUIDE.md).

## Known limitations
- 4096 steps per revolution is a nominal figure. Expect index error until
  `steps_per_rev` is measured.
- The firmware holds no servo PASS / REJECT positions. Automatic sorting needs
  a commissioned profile applied by the host.
- The bin destination is not sensor-confirmed: the route is commanded and the
  exit is detected, nothing more.
- Closing the COM port reboots the board. It comes back on the provisional
  profile, unhomed.
- RESUME, PURGE and CAL_RUN are not implemented. A stopped or faulted batch is
  never resumed.
- A fault reset checks the sensors only. It does not prove that a jam has been
  physically cleared.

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
