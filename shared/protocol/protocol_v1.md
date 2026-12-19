# PackPilot-Teach Protocol v1 (canonical)

Single source of truth for host ↔ device messages. Simulator and GLYPH C3
firmware use these exact models. Python implementation:
`backend/app/schemas/protocol.py` + `backend/app/services/protocol.py`;
SET_PROFILE machine schema: `backend/app/services/machine_profile.py`;
firmware: `firmware/arduino/PackPilot_GLYPH_C3/src/packpilot/firmware.cpp`
(`glyphc3-3.0.0-rc2`). `scripts/virtual_t2/test_contract.py` checks that the
three agree.

## Transport
- UTF-8 JSON Lines (JSONL), one JSON object per line, `\n` terminated.
- Every message carries `"v": 1`.
- Host commands carry monotonically increasing `seq` (host sequence).
- Device events carry monotonically increasing `seq` (device sequence) and
  `t` = device uptime in milliseconds (not wall-clock time; host stores its
  own receipt timestamp separately).
- Every command gets one ACK: `{"v":1,"ack":<cmd seq>,"ok":true}` or
  `{"v":1,"ack":<cmd seq>,"ok":false,"err":"reason"}`.
- Unknown types, wrong version, missing/invalid fields are rejected safely
  (`ProtocolError`), never crash the reader, and are logged as protocol errors.
- Duplicate/out-of-order device `seq` is detected and never double-counted.

### Framing (final firmware)
- A line longer than **1024 bytes** is discarded whole; the next line is parsed
  normally. Frames are strict JSON: one flat object (only `SET_PROFILE.profile`
  is a nested object), integers only (no floats/exponents), no arrays, no
  duplicate keys, no unknown keys, no `null`.
- A rejected frame is NACKed with the `seq` the device can recover from it
  (`frame_too_large`, `malformed_json_frame`, `unknown_field:<k>`,
  `unsupported_protocol_version`, `invalid_protocol_frame`). When no `seq`
  can be recovered the device emits `PROTOCOL_ERROR{code}` instead. The device
  **never** sends `"ack":0`.
- The host encodes `v, seq, type` first so `seq` survives truncation.

### Host link watchdog
The first `PING` after `HELLO` arms it (`host_watchdog` capability). While
armed, 5 s without any host line in a moving or batch state stops all outputs
and raises `FAULT HOST_LINK_LOST`. `HELLO` disarms it. The backend pings once a
second while connected.

## Commands (host → device)
| Command | Fields (beyond `v,type,seq`) |
|---|---|
| `HELLO` | — (device answers `DEVICE_READY` **before** the ACK) |
| `PING` | — (keep-alive for the host watchdog) |
| `HOME` | — (needs an applied profile; refused in `FAULT` with `fault_reset_required`) |
| `SET_PROFILE` | `profile` (object, see *Machine profile*); `READY` only; atomic |
| `BATCH_START` | `batch`, `target` (>0), `profile_id` (>0) |
| `BATCH_STOP` | `batch` |
| `RESUME` | `batch` — final firmware: `unsupported_command` |
| `GATE_OPEN_CONFIRM` | `batch` |
| `GATE_CLOSED_CONFIRM` | `batch` |
| `RESET_FAULT` | — |
| `PURGE` | — final firmware: `unsupported_command` |
| `JOG` | `pockets` (±1..8, non-zero); `READY`/`PAUSED`; allowed unhomed; needs a profile |
| `DIAG_STREAM` | `on` (bool) — `SENSOR_RAW` at 10 Hz while on |
| `CAL_RUN` | `step`, `n` (>0) — final firmware: `unsupported_command` |

