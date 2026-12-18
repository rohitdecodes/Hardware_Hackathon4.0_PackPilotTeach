from fastapi.testclient import TestClient

from app.main import create_app
from app.services.hardware import HardwareTransport
from app.services.serial_link import SerialConfig
from app.simulator.fake_serial import FakeSerialStream
from tests.test_hardware_api import MEASURED


def connect_hardware(app, c):
    app.state.service.hardware_factory = lambda port, baud: HardwareTransport(
        FakeSerialStream(scenario="normal"), SerialConfig(port=port or "FAKE0", baud=baud or 115200))
    assert c.post("/api/device/connect", json={"mode": "hardware", "port": "FAKE0"}).status_code == 200


def test_unmeasured_profile_cannot_be_commissioned(tmp_path):
    app = create_app(db_path=tmp_path / "t.db", sim_delay_ms=5)
    with TestClient(app) as c:
        connect_hardware(app, c)
        p = c.get("/api/products").json()[0]
        assert p["readiness"]["ready"] is False
        assert "steps_per_rev" in p["readiness"]["missing"]
        r = c.post("/api/products/1/commission",
                   json={"technician": "tech", "evidence_note": "log", "confirmed": True})
        assert r.status_code == 422
        assert c.get("/api/products").json()[0]["calibration_status"] == "SIMULATION_ONLY"


def test_commissioning_requires_confirmation_and_evidence(tmp_path):
    app = create_app(db_path=tmp_path / "t.db", sim_delay_ms=5)
    with TestClient(app) as c:
        connect_hardware(app, c)
        c.put("/api/products/1", json={"profile": MEASURED})
        r = c.post("/api/products/1/commission",
                   json={"technician": "tech", "evidence_note": "log", "confirmed": False})
        assert r.status_code == 422
        r = c.post("/api/products/1/commission",
                   json={"technician": "tech", "evidence_note": "bench log 2026", "confirmed": True})
        assert r.status_code == 200
        body = r.json()
        assert body["calibration_status"] == "READY" and body["readiness"]["ready"] is True
        assert body["profile"]["commissioned_by"] == "tech"


def test_diagnostics_endpoint(tmp_path):
    app = create_app(db_path=tmp_path / "t.db", sim_delay_ms=5)
    with TestClient(app) as c:
        d = c.get("/api/device/diagnostics").json()
        assert "diagnostics" in d and d["source"] == "simulator"
