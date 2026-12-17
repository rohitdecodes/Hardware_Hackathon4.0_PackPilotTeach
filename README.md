# PackPilot-Teach

Local-first operator dashboard for a tabletop automated fastener dispensing
machine (8-pocket indexed wheel, M3 hex nut first product). Phase 1 was a
**simulator-first MVP**. Phase 2 (software) adds an explicit Hardware source:
PySerial USB connection (115200 baud) to an ESP32-C3 speaking the same
protocol v1, selected in the dashboard — it never switches automatically.
Simulator batches are labelled `SIMULATOR` / source `simulator`; hardware
batches use source `hardware` and require a commissioned (`READY`) profile
built from measured values. Physical commissioning needs the real board and
a verified pin map; no GPIO or calibration values are bundled.

## Stack
React + Vite + TypeScript + Tailwind (frontend) · FastAPI + Pydantic +
SQLAlchemy + SQLite (backend) · versioned JSONL protocol v1 · WebSocket live
updates · pytest / Vitest.

## Quick start
Windows PowerShell:

```powershell
# Backend
cd backend
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000

# Frontend (second terminal)
cd frontend
npm install
npm run dev
```

Dashboard: http://127.0.0.1:5173 · API health:
http://127.0.0.1:8000/api/health · API docs: http://127.0.0.1:8000/docs

Or use `scripts/dev.ps1` (Windows) / `scripts/dev.sh` (macOS/Linux).
Full guide: `docs/development/LOCAL_SETUP.md`. Protocol contract:
`shared/protocol/protocol_v1.md`.

## Simulator workflow
Connect simulator → Home → Create batch → Confirm gate open → Start →
watch Inspected/Exited separately → at target, physically close gate
(prompt) → Confirm gate closed → final item drains → validated PASS →
batch persists in SQLite and appears in Recent Batches.

PASS is never inferred from the target: it requires `inspected == target`,
`exits == target`, every exit matched to an inspected pocket, gate-close
confirmation before drain, `in_flight == 0`, and no unresolved fault.

## Phase 3 sorting (software-complete / hardware-pending)
Automatic PASS/REJECT sorting is modelled end-to-end in software:
per-item `ITEM_CLASSIFIED` + `SERVO_ROUTE` protocol events correlated by
batch-scoped `item_seq`, simulator/fake-serial sorting scenarios
(`sort_all_pass`, `sort_mixed`, `sort_feeler_reject`, …), Teach/sort
readiness gates, history/exports/analytics, and compile-tested firmware
source with all motor/servo outputs disabled. Batch outcome is split into
`execution_status` and `quality_status` (a completed batch with rejects is
`COMPLETED / REJECTS_PRESENT`). Route commanded + exit detected never
claims bin destination without a downstream sensor. Physical servo
sorting still requires hardware commissioning — see
`docs/operation/COMMISSIONING_GUIDE.md`. Target means **Items to process
(Inspection target)**, not guaranteed good items in the PASS bag.

## Tests
```powershell
cd backend; python -m pytest -q
cd ..\frontend; npm run lint; npm run typecheck; npm run test -- --run; npm run build
```

## Layout
`frontend/` dashboard · `backend/` API, simulator, persistence ·
`shared/protocol/` canonical protocol v1 + examples · `scripts/` dev/test
helpers · `docs/development/LOCAL_SETUP.md` developer runbook.
