"""Release hardening: READY never survives a calibration-affecting profile edit.

- any calibration-affecting change (or a ring change) to a READY profile makes it STALE
- the new version never claims the old commissioning record (kept as superseded_commissioning)
- product-identity / run-limit edits and identical re-saves keep READY
- STALE never starts a hardware batch until commissioned again
- batches keep the exact profile snapshot they ran with (immutable history)
"""
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.services.hardware import HardwareTransport
from app.services.profile_versioning import calibration_changes
from app.services.serial_link import SerialConfig
from app.simulator.fake_serial import FakeSerialStream
from tests.test_hardware_api import MEASURED


@pytest.fixture()
def client(tmp_path):
    app = create_app(db_path=tmp_path / "pv.db", sim_delay_ms=5)
    with TestClient(app) as c:
        app.state.service.hardware_factory = lambda port, baud: HardwareTransport(
            FakeSerialStream(scenario="normal"), SerialConfig(port=port or "FAKE0", baud=baud or 115200))
        yield c


def commission(c, profile=None):
    """Measured values + commissioning while a hardware device is connected."""
    assert c.post("/api/device/connect", json={"mode": "hardware", "port": "FAKE0"}).status_code == 200
    if profile is not None:
        assert c.put("/api/products/1", json={"profile": profile}).status_code == 200
    r = c.post("/api/products/1/commission", json={"technician": "tech-a", "evidence_note": "bench log #7", "confirmed": True})
    assert r.status_code == 200 and r.json()["calibration_status"] == "READY", r.text
    return r.json()


def test_calibration_change_on_ready_profile_makes_it_stale(client):
    ready = commission(client, MEASURED)
    v = ready["profile_version"]
    edited = {**ready["profile"], "steps_per_rev": 2050}
    p = client.put("/api/products/1", json={"profile": edited}).json()
    assert p["calibration_status"] == "STALE"
    assert p["profile_version"] == v + 1
    assert p["profile"]["steps_per_rev"] == 2050
    for k in ("commissioned_at", "commissioned_by", "commissioning_evidence"):
        assert k not in p["profile"]
    sup = p["profile"]["superseded_commissioning"]
    assert sup["profile_version"] == v and sup["commissioned_by"] == "tech-a"
    assert sup["commissioning_evidence"] == "bench log #7" and sup["changed"] == ["steps_per_rev"]


@pytest.mark.parametrize("field,value", [("sort_pass_pulse_us", 1400), ("sort_enabled", True), ("exit_timeout_ms", 2500),
                                         ("ir1_active_level", False), ("unit_weight_g", 1.2), ("future_field", 5)])
def test_every_calibration_affecting_field_invalidates(client, field, value):
    ready = commission(client, MEASURED)
    p = client.put("/api/products/1", json={"profile": {**ready["profile"], field: value}}).json()
    assert p["calibration_status"] == "STALE", field


def test_identity_and_run_limit_edits_and_identical_resave_keep_ready(client):
    ready = commission(client, MEASURED)
    same = client.put("/api/products/1", json={"profile": ready["profile"]}).json()
    assert same["calibration_status"] == "READY" and same["profile_version"] == ready["profile_version"] + 1
    assert same["profile"]["commissioned_by"] == "tech-a"
    meta = client.put("/api/products/1", json={"name": "M3 hex nut (A2)", "profile": {**same["profile"], "target_max": 500, "name": "x"}}).json()
    assert meta["calibration_status"] == "READY"


def test_ring_change_invalidates_and_creates_a_version(client):
    ready = commission(client, MEASURED)
    p = client.put("/api/products/1", json={"ring_id": "M3-B"}).json()
    assert p["calibration_status"] == "STALE" and p["ring_id"] == "M3-B"
    assert p["profile_version"] == ready["profile_version"] + 1
    assert p["profile"]["superseded_commissioning"]["changed"] == ["ring_id"]


