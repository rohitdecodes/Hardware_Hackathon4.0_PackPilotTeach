from __future__ import annotations

import os
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings:
    app_version = "0.1.0"
    host = os.getenv("PACKPILOT_HOST", "127.0.0.1")
    port = int(os.getenv("PACKPILOT_PORT", "8000"))
    sim_delay_ms = int(os.getenv("PACKPILOT_SIM_DELAY_MS", "350"))
    serial_baud = int(os.getenv("PACKPILOT_SERIAL_BAUD", "115200"))
    serial_port = os.getenv("PACKPILOT_SERIAL_PORT", "")

    @property
    def db_path(self) -> Path:
        raw = os.getenv("PACKPILOT_DB_PATH", "data/packpilot.db")
        p = Path(raw)
        return p if p.is_absolute() else BACKEND_DIR / p


settings = Settings()
