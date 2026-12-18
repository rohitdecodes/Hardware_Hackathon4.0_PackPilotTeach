# PackPilot-Teach Protocol v1 (canonical)

Single source of truth for host ↔ device messages. Simulator (Phase 1) and
ESP32-C3 firmware (Phase 2) use these exact models. Python implementation:
`backend/app/schemas/protocol.py` + `backend/app/services/protocol.py`.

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

## Commands (host → device)
| Command | Fields (beyond `v,type,seq`) |
|---|---|
| `HELLO` | — |
| `HOME` | — |
| `SET_PROFILE` | `profile` (object) |
| `BATCH_START` | `batch`, `target` (>0), `profile_id` (>0) |
| `BATCH_STOP` | `batch` |
| `RESUME` | `batch` |
| `GATE_OPEN_CONFIRM` | `batch` |
| `GATE_CLOSED_CONFIRM` | `batch` |
| `RESET_FAULT` | — |
| `PURGE` | — |
| `JOG` | `pockets` (-8..8) |
| `DIAG_STREAM` | `on` (bool) |
| `CAL_RUN` | `step`, `n` (>0) — schema only in Phase 1 |

## Events (device → host)
| Event | Fields (beyond `v,type,seq,t`) |
|---|---|
| `DEVICE_READY` | `fw`, `profile_id`, `state`; Phase 2 additive optional: `device_id`, `board`, `hardware_revision`, `protocol_version`, `capabilities[]` (omitting them remains valid v1). Phase 3: firmware with a Y-diverter advertises `servo_sorting` in `capabilities[]` |
| `STATE` | `state`, `batch?`, `pocket?` |
| `HOME_STARTED` / `FAULT_RESET` | — |
| `HOME_DONE` | `steps_per_rev?` (simulated in Phase 1, never physical calibration) |
| `HOME_TIMEOUT` | `evidence` |
| `BATCH_START` | `batch`, `target` |
| `INSPECT_PRESENT` | `batch`, `pocket` 0-7, `ir1`, `ir1_raw?` |
| `POCKET_EMPTY` | `batch`, `pocket`, `ir1` |
| `FEELER_TRIP` | `batch`, `pocket`, `item_seq?` — sensor observation only; disposition is carried by `ITEM_CLASSIFIED`, never reinterpreted alone |
| `ITEM_CLASSIFIED` | `batch`, `item_seq` (>0, batch-scoped cycle key, not a nut serial), `pocket` 0-7, `classification` (`PASS`/`REJECT`/`UNKNOWN`), `reason?` (e.g. `FEELER_TRIP` for a safely divertible double-stack REJECT; unsafe/uncertain conditions remain `FAULT`) |
| `SERVO_ROUTE` | `batch`, `item_seq`, `pocket`, `route` (`PASS`/`REJECT`/`UNKNOWN`), `servo_state` (`UNCONFIGURED`/`IDLE`/`MOVING_TO_PASS`/`MOVING_TO_REJECT`/`PASS_ROUTE_READY`/`REJECT_ROUTE_READY`/`FAULT`/`UNKNOWN`), `destination_confirmed` (bool, default false — true only with a downstream bin sensor) — local firmware telemetry; no host PWM command exists |
| `EXIT_CONFIRMED` | `batch`, `pocket`, `pulse_ms`, `dt_ms`, `item_seq?` — only valid if it matches exactly one previously inspected occupied item cycle (pocket alone is insufficient; pockets are reused) |
| `NO_EXIT_TIMEOUT` | `batch`, `pocket`, `waited_ms` |
| `EXTRA_EXIT` | `batch`, `pulse_ms` |
| `GATE_CLOSE_REQUIRED` | `batch`, `target`, `inspected`, `exits` |
| `DRAIN_FINAL_ITEM` | `batch`, `pending_pocket` |
| `FAULT` | `code`, `batch?`, `pocket?`, `evidence` |
| `BATCH_PROGRESS` | `batch`, `exits`, `inspected`, `target`, `in_flight` |
| `BATCH_PASS` | `batch`, `exits`, `target`, `reason`, `duration_ms` |
| `BATCH_REJECT` | `batch`, `exits`, `target`, `reason`, `duration_ms` |
| `HB` | `state`, `pocket?`, `home_drift`, `uptime_s`, `gate_state`, `in_flight` |
| `CAL_RESULT` | `step`, `values` |
| `SENSOR_RAW` | `ir1`, `ir2`, `home`, `feeler` |

Weight events (`WEIGHT_SAMPLE`/`WEIGHT_RESULT`) are P1 — not in Phase 1.

## Machine states
`DISCONNECTED, BOOT, HOMING, READY, TEACH (reserved), RUNNING,
GATE_CLOSE_REQUIRED, DRAIN_FINAL_ITEM, BATCH_COMPLETE, PAUSED, FAULT, PURGING`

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

## Fault recovery contract (F2)
Status: implemented by the **simulator** and enforced by the **host**. The
hardware firmware does **not** implement `RESET_FAULT` yet (safe-boot stub,
no protocol loop), so this contract is unverified on hardware and the host
refuses hardware fault reset (`hardware_fault_reset_unsupported`) until the
firmware implements it and the behaviour is bench-verified.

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
