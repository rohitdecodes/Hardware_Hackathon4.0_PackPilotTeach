# PackPilot-Teach — Software Progress and Judging Walkthrough

Status on branch `feat/ui-ux-redesign` (U8, 2026-12-18).

> **Read this first.** Three kinds of evidence appear in this document and
> they are never mixed:
>
> | Label | Meaning |
> |---|---|
> | **SOFTWARE VERIFIED** | Proven by automated tests (pytest, Vitest, C++ host tests) or by running the real application. |
> | **SIMULATED** | Behaviour of the built-in simulator or the fake-serial test device. Validates the software only. |
> | **HARDWARE PENDING** | Needs the physical machine. Not done. Nothing in this repository claims physical wiring, flashing, motor or servo movement, calibration or sorting acceptance. |
>
> Overall status: **software complete and verified against the simulator and
> a fake-serial device; physical hardware commissioning has not started.**

---

## 1. Problem statement and the PackPilot-Teach solution

**Problem.** Small-batch packing of fasteners (first product: M3 hex nuts)
is done by hand: counting, checking for double-stacked or missing parts,
and recording what was packed. Hand counts drift, defects are found late,
and there is no batch record a customer or auditor can trust.

**Machine (hardware team).** A tabletop dispenser with a hopper and slide
gate, an 8-pocket indexed wheel driven by a stepper motor, an IR sensor
that detects a part in the pocket (IR1), a feeler that detects a
double-stack, an exit IR sensor at the chute (IR2), and a small servo
Y-diverter that routes each part to a PASS or REJECT path. Controller:
ESP32-C3 (GLYPH C3) over USB.

**Software (this repository).** A local-first operator system that:

- teaches the machine a product with **measured** calibration values only,
- runs a batch of *N* items with explicit operator safety confirmations,
- tracks every single item through the wheel, even when pockets are reused,
- classifies each item PASS / REJECT / UNKNOWN and records the route,
- refuses to call a batch good unless the evidence proves it,
- keeps an immutable, exportable record of every batch,
- and labels simulator results so they can never pass as hardware evidence.

The guiding rule: **never infer a result.** A batch is not PASS because it
reached its target; it is PASS only when every count, every exit and every
operator confirmation agrees.

---

## 2. Software contribution across Phases 1–3 (and the UI/UX redesign)

| Phase | What was built (SOFTWARE VERIFIED) |
|---|---|
| **Phase 1 — simulator-first MVP** | FastAPI + React monorepo, versioned JSONL **protocol v1** (typed Pydantic models, duplicate / out-of-order sequence protection), deterministic **simulator** speaking the real protocol, SQLite persistence, REST + WebSocket, independent PASS validation, dashboard (Overview, Run Batch, Live State, Recent Batches). |
| **Phase 2 — hardware path in software** | `DeviceTransport` abstraction (simulator and hardware behind one interface), **USB serial link** (PySerial, 115200 baud, ACK correlation, heartbeat), HELLO → `DEVICE_READY` handshake with protocol-version check, event-built **machine mirror** for hardware, immutable **profile snapshot + SHA-256 hash** on every batch, additive non-destructive DB migration, commissioning gate (measured values + technician + evidence + confirmation). |
| **Phase 3 — automatic sorting (software)** | Per-item `ITEM_CLASSIFIED` and `SERVO_ROUTE` events correlated by batch-scoped `item_seq` (this made targets above 8 possible), separate **execution** and **quality** outcomes, sorting scenarios in the simulator and fake-serial device, Teach wizard with servo fields and sorting readiness gate, history filters, per-item timelines, CSV exports, printable certificate, analytics, and a firmware **foundation** (pure C++17 machine core with host tests; all outputs disabled). |
| **UI/UX redesign (this branch, U0–U8)** | Design system and responsive shell, circular P1–P8 pocket wheel, six-step Run Batch workflow, readable history and batch detail, analytics panel, accessibility pass (keyboard, focus, 24 px targets, skip link), plus functional fixes found along the way (F1–F7, H1–H2 and the U8 fixes in §13). |

Key engineering problems solved:

1. **Pocket reuse.** With 8 pockets, item 9 reuses pocket P1. Correlating
   exits by pocket made any target > 8 impossible. Fixed by making the
   batch-scoped `item_seq` the authoritative key end to end (protocol,
   validator, mirror, simulator, database).
