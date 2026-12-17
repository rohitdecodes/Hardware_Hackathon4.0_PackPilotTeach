from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import router
from app.core.config import settings
from app.services.app_service import PackPilotService


def create_app(db_path: Path | None = None, sim_delay_ms: int | None = None) -> FastAPI:
    app = FastAPI(title="PackPilot-Teach", version=settings.app_version)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
        allow_credentials=True, allow_methods=["*"], allow_headers=["*"],
    )
    app.state.service = PackPilotService(db_path=db_path, sim_delay_ms=sim_delay_ms)
    app.include_router(router)

    @app.websocket("/ws")
    async def ws_endpoint(ws: WebSocket):
        await ws.accept()
        service = app.state.service
        await service.hub.register(ws)
        try:
            await ws.send_json(service.snapshot())
            while True:
                await ws.receive_text()  # keep-alive / ignore client pings
        except WebSocketDisconnect:
            pass
        finally:
            await service.hub.unregister(ws)

    return app


app = create_app()
