"""Virtual T2: the real backend (HTTP API + services + serial link) driving the
real firmware source running in a real-time host process against a SIMULATED
machine. What is simulated: the machine (wheel, sensors, servo, bins), time is
real. What is real: firmware.cpp, protocol bytes, backend, database.

Build the virtual devices first:  python firmware/test/host/run_host_tests.py
Run:  backend/.venv/Scripts/python -m pytest scripts/virtual_t2 -v
"""
from __future__ import annotations

import os
import sys
import time
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "backend"))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from fastapi.testclient import TestClient  # noqa: E402

from app.main import create_app  # noqa: E402
from app.services.hardware import HardwareTransport  # noqa: E402
from app.services.serial_link import SerialConfig  # noqa: E402
from vdevice_stream import VirtualDeviceStream  # noqa: E402

BUILD = REPO / "firmware" / "test" / "host" / "build"
SUFFIX = ".exe" if os.name == "nt" else ""

# VIRTUAL FIXTURE PROFILE: matches the simulated machine in machine_model.hpp.
# These are not hardware values and are never to be used on the machine.
VIRTUAL_MACHINE = {
    "steps_per_rev": 2048, "home_offset_steps": 148, "index_direction": "CW", "step_interval_us": 1000,
    "index_settle_ms": 30, "home_drift_tolerance_steps": 24,
    "ir1_active_level": "LOW", "ir2_active_level": "LOW", "home_active_level": "LOW", "feeler_active_level": "LOW",
    "ir1_debounce_ms": 5, "home_debounce_ms": 3, "feeler_debounce_ms": 5,
    "ir2_min_pulse_ms": 10, "ir2_max_pulse_ms": 120, "exit_timeout_ms": 600, "max_empty_run": 4,
}
VIRTUAL_SORT = {"sort_enabled": True, "sort_pwm_hz": 50, "sort_pass_pulse_us": 1200, "sort_reject_pulse_us": 1800,
                "sort_settle_ms": 400, "sort_clear_ms": 60}


def records(values: dict) -> dict:
    return {k: {"status": "MEASURED", "method": "VIRTUAL FIXTURE - not a hardware measurement",
                "evidence": "virtual_t2", "technician": "virtual-t2-harness"}
            for k in values if k != "sort_enabled"}


