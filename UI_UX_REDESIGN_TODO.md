# UI/UX redesign — TODO (branch `feat/ui-ux-redesign`)

Presentation-layer only. Plan: `docs/PackPilot_Teach_UI_UX_Redesign_Plan_Claude_Code.md`.
Baseline at `457fe7e`: backend 95 passed, compileall OK; frontend lint/typecheck/4 tests/build pass; firmware host tests pass.

## Chunks
- [x] U0 — audit, baseline, screenshots, design direction (no code changes)
- [x] U1 — tokens (`src/styles/index.css`), shared components (`src/components/ui/`), extended `StatusBadge`, responsive app shell with mobile drawer — *awaiting review*
- [ ] U2 — Overview
- [ ] U3a — Run Batch (incl. item table `overflow-x-auto`: it currently overflows at 390 px)
- [ ] U3b — Live State
- [ ] U4 — Recent Batches + batch detail
- [ ] U5 — Teach / commissioning panel
- [ ] U6 — analytics block, simulator-tool labelling
- [ ] U7 — responsive / accessibility / state polish
- [ ] U8 — full regression, before/after walkthrough, PR (no merge without approval)

## Defaults applied (reversible; awaiting confirmation)
- SIMULATOR source colour violet (`--color-sim`), amber reserved for attention states.
- System font stack (Segoe UI / Cascadia Mono); no font dependency added.
- Visual QA via a dependency-free headless-Chrome CDP script kept outside the repo; no Playwright added.

## Functional issues found in U0 — NOT changed, decision pending
- F1: after completion, Run Batch stays on DRAINING/UNRESOLVED and Create stays disabled until reload (`refresh()` never clears `batch` when the snapshot has no batch).
- F2: FAULT/PAUSED batch remains active after disconnect + reconnect; Reset then returns `invalid_state:READY`; "New batch setup" is undone by the next snapshot.
- F3: batches persist scenario `normal` because `createBatch` does not send the selected scenario.
- F4: hardcoded simulator/phase wording shown in hardware mode (Overview cards, Live State sensor tiles, "Reset in Simulator Tools" advice, "Phase 1/2" text).
- F5: Live State "Current pocket: N" is 0-based while the highlighted pocket is P(N+1).

## Non-visual changes made (for diff review)
- U1: header device line shows `Port —` instead of a blank when the simulator reports no port (`??` → `||` on display string only).
