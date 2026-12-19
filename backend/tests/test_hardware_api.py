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


# Test fixture values for the fake serial device (a simulator); not hardware values.
_MACHINE = {"steps_per_rev": 2048, "home_offset_steps": 0, "index_direction": "CW", "step_interval_us": 1500,
            "index_settle_ms": 50, "home_drift_tolerance_steps": 16,
            "ir1_active_level": "LOW", "ir2_active_level": "LOW", "home_active_level": "LOW",
            "feeler_active_level": "LOW", "ir1_debounce_ms": 5, "home_debounce_ms": 5, "feeler_debounce_ms": 5,
            "ir2_min_pulse_ms": 10, "ir2_max_pulse_ms": 100, "exit_timeout_ms": 2000, "max_empty_run": 3}
MEASURED = {**_MACHINE, "calibration_records": {
    k: {"status": "MEASURED", "method": "fixture", "evidence": "pytest", "technician": "test-tech"} for k in _MACHINE}}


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
    assert b["result"] == "PASS", b
    assert (b["inspected_count"], b["exit_count"], b["in_flight"]) == (3, 3, 0)


def test_hardware_final_drain_reaches_validated_terminal_record(client):
    """U8: the fake-serial device sends DRAIN_FINAL_ITEM, the final EXIT_CONFIRMED and
    BATCH_PASS together with the gate-closed ACK. The record must end PASS / COMPLETED,
    validated with the operator's gate-close confirmation, never left DRAINING."""
    mark_ready(client)
    client.post("/api/device/connect", json={"mode": "hardware", "port": "FAKE0"})
    client.post("/api/device/home")
    bid = client.post("/api/batches/start", json={"product_id": 1, "target": 3}).json()["id"]
    client.post(f"/api/batches/{bid}/gate-open-confirm")
    client.post(f"/api/batches/{bid}/begin")
    assert wait_result(client, bid, "GATE_CLOSE_REQUIRED")["result"] == "GATE_CLOSE_REQUIRED"
    r = client.post(f"/api/batches/{bid}/gate-closed-confirm")
    assert r.status_code == 200, r.text
    b = wait_result(client, bid, "PASS", timeout=2.0)
    assert b["result"] == "PASS", b
    assert (b["execution_status"], b["quality_status"]) == ("COMPLETED", "ALL_PASS")
    assert b["reject_reason"] is None
    assert b["gate_closed_confirmed_at"] and b["ended_at"]
    assert b["final_drain_completed"] is True
    assert (b["inspected_count"], b["exit_count"], b["in_flight"]) == (3, 3, 0)
    # the device's own terminal event is what ended the batch
    types = [e["event_type"] for e in client.get(f"/api/batches/{bid}/events").json()["device_events"]]
    assert types[-4:] == ["DRAIN_FINAL_ITEM", "EXIT_CONFIRMED", "BATCH_PROGRESS", "BATCH_PASS"]
    assert client.get("/api/device").json()["batch"] is None  # left the active set


def test_hardware_terminal_event_without_drain_evidence_is_not_pass(tmp_path):
    """The fix records the gate confirmation before ACK-time events; validation itself is
    unchanged: a BATCH_PASS with an item still in flight is INCONSISTENT, not PASS."""
    from app.schemas.protocol import BatchPassEvent, MachineState

    app = create_app(db_path=tmp_path / "t.db", sim_delay_ms=5)
    with TestClient(app) as c:
        streams = []

        def factory(port, baud):
            st = FakeSerialStream(scenario="normal")
            streams.append(st)
            return HardwareTransport(st, SerialConfig(port=port or "FAKE0", baud=baud or 115200))

        app.state.service.hardware_factory = factory
        mark_ready(c)
        c.post("/api/device/connect", json={"mode": "hardware", "port": "FAKE0"})
        c.post("/api/device/home")
        bid = c.post("/api/batches/start", json={"product_id": 1, "target": 3}).json()["id"]
        c.post(f"/api/batches/{bid}/gate-open-confirm")
        c.post(f"/api/batches/{bid}/begin")
        wait_result(c, bid, "GATE_CLOSE_REQUIRED")
        dev = streams[-1].device
        # Device claims PASS right after the gate-closed ACK, skipping the final drain.
        real_handle = dev.handle

        def handle_skip_drain(cmd):
            ack, _events = real_handle(cmd)
            if cmd.type == "GATE_CLOSED_CONFIRM" and ack.ok:
                dev.state = MachineState.BATCH_COMPLETE
                seq, t = dev._next()
                return ack, [BatchPassEvent(seq=seq, t=t, batch=dev.batch, exits=3, target=3,
                                            reason="all exits matched", duration_ms=1)]
            return ack, _events

        dev.handle = handle_skip_drain
        assert c.post(f"/api/batches/{bid}/gate-closed-confirm").status_code == 200
        b = c.get(f"/api/batches/{bid}").json()
        assert b["result"] == "INCONSISTENT", b
        assert "final_drain_not_completed" in b["reject_reason"]
        assert "gate_close_not_confirmed" not in b["reject_reason"]
        assert b["execution_status"] == "UNRESOLVED"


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
