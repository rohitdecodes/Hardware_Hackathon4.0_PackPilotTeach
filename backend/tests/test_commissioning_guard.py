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


# --- U8: a hardware session exists only after a completed HELLO / DEVICE_READY handshake ---

class _SilentPort:
    """A serial port that opens and accepts writes but never answers (e.g. a board
    without protocol firmware). It must never count as connected hardware."""
    closed = False

    def read(self, size: int = 256) -> bytes:
        return b""

    def write(self, data: bytes) -> int:
        return len(data)

    def close(self) -> None:
        self.closed = True


class _RefusingPort(FakeSerialStream):
    """Answers HELLO with a negative ACK."""

    def write(self, data: bytes) -> int:
        import json as _json
        for line in data.decode("utf-8").splitlines():
            if line.strip():
                seq = _json.loads(line)["seq"]
                with self._lock:
                    self._inbound += (_json.dumps({"v": 1, "ack": seq, "ok": False, "err": "busy"}) + "\n").encode()
        return len(data)


@pytest.mark.parametrize("make_stream", [_SilentPort, _RefusingPort], ids=["silent", "refusing"])
def test_port_without_handshake_is_not_connected_hardware(tmp_path, make_stream):
    app = create_app(db_path=tmp_path / "h.db", sim_delay_ms=5)
    with TestClient(app) as c:
        streams = []

        def factory(port, baud):
            st = make_stream()
            streams.append(st)
            return HardwareTransport(st, SerialConfig(port=port or "COM9", baud=baud or 115200, ack_timeout_s=0.2))

        app.state.service.hardware_factory = factory
        c.put("/api/products/1", json={"profile": MEASURED})
        r = c.post("/api/device/connect", json={"mode": "hardware", "port": "COM9"})
        assert r.status_code == 409 and "hardware_handshake_failed" in r.text, r.text
        snap = c.get("/api/device").json()
        assert snap["connected"] is False
        assert streams[-1].closed is True  # the half-open port is released
        r = c.post("/api/products/1/commission", json=BODY)
        assert r.status_code == 409 and "commissioning_requires_connected_hardware:not_connected" in r.text
        assert status(c) == "SIMULATION_ONLY"


def test_production_default_has_no_fake_hardware(tmp_path):
    """Without a test-injected factory, hardware mode needs a real serial port, and no
    application module imports the fake-serial test device."""
    from pathlib import Path

    app = create_app(db_path=tmp_path / "p.db", sim_delay_ms=5)
    with TestClient(app) as c:
        assert app.state.service.hardware_factory is None
        r = c.post("/api/device/connect", json={"mode": "hardware"})
        assert r.status_code == 422 and "serial_port_required_for_hardware" in r.text
        assert c.get("/api/device").json()["connected"] is False
    app_dir = Path(__file__).resolve().parents[1] / "app"
    offenders = [str(p.relative_to(app_dir)) for p in app_dir.rglob("*.py")
                 if p.name != "fake_serial.py" and "fake_serial" in p.read_text(encoding="utf-8")]
    assert offenders == []
