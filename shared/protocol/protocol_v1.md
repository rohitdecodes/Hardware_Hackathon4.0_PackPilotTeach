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
| `DEVICE_READY` | `fw`, `profile_id`, `state`; Phase 2 additive optional: `device_id`, `board`, `hardware_revision`, `protocol_version`, `capabilities[]` (omitting them remains valid v1) |
| `STATE` | `state`, `batch?`, `pocket?` |
| `HOME_STARTED` / `FAULT_RESET` | — |
| `HOME_DONE` | `steps_per_rev?` (simulated in Phase 1, never physical calibration) |
| `HOME_TIMEOUT` | `evidence` |
| `BATCH_START` | `batch`, `target` |
| `INSPECT_PRESENT` | `batch`, `pocket` 0-7, `ir1`, `ir1_raw?` |
| `POCKET_EMPTY` | `batch`, `pocket`, `ir1` |
| `FEELER_TRIP` | `batch`, `pocket` |
| `EXIT_CONFIRMED` | `batch`, `pocket`, `pulse_ms`, `dt_ms` — only valid if pocket was previously inspected occupied, exactly once |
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

## PASS rule (summary)
`BATCH_PASS` is valid only when: homed, profile valid, gate-open ack before
start, `inspected == target`, `exits == target`, every exit matched to a
previously inspected occupied pocket exactly once, gate-close ack before
drain, final pending item exited, `in_flight == 0`, no unresolved fault or
protocol inconsistency. See examples in `examples/`.
