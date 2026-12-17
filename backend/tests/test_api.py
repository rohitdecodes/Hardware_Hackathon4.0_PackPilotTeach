import time

import pytest
from fastapi.testclient import TestClient

from app.main import create_app


@pytest.fixture()
def client(tmp_path):
    app = create_app(db_path=tmp_path / "test.db", sim_delay_ms=5)
    with TestClient(app) as c:
        yield c


def wait_result(client, batch_id, timeout=5.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        b = client.get(f"/api/batches/{batch_id}").json()
        if b["result"] in ("GATE_CLOSE_REQUIRED", "PASS", "REJECT", "FAULT", "PAUSED", "INCONSISTENT"):
            return b
        time.sleep(0.05)
    return client.get(f"/api/batches/{batch_id}").json()


def test_health_and_device(client):
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json()["database"] == "ok"
    d = client.get("/api/device").json()
    assert d["connected"] is False and d["state"] == "DISCONNECTED"


def test_hardware_mode_requires_explicit_port(client):
    # Phase 2: hardware exists, but never connects without a selected port
    r = client.post("/api/device/connect", json={"mode": "hardware", "scenario": "normal"})
    assert r.status_code == 422
    assert client.get("/api/device").json()["connected"] is False


def test_products_seed_simulation_only(client):
    products = client.get("/api/products").json()
    assert len(products) == 1
    assert products[0]["sku"] == "M3-HEX-NUT"
    assert products[0]["calibration_status"] == "SIMULATION_ONLY"
    assert products[0]["profile"]["steps_per_rev"] is None


def test_full_batch_happy_path(client):
    assert client.post("/api/device/connect", json={"mode": "simulator", "scenario": "normal"}).status_code == 200
    assert client.post("/api/device/home").status_code == 200
    b = client.post("/api/batches/start", json={"product_id": 1, "target": 3}).json()
    bid = b["id"]
    # begin before gate open must fail
    assert client.post(f"/api/batches/{bid}/begin").status_code == 409
    assert client.post(f"/api/batches/{bid}/gate-open-confirm").status_code == 200
    assert client.post(f"/api/batches/{bid}/begin").status_code == 200
    b = wait_result(client, bid)
    assert b["result"] == "GATE_CLOSE_REQUIRED", b
    assert (b["inspected_count"], b["exit_count"], b["in_flight"]) == (3, 2, 1)
    assert client.post(f"/api/batches/{bid}/gate-closed-confirm").status_code == 200
    b = wait_result(client, bid)
    # wait specifically for PASS
    deadline = time.time() + 5
    while b["result"] != "PASS" and time.time() < deadline:
        time.sleep(0.05)
        b = client.get(f"/api/batches/{bid}").json()
    assert b["result"] == "PASS", b
    assert (b["inspected_count"], b["exit_count"], b["in_flight"]) == (3, 3, 0)
    assert b["source"] == "simulator" and b["final_drain_completed"] is True
    events = client.get(f"/api/batches/{bid}/events").json()
    types = [e["event_type"] for e in events["item_events"]]
    assert types.count("INSPECT_PRESENT") == 3 and types.count("EXIT_CONFIRMED") == 3


def test_unknown_batch_404(client):
    assert client.get("/api/batches/9999").status_code == 404
    assert client.post("/api/batches/9999/gate-open-confirm").status_code in (404, 409)


def test_product_validation(client):
    r = client.post("/api/products", json={"name": "", "sku": ""})
    assert r.status_code == 422
    r = client.post("/api/batches/start", json={"product_id": 999, "target": 1})
    assert r.status_code == 404


def test_websocket_snapshot(client):
    with client.websocket_connect("/ws") as ws:
        msg = ws.receive_json()
        assert msg["type"] == "snapshot" and msg["source"] == "simulator"


def test_batch_persists_after_restart(tmp_path):
    db = tmp_path / "persist.db"
    app1 = create_app(db_path=db, sim_delay_ms=5)
    with TestClient(app1) as c:
        c.post("/api/device/connect", json={"mode": "simulator", "scenario": "normal"})
        c.post("/api/device/home")
        b = c.post("/api/batches/start", json={"product_id": 1, "target": 1, "gate_open_confirmed": True}).json()
        # gate_open_confirmed flag alone doesn't send device gate cmds; use explicit flow
        c.post(f"/api/batches/{b['id']}/gate-open-confirm")
        c.post(f"/api/batches/{b['id']}/begin")
        deadline = time.time() + 5
        while time.time() < deadline:
            cur = c.get(f"/api/batches/{b['id']}").json()
            if cur["result"] == "GATE_CLOSE_REQUIRED":
                break
            time.sleep(0.05)
        c.post(f"/api/batches/{b['id']}/gate-closed-confirm")
        deadline = time.time() + 5
        while time.time() < deadline:
            cur = c.get(f"/api/batches/{b['id']}").json()
            if cur["result"] == "PASS":
                break
            time.sleep(0.05)
        assert cur["result"] == "PASS"
    app2 = create_app(db_path=db, sim_delay_ms=5)
    with TestClient(app2) as c2:
        rows = c2.get("/api/batches").json()
        assert rows["total"] == 1
        assert rows["items"][0]["result"] == "PASS"
        assert rows["items"][0]["source"] == "simulator"
