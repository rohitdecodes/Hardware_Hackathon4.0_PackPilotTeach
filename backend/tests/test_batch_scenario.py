"""F3: a simulator batch records the scenario the simulated device actually ran.

The scenario is chosen at connect and applied to the device at gate-open; the
batch record must store that scenario, not the batch-start request default.
"""
import time

import pytest
from fastapi.testclient import TestClient

from app.main import create_app


@pytest.fixture()
def client(tmp_path):
    app = create_app(db_path=tmp_path / "sc.db", sim_delay_ms=5)
    with TestClient(app) as c:
        yield c


def run(c, target=10):
    assert c.post("/api/device/home").status_code == 200
    b = c.post("/api/batches/start", json={"product_id": 1, "target": target}).json()
    assert c.post(f"/api/batches/{b['id']}/gate-open-confirm").status_code == 200
    assert c.post(f"/api/batches/{b['id']}/begin").status_code == 200
    end = time.time() + 10
    while time.time() < end:
        r = c.get(f"/api/batches/{b['id']}").json()
        if r["result"] not in ("RUNNING", "CREATED"):
            return b, r
        time.sleep(0.05)
    return b, r


@pytest.mark.parametrize("scenario", ["sort_mixed", "sort_hard_fault"])
def test_simulator_batch_records_the_connected_scenario(client, scenario):
    assert client.post("/api/device/connect", json={"mode": "simulator", "scenario": scenario}).status_code == 200
    created, done = run(client)
    assert created["scenario"] == scenario
    assert done["scenario"] == scenario
    listed = client.get("/api/batches").json()
    rows = listed["items"]
    assert [x["scenario"] for x in rows if x["id"] == created["id"]] == [scenario]


def test_request_default_never_overrides_the_device_scenario(client):
    client.post("/api/device/connect", json={"mode": "simulator", "scenario": "sort_mixed"})
    b = client.post("/api/batches/start", json={"product_id": 1, "target": 3, "scenario": "normal"}).json()
    assert b["scenario"] == "sort_mixed"


def test_scenario_is_recorded_again_when_applied_after_a_reconnect(client):
    client.post("/api/device/connect", json={"mode": "simulator", "scenario": "normal"})
    client.post("/api/device/home")
    b = client.post("/api/batches/start", json={"product_id": 1, "target": 3}).json()
    assert b["scenario"] == "normal"
    client.post("/api/device/disconnect")
    client.post("/api/device/connect", json={"mode": "simulator", "scenario": "sort_mixed"})
    client.post("/api/device/home")
    assert client.post(f"/api/batches/{b['id']}/gate-open-confirm").status_code == 200
    assert client.get(f"/api/batches/{b['id']}").json()["scenario"] == "sort_mixed"


def test_unknown_request_scenario_still_rejected(client):
    client.post("/api/device/connect", json={"mode": "simulator"})
    r = client.post("/api/batches/start", json={"product_id": 1, "target": 3, "scenario": "bogus"})
    assert r.status_code == 422
