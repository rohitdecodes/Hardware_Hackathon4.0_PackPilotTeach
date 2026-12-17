# Local Setup — PackPilot-Teach (Phase 2 software)

> Phase 2 software adds a PySerial hardware mode (USB serial, 115200 baud)
> alongside the Phase 1 simulator. Physical commissioning still requires
> the real GLYPH C3 board, a verified pin map, and measured calibration
> values — none are bundled or invented here. Without a commissioned
> (`READY`) profile, hardware batches are blocked.

## Prerequisites (tested versions)
- Python 3.14.10 (3.12+ should work)
- Node 26.15.0 / npm 11.21.3 (Node 22+)
- Git 2.56

No internet is needed at runtime after dependencies are installed.

## Backend (Windows PowerShell)
```powershell
cd backend
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```
macOS/Linux: `python3 -m venv .venv && source .venv/bin/activate`, then the
same `pip install` / `uvicorn` commands.

URLs: health http://127.0.0.1:8000/api/health · docs http://127.0.0.1:8000/docs

Note (npm 11.21+): if `npm install` reports blocked install scripts, run
`npm install-scripts approve esbuild` in `frontend/` once, then `npm install`
again. The repo's `package.json` already records this approval.

## Frontend
```powershell
cd frontend
npm install
npm run dev
```
Dashboard: http://127.0.0.1:5173

Two-terminal alternative: `scripts/dev.ps1` (Windows) or `scripts/dev.sh`.

## Run a simulated batch
1. Open the dashboard; confirm the amber `SIMULATOR MODE` banner.
2. Pick a fault scenario in **Simulator tools** (default `normal`), then
   **Connect simulator**.
3. Run Batch: select `M3 hex nut — SIMULATION ONLY`, enter a target, **Home**.
4. **Create batch** → **Gate is open — confirm** → **Start batch**.
5. Watch Inspected vs Exited. At target inspections the app blocks on
   "Physically close the hopper slide gate, then confirm."
6. Confirm gate closed; the final pending item drains; only then PASS shows.
7. Check the record in **Recent Batches** (source `SIMULATOR`).

## Hardware mode (Phase 2)
1. In the header, switch the source selector to **Hardware** (never switches
   automatically; disconnect the simulator first if it is connected).
2. Pick the ESP32-C3 serial port explicitly and **Connect hardware**.
   Controls stay disabled until `HELLO` is ACKed and `DEVICE_READY` arrives.
   `GET /api/device/ports` lists ports; `GET /api/device/diagnostics` shows
   identity, heartbeat age, disconnect reason, and serial/protocol errors.
3. Commission the M3 profile in **Run Batch → Hardware commissioning**:
   enter only measured values (unset = `NOT MEASURED`), save, then mark
   READY with technician name + bench-log evidence + explicit confirmation.
   A `SIMULATION_ONLY` profile cannot start a hardware batch.
4. Run the batch exactly like the simulator flow. Hardware batches are
   stored with source `hardware`, lot prefix `HW-`, and an immutable
   profile snapshot/hash. USB disconnect mid-batch marks the batch
   `CONNECTION_LOST` (unresolved) — never PASS, never auto-resumed.

Software is testable without a board: `backend/tests/` drives the full
hardware path through a deterministic fake serial device
(`app/simulator/fake_serial.py`) speaking protocol v1.

## Fault scenarios (Simulator tools, applied on next connect)
`normal`, `empty_pocket`, `feeler_trip`, `no_exit`, `extra_exit`,
`home_timeout`, `home_drift`, `final_drain_timeout`.
None of the fault scenarios can produce a PASS. Feeler/jam guidance always
says stop/power off before clearing; there is no automatic resume.

## Tests and build
```powershell
cd backend; python -m pytest -q; python -m compileall app
cd ..\frontend; npm run lint; npm run typecheck; npm run test -- --run; npm run build
```
Or `scripts/test.ps1` / `scripts/test.sh`.

## Database
- Default location: `backend/data/packpilot.db` (SQLite; override with
  `PACKPILOT_DB_PATH`, see `backend/.env.example`).
- Tables: `products`, `batches`, `item_events`, `item_cycles`,
  `device_events`, `fault_events`, `app_settings`. Batch source is
  `simulator` or `hardware`. Migrations are additive: Phase 2 (v2) added
  `profile_snapshot`/`profile_hash`; Phase 3 (v3) adds sorting counters,
  `execution_status`/`quality_status`, `sort_snapshot`/`sort_hash`,
  `item_events.item_seq` and `item_cycles` — existing databases, batches
  and snapshots are preserved.

## Sorting simulator scenarios (Phase 3)
Pick in Simulator tools before connecting: `sort_all_pass`, `sort_mixed`
(target 10 works — pockets are reused, items are correlated by
`item_seq`), `sort_feeler_reject` (safely divertible double-stack →
item REJECT, not a machine fault), `sort_hard_fault`, `sort_unknown`,
`sort_unconfigured_servo`, `sort_settle_fail`, `sort_no_exit`,
`sort_extra_exit`, `sort_mismatch_exit`. Simulated servo state is always
labelled SIMULATOR and is not physical actuator feedback.
- Safe reset: stop the backend, delete `backend/data/packpilot.db`, restart;
  the schema and the simulation-only M3 profile are recreated. This deletes
  all local batch history.

## Troubleshooting
- Backend unavailable banner: start uvicorn from `backend/` with the venv
  active; check http://127.0.0.1:8000/api/health.
- Port already in use: stop the old process or change the port consistently
  (`--port` and `VITE_API_BASE` in `frontend/.env`).
- Module not found (Python): run commands from `backend/`, not repo root.
- Counts look wrong: Inspected and Exited are intentionally separate; an
  item is only counted when its matched `EXIT_CONFIRMED` arrives.