2. **"Completed with rejects" vs. "failed".** The wire event
   `BATCH_REJECT` historically meant "validation failed". Phase 3 split the
   persisted meaning into `execution_status` and `quality_status`, so a
   clean batch with 3 rejected parts is `COMPLETED / REJECTS_PRESENT`, not
   a machine fault.
3. **Simulator and hardware must agree.** Both are driven from the same
   event stream; a fake-serial `sort_mixed` 10-item test proves identical
   counts (7 PASS / 3 REJECT).
4. **Safety by construction.** No host command moves the servo (no PWM,
   angle or pulse command exists in the protocol). No automatic restart or
   resume after a fault or disconnect. Re-homing is mandatory after a
   fault reset.
5. **Honesty in data.** Missing historical values stay `NOT_RECORDED` /
   `NOT_EVALUATED`; route commanded and exit detected are never presented
   as "destination confirmed".

---

## 3. Complete application architecture

```mermaid
flowchart LR
  subgraph Browser
    UI["React dashboard<br/>Overview · Run Batch · Live State · Recent Batches"]
  end
  subgraph Backend["FastAPI backend (127.0.0.1:8000)"]
    API["REST API /api/*"]
    WS["WebSocket hub<br/>snapshot + event push"]
    SVC["PackPilotService<br/>batch rules · validation · outcomes"]
    MIR["MachineMirror<br/>(hardware state from events)"]
    DB[("SQLite<br/>products · batches · item_cycles<br/>device/item/fault events")]
  end
  subgraph Sources["Exactly one device source at a time"]
    SIM["SimulatorTransport<br/>(in-process simulator)"]
    HW["HardwareTransport<br/>SerialLink + PySerial"]
  end
  ESP["ESP32-C3 firmware<br/>(HARDWARE PENDING)"]

  UI -- "HTTP JSON" --> API
  WS -- "live updates" --> UI
  API --> SVC
  SVC --> DB
  SVC <--> SIM
  SVC <--> HW
  HW --> MIR
  HW <-- "USB serial · JSONL protocol v1 · 115200" --> ESP
```

- **One source at a time.** The operator explicitly selects Simulator or
  Hardware; the backend refuses to switch while connected
  (`disconnect_current_source_first`). It never falls back automatically.
- **Event-sourced truth.** Device events are persisted as received
  (`device_events`), then folded into item cycles, counters and batch
  outcomes. The UI only displays what the backend derived.
- **Protocol contract:** `shared/protocol/protocol_v1.md` is the single
  source of truth shared by the simulator, the backend and (future)
  firmware.

---

## 4. React frontend, FastAPI backend, SQLite and USB serial

| Layer | Technology | Responsibilities |
|---|---|---|
| Frontend | React 19, Vite, TypeScript, Tailwind 4, lucide icons | Four pages + Teach wizard; WebSocket for live state with REST reconciliation; no business rule is recomputed in the browser (it only formats backend values). |
| Backend | FastAPI, Pydantic, SQLAlchemy | REST API (device, products, batches, exports, analytics), WebSocket hub, batch lifecycle, PASS validation (`batch_rules.validate_pass`), outcome derivation (`derive_outcomes`), commissioning and readiness gates. |
| Database | SQLite (local file) | Products with versioned profile JSON; batches with immutable profile snapshot + hash; item cycles; device / item / fault events. Migrations are additive only — old rows are never rewritten. |
| Device link | PySerial over USB CDC, JSONL protocol v1 | `SerialLink`: one serialised writer, background reader, ACK correlation by command `seq`, timeouts with **no automatic retry** (a motion command may already have run), heartbeat freshness. |
| Firmware | C++17 (PlatformIO / Arduino target not yet verified) | Today: safe-boot skeleton, output gates `false`, host-tested machine core. USB protocol loop and drivers: HARDWARE PENDING. |

Handshake rule (strengthened in U8): a hardware session exists only after
`HELLO` → positive ACK → `DEVICE_READY` (protocol v1). Any failure — no
answer, link error, refusal or version mismatch — closes the port and
leaves the system disconnected.

---

## 5. Product profiles and the Teach workflow

A **product profile** (e.g. M3 hex nut) holds calibration values and a
`calibration_status`:

| Status | Meaning |
|---|---|
| `SIMULATION_ONLY` | Default. Usable in the simulator only. The shipped M3 profile is here. |
| `READY` | Commissioned on connected hardware with measured values and evidence. Required for any hardware batch. |
| `STALE` | Was READY, then a calibration-affecting value changed. Must be re-commissioned. |

Separately, the backend assesses readiness of the stored values: motion /
sensor readiness and sorting (servo) readiness are each `READY` or
`NOT_MEASURED`, with the lists of missing and invalid fields shown in the
wizard.

**Teach wizard** (Run Batch → "Teach wizard / commissioning"), in machine
order: Motion (steps per revolution — at least 3 home-to-home runs —
index settle time) → Sensors (IR1 active level, IR2 pulse range, exit
timeout, max consecutive empty pockets) → Feeler (active level;
double-stack policy) → Servo / Y-diverter (PASS / REJECT / safe pulse,
PWM frequency, settle and clear times) → Validate & save.

Rules enforced by the backend (SOFTWARE VERIFIED):

- Unset values show `NOT MEASURED`; nothing is pre-filled or guessed.
- Every save creates a **new profile version**. Batches keep the exact
  snapshot and hash they ran with, so history never changes (H1).
- "Mark READY" requires: a **connected hardware device** (never the
  simulator), every motion/sensor value measured and valid, technician
  name, evidence reference and explicit confirmation (H2).
- Changing any calibration value on a READY profile makes it `STALE` and
  keeps the old commissioning record as `superseded_commissioning`.
- Hardware batches require READY *now* and the same profile version the
  draft was created with. An enabled but unmeasured servo profile blocks
  hardware sorting (`sort_profile_not_measured`).

Screenshot: `judging-screenshots/05-teach-commissioning_1366.png`.

---

## 6. Eight-pocket item tracking and pocket reuse

- The wheel has pockets P1–P8 (protocol index 0–7; label = index + 1).
- Each occupied inspection creates an **item cycle** with a batch-scoped
  `item_seq` (1, 2, 3 …). This is a cycle key, not a serial number on the
  nut.
- Lifecycle per item: `INSPECT_PRESENT` → `ITEM_CLASSIFIED` →
  `SERVO_ROUTE` → `EXIT_CONFIRMED` (same `item_seq`).
- An exit counts only if it matches exactly one earlier inspected item;
  duplicates and unmatched exits mark the batch protocol-inconsistent.
- **Reuse:** item 9 lands in P1 again and item 10 in P2. A 10-item batch on
  an 8-pocket wheel is tested end to end (SIMULATED, simulator and
  fake-serial).
- At most **one item in flight**. At the target the machine asks the
  operator to close the hopper gate; the last item drains; only then can
  the batch end.

The Live State wheel is a schematic (P1 at the top, numbered clockwise).
It shows only reported results and highlights the device-reported pocket.
It does not animate rotation that was not reported.

Screenshot: `judging-screenshots/03-live-state-wheel-running_1366.png`.

---

## 7. PASS / REJECT / UNKNOWN classification

| Class | Meaning | Route |
|---|---|---|
| `PASS` | Item inspected and acceptable. | PASS route commanded. |
| `REJECT` | Item rejected for a known, safely divertible reason (e.g. `FEELER_TRIP` double-stack, if the hardware team approves that it can be diverted safely). | REJECT route commanded. |
| `UNKNOWN` | Classification could not be decided. | **Never** defaults to PASS; a batch with UNKNOWN items is not `ALL_PASS`. |

- Unsafe or uncertain conditions are **hard faults**, not rejects.
- `SERVO_ROUTE` reports the firmware's own route state (e.g.
  `PASS_ROUTE_READY`). It is telemetry, not position feedback.
- **Destination is not confirmed.** With only IR2 at the chute, the record
  says "route commanded" and "exit detected". `destination_confirmed` stays
  false until downstream bin sensors exist.

---

## 8. Batch execution and quality validation

Operator workflow (six steps shown on Run Batch): **Select profile → Set
target (Items to process) → Home wheel → Create batch → Confirm gate open
→ Start batch.** At the target: **"Physically close the hopper slide gate,
then confirm"** → final drain → result.

A batch is **PASS only if all hold** (`batch_rules.validate_pass`): homed;
valid profile; gate-open confirmed before start; `inspected == target`;
`exits == target`; every exit matched to an inspected item exactly once;
for sorting batches `exits == PASS + REJECT` and no UNKNOWN items; gate-close confirmed; final
drain completed; `in_flight == 0`; no unresolved fault; no protocol
inconsistency.

