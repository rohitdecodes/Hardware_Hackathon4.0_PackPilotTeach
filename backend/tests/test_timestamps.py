"""F7: every API timestamp carries an explicit UTC offset.

Timestamps are written as UTC; SQLite returns them without tzinfo, so the API
used to emit offset-less strings that clients could read as local time.
"""
import time
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.services.app_service import iso_utc

UTC_SUFFIX = "+00:00"


def test_iso_utc_labels_naive_as_utc_and_converts_aware():
    assert iso_utc(None) is None
    assert iso_utc(datetime(2026, 12, 18, 4, 27, 7)) == "2026-12-18T04:27:07+00:00"
    ist = timezone(timedelta(hours=5, minutes=30))
    assert iso_utc(datetime(2026, 12, 18, 9, 57, 7, tzinfo=ist)) == "2026-12-18T04:27:07+00:00"


@pytest.fixture()
def client(tmp_path):
    app = create_app(db_path=tmp_path / "ts.db", sim_delay_ms=5)
    with TestClient(app) as c:
        yield c


def test_batch_event_and_fault_timestamps_are_explicit_utc(client):
    client.post("/api/device/connect", json={"mode": "simulator", "scenario": "sort_hard_fault"})
    client.post("/api/device/home")
    before = datetime.now(timezone.utc)
    b = client.post("/api/batches/start", json={"product_id": 1, "target": 5}).json()
    client.post(f"/api/batches/{b['id']}/gate-open-confirm")
    client.post(f"/api/batches/{b['id']}/begin")
    end = time.time() + 10
    while time.time() < end and client.get(f"/api/batches/{b['id']}").json()["result"] == "RUNNING":
        time.sleep(0.05)
    r = client.get(f"/api/batches/{b['id']}").json()
    for k in ("started_at", "gate_open_confirmed_at"):
        assert r[k] and r[k].endswith(UTC_SUFFIX), (k, r[k])
    started = datetime.fromisoformat(r["started_at"])
    assert abs((started - before).total_seconds()) < 30  # the instant is UTC, not shifted by the local offset

    ev = client.get(f"/api/batches/{b['id']}/events").json()
    assert ev["fault_events"], "scenario should raise a fault"
    assert all(f["raised_at"].endswith(UTC_SUFFIX) for f in ev["fault_events"])
    assert all(i["received_at"].endswith(UTC_SUFFIX) for i in ev["item_events"])

    listed = client.get("/api/batches").json()["items"]
    assert all(x["started_at"] is None or x["started_at"].endswith(UTC_SUFFIX) for x in listed)


def test_completed_batch_end_and_gate_times_are_explicit_utc(client):
    client.post("/api/device/connect", json={"mode": "simulator"})
    client.post("/api/device/home")
    b = client.post("/api/batches/start", json={"product_id": 1, "target": 3}).json()
    client.post(f"/api/batches/{b['id']}/gate-open-confirm")
    client.post(f"/api/batches/{b['id']}/begin")

    def wait(want):
        end = time.time() + 10
        while time.time() < end:
            r = client.get(f"/api/batches/{b['id']}").json()
            if r["result"] == want:
                return r
            time.sleep(0.05)
        return r

    assert wait("GATE_CLOSE_REQUIRED")["result"] == "GATE_CLOSE_REQUIRED"
    client.post(f"/api/batches/{b['id']}/gate-closed-confirm")
    r = wait("PASS")
    assert r["result"] == "PASS"
    for k in ("started_at", "ended_at", "gate_open_confirmed_at", "gate_closed_confirmed_at"):
        assert r[k] and r[k].endswith(UTC_SUFFIX), (k, r[k])
    assert datetime.fromisoformat(r["ended_at"]) >= datetime.fromisoformat(r["started_at"])
    csv = client.get(f"/api/batches/{b['id']}/export?kind=batch").text
    assert r["started_at"] in csv
