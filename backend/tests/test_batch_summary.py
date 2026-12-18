"""F6: batch-record summary counts come from persisted outcomes, not the legacy result field."""
import time

from fastapi.testclient import TestClient

from app.db.models import Batch
from app.main import create_app
from app.services.batch_rules import OUTCOME_KEYS, summarize_outcomes


def make_client(tmp_path, name="s.db"):
    return TestClient(create_app(db_path=tmp_path / name, sim_delay_ms=5))


def wait_for(client, batch_id, results, timeout=8.0):
    deadline = time.time() + timeout
    b = {}
    while time.time() < deadline:
        b = client.get(f"/api/batches/{batch_id}").json()
        if b["result"] in results:
            return b
        time.sleep(0.05)
    return b


def start(client, scenario, target):
    assert client.post("/api/device/connect", json={"mode": "simulator", "scenario": scenario}).status_code == 200
    assert client.post("/api/device/home").status_code == 200
    bid = client.post("/api/batches/start", json={"product_id": 1, "target": target}).json()["id"]
    assert client.post(f"/api/batches/{bid}/gate-open-confirm").status_code == 200
    assert client.post(f"/api/batches/{bid}/begin").status_code == 200
    return bid


def run_to_completion(client, scenario, target):
    bid = start(client, scenario, target)
    b = wait_for(client, bid, ("GATE_CLOSE_REQUIRED",))
    assert b["result"] == "GATE_CLOSE_REQUIRED", b
    assert client.post(f"/api/batches/{bid}/gate-closed-confirm").status_code == 200
    b = wait_for(client, bid, ("PASS", "REJECT", "INCONSISTENT"))
    assert b["execution_status"] == "COMPLETED", b
    return b


# --- pure classification ---------------------------------------------------

def test_every_outcome_bucket_and_precedence():
    rows = [
        ("PASS", "COMPLETED", "ALL_PASS"),
        ("PASS", "COMPLETED", "REJECTS_PRESENT"),     # sorted rejects, validated
        ("REJECT", "COMPLETED", "REJECTS_PRESENT"),   # BATCH_REJECT wire event, validated
        ("PASS", "COMPLETED", "NOT_EVALUATED"),
        ("CREATED", "UNRESOLVED", "NOT_EVALUATED"),
        ("RUNNING", "UNRESOLVED", "NOT_EVALUATED"),
        ("GATE_CLOSE_REQUIRED", "UNRESOLVED", "NOT_EVALUATED"),
        ("DRAINING", "UNRESOLVED", "NOT_EVALUATED"),
        ("FAULT", "FAULTED", "NOT_EVALUATED"),
        ("ABORTED", "FAULTED", "NOT_EVALUATED"),      # fault reset marks a faulted batch ABORTED
        ("ABORTED", "UNRESOLVED", "NOT_EVALUATED"),   # operator stop
        ("ABORTED", "ABORTED", "NOT_EVALUATED"),
        ("PAUSED", "UNRESOLVED", "NOT_EVALUATED"),
        ("INCONSISTENT", "UNRESOLVED", "NOT_EVALUATED"),
        ("CONNECTION_LOST", "UNRESOLVED", "NOT_EVALUATED"),
        ("REJECT", "UNRESOLVED", "NOT_EVALUATED"),    # unvalidated reject
        ("PASS", "UNRESOLVED", "NOT_EVALUATED"),      # legacy row migrated without an outcome
        ("PASS", None, None),
    ]
    c = summarize_outcomes(rows)
    assert c == {
        "completed": 4, "completed_all_pass": 1, "completed_with_rejects": 2, "completed_not_evaluated": 1,
        "not_started": 1, "in_progress": 3, "faulted": 2, "aborted": 2, "unresolved": 6,
    }
    # Every record is counted exactly once.
    assert sum(c[k] for k in OUTCOME_KEYS if not k.startswith("completed_")) == len(rows)
    assert c["completed"] == c["completed_all_pass"] + c["completed_with_rejects"] + c["completed_not_evaluated"]


