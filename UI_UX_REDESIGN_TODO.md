# UI/UX redesign — TODO (branch `feat/ui-ux-redesign`)

Presentation-layer only. Plans:
- `docs/PackPilot_Teach_UI_UX_Redesign_Plan_Claude_Code.md` (original redesign plan)
- `docs/PackPilot_Teach_UI_UX_Visual_Refinement_and_Pocket_Wheel_Plan.md` (visual refinement + pocket wheel; governs order from U2-R0 on)

Baseline at `457fe7e`: backend 95 passed, compileall OK; frontend lint/typecheck/4 tests/build pass; firmware host tests pass.
`main` stays untouched; nothing merges without explicit approval.

## Chunks
- [x] U0 — audit, baseline, screenshots, design direction (no code changes)
- [x] U1 — tokens, shared components, extended `StatusBadge`, responsive shell with mobile drawer (`e7f1558`) — approved
- [x] U2 — Overview first pass (`1ca8d1f`) — accepted as interim milestone
- [x] U2-R0 — visual audit + revised direction (no code changes) — approved with all four decisions
- [x] U2-R1 — visual foundation refinement (tokens + shared components + shell only) (`e8c301a`, `b7d476c`) — approved
  - [x] Type scale tokens (`text-page/section/card/body/helper/meta/stat/hero`): 24/32, 16/24, 14/20, 14/22, 13/20, 12/16, 24/32, 32/36; shell and shared components use them (no ad-hoc px sizes left in shell/ui; SourceTag 11px → 12px)
  - [x] Sentence-case labels in `Metric` / `StatusTile`; uppercase kept only for the nav overline and verbatim banner text
  - [x] Spacing: `Panel` padding 20 / header 20×16, `PageHeader` margin 24, label→value 6; `Metric` is now a borderless stat cell, `StatGroup` gives hairline dividers; values bottom-aligned when a label wraps
  - [x] Contrast: `ink-3` darkened to #5f6b7e (≥4.8:1 on every surface; was 4.47:1 on canvas), new `line-input` #808c9e for control borders (≥3:1; old 1.62:1), `shell-input` #66738a for dark-shell controls, `ink-4` #8a94a6 for decorative marks only. Disabled buttons keep `ink-3` (legible) instead of `ink-4` — deliberate; placeholders keep the browser default so "NOT MEASURED" stays readable
  - [x] `StatusBadge variant="soft"` (borderless pill) added; default outlined weight unchanged
  - [x] Header device line: sans labels, mono only for device ID / FW / port; heartbeat value coloured + text
  - [x] Single global mode strip inside the header, banner wording unchanged; duplicate header `SourceTag` removed; header sticky only at ≥1024 px so the strip doesn't eat the mobile viewport
  - [x] Before/after screenshots (all four pages, 1366×768 + 390×844, disconnected / hardware / running / gate-close / terminal); 14/14 tests, lint, typecheck, build pass
  - Moved to U2-R2 (page-level, not foundation): count-fraction mono → sans tabular, profile-hint / last-batch mono, Overview overline "Last batch", section gap 24 on Overview
- [x] R-REF — design-reference comparison + updated proposal (`design-references/live-state-concept.png`, `run-batch-concept.png`; no code changes) — approved with all five decisions
- [x] Reference images committed separately under `design-references/` with an "illustrative only" README; outside `frontend/`, so not in the Vite build (`d18a1d6`)

Order below is by dependency: shared pieces first, then the Live State wheel (Run Batch reuses its compact form), then Run Batch.
Every chunk: implement → lint/typecheck/tests/build → before/after screenshots → verify functionality → update TODO → focused commit + push → stop for review.

- [x] U2-R2 — reference palette + shell + shared foundation (`03ffa8b`) — approved
  - [x] Tokens: midnight-navy shell `#0e1a2b` / `#16243a` / line `#24344d` (text 14.7:1, secondary `#9fb0c6` ≥7.0:1, control border `#6b7d96` ≥3.7:1), canvas `#f4f6f8` (ink-3 4.98:1, line-input 3.15:1), panel radius 10, `shadow-panel` / `shadow-raised`; focus ring switches to `#2dd4bf` inside the navy shell (8.4–9.4:1; teal is only 3.2:1 there)
  - [x] Sidebar: teal-filled active nav item (white 5.47:1), larger targets (40 px); "Phase 2…" footer removed (F4, shell part) → real device line (device ID · FW · port + heartbeat dot) or "No device connected"
  - [x] Header: Simulator segment filled violet when active (white 6.6:1), Hardware filled teal; names "Simulator" / "Hardware" and `aria-pressed` unchanged; inactive disabled segment uses ink-3 instead of fading the whole control (old 70 % opacity dropped coloured text below AA)
  - [x] Mode strip unchanged (single, verbatim)
  - [x] `PageHeader` `context` slot + `ContextChip`
  - [x] New shared components (not yet used by pages): `Disclosure` (collapsed by default, body stays mounted), `Stepper` (display-only; Done / Next / Blocked / Waiting always in text), `KeyValueGrid` (missing values → "Not reported"), `ProgressBar` (counts in text, in-flight segment, no bar without target)
  - [x] `lib/labels.ts`: readable labels for classification reasons, servo states, fault codes, event types; original code always returned; unknown codes shown verbatim; machine states / PASS / REJECT / UNKNOWN / execution / quality not translated
  - [x] Tests: 26 pass (12 new: labels, Disclosure mount/aria, Stepper, KeyValueGrid, ProgressBar, PageHeader context, sidebar footer has no phase text, source toggle names + pressed state); lint, typecheck, build pass; App.tsx logic section byte-identical
  - [x] Before/after screenshots: all pages 1366×768 + 390×844, hardware-not-connected, full sort_mixed 10-item run (running / gate-close / terminal), Overview 1024 / 1440, mobile drawer open, simulator tools open