Outcomes are recorded separately:

| execution_status | quality_status |
|---|---|
| `COMPLETED` / `FAULTED` / `ABORTED` / `UNRESOLVED` | `ALL_PASS` / `REJECTS_PRESENT` / `NOT_EVALUATED` |

Safety rules (SOFTWARE VERIFIED):

- **Safe stop** stops at a safe boundary and records `ABORTED`; it is never
  resumed.
- After a **fault**: the operator stops the machine, clears the cause
  (power isolation per the hardware team's procedure), ticks the
  confirmation, resets, and must **re-home** before a new batch. There is
  no automatic restart or resume.
- On **disconnect**, a running batch becomes `CONNECTION_LOST`; a faulted
  one is closed as `ABORTED / FAULTED`. A `CREATED` draft is kept.

Screenshots: `02-run-batch-gate-close_1366.png`,
`06-fault-recovery_390.png`, `07-completed-run-mobile_390.png`.

---

## 9. Simulator versus actual hardware

| Capability | Simulator | Hardware path (software) | Physical hardware |
|---|---|---|---|
| Protocol v1 handshake, ACKs, events | SIMULATED | SOFTWARE VERIFIED with fake-serial device | HARDWARE PENDING (no firmware protocol loop yet) |
| Homing, indexing, inspection, exit timing | SIMULATED (deterministic) | Mirror built from events, tested | HARDWARE PENDING |
| PASS / REJECT / UNKNOWN sorting | SIMULATED scenarios (`sort_mixed`, `sort_feeler_reject`, `sort_unknown`, `sort_hard_fault`, …) | Tested via fake serial | HARDWARE PENDING (servo pulses NOT MEASURED) |
| Fault injection and recovery | SIMULATED (empty pocket, feeler, no exit, extra exit, home timeout, drain timeout, …) | Host rules tested | HARDWARE PENDING; host refuses hardware fault reset until firmware supports it |
| Mark profile READY | **Refused** | Allowed only with a connected, handshaken device | HARDWARE PENDING |
| Labelling | Violet "SIMULATOR MODE — NOT CONNECTED TO PHYSICAL HARDWARE" banner on every page; records and certificates labelled SIMULATOR | Records labelled HARDWARE | — |

The fake-serial device (`app/simulator/fake_serial.py`) exists **only for
automated tests**. It is injected through a test hook; the application
never imports it, and a test enforces this.

---

## 10. Live dashboard, history, exports and analytics

- **Overview** — machine state, device and backend status, active
  profile, current batch progress, batch-record outcome counts.
- **Live State** — pocket wheel with per-pocket item cycles (keyboard
  selectable), batch progress, device health (only values the device
  actually sends; otherwise "Not reported"), sensors (only from
  `SENSOR_RAW`), event timeline with device sequence and device uptime.
- **Recent Batches** — filter by source / execution / quality, sort, open
  a batch for its full record: profile + hash, counts, start / end (stored
  in UTC, shown in local time with the offset), operator gate
  confirmations, final drain, a per-item timeline and the device event log.
- **Exports** — CSV batch, CSV items, CSV faults, and a printable
  certificate (states the source and that destination is not confirmed).
- **Analytics** — computed by the backend from stored records only:
  inspected, exits, throughput, PASS / REJECT (route commanded), yield and
  reject rate over **classified items**, classifications per pocket,
  REJECT reasons, faults by code. Simulator records are called out as "not
  hardware or sorting evidence". Older records without counts or
  classification are reported as such and never counted as zero (U8).

Screenshots: `01-overview-running_1366.png`,
`04-recent-batches-analytics-detail_1366.png`,
`08-recent-batches-cards_1024.png`.

---

## 11. Starting the software and running a demonstration

Prerequisites: Python 3.12+ and Node.js 22.

```powershell
# Terminal 1 — backend
cd backend
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8000

# Terminal 2 — frontend
cd frontend
npm install
npm run dev
```

Open http://127.0.0.1:5173 (API docs: http://127.0.0.1:8000/docs).
`scripts/dev.ps1` starts both in separate windows. Optional:
`PACKPILOT_DB_PATH` selects a separate database file for a clean demo
(default `backend/data/packpilot.db`; relative paths are inside `backend/`).

Demo preparation (2 minutes before judging):

1. Use a fresh database so history is clean — in the backend terminal,
   before `uvicorn`: `$env:PACKPILOT_DB_PATH = "data/demo.db"`.
2. Sidebar → Simulator tools → Fault scenario `sort_mixed` → Connect
   simulator.
3. Keep a second tab on Recent Batches.

---

## 12. Five-minute judge-facing walkthrough

| Time | Show | Say |
|---|---|---|
| 0:00–0:30 | Overview, violet simulator banner | "PackPilot-Teach runs a fastener packing machine. This is the simulator — every screen says so, and simulator results are never treated as hardware evidence." |
| 0:30–1:30 | Run Batch: six-step workflow; Home → Items to process 10 → Create batch → Gate is open — confirm → Start batch | "Nothing moves without explicit operator steps. Ten items on an eight-pocket wheel — pockets are reused, so every item gets its own cycle number." |
| 1:30–2:15 | Live State while running: wheel, progress, health | "Each pocket shows only what the device reported: PASS, REJECT, exit detected. Values the device doesn't send are 'Not reported', not invented." |
| 2:15–3:00 | Back to Run Batch at the gate-close prompt → Gate is closed — confirm → final drain → COMPLETED · REJECTS PRESENT, 7 PASS / 3 REJECT | "Reaching the target isn't a pass. The backend checks every count, every exit match, both gate confirmations and the final drain. A clean batch with rejects is 'completed with rejects', not a failure." |
| 3:00–3:45 | Recent Batches: analytics, open the batch, per-item timeline, CSV / certificate | "Every batch keeps an immutable snapshot of the exact profile. Destination says 'not confirmed' because we only sense the chute exit, not the bin." |
| 3:45–4:30 | Teach wizard: NOT MEASURED fields, READY rules; Hardware button → not-connected state | "Calibration is measured on the real machine only. The server refuses to mark a profile READY from the simulator or without a real handshake." |
| 4:30–5:00 | (Optional) reconnect with `sort_hard_fault` → FAULT card | "Faults never auto-restart: stop, isolate, confirm, reset, re-home. What remains is the physical commissioning listed in §14." |

---

## 13. Actual automated test results and screenshots

Final U8 regression on `feat/ui-ux-redesign` (Windows 11, Python 3.14.10,
Node 26, g++ 16.2):

| Suite | Command | Result |
|---|---|---|
| Backend | `python -m pytest -q` | **156 passed** (23 files; 1 known Starlette deprecation warning) |
| Backend | `python -m compileall -q app` | OK |
| Frontend | `npm run lint` / `npm run typecheck` | OK / OK |
| Frontend | `npm run test -- --run` | **148 passed** (19 files) |
| Frontend | `npm run build` | OK |
| Firmware | `g++ -std=c++17 -Wall -Wextra … test_machine_core.cpp` | **host tests passed**, no warnings |
| Repo | `git diff --check` | clean |

Visual and accessibility walkthrough (SIMULATED data, headless Chrome):
4 pages × 5 widths (390, 768, 1024, 1366, 1440 px) in the disconnected and
post-run states, plus hardware-not-connected, running, mixed PASS/REJECT,
gate-close, completed, fault and recovery, mobile navigation. Automated
in-page checks over 40 page/width combinations: no page-level horizontal
overflow, no element escaping its container, no unnamed buttons, no
unlabelled inputs, no duplicate ids, no heading-level jumps. The only
target under 24 px is the visually hidden skip link, which expands when
focused. Console: no errors (only the dev server's missing `favicon.ico`).

Defects found and fixed in U8 (each a separate commit with regression tests):

| Commit | Fix |
|---|---|
| `c768c2e` | Hardware path: gate-close no longer overwrites the terminal result. A batch with 3 inspected / 3 exited / 0 in flight stayed `DRAINING` because the gate-close confirmation was recorded after the terminal `BATCH_PASS` that arrived with its ACK had already been judged. Validation is unchanged. |
| `59287d9` | Analytics: a single Phase 1 record with NULL counts made `/api/analytics` fail (HTTP 500). Missing values are now left out and reported; yield / reject rate divide by classified items and are "Not evaluated" when there are none; unclassified cycles are not counted as UNKNOWN. |
| `5b3f6bd` | Commissioning (H2): a serial port that opened but never answered the handshake stayed "connected hardware" and could mark a profile READY. Every handshake failure now leaves the system disconnected. |
| `307a8a1` | Run Batch showed the draft target (5) and default product for a held 10-item batch after visiting another page; the wheel centre broke `GATE_CLOSE_REQUIRED` mid-word. |
| `17bcc02` | Batch records use cards below 1280 px so the outcome columns are never off-screen. |

Screenshots in `docs/operation/judging-screenshots/` (all SIMULATED data;
full-page captures, so the sidebar — sticky in the browser — ends at the
first screen):

| File | Shows |
|---|---|
| `01-overview-running_1366.png` | Overview during a 10-item run |
| `02-run-batch-gate-close_1366.png` | Six-step workflow, gate-close prompt, compact wheel, item log |
| `03-live-state-wheel-running_1366.png` | P1–P8 wheel, progress, device health |
| `04-recent-batches-analytics-detail_1366.png` | Analytics, records table, batch detail and per-item timeline |
| `05-teach-commissioning_1366.png` | Teach wizard with NOT MEASURED values and READY rules |
| `06-fault-recovery_390.png` | Fault card and recovery steps on a phone |
| `07-completed-run-mobile_390.png` | Completed batch on a phone |
| `08-recent-batches-cards_1024.png` | Tablet-width batch cards |
| `09-hardware-not-connected_1366.png` | Hardware mode without a device |

Design references: `design-references/` (concept images). Elements in the
concepts that our data cannot support (wheel angles, sensor callouts,
servo µs, heap size, wall-clock event times) were deliberately left out.

---

## 14. Remaining physical hardware commissioning tasks (HARDWARE PENDING)

Nothing below has been done. Owners: hardware team with the software
developer.

1. **Design package and pin map.** Final schematic / PCB / BOM / connector
   table; verify supply rails, sensor output levels (ESP32-C3 GPIO is not
   5 V tolerant), servo supply, USB isolation and GPIO2 / GPIO8 strapping
   behaviour. Only the servo (GPIO10, proposed) and the strapping concerns
   are recorded today; stepper, IR1, IR2, home, buzzer and LED pins are
   not recorded (`firmware/docs/PIN_MAP.md`).
2. **Firmware.** Confirm the board target and toolchain (not installed in
   the development environment; no target binary has been built).
   Implement the USB-CDC JSONL protocol loop (HELLO / ACK /
   `DEVICE_READY` with `servo_sorting`, heartbeat), stepper / sensor /
   servo drivers, the item state machine and `RESET_FAULT`. Flip the
   output gates (`kBoardPinsVerified`, `kAllowMotorOutputs`,
   `kAllowServoOutputs`) only after sign-off.
   *Until this exists, the dashboard cannot connect to a real board (the
   handshake will fail), and therefore no profile can become READY.*
3. **Bench tests in order.** Board alone over USB → each sensor with real
   M3 nuts → feeler single vs. double → motor without wheel → steps per
   revolution over ≥ 3 home-to-home runs → wheel fitted, homing, indexing,
   gate and chute.
4. **Calibration.** Measure and enter in the Teach wizard: steps/rev and
   spread, index settle, IR1 level, IR2 pulse range and exit timeout,
   feeler level, max empty run, servo PASS / REJECT pulses, PWM frequency,
   settle and clear times — with technician and bench-log evidence — then
   Mark READY on the connected machine.
5. **Safety approvals.** Whether a feeler-tripped double-stack can be
   diverted to REJECT safely; the approved stop / power-isolation
   procedure for fault recovery; hardware fault-reset behaviour.
6. **Acceptance runs.** Supervised PASS-only, REJECT-only and mixed
   batches; at least 5 consecutive batches with counts equal to a manual
   count; each fault case (empty pocket, feeler, no exit, extra exit, home
   timeout, USB disconnect) stopping safely with no false PASS; serial logs
   kept as evidence. Record explicitly that destinations are
   route-commanded + exit-detected unless bin sensors are added.

Known software limitations (not blocking the demo):

- `RESUME` is not implemented by the simulator, so the resume endpoint
  always refuses. It must be revisited when firmware supports it.
- Simulator batches stored before fix F3 keep scenario `normal`. They are
  not rewritten because there is no evidence of the real scenario.
- Non-sorting batches (scenario `normal`) record no PASS / REJECT
  classification; their quality outcome reflects count validation only,
  and analytics leaves them out of yield.