def test_legacy_pass_result_is_never_counted_as_completed():
    c = summarize_outcomes([("PASS", "UNRESOLVED", "NOT_EVALUATED")])
    assert c["completed"] == 0 and c["completed_all_pass"] == 0 and c["unresolved"] == 1


def test_empty():
    assert summarize_outcomes([]) == dict.fromkeys(OUTCOME_KEYS, 0)


# --- API ---------------------------------------------------------------------

def test_summary_api_keeps_legacy_fields_and_adds_outcomes(tmp_path):
    with make_client(tmp_path) as client:
        s = client.get("/api/batches/summary").json()
        assert {"total", "pass", "reject", "last_batch", "outcomes"} <= set(s)
        assert s["total"] == 0 and s["pass"] == 0 and s["reject"] == 0 and s["last_batch"] is None
        assert s["outcomes"] == dict.fromkeys(OUTCOME_KEYS, 0)


def test_summary_distinguishes_all_pass_from_rejects_and_excludes_open_batches(tmp_path):
    with make_client(tmp_path) as client:
        b1 = run_to_completion(client, "normal", 3)
        assert b1["quality_status"] == "ALL_PASS"
        client.post("/api/device/disconnect")
        b2 = run_to_completion(client, "sort_mixed", 6)   # items 3 and 6 are REJECT (feeler)
        assert b2["quality_status"] == "REJECTS_PRESENT" and b2["reject_count"] == 2
        client.post("/api/device/disconnect")
        # A created-but-not-started batch must not count as completed.
        assert client.post("/api/device/connect", json={"mode": "simulator", "scenario": "normal"}).status_code == 200
        b3 = client.post("/api/batches/start", json={"product_id": 1, "target": 2}).json()
        assert b3["result"] == "CREATED"

        s = client.get("/api/batches/summary").json()
        o = s["outcomes"]
        assert s["total"] == 3
        assert (o["completed"], o["completed_all_pass"], o["completed_with_rejects"]) == (2, 1, 1)
        assert o["not_started"] == 1 and o["in_progress"] == 0
        # Legacy compatibility fields are unchanged in meaning (result-field counts).
        assert s["pass"] == sum(1 for b in (b1, b2) if b["result"] == "PASS")


def test_running_batch_is_in_progress_not_completed(tmp_path):
    with make_client(tmp_path) as client:
        bid = start(client, "normal", 3)
        b = wait_for(client, bid, ("GATE_CLOSE_REQUIRED",))
        assert b["result"] == "GATE_CLOSE_REQUIRED"
        o = client.get("/api/batches/summary").json()["outcomes"]
        assert o["in_progress"] == 1 and o["completed"] == 0


def test_faulted_batch_is_never_completed(tmp_path):
    with make_client(tmp_path) as client:
        bid = start(client, "feeler_trip", 3)
        b = wait_for(client, bid, ("FAULT", "PAUSED"))
        assert b["result"] == "FAULT" and b["execution_status"] == "FAULTED", b
        o = client.get("/api/batches/summary").json()["outcomes"]
        assert o["faulted"] == 1 and o["completed"] == 0


def test_existing_legacy_rows_are_preserved_and_counted_unresolved(tmp_path):
    with make_client(tmp_path) as client:
        service = client.app.state.service
        with service.Session() as s:
            s.add(Batch(lot_number="LEGACY-1", product_id=1, target=3, inspected_count=3, exit_count=3,
                        result="PASS", source="simulator", scenario="normal"))
            s.commit()
        s = client.get("/api/batches/summary").json()
        assert s["pass"] == 1                      # legacy field unchanged
        assert s["outcomes"]["completed"] == 0     # no recorded execution outcome
        assert s["outcomes"]["unresolved"] == 1
        legacy = client.get("/api/batches").json()["items"][0]
        assert legacy["lot_number"] == "LEGACY-1" and legacy["result"] == "PASS"