- [x] F4 — no hardcoded simulator / development-phase wording; source labels from reported data (`2fa3233`) — approved, complete
  - [x] Overview: "Simulator" tile → "Device" (`Connected · Simulator|Hardware` from `snapshot.source`, icon follows source); profile tile no longer appends a hardcoded "— SIMULATION ONLY" (real `calibration_status` stays in the hint); active-batch source tag removed (mode strip covers it); last batch "(SIMULATOR)" → `SourceTag` from `batch.source`; fault callout drops "(simulated instruction in Phase 1)", safety instruction and "do not auto-resume" kept
  - [x] Live State: one source-neutral description; "Source:" row and "(SIMULATOR)" headings removed; "simulated … see event feed" sensor tiles replaced by values from the latest received `SENSOR_RAW` event only (raw `true` / `false`, marked stale after disconnect), otherwise "Not reported"; servo / destination caveat kept
  - [x] Run Batch: "Source:" line and active-batch source label removed; fault advice follows `batch.source` — simulator: "Use Reset fault in Simulator tools if eligible, then re-home."; hardware: "Resolve the cause at the machine, then re-home before a new batch." ("no automatic restart" kept in both)
  - [x] Recent Batches: empty state no longer says "simulated"; source column, filter and detail heading kept (historical records can be either source)
  - [x] Shell: once connected, header text, mode strip choice and toggle highlight follow `snapshot.source` instead of the toggle, which resets to Simulator on page reload (previously a reload with hardware connected showed "SIMULATOR MODE"). Strip wording unchanged; `sourceMode` state, connect flow, switching lock and Simulator tools visibility unchanged
  - [x] `lib/source.ts` `sourceName()` — names only known sources, never defaults to simulator
  - [x] Tests: `features/sourceWording.test.tsx` (11) — hardware Overview / Live State / Run Batch contain no simulator or phase wording; simulator batch keeps its own label; fault guidance keeps safety text; sensors only from SENSOR_RAW + stale marking; hardware vs simulator fault advice; App with hardware already connected shows the hardware strip, header and pressed toggle. 10/11 fail against the previous code (the 11th tests the new helper); 42/42 pass, lint / typecheck / build pass
  - [x] Before / after screenshots: disconnected pages, hardware-not-connected (Overview / Run / Live), sort_mixed 10-item run, sort_hard_fault run, all pages after fault at 1366 + 390
- [x] U2-R3 — Overview to the new direction (`c5a2c49`) — approved
  - [x] Required operator actions (fault, gate close) stay first, wording and conditions unchanged
  - [x] One framed system strip (hairline-divided cells, no separate cards): Machine state first (larger badge + "Current pocket P# · Homed / Not homed" from the snapshot, only while connected), then Device, Backend, Active profile (name; `v# · calibration_status` hint in sans)
  - [x] Current activity: lot ID + result badge, target in the panel header; `ProgressBar` for Inspected and Exited (Exited shows the in-flight segment and "· N in flight"); stat cells with PASS / REJECT values in their tone colour (labels unchanged); Execution / Quality kept as two separate badges
  - [x] Batch records: "Completed / Pass / Reject" label and counts verbatim (F6 pending); sentence-case "Last batch" heading; last-batch source tag from `batch.source`; Execution / Quality soft badges; items and raw timestamp in sans tabular figures (timestamp still raw, F7)
  - [x] Clutter: "Active batch as reported in the latest device snapshot." removed; description shortened to "Stored in the local database."; mono only for lot IDs
  - [x] Shared, backward-compatible additions: `StatusBadge size="md"`, `StatusTile variant="cell"`, `Metric` tone-coloured values (ok / bad / warn) and `flush`; other pages render unchanged
  - [x] Tests: 6 new Overview tests (strip order + pocket / homed, no claims while disconnected, operator action before strip, progress counts incl. in-flight, no duplicate source on active batch, F6 label verbatim + sentence-case heading); 48/48 pass; lint / typecheck / build pass
  - [x] Before / after screenshots: disconnected (1366, 390), hardware-not-connected, sort_mixed running / gate-close / terminal, sort_hard_fault fault (1366, 390), after-run at 390 / 768 / 1024 / 1440
- [x] F6 — batch-record counts from persisted outcomes (backend + frontend) (`2bdd079`) — approved
  - [x] Backend `summarize_outcomes()` (`batch_rules.py`): every record in exactly one bucket — completed (execution COMPLETED only, split ALL_PASS / REJECTS_PRESENT / not evaluated), not_started (CREATED), in_progress (RUNNING / GATE_CLOSE_REQUIRED / DRAINING), faulted (execution FAULTED), aborted (execution or result ABORTED), unresolved (PAUSED, INCONSISTENT, CONNECTION_LOST, unvalidated REJECT, legacy rows)
  - [x] `/api/batches/summary` adds `outcomes`; `total`, `pass`, `reject`, `last_batch` unchanged (documented as legacy result-field counts) — existing clients keep working; no schema change, no record rewritten
  - [x] Legacy rows migrated without an outcome (execution default UNRESOLVED) are preserved and counted unresolved, never completed
  - [x] Overview "Batch records": "Completed batches N of T batch records", ALL PASS / REJECTS PRESENT cells (NOT EVALUATED only when present), "Not completed" list (In progress, Not started, FAULTED, ABORTED, UNRESOLVED); the misleading "Completed / Pass / Reject" display removed; an older backend without `outcomes` shows "—" + "Outcome counts not reported by the backend." instead of legacy numbers
  - [x] Shared `BatchSummary` / `BatchOutcomes` types (`types/api.ts`) used by `api.summary`, App state (type annotation only) and Overview
  - [x] Tests: backend `tests/test_batch_summary.py` (8: all buckets + precedence + sum invariant, legacy PASS never completed, empty, API keeps legacy fields, ALL_PASS vs REJECTS_PRESENT with a created batch excluded, running batch in progress, faulted batch, legacy row preserved). 5/5 API tests fail on the old endpoint. Frontend: 3 new F6 tests + 1 updated; 4 fail on the old Overview. Backend 103 passed (95 + 8), compileall OK; frontend 51/51, lint / typecheck / build pass
  - [x] Screenshots: same runs (sort_mixed 10 completed with rejects + sort_hard_fault faulted): before "2 / 1 / 1", after "1 completed (REJECTS PRESENT 1) of 2 · FAULTED 1"; 1366 + 390 and tablet / desktop widths