def test_changed_value_without_new_record_cannot_be_recommissioned(client):
    ready = commission(client, MEASURED)
    p = client.put("/api/products/1", json={"profile": {**ready["profile"], "exit_timeout_ms": 2100}}).json()
    assert p["calibration_status"] == "STALE"
    assert p["profile"]["calibration_records"]["exit_timeout_ms"]["status"] == "PROVISIONAL"
    assert p["readiness"]["status"] == "PROVISIONAL" and p["readiness"]["unrecorded"] == ["exit_timeout_ms"]
    r = client.post("/api/products/1/commission", json={"technician": "t", "evidence_note": "e", "confirmed": True})
    assert r.status_code == 422 and "unrecorded=exit_timeout_ms" in r.text


def test_records_are_stamped_with_value_and_device_identity(client):
    ready = commission(client, MEASURED)
    rec = ready["profile"]["calibration_records"]["steps_per_rev"]
    assert rec["value"] == 2048 and rec["unit"] == "steps" and rec["status"] == "MEASURED"
    assert rec["source"] == "hardware" and rec["device_id"] == "SIMULATOR" and rec["recorded_at"]
    assert ready["profile"]["commissioned_device"]["device_id"] == "SIMULATOR"


def test_not_ready_profiles_keep_their_status(client):
    p = client.put("/api/products/1", json={"profile": MEASURED}).json()
    assert p["calibration_status"] == "SIMULATION_ONLY"


def test_stale_blocks_hardware_and_drafts_keep_their_snapshot(client):
    ready = commission(client, MEASURED)
    assert client.post("/api/device/home").status_code == 200
    draft = client.post("/api/batches/start", json={"product_id": 1, "target": 3}).json()
    assert client.post(f"/api/batches/{draft['id']}/gate-open-confirm").status_code == 200

    # The technician re-measures one value and records it (a value change alone stays PROVISIONAL).
    remeasured = {**ready["profile"]["calibration_records"],
                  "index_settle_ms": {"status": "MEASURED", "method": "re-measured", "evidence": "pytest", "technician": "tech-a"}}
    stale = client.put("/api/products/1", json={"profile": {**ready["profile"], "index_settle_ms": 75,
                                                            "calibration_records": remeasured}}).json()
    assert stale["calibration_status"] == "STALE"
    # a draft created under the READY version cannot begin once that READY is superseded
    r = client.post(f"/api/batches/{draft['id']}/begin")
    assert r.status_code == 422 and "hardware_profile_not_ready:STALE" in r.text
    # and no new hardware batch while STALE
    r = client.post("/api/batches/start", json={"product_id": 1, "target": 3})
    assert r.status_code == 422 and "hardware_profile_not_ready:STALE" in r.text

    # immutable history: the draft keeps the exact snapshot it was created with
    kept = client.get(f"/api/batches/{draft['id']}").json()
    assert kept["result"] == "CREATED" and kept["profile_hash"] == draft["profile_hash"]
    assert kept["profile_snapshot"]["profile_version"] == ready["profile_version"]
    assert kept["profile_snapshot"]["calibration_status"] == "READY"
    assert kept["profile_snapshot"]["profile"]["index_settle_ms"] == MEASURED["index_settle_ms"]

    again = commission(client)
    assert again["calibration_status"] == "READY" and again["profile"]["index_settle_ms"] == 75
    # the old draft still refers to the superseded version
    r = client.post(f"/api/batches/{draft['id']}/begin")
    assert r.status_code == 422 and f"profile_changed_since_batch_created:v{ready['profile_version']}:v{again['profile_version']}" in r.text
    assert client.post(f"/api/batches/{draft['id']}/stop").status_code == 200

    new = client.post("/api/batches/start", json={"product_id": 1, "target": 3}).json()
    assert new["profile_snapshot"]["profile_version"] == again["profile_version"]
    assert client.post(f"/api/batches/{new['id']}/gate-open-confirm").status_code == 200
    assert client.post(f"/api/batches/{new['id']}/begin").status_code == 200


def test_calibration_changes_unit():
    assert calibration_changes({"a": 1, "name": "x"}, {"a": 1, "name": "y"}) == []
    assert calibration_changes({"steps_per_rev": 1}, {"steps_per_rev": 2, "commissioned_by": "t"}) == ["steps_per_rev"]
    assert calibration_changes({}, {"new_key": None}) == []  # absent and null are both unmeasured
