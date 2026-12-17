# Local Setup — PackPilot-Teach (Phase 1)

> Physical hardware is **not** implemented in Phase 1. Simulator only.

## Prerequisites
- Python 3.12+ (tested: 3.14.10)
- Node 22+ (tested: 26.15.0) + npm

## Backend (Windows PowerShell)
```powershell
cd backend
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```
Health: http://127.0.0.1:8000/api/health · Docs: http://127.0.0.1:8000/docs

## Frontend
```powershell
cd frontend
npm install
npm run dev
```
Dashboard: http://127.0.0.1:5173

## Tests
```powershell
cd backend; python -m pytest -q
cd ..\frontend; npm run lint; npm run typecheck; npm run test -- --run; npm run build
```
Or run `scripts/test.ps1` / `scripts/test.sh`.

## Database
SQLite location/config and reset steps are documented in Milestone 4 (database not yet created in scaffold milestone).

## Troubleshooting
- Port in use: change `--port` / Vite port consistently.
- Module not found (backend): run uvicorn from `backend/` with venv active.