- [x] U3b — Live State (Block 1) (`2689bdf`) — approved
  - [x] `PocketWheel` (SVG, P1 at 12 o'clock, P1–P8 clockwise): per-pocket state from reported item cycles only (`lib/pocketCycles.ts`): PASS / REJECT / UNKNOWN / Awaiting classification / No item; solid ring = exit detected, dashed = no exit yet; latest item_seq wins on pocket reuse, with cycle count
  - [x] Reported position: halo + hub pointer on the device-reported pocket only; none while disconnected; amber + STALE callout when heartbeat is stale; 200 ms fade only while RUNNING (disabled by reduced motion). No angles, rotation arrows, speed or next-pocket prediction
  - [x] Centre: machine state verbatim (+ inspected / target with an active batch); legend names every state in text; exit-detected ≠ destination-confirmed note kept
  - [x] Pockets are keyboard-selectable (Enter / Space); detail table per pocket: item, classification, humanised reason (code in title), route · servo state, exit detected, destination confirmed
  - [x] Below 640 px: `PocketList` (P1–P8 rows, same data and selection) replaces the wheel
  - [x] Compact display-only variant (`compact`) with glyphs, for reuse in Run Batch (U3a)
  - [x] Batch progress (inspected; exited with in-flight), PASS / REJECT / Unknown route counts; device health (Not reported for anything not sent; gate and home drift only from the latest HB event); sensors only from SENSOR_RAW; protocol warnings listed when present
  - [x] Event timeline: collapsed by default, newest first, latest 15 with "Show all", seq + device uptime only, readable summary (`lib/eventSummary.ts`) with the raw code, expandable raw JSON
  - [x] Tests: LiveState 3 F5 tests rewritten for the wheel + 15 new; eventSummary 2. Frontend 68/68, lint / typecheck / build pass
  - [x] Screenshots: target-10 sort_mixed run (running, terminal, pocket detail, timeline open) and sort_hard_fault at 1366 + 390 / 768 / 1024 / 1440
  - Original U3b plan checklist (10 items: wheel SVG, node states, current pocket, freeze rules, keyboard detail, < 640 px list, right column, diagnostics, removed copy, compact variant) is delivered by the checked items above; removed in U8 as a duplicate. Deviation kept as approved: stale heartbeat shows the amber STALE callout
- [x] F1 — Run Batch stuck on DRAINING after completion (Block 2) (`21f7849`) — approved
  - [x] Cause: the snapshot reports `batch: null` once a batch leaves the active set (CREATED / RUNNING / GATE_CLOSE_REQUIRED / DRAINING / PAUSED / FAULT); App only ever copied a non-null snapshot batch, and `refresh()` compared against a stale closure, so the last active copy (DRAINING) was held forever
  - [x] Fix (frontend only, App reconciliation): when the held batch was active and the snapshot no longer reports an active batch, fetch its persisted record (`GET /api/batches/{id}`, existing route) and show it; one fetch at a time, ignored if the operator has moved on; a still-active snapshot batch is applied as before. `batchRef` is updated synchronously via `holdBatch` (also passed to Run Batch as `setBatch`)
  - [x] Unchanged: no auto-start / resume, Create stays disabled until "New batch setup", FAULT / PAUSED handling (F2), all callbacks and enable rules
  - [x] Tests: `app/batchReconcile.test.tsx` (App + fake backend + controllable WebSocket): completion via WebSocket, completion via post-action refresh, next batch set up + created and not overwritten, CONNECTION_LOST shown, FAULT left to the snapshot; 4 of 5 fail before the fix (the FAULT guard passes either way). `lib/batchReconcile.test.ts` (2). Frontend 75/75, lint / typecheck / build pass
  - [x] Live check (simulator, sort_mixed target 10, fresh DB): before = DRAINING, 9 exited, 1 in flight, Create disabled; after = PASS, COMPLETED · REJECTS_PRESENT, 10/10, "New batch setup" → next batch CREATED; DB matches
  - Note for U3a: the Run Batch item table showed `snapshot.items`, so a newly created batch listed the previous batch's items — fixed in U3a
- [x] F2 — fault recovery, reset and re-homing (Block 2) — **approved (`8c361a8`); hardware Reset stays unavailable until firmware support and physical safety verification are complete**
  - [x] Investigated (simulator repro against the real backend + code / protocol / firmware review):
    - F2-1 FAULT batch orphaned: `disconnect()` resolves RUNNING / GATE_CLOSE_REQUIRED / DRAINING / PAUSED to CONNECTION_LOST but not FAULT, so a FAULT batch stays in the snapshot's active set forever. After reconnect the device is READY, `RESET_FAULT` returns 409 `invalid_state:READY`, and the batch can never be resolved. The backend still allows a new batch (no guard); the frontend re-adopts the FAULT batch from every snapshot, undoing "New batch setup"
    - F2-2 ABORTED persistence: Safe stop and Reset write `result = ABORTED` only. Execution stays UNRESOLVED (stop, paused reset) or FAULTED (fault reset); Reset also never sets `ended_at`
    - F2-3 No re-home after reset: after a FEELER_UNSAFE fault + Reset, `homed` stays true and a new batch begins at once (simulator clears `homed` only for home_timeout / home_drift; the host mirror never clears it on FAULT_RESET)
    - F2-4 HOME accepted in FAULT: the simulator homes (moves the wheel) directly from a FEELER_UNSAFE fault and clears it, with no Reset or operator acknowledgement; the batch stays FAULT (orphaned). The UI Home button is enabled in FAULT
    - F2-5 Hardware Reset unavailable: Reset fault exists only under Simulator tools; the hardware dashboard has no reset path (Home is the only recovery)
    - F2-6 Safe stop leaves the device PAUSED; gate-open is rejected until Home or Reset (works, but is not explained in the UI)
    - F2-7 A CREATED batch survives disconnect as active (harmless: it still needs gate-open, home and begin)
    - Firmware limitation: `firmware/` is a safe-boot stub with motor / servo outputs compiled off and no serial protocol loop. RESET_FAULT, HOME and FAULT behaviour on real hardware does not exist yet, so physical reset safety cannot be established from evidence; `protocol_v1.md` lists RESET_FAULT without semantics
  - [x] Approved: A, B, C, E; D for the simulator only (no hardware reset claimed until firmware implements a verified RESET_FAULT contract)
  - [x] A — records (backend): `_abort_record()` = `result ABORTED` (legacy, kept compatible), `execution_status` FAULTED kept for a faulted batch else ABORTED, `quality_status NOT_EVALUATED` (never ALL_PASS), `ended_at` set, fault reason kept. Used by Reset, Safe stop and disconnect of a FAULT batch. Running batches → CONNECTION_LOST as before. Batches orphaned by a previous session (backend restart / link loss without a clean disconnect) get the same rules on the next connect. Stop refuses an ended batch (`batch_not_active:<RESULT>`) so a PASS is never rewritten. Existing ended records are not rewritten
  - [x] B — re-homing: simulator and host mirror clear `homed` on every fault reset; `begin` refuses `not_homed` host-side, and also `not_connected`, `batch_not_startable:<RESULT>` (only CREATED can begin — no resume via begin) and `unresolved_batch:<lot>:<RESULT>`; `create` refuses while a RUNNING / GATE_CLOSE_REQUIRED / DRAINING / PAUSED / FAULT batch exists
  - [x] C — no homing during a fault: simulator and backend refuse HOME in FAULT, or PAUSED with an unresolved fault (`fault_reset_required`); HOME stays allowed after an operator Safe stop (PAUSED, no fault). Run Batch disables Home with "Reset the fault before homing."
  - [x] D — simulator Reset workflow in Run Batch: recovery steps (stop and clear the cause, power isolation per the hardware team's approved procedure → Reset → re-home → New batch setup); for FAULT-state faults Reset needs an operator confirmation checkbox worded "Operator confirmation only: not a sensor reading and not proof of electrical isolation"; "New batch setup" only after the batch has ended. Hardware: no reset control; the backend refuses `hardware_fault_reset_unsupported` (nothing is sent to the device) and the UI states the firmware limitation. Simulator tools Reset kept unchanged
  - [x] E — CREATED drafts preserved across disconnect and reconnect (still need home + gate-open + begin)
  - [x] Protocol: `shared/protocol/protocol_v1.md` "Fault recovery contract (F2)" — simulator-implemented, host-enforced, unverified on hardware; physical recovery / power isolation requires hardware-team approval
  - [x] Tests: backend `tests/test_fault_recovery.py` (17: disconnect FAULT / PAUSED / CREATED, orphaned-session batches, reset FAULT / PAUSED / no-fault, re-home after reset and reconnect, HOME refused in FAULT / faulted PAUSED, Safe stop + Home, stop never rewrites PASS, direct create / begin attempts, begin while disconnected, hardware reset refused, mirror and simulator contract); 13 fail on the pre-F2 backend (the 4 that pass guard preserved behaviour). Frontend: `faultRecovery.test.tsx` (6), sourceWording updated (1), batchReconcile F2 (1); all 8 fail on the pre-F2 Run Batch. Backend 120 passed + compileall; frontend 82/82, lint / typecheck / build; firmware host tests pass
  - [x] Live (simulator, sort_hard_fault, fresh DB): Home and Reset disabled until confirmed → Reset → ABORTED · FAULTED · NOT_EVALUATED · FEELER_UNSAFE, homed false, Start disabled → Home → New batch setup → next batch CREATED; DB matches
  - Hardware limitation (open): firmware has no protocol loop; RESET_FAULT / HOME / FAULT behaviour, safe reset preconditions and power isolation must be defined and bench-verified with the hardware team before a hardware reset control is enabled
- [x] U3a — Run Batch (Block 3) — **approved (`effb3fb`)**
  - [x] Page header: lot + profile description; profile select and target input in the header context (same aria-labels, validation, disabled-while-batch rule)
  - [x] Six-step display-only stepper (`workflowSteps`): Select profile → Set target → Home wheel → Create batch → Confirm gate open → Start batch; done / current / blocked derived only from existing booleans (blocked reasons: no profile, invalid target, not connected, fault reset required); no buttons inside
  - [x] Operator controls: Home / Create batch / Gate is open — confirm / New batch setup (same callbacks and enable rules); large primary "Start batch" with requirements stated beside it; separate red "Safe stop" (same visibility: RUNNING / GATE_CLOSE_REQUIRED; placeholder note otherwise); FaultRecovery, status messages and "Reset the fault before homing." unchanged in text and logic
  - [x] Amber gate-close attention bar with inline "Gate is closed — confirm" (texts and callback unchanged)
  - [x] Compact display-only pocket wheel (current pocket only while live) + batch panel (exit progress bar with in-flight, the 8 existing counters, Execution / Quality line); item table (item #, P-label, classification, reason friendly + code, route + servo friendly + code, exit) with no timestamps, own horizontal scroll, row cards below 640 px
  - [x] **Item scoping fix**: items are scoped to the displayed batch id (`lib/batchItems.ts`): device items only while the connected device runs this batch (RUNNING / GATE_CLOSE_REQUIRED / DRAINING / PAUSED / FAULT, same id); a CREATED batch shows none ("Items appear after the batch starts"); an ended batch shows the persisted `item_cycles` of its own id (existing `GET /api/batches/{id}/events`), and a late response for another id is discarded. Live State also hides device items while the snapshot batch is CREATED
  - [x] Commissioning in a `Disclosure` (collapsed, kept mounted; unsaved inputs survive) with real readiness summary ("SIMULATION_ONLY · Sorting NOT_MEASURED · N motion/sensor + M servo items missing"); fieldsets Motion / Sensors / Feeler / Servo (Y-diverter) / Validate & save; all 11 Teach steps, 12 fields, labels, placeholders, `buildProfile`, Save and Mark READY rules unchanged
  - [x] Per-page "Source:" line — already removed (F4)
  - [x] Tests: `RunBatch.u3a.test.tsx` (15: scoping CREATED / live / stored / late response / cards / Live State, stepper, Start / Safe stop / gate bar, commissioning disclosure); the 6 scoping tests fail on the pre-U3a code. `sourceWording` lot lookup now targets the batch heading (lot also appears in the header). Frontend 97/97 (twice), lint / typecheck / build; backend 120 passed
  - [x] Live (simulator, fresh DB): normal t3, sort_mixed t10 (7 PASS / 3 REJECT, COMPLETED · REJECTS_PRESENT), next batch CREATED shows no previous items, hard fault recovery panel; 390 / 768 / 1024 / 1366 / 1440 screenshots
- [x] U4 — Recent Batches + batch detail (Block 4) — **approved (`2420839`)**
  - [x] Page header + "Batch records" panel with "Showing N of M"; filter bar: lot search (new, client-side), Source / Execution / Quality (same aria-labels and options), Sort (Newest / Oldest / Lot A–Z / Most inspected / Most REJECT), Clear filters (keeps sort); "No matching batches" vs "No batches yet" empty states (existing wording kept)
  - [x] Table (≥ 1024 px, own horizontal scroll, sticky lot column): lot + stored start time, product name · batch profile version (from the batch's own snapshot, not the current product), source, target / inspected / exits / PASS / REJECT (right-aligned), execution / quality / result badges, scenario; selected row highlighted. Row cards below 1024 px
  - [x] Legacy records: missing counts / execution shown verbatim `NOT_RECORDED`, missing quality `NOT_EVALUATED` (never 0, never a badge); `NOT_RECORDED` sorts last for "Most REJECT"
  - [x] Batch detail: header with result / execution / quality badges and source; exports CSV batch / items / faults + Printable certificate (same endpoints and file names; failures now shown in the error alert instead of an unhandled rejection); record grid (profile + hash, counts with route-commanded / exit-detected wording, reason, stored start / end, duration, final drain, operator gate confirmations); "times as stored" note (F7 not addressed)
  - [x] Per-item timeline in item order with summary counts; columns classification → route commanded (+ servo state friendly + code) → exit detected (+ recorded IR2 pulse) → destination ("not confirmed (no downstream sensor)" kept); cards below 768 px
  - [x] Faults: friendly label + code, pocket, seq, stored raise time; safe-recovery text unchanged
  - [x] Device event log in a collapsed disclosure (seq order, device uptime, humanised event + code, summary)
  - [x] A slower detail response for a previously clicked lot is ignored; detail heading is focused / scrolled into view
  - [x] Tests: `RecentBatches.test.tsx` (13: sort, filters, legacy values, stored timestamps / profile version, cards, empty state, detail + timeline + event log, faults, legacy detail, exports + certificate, stale response, close)
  - [x] Analytics line kept as-is (U6 scope)
  - Observation (not changed): a batch's stored `scenario` is the create-request value (default `normal`), not the simulator's connect-time scenario, so a sort_mixed run is recorded as `normal`; shown verbatim
- [x] U5 — Commissioning polish (Block 4) — **approved (`5e44565`)**
  - [x] Every field: readable name + unit (steps, ms, µs, Hz, pockets) + one-line help taken from the Phase 2 / 3 plans; key kept as accessible name (aria-label), shown in mono; placeholder "NOT MEASURED"; no default or example values
  - [x] Per-field tag: MEASURED (value saved in the current profile version), NOT MEASURED (empty), UNSAVED (changed here, incl. clearing a saved value); explanatory note that MEASURED is the technician's entry and cannot be verified physically by the software; "N unsaved changes" status by the save button
  - [x] Section navigation chips (Motion / Sensors / Feeler / Servo / Validate & save) with saved-value counts; "n of m values measured in vN" per section
  - [x] Validation messages: display-only mirror of `profile_readiness.py` (steps_per_rev > 0, IR2 max > min, exit_timeout_ms > 0, max_empty_run ≥ 1; servo PASS / REJECT / settle > 0 and PASS ≠ REJECT only when sorting is enabled); `aria-invalid` + described-by; never blocks Save; no rules invented for fields the server does not check
  - [x] IR1 / feeler active levels shown read-only with what the existing save path writes (active-high `true`) and their saved status
  - [x] Validate & save: server readiness of the saved version (motion / sensors and sorting; status, missing, invalid verbatim); notes that Save creates v(n+1) and past batches keep their snapshot, that Mark READY is checked server-side on the saved version, and that sorting readiness is separate
  - [x] Simulator connection note ("not hardware measurements") when the connected source is the simulator; safety note on isolating power per the hardware team's approved procedure
  - [x] Unchanged: field keys, `buildProfile`, Save / Mark READY callbacks and enable rules, technician / evidence / confirmation inputs, immutable version save, server validation and readiness gates, SET_PROFILE flow
  - [x] Tests: `Commissioning.test.tsx` (13). Frontend 123/123, lint / typecheck / build; backend 120 passed + compileall
  - Observation (not changed, backend): saving a new profile version keeps the existing `calibration_status`, so a READY profile edited and re-saved stays READY without re-commissioning; the commission endpoint does not check the connected source. Recommend reviewing both with the hardware team (backend change, needs approval)
- [x] U6 — Analytics + simulator-tool labelling (Block 5) — **implemented; awaiting review**
  - [x] Analytics panel on Recent Batches (replaces the one-line summary; same `/api/analytics` endpoint, no client recalculation except bar widths): batch records + completed, inspected, exits (+ backend throughput per minute of run time), PASS / REJECT (route commanded), yield and reject rate with their definitions, faults
  - [x] Honest scope: "computed by the backend from stored batch records only, all sources combined"; record count per source; simulator note ("not hardware or sorting evidence") whenever simulator records are included; yield / reject rate stated as route-commanded, not destination-confirmed; faulted / aborted batches included
  - [x] Charts (CSS only, no library): item classifications by pocket (P1–P8 stacked PASS / REJECT / UNKNOWN on one shared scale, status colours + glyph legend, text alternative, table view in a disclosure); REJECT reasons and faults by code as labelled bars (friendly label + code + count)
  - [x] Loading, unavailable and no-records states; re-read when the batch list changes
  - [x] Simulator tools: violet border + "SIMULATOR ONLY — acts on the simulated device" label + one-line description; Reset fault / Purge / Fault scenario wording and behaviour unchanged
  - [x] Tests: `AnalyticsPanel.test.tsx` (7), `app/simulatorTools.test.tsx` (1)
  - Not changed (backend): printable certificate HTML styling (`reports.py`) — left as-is to keep U6 frontend-only
- [x] U7 — Responsive / accessibility / state polish (Block 5) — **implemented; awaiting review**
  - [x] Audit (headless Chrome, in-page checks, scratch script outside the repo): 4 pages × 5 widths (390 / 768 / 1024 / 1366 / 1440) × disconnected and post-run FAULT states, plus hardware-not-connected, mobile drawer and keyboard focus. Checked: page-level horizontal overflow, elements escaping their container, unnamed buttons / links, unlabelled inputs, heading-level jumps, duplicate ids, targets < 24 px (WCAG 2.2 target size)
  - [x] Before: no overflow, no unnamed controls, no unlabelled inputs, no duplicate ids, no heading jumps; lot buttons 20 px tall (< 24 px). After: lot buttons ≥ 24 px; only remaining hit is the visually hidden skip link (expands when focused)
  - [x] Skip link "Skip to main content" → focusable `<main id="main-content">`
  - [x] Choosing a page moves focus to the page content; mobile drawer returns focus to the menu button on Escape / close (focus already moved into it on open)
  - [x] Batch detail scroll respects prefers-reduced-motion; long lot numbers wrap in mobile cards (table keeps one line with its own scroll)
  - [x] Consistency: Overview fault advice aligned with the approved F2 wording ("stop the machine and isolate power using the hardware team's approved procedure before reaching into the mechanism"; "Recovery steps are on Run Batch"); "do not auto-resume" kept
  - [x] Tests: `app/a11y.test.tsx` (3); sourceWording updated for the aligned advice. Frontend 134/134
- [x] U8 — Final regression, release review and judging preparation — **implemented; awaiting final review (no merge without approval)**
  - [x] Git audit: branch in sync with `origin/feat/ui-ux-redesign` at `6057b0b`; `main` = `origin/main` = `457fe7e` (untouched); nothing staged; untracked files are local planning documents only
  - [x] Baseline before U8 fixes: backend 145 passed + compileall; frontend lint / typecheck / 141 tests / build; firmware host tests pass
  - [x] Hardware-path DRAINING (`c768c2e`): reproduced with fake serial (3 / 3 / 0, stuck DRAINING). The device *did* send DRAIN_FINAL_ITEM → EXIT_CONFIRMED → BATCH_PASS with the gate-closed ACK; `_send()` judged BATCH_PASS before `gate_closed_confirmed_at` was stamped (validation failed `gate_close_not_confirmed`), then `gate_closed_confirm()` overwrote the record with DRAINING and the driver stopped at BATCH_COMPLETE. Not a firmware gap. Fix: `_send(on_ack=…)` records the confirmation after a positive ACK and before ACK-time events (wire order). Validation unchanged; no event synthesised. Tests: +2 in `test_hardware_api.py` (incl. a device claiming BATCH_PASS without the drain stays INCONSISTENT), existing hardware PASS test now asserts its result
  - [x] Analytics backward compatibility (`59287d9`): one Phase 1 row with NULL counts made `/api/analytics` return 500. Also fixed: yield / reject rate used inspected items (legacy and non-sorting batches counted as non-PASS; 0.0 when nothing to divide), unclassified cycles counted as UNKNOWN, throughput mixed timed and untimed batches. Now: NULL left out + `records_missing_counts`, denominator = classified items (null = "Not evaluated"), `NOT_CLASSIFIED` series, `records_without_classification` note. Tests: `test_analytics_legacy.py` (6, migrated Phase 1 DB + Phase 3 completed / faulted / draft), AnalyticsPanel +4
  - [x] H2 audit (`5b3f6bd`): simulator cannot commission (verified); fake serial is test-only (no app import — now a test); immutable snapshots preserved. **Gap found and fixed:** a port that opened but never answered HELLO (CommandTimeout) left the half-open transport connected as hardware and could mark READY. Every handshake failure now closes the port and drops the transport. Tests: silent / refusing port, production default (+3)
  - [x] Visual walkthrough vs `design-references/` (headless Chrome, simulator): 4 pages × 390 / 768 / 1024 / 1366 / 1440 disconnected and after runs, hardware not connected, simulator tools, running, gate-close, completed (sort_mixed 10: 7 PASS / 3 REJECT), pocket detail, timeline, history + detail, Teach, sort_hard_fault fault + recovery (Home and Reset disabled until confirmed, Start disabled before re-home), mobile drawer (focus returns to menu). In-page audit over 40 page/widths: no overflow, unnamed controls, unlabelled inputs, duplicate ids or heading jumps; only the hidden skip link < 24 px
  - [x] Visual fixes: Run Batch showed the draft target (5) / default product for a held 10-item batch after remount, and the wheel centre split GATE_CLOSE_REQUIRED mid-word (`307a8a1`, +3 tests); batch records use cards below 1280 px because the 1223 px table hid Execution / Quality / Result at 1024–1279 (`17bcc02`)
  - [x] Judging document `docs/operation/SOFTWARE_PROGRESS_AND_JUDGING_WALKTHROUGH.md` + 9 screenshots in `docs/operation/judging-screenshots/` (`faa4e6a`)
  - [x] Final regression: backend **156 passed** + compileall; frontend lint / typecheck / **148 passed** (19 files) / build; firmware host tests pass (`-Wall -Wextra` clean); `git diff --check` clean; no databases, secrets or build output tracked
  - Open (not changed): `resume_batch` has the same write-after-ACK pattern (writes RUNNING after ACK-time events) but is unreachable — the simulator has no RESUME handler and firmware has no protocol loop; fix together with firmware RESUME support
  - Hardware pending: firmware protocol loop, pin map, calibration, safety approvals, acceptance runs (judging document §14). Until the firmware answers HELLO, no real board can connect, so no profile can become READY

## Design-reference comparison (R-REF)
Adopted: navy sidebar with teal active item; violet only for simulator; green PASS / red REJECT / amber attention / grey UNKNOWN; large readable values; thin separators, light shadows; wheel panel + metrics + health + collapsible timeline (Live State); stepper, big Start / separate Safe stop, inline gate confirm, collapsed commissioning, compact wheel, item log (Run Batch).

Not adopted (illustrative or unverifiable in our data):
- Wheel angle labels (0°–315°), sensor callouts placed around the wheel (IR1, IR2, exit optical, MG90S), "Stepper 180° index", rotation arrows — no recorded geometry or direction.
- Heartbeat ms, ESP32 heap, steps/rev, servo µs / Hz, sensor "Clear", "Mode: Virtual ESP32", "VIRTUAL_COM1" — none is in the snapshot.
- Wall-clock times on events / items — event `t` is device uptime (ms), items carry no time.
- "12 calibration parameters verified" — replaced by the real readiness summary.
- "SAFE STOP — EMERGENCY SHUTDOWN" — Safe stop is not an e-stop; label unchanged.
- Duplicate pockets in the image, the second banner line, "Physical Hardware" label, amber UNKNOWN (brief says grey).

## Must remain untouched (every chunk)
API endpoints and request / response shapes; WebSocket handling and reconnect; App.tsx state, effects, `runAction`, `refresh`; machine-state handling; create / home / start / stop / reset / gate-confirm / purge / reset-fault callbacks and their enable rules; simulator / hardware selection and connect flow; classification, `item_seq` ↔ pocket correlation, route-commanded vs exit-detected vs destination-confirmed semantics; Teach validation, immutable profiles, hardware readiness gates; fault guidance and recovery rules; backend, protocol, firmware, simulator. Exceptions only F5 and F6 (approved, separate commits).

## Decisions (R-REF, approved)
1. F4 — remove hardcoded simulator / "Phase 2" wording; use actual device or batch source data wherever a source label is needed (shell part done in U2-R2; pages in the F4 commit).
2. Vocabulary — machine states, PASS / REJECT / UNKNOWN, execution / quality unchanged; only reasons, servo states, fault codes, event types humanised, original codes kept in technical details.
3. Event timeline — sequence number + device uptime only; no client-received timestamps.
4. F1 and F2 — separate functional commits with regression tests before U3a is accepted; safety and no-auto-resume rules preserved.
5. Reference PNGs — committed separately under `design-references/`, excluded from the frontend build.

Execution order: U2-R2 ✓ → F5 ✓ → F4 ✓ → U2-R3 ✓ → F6 ✓ → U3b ✓ → F1 ✓ → F2 ✓ → U3a ✓ → U4 ✓ → U5 ✓ → U6 ✓ → U7 ✓ → U8 ✓ (stop for review after each).

## Decisions (U2-R0, approved)
1. Single global mode strip — yes (header tag removed in U2-R1; per-page "Source:" lines removed in U3a/U3b).
2. F6 — separate backend + frontend correctness commit with tests (U2-R2).
3. Wheel — schematic clockwise P1–P8, P1 at top, no rotation / next-pocket indicators.
4. F5 — `pocketLabel()` fix in its own tested commit (U3b).

## Verified facts used by the proposal (U2-R0)
- `pocket` is a 0–7 index: protocol v1 (`shared/protocol/protocol_v1.md`) and Pydantic `Field(ge=0, le=7)`. P-label = index + 1.
- The simulator does not emit `SENSOR_RAW`; the snapshot has no sensor fields → sensor tiles can only honestly show "Not reported" in simulator mode.
- The snapshot has no "current item" field; `snapshot.items` holds every cycle of the active batch (`item_seq`, `pocket`, classification, route, servo state, exit, destination_confirmed).
- `heartbeat_healthy` is `null` for the simulator and boolean for hardware.
- Rotation direction is not recorded anywhere in the repo; the simulator advances `pocket = (pocket + 1) % 8` after each inspect, but that is simulator behaviour, not a protocol guarantee.

## Design defaults (confirmed by user after U1)
- SIMULATOR source colour violet (`--color-sim`), amber reserved for attention states.
- System font stack (Segoe UI / Cascadia Mono); no font dependency added.
- Visual QA via a dependency-free headless-Chrome CDP script kept outside the repo; no Playwright added.

## Release hardening (Block 5, approved; before U8)
- [x] H1 — READY never survives a calibration-affecting profile edit — **implemented; awaiting review**
  - [x] `profile_versioning.apply_profile_update` (used by `PUT /api/products/{id}`): every profile save is still a new version; on a READY profile, any change to a calibration-affecting key (every key except product identity / run limits / commissioning metadata — unknown keys count as calibration, fail safe) or to `ring_id` sets `calibration_status = STALE`, removes the commissioning record from the new version and keeps it as `superseded_commissioning` (previous version, technician, evidence, time, changed keys). Identical re-saves and identity / run-limit edits keep READY; non-READY statuses are unchanged
  - [x] `begin` (hardware): requires the product to be READY now and still on the version the draft captured (`hardware_profile_not_ready:<STATUS>`, `profile_changed_since_batch_created:vA:vB`), so a draft made before the edit cannot run on a superseded READY. Batches keep their exact snapshot + hash
  - [x] Commissioning shows "STALE — re-commissioning required" with the superseded version, technician and changed keys
  - [x] Tests: `tests/test_profile_versioning.py` (12; 9 fail on the previous backend), `Commissioning.test.tsx` (+1)
  - Found while testing (not changed, pre-existing): with the fake-serial hardware transport a batch stays DRAINING after the final exit (3 inspected / 3 exited / 0 in flight; never PASS). The existing `test_hardware_batch_passes_with_source_hardware` only asserts counts, so it does not catch this; the simulator path completes. To investigate in U8
- [x] H2 — Simulator commissioning can never mark a profile READY — **implemented; awaiting review**
  - [x] `commission_product` refuses unless a hardware device is connected: `commissioning_requires_connected_hardware:not_connected` / `:simulator` (HTTP 409), checked before the existing confirmation, technician / evidence and measured-values rules (unchanged)
  - [x] Commissioning wording: READY rules list "a connected hardware device (never the simulator)"; the simulator note says Mark READY is refused by the server. Button rules unchanged (the server decides)
  - [x] Test fixtures that commissioned without a device (`test_hardware_api.mark_ready`, `test_commissioning`) now connect the fake-serial hardware transport first
  - [x] Tests: `tests/test_commissioning_guard.py` (5; 3 fail on the previous backend), `Commissioning.test.tsx` (+1)
  - Decision to review: with no physical board, READY cannot be produced at all now, apart from the fake-serial hardware transport used by tests. This is intended: nothing in the dashboard can produce physical acceptance without a real device
- [x] F3 — Simulator scenario stored against its batch — **implemented; awaiting review**
  - [x] Cause: the device runs the scenario chosen at connect (applied at gate-open), but the batch stored the batch-start request field (the dashboard never sends it, so it was always `normal`)
  - [x] `create_batch` records the connected simulator scenario; `gate_open_confirm` records it again when it is applied (covers a reconnect with another scenario between create and gate-open). The request field is still validated (unknown → 422) but never recorded instead of the device's scenario. Hardware batches unchanged in storage
  - [x] Recent Batches shows `n/a (hardware)` for hardware batches instead of `normal`
  - [x] Tests: `tests/test_batch_scenario.py` (5; 4 fail on the previous backend), `RecentBatches.test.tsx` (+1)
  - Limitation: simulator records stored before this fix keep `normal` even if another scenario ran; they are not rewritten (no evidence of the real one)
- [x] F7 — UTC timestamps explicit and shown with the time zone — **implemented; awaiting review**
  - [x] Backend `iso_utc`: every API timestamp (batch started / ended / gate confirmations, item `received_at`, fault `raised_at`, analytics faults, CSV exports via the same dicts) is ISO-8601 with `+00:00`. Stored values are unchanged (already UTC; SQLite drops tzinfo, so naive = UTC by construction)
  - [x] Frontend `lib/time.ts` + `Timestamp`: a value without an offset (older records / older backend) is read as UTC, never as local; shown in this computer's local time with the offset (`2026-12-18 10:19:31 UTC+5:30`), UTC as tooltip, `<time datetime>`; unparseable values shown verbatim, missing stays "Not reported"
  - [x] Recent Batches (list, cards, detail, fault list) and Overview last batch; "(stored)" labels and the "times shown as stored" note replaced with "stored in UTC, shown in local time with the UTC offset"
  - [x] Tests: `tests/test_timestamps.py` (3; both API tests fail on the previous backend), `lib/time.test.ts` (3, explicit zones Asia/Kolkata / America/New_York / UTC), RecentBatches (+1, updated) and Overview (updated); test zone pinned to UTC in `test-setup.ts`
  - Not changed: device uptime (`t`) in timelines is device time, not a clock time; commissioning time inside the profile JSON was already written with `+00:00`

## Functional bug backlog — tracked separately, NOT changed during the visual redesign
Each fix needs its own scoped commit with tests. F1–F7 are all approved and implemented above (F3 and F7 in Block 5).
- F1 (fixed, F1 commit): after completion, Run Batch stays on DRAINING/UNRESOLVED and Create stays disabled until reload (`refresh()` never clears `batch` when the snapshot has no batch).
- F2 (fixed in the F2 commit; hardware reset pending firmware): FAULT/PAUSED batch remains active after disconnect + reconnect; Reset then returns `invalid_state:READY`; "New batch setup" is undone by the next snapshot. Reproduced again during F4 screenshots (a run on a DB whose last batch faulted could not create a new batch). Related gap for the F2 fix: in hardware mode the dashboard offers no Reset fault control (Reset lives only under Simulator tools), although `/api/device/reset` targets the active transport.
- F3: batches persist scenario `normal` because `createBatch` does not send the selected scenario.
- F4 (fixed: shell part in U2-R2, pages in the F4 commit): hardcoded simulator/phase wording shown in hardware mode (Overview cards, Live State sensor tiles, "Reset in Simulator Tools" advice, "Phase 1/2" text).
- F5 (fixed, F5 commit): Live State "Current pocket: N" showed the raw 0-based index while the highlighted pocket was P(N+1). Contract verified (0–7); fix is display-only via `pocketLabel`.
- F6 (fixed, F6 commit; found in U2): "Completed / Pass / Reject" mislabeled `/api/batches/summary` — `total` counts every batch record (including running/created), `pass` counts legacy `result == PASS` (includes COMPLETED / REJECTS_PRESENT batches), `reject` counts REJECT/INCONSISTENT/FAULT batches. Label kept verbatim. Related: Overview shows "No batches yet" when the backend is unreachable (pre-existing).
- Observation (F6; resolved by F2 for new records): ending a batch as ABORTED (operator stop, or Reset after FAULT/PAUSED) updates `result` only; `execution_status` stays UNRESOLVED / FAULTED, so `execution_status = ABORTED` is never written. The F6 summary handles this via `result`; changing the write path would be a separate fix (possibly alongside F2).
- F7 (found in U2): batch timestamps are stored UTC but returned without an offset (SQLite drops tzinfo), so `new Date()` would shift them to local time. UI shows the raw stored value (`YYYY-MM-DD HH:MM:SS`) without conversion.

## Non-visual changes made (for diff review)
- U8: backend `_send(on_ack=…)` and `gate_closed_confirm()` ordering (records the gate-close confirmation before ACK-time events); `compute_analytics()` response gains `classified`, `unknown_count`, `records_missing_counts`, `records_without_classification` and may return `yield` / `reject_rate` / `throughput_per_min` as null (additive; older clients see null instead of 0.0); hardware `connect()` drops the transport on every handshake failure (error keeps the `hardware_handshake_failed` prefix with the cause appended). Frontend: Run Batch shows the held batch's product / target; `breakable()` moved to `PocketWheel.tsx`; records table breakpoint lg → xl.
- U6: Recent Batches analytics moved into `AnalyticsPanel` (same endpoint; re-read when the batch list changes instead of once on mount).
- U5: Commissioning gains optional `source` prop (Run Batch passes the connected device source, display only). No save / validation / API change.
- U4: Recent Batches gains optional `products` prop (App passes the loaded products, for names only); export / certificate errors are caught and shown. No API change.
- U3a: Run Batch gains optional `loadItems(batchId)` prop (App passes `api.batchEvents(id).item_cycles`, existing endpoint) and scopes displayed items to the batch id; Live State ignores device items while the snapshot batch is CREATED. No backend / API change.
- U1: header device line shows `Port —` instead of a blank when the simulator reports no port (`??` → `||` on display string only).
- F2: backend reset / stop / disconnect / connect / begin / create / home rules, simulator HOME and RESET_FAULT, host mirror FAULT_RESET, protocol doc recovery contract; Run Batch fault recovery + `onReset` prop (App passes `api.reset`).
- F1: App batch reconciliation (`holdBatch` / `reconcileBatch`), `api.batch(id)`.
- F6: backend `summary()` response gains `outcomes` (additive). App `summary` state uses the shared `BatchSummary` type (annotation only).
- U2-R3: none. Overview reads only existing props; new read-only display of `snapshot.pocket` (via `pocketLabel`) and `snapshot.homed` in the Machine state cell.
- U2-R2: none in app logic. Sidebar footer now reads `snapshot.device_id` / `fw` / `port` / `heartbeat_healthy` (already-received data) instead of static text. New components and `labels.ts` are not wired into pages yet.
- U2-R1: test setup now stubs `fetch` / `WebSocket` (network disabled in tests) so `<App/>` tests never reach a locally running backend; without it, a running backend caused an unhandled "window is not defined" after teardown. Test-only; app code unaffected. Overview: metric grid wrapped in `StatGroup` (required by the borderless `Metric`), no content change.
- U2: none. Overview uses only its existing props. Hardcoded strings ("Connected · SIMULATOR", "— SIMULATION ONLY", "(SIMULATOR)") kept verbatim per F4. New read-only displays of already-received data: active batch counts/execution/quality, last-batch execution/quality/exits/timestamp, profile version + calibration status. When the backend is unreachable, the new activity panel says "Activity unavailable" rather than claiming no batch is active.
