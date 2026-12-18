"""S3/S4/S6 integration via fake serial injected as the hardware factory."""
import time

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.services.hardware import HardwareTransport
from app.services.serial_link import SerialConfig
from app.simulator.fake_serial import FakeSerialStream


@pytest.fixture()
def client(tmp_path):
    app = create_app(db_path=tmp_path / "test.db", sim_delay_ms=5)
    with TestClient(app) as c:
        svc = app.state.service
        svc.hardware_factory = lambda port, baud: HardwareTransport(
            FakeSerialStream(scenario="normal"), SerialConfig(port=port or "FAKE0", baud=baud or 115200))
        yield c


MEASURED = {"steps_per_rev": 2048, "index_settle_ms": 50, "ir1_active_level": True,
            "ir2_min_pulse_ms": 10, "ir2_max_pulse_ms": 100, "exit_timeout_ms": 2000,
            "feeler_active_level": True, "max_empty_run": 3}


def mark_ready(client):
    # Test fixture: measured values + explicit commissioning confirmation, on connected hardware (H2)
    client.post("/api/device/connect", json={"mode": "hardware", "port": "FAKE0"})
    client.put("/api/products/1", json={"profile": MEASURED})
    r = client.post("/api/products/1/commission",
                    json={"technician": "test-tech", "evidence_note": "bench log #1", "confirmed": True})
    assert r.status_code == 200 and r.json()["calibration_status"] == "READY", r.text


def wait_result(client, batch_id, want, timeout=5.0):
    deadline = time.time() + timeout
    b = {}
    while time.time() < deadline:
        b = client.get(f"/api/batches/{batch_id}").json()
        if b["result"] == want:
            return b
        time.sleep(0.05)
    return b


def test_ports_endpoint(client):
    r = client.get("/api/device/ports")
    assert r.status_code == 200 and "ports" in r.json()


def test_hardware_connect_handshake_and_source(client):
    r = client.post("/api/device/connect", json={"mode": "hardware", "port": "FAKE0"})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["source"] == "hardware" and d["connected"] is True
    assert d["device_id"] == "SIMULATOR"  # fake device identity, not a real board
    # cannot silently switch source while connected
    r = client.post("/api/device/connect", json={"mode": "simulator"})
    assert r.status_code == 409


def test_simulation_only_profile_cannot_start_hardware_batch(client):
    client.post("/api/device/connect", json={"mode": "hardware", "port": "FAKE0"})
    client.post("/api/device/home")
    r = client.post("/api/batches/start", json={"product_id": 1, "target": 2})
    assert r.status_code == 422


def test_hardware_batch_passes_with_source_hardware(client):
    mark_ready(client)
    client.post("/api/device/connect", json={"mode": "hardware", "port": "FAKE0"})
    assert client.post("/api/device/home").status_code == 200
    b = client.post("/api/batches/start", json={"product_id": 1, "target": 3}).json()
    assert b["source"] == "hardware" and b["lot_number"].startswith("HW-")
    assert b["profile_hash"]
    bid = b["id"]
    assert client.post(f"/api/batches/{bid}/gate-open-confirm").status_code == 200
    assert client.post(f"/api/batches/{bid}/begin").status_code == 200
    b = wait_result(client, bid, "GATE_CLOSE_REQUIRED")
    assert (b["inspected_count"], b["exit_count"], b["in_flight"]) == (3, 2, 1)
    assert client.post(f"/api/batches/{bid}/gate-closed-confirm").status_code == 200
    b = wait_result(client, bid, "PASS")
    assert (b["inspected_count"], b["exit_count"], b["in_flight"]) == (3, 3, 0)


def test_disconnect_during_batch_is_unresolved_not_pass(client):
    mark_ready(client)
    client.post("/api/device/connect", json={"mode": "hardware", "port": "FAKE0"})
    client.post("/api/device/home")
    b = client.post("/api/batches/start", json={"product_id": 1, "target": 3}).json()
    bid = b["id"]
    client.post(f"/api/batches/{bid}/gate-open-confirm")
    client.post(f"/api/batches/{bid}/begin")
    wait_result(client, bid, "GATE_CLOSE_REQUIRED")
    client.post("/api/device/disconnect")
    b = client.get(f"/api/batches/{bid}").json()
    assert b["result"] == "CONNECTION_LOST" and b["result"] != "PASS"
