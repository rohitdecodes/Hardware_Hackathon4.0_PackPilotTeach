# Hardware-team handoff — PackPilot-Teach final demo firmware

**Status: software-complete, actuator-capable, H6 approved. Not yet
physically commissioned: H7 calibration is open.** The machine has not moved
under this firmware yet.

## Flash this
Folder `firmware/arduino/PackPilot_GLYPH_C3/`, firmware `glyphc3-3.0.0-rc2`.

rc2 replaces rc1. On the bench, rc1 cut every serial line longer than 256 bytes,
so the dashboard could not connect (`hardware_handshake_failed:ack_timeout ...
HELLO`). rc2 changes only how serial output is buffered.
- Arduino IDE settings: ESP32C3 Dev Module, USB CDC On Boot: Enabled.
- Upload over USB-C.
- Full steps, and the T1 rollback (`firmware/legacy/t1/`), are in
  `firmware/docs/FIRMWARE_BUILD.md`.

## Output gates (`src/packpilot/board_config.hpp`)
| Gate | Value |
|---|---|
| Motor outputs (ULN2003, GPIO4–7) | enabled |
| Servo output (GPIO10) | enabled |
| Feeler divert (double stack → REJECT) | enabled |
| Sign-off reference | `H6-HWTEAM-2026-12-19` → `docs/operation/H6_APPROVAL.md` |

## PROVISIONAL boot profile (`src/packpilot/provisional_profile.hpp`)
All values come unchanged from the T1 sketch's "PROVISIONAL DEFAULTS". **None
is measured.** They are for supervised HOME / JOG only. Batches are refused
on them, and sorting is off.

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
| home_drift_tolerance_steps | **not set** | none in project; drift checks run only in batches |
| sort PASS / REJECT pulse, sort settle | **not set** | none in project; servo not driven |

## Commissioning (H7)
Follow `docs/operation/COMMISSIONING_GUIDE.md`. In short:
1. HOME and JOG under supervision.
2. Record the sensor levels using DIAG.
3. Measure every value, record it MEASURED, then Apply and HOME.
4. Run supervised PASS, then REJECT, then mixed batches.
5. Mark READY.

To run the dashboard, see `docs/development/LOCAL_SETUP.md`, then
`docs/operation/OPERATOR_GUIDE.md`.

## Verified in software (no hardware)
- Host firmware tests of the shipped configuration (gates open, provisional
  boot profile):
  - homing, its timeout, a stuck switch and drift;
  - indexing and motion timeout;
  - PASS route; double-stack REJECT;
  - missing, jammed and extra exits; sensor contradiction;
  - verified reset, stop and drain, the watchdog, framing and profile
    validation.
- A gates-off build still refuses every move.
- Backend and dashboard against the same firmware running as a virtual device:
  connect, provisional HOME / JOG, and no batch on provisional values. The
  earlier full virtual T2 runs (23 scenarios) also apply.

## Limitations
- The ESP32 build and flash are done by you; they have not been done in this
  repository.
- The provisional values are not measurements:
  - 4096 is a nominal figure, so expect index error until steps_per_rev is
    measured;
  - the active levels are unconfirmed for this wiring.
- Servo PASS / REJECT positions do not exist yet, so automatic sorting needs
  H7 measurements first.
- Bin destination is not sensor-confirmed: the route is commanded and the exit
  is detected, nothing more.
- Closing the COM port reboots the board, which comes back on the provisional
  profile, unhomed.
- RESUME, PURGE and CAL_RUN are not implemented. A stopped or faulted batch is
  never resumed.
- A fault reset checks sensors only. It is not proof that a jam is physically
  cleared.
