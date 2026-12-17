# PackPilot-Teach

Local-first operator dashboard for a tabletop automated fastener dispensing
machine (8-pocket indexed wheel, M3 hex nut first product). Phase 1 is a
**simulator-first MVP**: no physical hardware is connected. Every batch is
labelled `SIMULATOR` and stored with source `simulator`. Hardware (ESP32-C3 /
PySerial) arrives in Phase 2 and is explicitly unavailable in Phase 1.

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

## Tests
```powershell
cd backend; python -m pytest -q
cd ..\frontend; npm run lint; npm run typecheck; npm run test -- --run; npm run build
```

## Layout
`frontend/` dashboard · `backend/` API, simulator, persistence ·
`shared/protocol/` canonical protocol v1 + examples · `scripts/` dev/test
helpers · `docs/development/LOCAL_SETUP.md` developer runbook.
