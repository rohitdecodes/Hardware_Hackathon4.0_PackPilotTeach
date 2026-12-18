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
- [x] U2-R1 — visual foundation refinement (tokens + shared components + shell only) — **awaiting review**
  - [x] Type scale tokens (`text-page/section/card/body/helper/meta/stat/hero`): 24/32, 16/24, 14/20, 14/22, 13/20, 12/16, 24/32, 32/36; shell and shared components use them (no ad-hoc px sizes left in shell/ui; SourceTag 11px → 12px)
  - [x] Sentence-case labels in `Metric` / `StatusTile`; uppercase kept only for the nav overline and verbatim banner text
  - [x] Spacing: `Panel` padding 20 / header 20×16, `PageHeader` margin 24, label→value 6; `Metric` is now a borderless stat cell, `StatGroup` gives hairline dividers; values bottom-aligned when a label wraps
  - [x] Contrast: `ink-3` darkened to #5f6b7e (≥4.8:1 on every surface; was 4.47:1 on canvas), new `line-input` #808c9e for control borders (≥3:1; old 1.62:1), `shell-input` #66738a for dark-shell controls, `ink-4` #8a94a6 for decorative marks only. Disabled buttons keep `ink-3` (legible) instead of `ink-4` — deliberate; placeholders keep the browser default so "NOT MEASURED" stays readable
  - [x] `StatusBadge variant="soft"` (borderless pill) added; default outlined weight unchanged
  - [x] Header device line: sans labels, mono only for device ID / FW / port; heartbeat value coloured + text
  - [x] Single global mode strip inside the header, banner wording unchanged; duplicate header `SourceTag` removed; header sticky only at ≥1024 px so the strip doesn't eat the mobile viewport
  - [x] Before/after screenshots (all four pages, 1366×768 + 390×844, disconnected / hardware / running / gate-close / terminal); 14/14 tests, lint, typecheck, build pass
  - Moved to U2-R2 (page-level, not foundation): count-fraction mono → sans tabular, profile-hint / last-batch mono, Overview overline "Last batch", section gap 24 on Overview
- [ ] U2-R2 — Overview refinement
  - [ ] Page-level type/mono cleanup carried over from U2-R1 (see above)
  - [ ] Machine state + required operator action as first priority; backend/device/profile as one compact system row (F4 strings verbatim)
  - [ ] Activity panel: balanced progress bars, stat-cell row, separate Execution / Quality
  - [ ] F6 — separate correctness commit with tests, approach per user decision (a: frontend relabel only, b: backend + frontend derived counts)
- [ ] U3a — Run Batch
  - [ ] Six-step setup sequence (profile → target → home → create → gate → start) with done / blocked reason derived from the existing booleans; callbacks and enable rules unchanged
  - [ ] Teach/commissioning: collapsible panel, collapsed by default but kept mounted (unsaved inputs survive); 11 steps grouped Motion / Sensors / Feeler / Servo / Validate & save; every field, save path and gate unchanged
  - [ ] Live panel: hero counters; item table in its own horizontal scroll; row cards below 640 px
  - [ ] Remove per-page "Source:" line only if the mode strip is approved
