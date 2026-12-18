"""U8: analytics over legacy, nullable, faulted and unresolved records.

Older records must never crash analytics, and a value that was never recorded
must not be counted as zero (or as a PASS / UNKNOWN classification).
"""
import sqlite3
import time

from fastapi.testclient import TestClient

from app.main import create_app
from app.services.reports import NOT_CLASSIFIED, compute_analytics
from tests.test_migration import _make_phase1_db


def test_null_counts_do_not_crash_and_are_reported_missing():
    batches = [
        {"inspected_count": None, "exit_count": None, "pass_count": None, "reject_count": None,
         "unknown_count": None, "duration_ms": None, "execution_status": None},
        {"inspected_count": 4, "exit_count": 4, "duration_ms": 4000},  # keys absent entirely
    ]
    a = compute_analytics(batches, [], [])
    assert a["batches"] == 2 and a["records_missing_counts"] == 1
    assert (a["inspected"], a["exits"]) == (4, 4)
    assert a["completed"] == 0


def test_unclassified_batches_are_not_counted_against_yield():
    # Phase 2 style batch: 4 inspected, no classification recorded (migration reads 0s)
    legacy = {"inspected_count": 4, "exit_count": 4, "pass_count": 0, "reject_count": 0, "unknown_count": 0,
              "duration_ms": 4000, "execution_status": "UNRESOLVED"}
    sorted_batch = {"inspected_count": 4, "exit_count": 4, "pass_count": 3, "reject_count": 1, "unknown_count": 0,
                    "duration_ms": 4000, "execution_status": "COMPLETED"}
    a = compute_analytics([legacy, sorted_batch], [], [])
    assert a["inspected"] == 8 and a["classified"] == 4
    assert a["yield"] == 0.75 and a["reject_rate"] == 0.25  # not 3/8 and 1/8
    assert a["records_without_classification"] == 1


def test_no_classified_items_means_not_evaluated_not_zero():
    a = compute_analytics([{"inspected_count": 3, "exit_count": 3, "pass_count": 0, "reject_count": 0,
                            "unknown_count": 0, "duration_ms": None}], [], [])
    assert a["yield"] is None and a["reject_rate"] is None and a["throughput_per_min"] is None
    assert compute_analytics([], [], [])["yield"] is None


def test_throughput_uses_only_timed_batches():
    timed = {"inspected_count": 10, "exit_count": 10, "duration_ms": 60000}
    untimed_legacy = {"inspected_count": 50, "exit_count": 50, "duration_ms": None}
    assert compute_analytics([timed, untimed_legacy], [], [])["throughput_per_min"] == 10


def test_unclassified_item_cycle_is_not_unknown():
    cycles = [{"pocket": 2, "classification": None}, {"pocket": 2, "classification": "UNKNOWN"},
              {"pocket": 0, "classification": "PASS"}]
    per = compute_analytics([], cycles, [])["per_pocket"]
    assert per["P3"] == {NOT_CLASSIFIED: 1, "UNKNOWN": 1} and per["P1"] == {"PASS": 1}


def _wait(c, bid, done):
    b = {}
    for _ in range(200):
        b = c.get(f"/api/batches/{bid}").json()
        if done(b["result"]):
            return b
        time.sleep(0.02)
    return b


def test_api_analytics_over_migrated_phase1_db_with_phase3_faulted_and_unresolved(tmp_path):
    db = tmp_path / "old.db"
    _make_phase1_db(db)  # SIM-OLD1: Phase 1 PASS row, every count NULL
    con = sqlite3.connect(db)
    con.executescript("""
    INSERT INTO batches (id,lot_number,product_id,profile_version,target,inspected_count,exit_count,in_flight,
      result,source,scenario,duration_ms) VALUES (2,'SIM-OLD2',1,1,4,4,4,0,'PASS','simulator','normal',4000);
    INSERT INTO batches (id,lot_number,product_id,profile_version,target,inspected_count,exit_count,in_flight,
      result,reject_reason,source,scenario) VALUES (3,'SIM-OLD3',1,1,5,2,1,1,'FAULT','FEELER_TRIP','simulator','feeler_trip');
    """)
    con.commit()
    con.close()
    app = create_app(db_path=db, sim_delay_ms=2)
    with TestClient(app) as c:
        r = c.get("/api/analytics")
        assert r.status_code == 200, r.text
        a = r.json()
        assert a["batches"] == 3 and a["completed"] == 0
        assert a["records_missing_counts"] == 1
        assert a["records_without_classification"] == 2
        assert a["classified"] == 0 and a["yield"] is None and a["reject_rate"] is None
        # legacy rows are read, never rewritten
        legacy = c.get("/api/batches/1").json()
        assert legacy["result"] == "PASS" and legacy["inspected_count"] is None
        assert legacy["execution_status"] == "UNRESOLVED" and legacy["quality_status"] == "NOT_EVALUATED"

        # A Phase 3 sorting batch (simulator) completed with rejects
        c.post("/api/device/connect", json={"mode": "simulator", "scenario": "sort_mixed"})
        c.post("/api/device/home")
        bid = c.post("/api/batches/start", json={"product_id": 1, "target": 4}).json()["id"]
        c.post(f"/api/batches/{bid}/gate-open-confirm")
        c.post(f"/api/batches/{bid}/begin")
        _wait(c, bid, lambda res: res == "GATE_CLOSE_REQUIRED")
        c.post(f"/api/batches/{bid}/gate-closed-confirm")
        done = _wait(c, bid, lambda res: res not in ("RUNNING", "GATE_CLOSE_REQUIRED", "DRAINING"))
        assert done["execution_status"] == "COMPLETED"
        # An unresolved draft (CREATED) and a faulted Phase 3 batch
        c.post("/api/device/disconnect")
        c.post("/api/device/connect", json={"mode": "simulator", "scenario": "sort_hard_fault"})
        c.post("/api/device/home")
        fid = c.post("/api/batches/start", json={"product_id": 1, "target": 6}).json()["id"]
        c.post(f"/api/batches/{fid}/gate-open-confirm")
        c.post(f"/api/batches/{fid}/begin")
        faulted = _wait(c, fid, lambda res: res in ("FAULT", "PAUSED"))
        assert faulted["result"] in ("FAULT", "PAUSED")

        a = c.get("/api/analytics").json()
        assert a["batches"] == 5 and a["completed"] == 1
        p, r_, u = done["pass_count"], done["reject_count"], done["unknown_count"]
        fp, fr, fu = faulted["pass_count"], faulted["reject_count"], faulted["unknown_count"]
        assert a["classified"] == p + r_ + u + fp + fr + fu
        assert a["yield"] == (p + fp) / a["classified"]  # legacy inspected items not in the denominator
        assert a["records_missing_counts"] == 1
        assert "UNKNOWN" not in str(a["per_pocket"]) or u + fu > 0