`BATCH_START` is checked in this order: motor gate, fault, `READY`, profile,
`profile_provisional` (the firmware's compiled-in boot profile never runs a batch), parameters (target 1..10000, batch ≤ 40 printable ASCII), `profile_mismatch`,
`not_homed`, `gate_open_required`, `servo_outputs_disabled_by_safety_gate`,
`servo_driver_unavailable`. `BATCH_STOP` always halts outputs and is always
ACKed; from a run state the device enters `PAUSED` (and is unhomed if it was
moving).

## Machine profile (`SET_PROFILE.profile`)
Only these keys; every key present must be valid; no `null`; `sort_*` keys only
when `sort_enabled` is true (`sort_safe_pulse_us` optional). Any change to
steps, offset, direction or home level/debounce clears `homed`.

| Key | Range / values |
|---|---|
| `profile_id`, `profile_version` | ≥ 1 (host product id / version) |
| `steps_per_rev` | 64..32768 |
| `home_offset_steps` | −32767..32767, \|offset\| < steps_per_rev |
| `index_direction` | `CW` / `CCW` |
| `step_interval_us` | 500..20000 |
| `index_settle_ms` | 0..5000 |
| `home_drift_tolerance_steps` | 1..4096, ×16 ≤ steps_per_rev |
| `ir1_active_level`, `ir2_active_level`, `home_active_level`, `feeler_active_level` | `LOW` / `HIGH` (booleans rejected) |
| `ir1_debounce_ms`, `home_debounce_ms`, `feeler_debounce_ms` | 0..500 |
| `ir2_min_pulse_ms` | 1..2000, < max |
| `ir2_max_pulse_ms` | 2..10000 |
| `exit_timeout_ms` | 50..30000, measured from the start of the index move that carries the item |
| `max_empty_run` | 1..100 consecutive empty pockets → `HOPPER_EMPTY` |
| `sort_enabled` | bool, required |
| `sort_pwm_hz` | 40..400 |
| `sort_pass_pulse_us`, `sort_reject_pulse_us` | 500..2500, must differ, < PWM period |
| `sort_safe_pulse_us` | 500..2500, optional |
| `sort_settle_ms` | 50..3000 |
| `sort_clear_ms` | 0..3000 |

The firmware holds no measured calibration. The real-board build boots with a
**PROVISIONAL** profile (the T1 defaults, `provisional_profile.hpp`), reported
as `profile_id` **0** in `DEVICE_READY`/`HB`. Product profile ids are always
≥ 1. That profile allows supervised `HOME`/`JOG`. `BATCH_START` is refused
with `profile_provisional`, and sorting is off. The first valid `SET_PROFILE`
replaces it. A build without a boot profile (the virtual board) answers
`profile_required` until `SET_PROFILE`.

## Events (device → host)
| Event | Fields (beyond `v,type,seq,t`) |
|---|---|
| `DEVICE_READY` | `fw`, `profile_id?`, `state`; additive optional: `device_id`, `board`, `hardware_revision`, `protocol_version`, `homed`, `capabilities[]`. Final firmware capabilities: always `usb_jsonl, diag_stream, sensor_levels, fault_reset_verified, host_watchdog, jog, structured_faults`; plus `motor_outputs`, `servo_outputs`, `servo_sorting`, `feeler_divert` only when the matching compile-time safety gate is on |
| `STATE` | `state`, `batch?`, `pocket?` (only when homed), `homed?` |
| `PROTOCOL_ERROR` | `code` — a frame whose `seq` could not be recovered |
| `HOME_STARTED` / `FAULT_RESET` | — |
| `HOME_DONE` | `steps_per_rev?`, `steps_taken?` (the applied profile value; not a measurement) |
| `HOME_TIMEOUT` | `evidence` (`reason`, `steps`, `max_steps`); followed by `FAULT HOME_TIMEOUT` |
| `BATCH_START` | `batch`, `target` |
| `INSPECT_PRESENT` | `batch`, `pocket` 0-7, `ir1`, `ir1_raw?` |
| `POCKET_EMPTY` | `batch`, `pocket`, `ir1` |
| `FEELER_TRIP` | `batch`, `pocket`, `item_seq?` — sensor observation only; disposition is carried by `ITEM_CLASSIFIED`, never reinterpreted alone |
| `ITEM_CLASSIFIED` | `batch`, `item_seq` (>0, batch-scoped cycle key, not a nut serial), `pocket` 0-7, `classification` (`PASS`/`REJECT`/`UNKNOWN`), `reason?` (e.g. `FEELER_TRIP` for a safely divertible double-stack REJECT; unsafe/uncertain conditions remain `FAULT`) |
| `SERVO_ROUTE` | `batch`, `item_seq`, `pocket`, `route` (`PASS`/`REJECT`/`UNKNOWN`), `servo_state` (`UNCONFIGURED`/`IDLE`/`MOVING_TO_PASS`/`MOVING_TO_REJECT`/`PASS_ROUTE_READY`/`REJECT_ROUTE_READY`/`FAULT`/`UNKNOWN`), `destination_confirmed` (bool, default false — true only with a downstream bin sensor) — local firmware telemetry; no host PWM command exists |
| `EXIT_CONFIRMED` | `batch`, `pocket`, `pulse_ms`, `dt_ms`, `item_seq?` — only valid if it matches exactly one previously inspected occupied item cycle (pocket alone is insufficient; pockets are reused) |
| `NO_EXIT_TIMEOUT` | `batch`, `pocket`, `waited_ms` |
| `EXTRA_EXIT` | `batch`, `pulse_ms`, `phase?`, `in_flight?` — an IR2 pulse no item cycle accounts for, in any state; in a run state it is followed by `FAULT EXTRA_EXIT`; in `FAULT`/`PAUSED` it is evidence only. The backend keeps one that arrives after the batch record is final as a `LATE_EXTRA_EXIT` item event and never changes the record |
| `GATE_CLOSE_REQUIRED` | `batch`, `target`, `inspected`, `exits` |
| `DRAIN_FINAL_ITEM` | `batch`, `pending_pocket` |
| `FAULT` | `code`, `batch?`, `pocket?`, `evidence` |
| `BATCH_PROGRESS` | `batch`, `exits`, `inspected`, `target`, `in_flight` |
| `BATCH_PASS` | `batch`, `exits`, `target`, `reason`, `duration_ms` |
| `BATCH_REJECT` | `batch`, `exits`, `target`, `reason`, `duration_ms` |
| `HB` | `state`, `pocket?` (only when homed), `home_drift`, `uptime_s`, `gate_state` (`UNCONFIRMED`/`OPEN_CONFIRMED`/`CLOSED_CONFIRMED`), `in_flight`, `homed?`, `profile_id?`, `fault?` — every 2 s |
| `CAL_RESULT` | `step`, `values` |
| `SENSOR_RAW` | `ir1_level`, `ir2_level`, `home_level`, `feeler_level` (`HIGH`/`LOW`, the raw pin); `ir1`, `ir2`, `home`, `feeler` (bool, *active*) only when a profile with active levels is applied |

### Fault codes (`FAULT.code`, `evidence.reason`)
`HOME_TIMEOUT` (`home_switch_not_found`), `HOME_SWITCH_STUCK`
(`home_switch_never_released`), `HOME_DRIFT` (`home_edge_out_of_tolerance`,
`home_edge_missed`), `HOPPER_EMPTY` (`max_empty_run_reached`), `FEELER_TRIP`
(`feeler_trip_not_divertible`: UNKNOWN item held, never routed),
`SENSOR_CONTRADICTION` (`feeler_active_without_item`), `EXIT_JAM`
(`ir2_blocked_beyond_max_pulse`), `NO_EXIT_TIMEOUT` (`item_not_seen_by_ir2`),
`EXTRA_EXIT` (`unexpected_ir2_exit`), `MOTION_TIMEOUT`
(`move_overran_schedule`: 2 × nominal + 250 ms), `HOST_LINK_LOST`
(`no_host_message`). Entering `FAULT` stops the stepper (coils off) and
detaches the servo before the event is sent; the first fault stays latched.

Weight events (`WEIGHT_SAMPLE`/`WEIGHT_RESULT`) are P1 — not in Phase 1.

## Machine states
`DISCONNECTED, BOOT, HOMING, JOGGING, READY, TEACH (reserved), RUNNING,
GATE_CLOSE_REQUIRED, DRAIN_FINAL_ITEM, BATCH_COMPLETE, PAUSED, FAULT, PURGING`
(the final firmware uses `READY, HOMING, JOGGING, RUNNING,
GATE_CLOSE_REQUIRED, DRAIN_FINAL_ITEM, PAUSED, FAULT`).

## Sorting lifecycle (Phase 3, additive v1)
`occupied inspection (item_seq assigned) -> ITEM_CLASSIFIED -> SERVO_ROUTE
(route ready/settled in firmware) -> EXIT_CONFIRMED (same item_seq)`.
`EMPTY` pockets create no item cycle. `UNKNOWN` classification/route never
defaults to PASS. Terminal wire events remain `BATCH_PASS`/`BATCH_REJECT`
for compatibility; the backend separately persists `execution_status`
(`COMPLETED`/`FAULTED`/`ABORTED`/`UNRESOLVED`) and `quality_status`
(`ALL_PASS`/`REJECTS_PRESENT`/`NOT_EVALUATED`), so a completed batch with
rejects (e.g. 8 PASS / 2 REJECT) is `COMPLETED / REJECTS_PRESENT`, not a
machine fault. Route commanded + exit detected do **not** confirm bin
destination without a downstream sensor.

## Fault recovery contract (F2, verified conditions)
Implemented by the simulator and by firmware advertising
`fault_reset_verified` (since `glyphc3-3.0.0-rc1`); enforced by the host, which
refuses a hardware reset (`hardware_fault_reset_unsupported`) to firmware that
does not advertise it (e.g. the T1 build). The firmware itself refuses the
reset while the condition persists: `fault_condition_present:IR2_ACTIVE`,
`:FEELER_ACTIVE`, or `:HOME_ACTIVE` (after `HOME_SWITCH_STUCK`). This is a
sensor check, not proof that the jam is physically cleared.

- `RESET_FAULT` is accepted only in `FAULT` or `PAUSED`; otherwise
  `invalid_state:<STATE>`. On success the device emits `FAULT_RESET`, enters
  `READY` and is **not homed**. It never restarts or resumes a batch.
- `HOME` is rejected with `fault_reset_required` in `FAULT`, or in `PAUSED`
  with an unresolved fault. `HOME` is accepted in `PAUSED` after an operator
  stop (`BATCH_STOP`, no fault).
- `BATCH_START` requires `homed`; after any fault reset this means a fresh `HOME`.
- Host records: reset or disconnect ends a `FAULT` batch as `result=ABORTED`
  with `execution_status=FAULTED` (fault reason kept); reset of a `PAUSED`
  batch and an operator stop record `execution_status=ABORTED`; aborted
  batches are `quality_status=NOT_EVALUATED`. A running batch that loses its
  device is `CONNECTION_LOST`; a `CREATED` draft is kept.
- Physical recovery (stopping the machine, power isolation, clearing a jam
  or feeler fault) is an operator procedure that requires hardware-team
  approval; a host confirmation is not proof of electrical isolation.

## PASS rule (summary)
`BATCH_PASS` is valid only when: homed, profile valid, gate-open ack before
start, `inspected == target`, `exits == target`, every exit matched to a
previously inspected occupied pocket exactly once, gate-close ack before
drain, final pending item exited, `in_flight == 0`, no unresolved fault or
protocol inconsistency. See examples in `examples/`.
