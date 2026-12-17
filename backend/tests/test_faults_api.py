import time

import pytest
from fastapi.testclient import TestClient

from app.main import create_app


def make_client(tmp_path, name="f.db"):
    app = create_app(db_path=tmp_path / name, sim_delay_ms=5)
    return TestClient(app)


def wait_for(client, batch_id, results, timeout=5.0):
    deadline = time.time() + timeout
    b = {}
    while time.time() < deadline:
        b = client.get(f"/api/batches/{batch_id}").json()
        if b["result"] in results:
            return b
        time.sleep(0.05)
    return b


def start_batch(client, target=3):
    c = client.post("/api/device/connect", json={"mode": "simulator", "scenario": "normal"})
    assert c.status_code == 200
    return c


def drive_to_fault(client, scenario, target=3):
    client.post("/api/device/connect", json={"mode": "simulator", "scenario": scenario})
    home = client.post("/api/device/home")
    if scenario in ("home_timeout", "home_drift"):
        return home
    assert home.status_code == 200, home.text
    b = client.post("/api/batches/start", json={"product_id": 1, "target": target}).json()
    bid = b["id"]
    assert client.post(f"/api/batches/{bid}/gate-open-confirm").status_code == 200
    assert client.post(f"/api/batches/{bid}/begin").status_code == 200
    return wait_for(client, bid, ("FAULT", "PAUSED", "GATE_CLOSE_REQUIRED", "PASS", "REJECT"))


@pytest.mark.parametrize("scenario", ["empty_pocket", "feeler_trip", "no_exit", "extra_exit"])
def test_fault_scenarios_never_pass(tmp_path, scenario):
    with make_client(tmp_path, f"{scenario}.db") as client:
        b = drive_to_fault(client, scenario)
        assert b["result"] in ("FAULT", "PAUSED"), (scenario, b)
        assert b["result"] != "PASS"
        events = client.get(f"/api/batches/{b['id']}/events").json()
        assert events["fault_events"] or events["item_events"]


@pytest.mark.parametrize("scenario", ["home_timeout", "home_drift"])
def test_home_faults_block_batch(tmp_path, scenario):
    with make_client(tmp_path, f"{scenario}.db") as client:
        client.post("/api/device/connect", json={"mode": "simulator", "scenario": scenario})
        client.post("/api/device/home")
        snap = client.get("/api/device").json()
        assert snap["state"] == "FAULT", snap
        assert snap["homed"] is False
        b = client.post("/api/batches/start", json={"product_id": 1, "target": 1}).json()
        r = client.post(f"/api/batches/{b['id']}/gate-open-confirm")
        assert r.status_code == 409


def test_final_drain_timeout_no_pass(tmp_path):
    with make_client(tmp_path) as client:
        b = drive_to_fault(client, "final_drain_timeout", target=2)
        assert b["result"] == "GATE_CLOSE_REQUIRED", b
        client.post(f"/api/batches/{b['id']}/gate-closed-confirm")
        b = wait_for(client, b["id"], ("PAUSED", "FAULT", "PASS"))
        assert b["result"] != "PASS"
        assert b["final_drain_completed"] is False


def test_reset_after_fault_and_purge_interlock(tmp_path):
    with make_client(tmp_path) as client:
        client.post("/api/device/connect", json={"mode": "simulator", "scenario": "feeler_trip"})
        client.post("/api/device/home")
        b = client.post("/api/batches/start", json={"product_id": 1, "target": 2}).json()
        client.post(f"/api/batches/{b['id']}/gate-open-confirm")
        client.post(f"/api/batches/{b['id']}/begin")
        b = wait_for(client, b["id"], ("FAULT",))
        assert b["result"] == "FAULT"
        # reset is explicit operator action; no auto-resume happened above
        r = client.post("/api/device/reset")
        assert r.status_code == 200, r.text
        snap = client.get("/api/device").json()
        assert snap["state"] == "READY"
        # purge succeeds via service gate-closed interlock flow
        r = client.post("/api/device/purge")
        assert r.status_code == 200, r.text


def test_disconnect_mid_run_no_pass(tmp_path):
    with make_client(tmp_path) as client:
        client.post("/api/device/connect", json={"mode": "simulator", "scenario": "normal"})
        client.post("/api/device/home")
        b = client.post("/api/batches/start", json={"product_id": 1, "target": 50}).json()
        client.post(f"/api/batches/{b['id']}/gate-open-confirm")
        client.post(f"/api/batches/{b['id']}/begin")
        client.post("/api/device/disconnect")
        snap = client.get("/api/device").json()
        assert snap["connected"] is False
        cur = client.get(f"/api/batches/{b['id']}").json()
        assert cur["result"] != "PASS"