class Bench:
    def __init__(self, variant: str, tmp: Path) -> None:
        exe = BUILD / f"vdevice_{variant}{SUFFIX}"
        if not exe.exists():
            pytest.skip(f"{exe.name} not built: run python firmware/test/host/run_host_tests.py")
        self.dev = VirtualDeviceStream(exe)
        self.app = create_app(db_path=tmp / "vt2.db", sim_delay_ms=5)
        self.svc = self.app.state.service
        self.svc.hardware_factory = lambda port, baud: HardwareTransport(
            self.dev.reopen(), SerialConfig(port=port or "VIRTUAL", baud=baud or 115200))
        self.client = TestClient(self.app)
        self.client.__enter__()

    def close(self) -> None:
        try:
            self.client.__exit__(None, None, None)
        finally:
            self.dev.kill()
            self.svc.engine.dispose()

    # -- API helpers (the same calls the dashboard makes) --
    def get(self, path: str):
        r = self.client.get(path)
        assert r.status_code == 200, r.text
        return r.json()

    def post(self, path: str, body: dict | None = None, expect: int | None = 200):
        r = self.client.post(path, json=body) if body is not None else self.client.post(path)
        if expect is not None:
            assert r.status_code == expect, f"{path}: {r.status_code} {r.text}"
        return r

    def snap(self) -> dict:
        return self.get("/api/device")

    def wait(self, pred, timeout: float = 10.0, what: str = "condition"):
        end = time.time() + timeout
        last = None
        while time.time() < end:
            last = pred()
            if last:
                return last
            time.sleep(0.03)
        raise AssertionError(f"timed out waiting for {what}; last={last!r}")

    def connect(self) -> dict:
        return self.post("/api/device/connect", {"mode": "hardware", "port": "VIRTUAL"}).json()

    def commission(self, sort: bool = True) -> dict:
        values = {**VIRTUAL_MACHINE, **(VIRTUAL_SORT if sort else {"sort_enabled": False})}
        r = self.client.put("/api/products/1", json={"profile": {**values, "calibration_records": records(values)}})
        assert r.status_code == 200, r.text
        self.svc.allow_virtual_commissioning = True  # explicit harness opt-in (see app_service)
        return self.post("/api/products/1/commission", {"technician": "virtual-t2-harness",
                                                         "evidence_note": "virtual T2 fixture", "confirmed": True}).json()

    def home(self) -> dict:
        self.post("/api/products/1/apply")
        self.post("/api/device/home")
        return self.wait(lambda: (s := self.snap())["homed"] and s["state"] == "READY" and s, 8, "homed")

    def ready(self, sort: bool = True) -> None:
        self.connect()
        self.commission(sort)
        self.home()

    def start(self, target: int, feed: str) -> int:
        self.dev.control(f"feed {feed}")
        bid = self.post("/api/batches/start", {"product_id": 1, "target": target}, expect=201).json()["id"]
        self.post(f"/api/batches/{bid}/gate-open-confirm")
        self.dev.control("gate open")
        self.post(f"/api/batches/{bid}/begin")
        return bid

    def batch(self, bid: int) -> dict:
        return self.get(f"/api/batches/{bid}")

    def events(self, bid: int) -> dict:
        return self.get(f"/api/batches/{bid}/events")

    def device_types(self, bid: int) -> list[str]:
        return [e["event_type"] for e in self.events(bid)["device_events"]]

    def wait_result(self, bid: int, *results: str, timeout: float = 15.0) -> dict:
        try:
            return self.wait(lambda: (b := self.batch(bid))["result"] in results and b, timeout, f"batch result {results}")
        except AssertionError as e:
            b = self.batch(bid)
            raise AssertionError(f"{e}\nbatch={ {k: b[k] for k in ('result', 'reject_reason', 'inspected_count', 'exit_count', 'in_flight')} }"
                                 f"\nsnapshot={ {k: self.snap()[k] for k in ('state', 'fault', 'protocol_warnings')} }"
                                 f"\nmodel={self.model()}\nevents={self.device_types(bid)}"
                                 f"\nlast device lines={self.dev.device_lines[-6:]}\nlast host lines={self.dev.host_lines[-4:]}") from None

    def wait_device_event(self, bid: int, etype: str, timeout: float = 10.0) -> dict:
        return self.wait(lambda: next((e for e in self.events(bid)["device_events"] if e["event_type"] == etype), None),
                         timeout, etype)

    def finish(self, bid: int) -> dict:
        self.wait_result(bid, "GATE_CLOSE_REQUIRED")
        self.dev.control("gate closed")
        self.post(f"/api/batches/{bid}/gate-closed-confirm")
        return self.wait_result(bid, "PASS", "REJECT", "INCONSISTENT")

    def model(self) -> dict:
        return self.dev.control("status")

    def exit_clear(self, timeout: float = 3.0) -> dict:
        """Operator step before a reset: nothing is still falling through the exit (IR2)."""
        return self.wait(lambda: (m := self.model()) and not m["ir2_active"] and m["exit_pulses_pending"] == 0 and m,
                         timeout, "exit clear")


@pytest.fixture()
def bench(tmp_path):
    b = Bench("virtual", tmp_path)
    yield b
    b.close()


@pytest.fixture()
def bench_divert(tmp_path):
    b = Bench("divert", tmp_path)
    yield b
    b.close()


@pytest.fixture()
def bench_gates_off(tmp_path):
    """Real-board configuration with every output gate closed (host-test build)."""
    b = Bench("gatesoff", tmp_path)
    yield b
    b.close()


@pytest.fixture()
def bench_shipped(tmp_path):
    """The shipped configuration: H6-approved gates open, PROVISIONAL boot profile."""
    b = Bench("real", tmp_path)
    yield b
    b.close()