- [ ] U3b — Live State pocket wheel + diagnostics
  - [ ] `pocketLabel(index)` helper: 0–7 → P1–P8, anything else → "—"; unit-tested; used by wheel, centre text, item tables, event summaries
  - [ ] F5 — fixed via `pocketLabel` in a separate, explicitly labelled commit with tests
  - [ ] SVG wheel: 8 nodes, P1 at 12 o'clock clockwise, captioned "schematic"; no rotation arrow, no next-pocket marker until hardware confirms direction / index advance
  - [ ] Centre: reported pocket, machine-state badge, "Last inspected item #N" (highest received `item_seq`), inspected / target
  - [ ] Node states from `snapshot.items` only (latest `item_seq` per pocket): PASS / REJECT / UNKNOWN / awaiting classification; outline = no exit yet, filled = exit detected; legend states "route commanded, destination not confirmed"
  - [ ] Reported position: teal halo + pointer (not colour alone)
  - [ ] Keyboard-accessible node selection → detail panel listing all cycles in that pocket (target > 8 reuse)
  - [ ] Freeze rules: disconnected / backend down = greyed, no highlight; stale heartbeat = amber "Telemetry stale"; terminal / fault = static; 200 ms halo move only on a real pocket change while RUNNING; reduced-motion respected; never spins
  - [ ] Below 640 px: P1–P8 list instead of a wheel
  - [ ] Device details compact grid; sensor tiles only from `SENSOR_RAW` events, otherwise "Not reported"
  - [ ] Event feed collapsed by default; rows = seq / event / short summary; expand for exact JSON + copy; order and content unchanged
- [ ] U4 — Recent Batches + batch detail (filters, badges, structured timeline, exports; legacy `NOT_RECORDED` / `NOT_EVALUATED` kept; timestamps raw until F7)
- [ ] U5 — Teach / commissioning polish (units, measured vs NOT_MEASURED tags) on top of U3a structure
- [ ] U6 — analytics block, simulator-tool labelling
- [ ] U7 — responsive / accessibility / state polish (visual acceptance checklist in the refinement plan §8)
- [ ] U8 — full regression (frontend + backend), before/after walkthrough, PR (no merge without approval)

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

## Functional bug backlog — tracked separately, NOT changed during the visual redesign
Each fix needs its own scoped commit with tests; F5 and F6 are scheduled above, the rest need a decision.
- F1: after completion, Run Batch stays on DRAINING/UNRESOLVED and Create stays disabled until reload (`refresh()` never clears `batch` when the snapshot has no batch).
- F2: FAULT/PAUSED batch remains active after disconnect + reconnect; Reset then returns `invalid_state:READY`; "New batch setup" is undone by the next snapshot.
- F3: batches persist scenario `normal` because `createBatch` does not send the selected scenario.
- F4: hardcoded simulator/phase wording shown in hardware mode (Overview cards, Live State sensor tiles, "Reset in Simulator Tools" advice, "Phase 1/2" text).
- F5: Live State "Current pocket: N" shows the raw 0-based index while the highlighted pocket is P(N+1). Contract verified (0–7); fix is presentation-only via `pocketLabel` (U3b).
- F6 (found in U2): "Completed / Pass / Reject" mislabels `/api/batches/summary` — `total` counts every batch record (including running/created), `pass` counts legacy `result == PASS` (includes COMPLETED / REJECTS_PRESENT batches), `reject` counts REJECT/INCONSISTENT/FAULT batches. Label kept verbatim. Related: Overview shows "No batches yet" when the backend is unreachable (pre-existing).
- F7 (found in U2): batch timestamps are stored UTC but returned without an offset (SQLite drops tzinfo), so `new Date()` would shift them to local time. UI shows the raw stored value (`YYYY-MM-DD HH:MM:SS`) without conversion.

## Non-visual changes made (for diff review)
- U1: header device line shows `Port —` instead of a blank when the simulator reports no port (`??` → `||` on display string only).
- U2-R1: test setup now stubs `fetch` / `WebSocket` (network disabled in tests) so `<App/>` tests never reach a locally running backend; without it, a running backend caused an unhandled "window is not defined" after teardown. Test-only; app code unaffected. Overview: metric grid wrapped in `StatGroup` (required by the borderless `Metric`), no content change.
- U2: none. Overview uses only its existing props. Hardcoded strings ("Connected · SIMULATOR", "— SIMULATION ONLY", "(SIMULATOR)") kept verbatim per F4. New read-only displays of already-received data: active batch counts/execution/quality, last-batch execution/quality/exits/timestamp, profile version + calibration status. When the backend is unreachable, the new activity panel says "Activity unavailable" rather than claiming no batch is active.
