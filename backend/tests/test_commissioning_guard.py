"""Release hardening H2: the simulator (or no device) can never mark a profile READY.

READY attests measurements on the physical machine; it is granted only while a
hardware device is connected, in addition to the existing measured-values,
technician, evidence and confirmation requirements.
"""
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.services.hardware import HardwareTransport
from app.services.serial_link import SerialConfig
from app.simulator.fake_serial import FakeSerialStream
from tests.test_hardware_api import MEASURED

BODY = {"technician": "tech", "evidence_note": "bench log 12", "confirmed": True}


@pytest.fixture()
def app_client(tmp_path):
    app = create_app(db_path=tmp_path / "g.db", sim_delay_ms=5)
    with TestClient(app) as c:
        app.state.service.hardware_factory = lambda port, baud: HardwareTransport(
            FakeSerialStream(scenario="normal"), SerialConfig(port=port or "FAKE0", baud=baud or 115200))
        c.put("/api/products/1", json={"profile": MEASURED})  # fully measured values
        yield app, c


def status(c):
    return c.get("/api/products/1").json()["calibration_status"]


def test_refused_with_no_device(app_client):
    _, c = app_client
    r = c.post("/api/products/1/commission", json=BODY)
    assert r.status_code == 409 and "commissioning_requires_connected_hardware:not_connected" in r.text
    assert status(c) == "SIMULATION_ONLY"


def test_refused_with_connected_simulator_even_with_measured_values(app_client):
    _, c = app_client
    assert c.post("/api/device/connect", json={"mode": "simulator"}).status_code == 200
    r = c.post("/api/products/1/commission", json=BODY)
    assert r.status_code == 409 and "commissioning_requires_connected_hardware:simulator" in r.text
    assert status(c) == "SIMULATION_ONLY"


def test_refused_after_hardware_disconnects(app_client):
    _, c = app_client
    c.post("/api/device/connect", json={"mode": "hardware", "port": "FAKE0"})
    c.post("/api/device/disconnect")
    r = c.post("/api/products/1/commission", json=BODY)
    assert r.status_code == 409 and "not_connected" in r.text
    assert status(c) == "SIMULATION_ONLY"


def test_granted_with_connected_hardware_and_existing_rules_still_apply(app_client):
    _, c = app_client
    c.post("/api/device/connect", json={"mode": "hardware", "port": "FAKE0"})
    r = c.post("/api/products/1/commission", json={**BODY, "confirmed": False})
    assert r.status_code == 422 and "technician_confirmation_required" in r.text
    r = c.post("/api/products/1/commission", json={**BODY, "evidence_note": " "})
    assert r.status_code == 422
    r = c.post("/api/products/1/commission", json=BODY)
    assert r.status_code == 200 and r.json()["calibration_status"] == "READY"


def test_unmeasured_profile_still_refused_on_hardware(app_client):
    _, c = app_client
    c.put("/api/products/1", json={"profile": {**MEASURED, "steps_per_rev": None}})
    c.post("/api/device/connect", json={"mode": "hardware", "port": "FAKE0"})
    r = c.post("/api/products/1/commission", json=BODY)
    assert r.status_code == 422 and "profile_not_measured" in r.text
    assert status(c) == "SIMULATION_ONLY"
