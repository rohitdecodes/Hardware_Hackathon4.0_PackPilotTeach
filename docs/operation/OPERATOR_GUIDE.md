# Operator guide — runbook and troubleshooting

Status: software-complete, outputs enabled under the H6 approval. H7
calibration is still open: until the profile is READY, only supervised
HOME / JOG is possible (see `COMMISSIONING_GUIDE.md`). Simulator and
hardware are always labelled separately (SIMULATOR / HARDWARE banner).

## Start
1. Backend: `cd backend; .\.venv\Scripts\Activate.ps1; uvicorn app.main:app --host 127.0.0.1 --port 8000`
2. Frontend: `cd frontend; npm run dev` → http://127.0.0.1:5173
3. Hardware: plug in the USB-C cable, then in the header choose **Hardware**,
   **Refresh ports**, select the port and click **Connect hardware**. The
   header shows the device id, firmware and heartbeat age; they update live
   without a reload.

## Run a batch
1. Select the product (it must be READY for hardware) and the number of items.
2. **Home**, then **Create batch**. Open the hopper gate and confirm it.
3. **Start batch**. The backend sends the READY profile, then BATCH_START.
   - If either is refused, the batch stays CREATED and nothing runs. The reason
     is shown.
   - If the device does not acknowledge the start, the backend stops it and
     records the batch ABORTED with `BATCH_START_UNCONFIRMED`.
4. Watch the counts: Inspected, Exited, PASS, REJECT, Unknown and In flight.
5. At target, when GATE CLOSE REQUIRED appears: physically close the gate and
   confirm. The final item drains, and the batch ends PASS, REJECT or
   INCONSISTENT. Execution and quality are reported separately.
6. **Safe stop** halts at once and records the batch ABORTED; it is never
   resumed. After a stop that happened during motion, the wheel must be homed
   again.

## Faults
Every fault stops the stepper (coils off) and detaches the servo before it is
reported.

1. Read the fault code and its evidence in Live State.
2. Isolate power by the approved procedure before reaching in.
3. Clear the cause, then click **Reset fault**. The firmware refuses the reset
   while the cause is still sensed:
   - `fault_condition_present:IR2_ACTIVE` — the exit is still blocked;
   - `…:FEELER_ACTIVE` — the feeler is still pressed;
   - `…:HOME_ACTIVE` — the home switch is stuck.
4. After the reset, home the wheel again. There is no resume: a faulted batch
   ends ABORTED (FAULTED) and a new batch is started.

## Common codes
| Code | Meaning / action |
|---|---|
| `motor_outputs_disabled_by_safety_gate` | Firmware built with outputs disabled (e.g. the T1 rollback build). Not expected with the final build. |
| `profile_provisional` | The device is on its PROVISIONAL boot defaults: HOME / JOG only. A batch applies the READY profile first. |
| `profile_required` / `profile_not_applied` | Apply the profile (commissioning) or start a batch (applies READY profile). |
| `not_homed` | Home first (always needed after reset, stop during motion, or profile geometry change). |
| `fault_reset_required` | Reset the fault before HOME/JOG/start. |
| `hardware_profile_not_ready:<status>` | Profile not commissioned READY (or STALE). |
| `servo_driver_unavailable` | Servo PWM could not attach; check the servo build / wiring. |
| `HOME_TIMEOUT` / `HOME_SWITCH_STUCK` / `HOME_DRIFT` | Home switch not found / never released / position slipped. Check switch, cam and motor. |
| `NO_EXIT_TIMEOUT` / `EXIT_JAM` / `EXTRA_EXIT` | Item did not exit / IR2 blocked / unexpected IR2 pulse. Clear the chute. |
| `FEELER_TRIP` | Double stack held as UNKNOWN: divert is approved but needs sorting enabled with measured servo pulses. Remove by hand. |
| `SENSOR_CONTRADICTION` | Feeler active with no item at IR1. Check sensors. |
| `HOPPER_EMPTY` | Too many empty pockets in a row. Refill / check gate. |
| `HOST_LINK_LOST` | The device lost the PC for 5 s while moving; it stopped itself. Reconnect, reset, re-home. |
| Heartbeat STALE / link lost | USB problem. A running batch is recorded CONNECTION_LOST; reconnect and check Live State. |

History, CSV exports, certificates and analytics are under Recent Batches.
Simulator certificates are not production certificates.
