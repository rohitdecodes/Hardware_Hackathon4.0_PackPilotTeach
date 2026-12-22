# Commissioning guide — H6 (approved) and H7 (calibration)

## H6 — approved
The hardware team approved H6 on 2026-12-19 (reference
`H6-HWTEAM-2026-12-19`). The final firmware is built with motor, servo and
feeler-divert outputs enabled under that approval
([output gates](../../firmware/docs/FIRMWARE_BUILD.md#configuration-as-shipped)).
H6 is not repeated here.

## Starting point: PROVISIONAL, not measured
After flashing, the board boots with the T1 provisional defaults
([table](../../firmware/docs/FIRMWARE_BUILD.md#provisional-boot-profile)). No
value in that table is measured.

Use them only for **supervised commissioning moves**: HOME and single JOG
steps, with a technician at the machine and the power isolation within reach.
The firmware enforces this:
- it refuses batches on these values (`profile_provisional`);
- it never drives the servo with them, because sorting is off.

The dashboard additionally refuses hardware batches until the product profile
is READY.

## H7 — measure, record, commission
Use the dashboard: Run Batch → **Teach wizard / commissioning**.
- Every value is saved with a record: status, method, evidence and technician.
- The server adds the time, device id and firmware.
- A value counts for READY only when its record is **MEASURED** or
  **VERIFIED** for that exact value. Changing a value later drops it back to
  PROVISIONAL.

1. Connect the hardware. The Commissioning panel shows "Device profile:
   firmware PROVISIONAL defaults".
2. **HOME** under supervision. Note whether the wheel turned the expected way
   and whether HOME_DONE was reached. A HOME_TIMEOUT fault carries its
   evidence.
3. **Sensor levels**: Live State → Live sensor stream (DIAG). Record the pin
   level of each sensor:
   - IR1: empty pocket vs nut;
   - IR2: clear vs blocked;
   - home switch: free vs pressed;
   - feeler: single vs double stack.
4. **steps_per_rev**: measure home-to-home over at least 3 revolutions and
   record the spread. 4096 is only the T1 nominal placeholder.
5. **home_offset_steps** (P1 centred at the inspection station) and **index
   direction**: check every pocket with JOG ±1.
6. **step_interval_us**: the shortest interval with no missed steps.
7. Also measure:
   - `index_settle_ms`;
   - `home_drift_tolerance_steps`, which has no provisional value;
   - the three debounces (T1 used none).
8. **IR2**: the shortest and longest real exit pulse; then `exit_timeout_ms`
   (from the start of the index move to the exit, plus margin); then
   `max_empty_run`.
9. **Servo**: the PWM Hz, and the PASS and REJECT pulses. No value exists, so
   measure them in small steps with the diverter's travel observed. Then the
   settle time before release and the clear time after the exit.
10. Enter every value and set each record to MEASURED or VERIFIED. Add the
    technician and evidence, then **Save**, **Apply to device**, then **HOME**.
11. Run supervised batches, in this order: PASS-only, then REJECT (double
    stack, divert is approved), then mixed. Bin destination is not
    sensor-confirmed: record it by observation.
12. Click **Mark READY**. The server refuses:
    - on the simulator or a VIRTUAL board;
    - with a missing, invalid or unrecorded value;
    - without the confirmation.

Hardware batches need READY. Changing a calibration value later makes the
profile STALE until it is commissioned again.
