from __future__ import annotations

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.core.config import settings

app = FastAPI(title="PackPilot-Teach", version=settings.app_version)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health() -> dict:
    return {
        "status": "ok",
        "version": settings.app_version,
        "database": "not_initialized_in_scaffold",
        "phase": 1,
        "device_sources": ["simulator"],
        "hardware": "not_implemented_phase_1",
    }
