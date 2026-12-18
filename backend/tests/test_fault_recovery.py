"""F2: fault recovery, reset, re-homing and batch-record resolution.

Rules under test:
- a FAULT batch is ended (ABORTED, execution FAULTED, reason kept) when its
  device disconnects; running batches become CONNECTION_LOST; CREATED drafts are kept
- reset ends a FAULT / PAUSED batch; it never restarts or resumes it
- re-homing is mandatory after any fault reset; HOME is refused during an unresolved fault
- execution_status is authoritative (FAULTED / ABORTED); aborted batches are never ALL_PASS
- hardware fault reset is refused until firmware implements a verified RESET_FAULT contract
"""
import time

import pytest
from fastapi.testclient import TestClient

from app.db.models import Batch
from app.main import create_app
from app.schemas.protocol import FaultEvent, FaultResetEvent, HomeCommand, HomeDoneEvent, MachineState, ResetFaultCommand
from app.services.hardware import HardwareTransport
from app.services.machine_mirror import MachineMirror
from app.services.serial_link import SerialConfig
from app.simulator.fake_serial import FakeSerialStream
from app.simulator.simulator import SimulatorDevice


@pytest.fixture()
def client(tmp_path):
    with TestClient(create_app(db_path=tmp_path / "r.db", sim_delay_ms=5)) as c:
        yield c


def wait_for(c, bid, results, timeout=8.0):
    end = time.time() + timeout
    b = {}
    while time.time() < end:
        b = c.get(f"/api/batches/{bid}").json()
        if b["result"] in results:
            return b
        time.sleep(0.05)
    return b


def connect(c, scenario):
    assert c.post("/api/device/connect", json={"mode": "simulator", "scenario": scenario}).status_code == 200


def create_and_begin(c, target=5):
    bid = c.post("/api/batches/start", json={"product_id": 1, "target": target}).json()["id"]
    assert c.post(f"/api/batches/{bid}/gate-open-confirm").status_code == 200
    r = c.post(f"/api/batches/{bid}/begin")
    return bid, r


def to_fault(c, scenario="sort_hard_fault"):
    connect(c, scenario)
    assert c.post("/api/device/home").status_code == 200
    bid, r = create_and_begin(c)
    assert r.status_code == 200, r.text
    return wait_for(c, bid, ("FAULT", "PAUSED"))


def device(c):
    return c.get("/api/device").json()


def assert_aborted(b, execution):
    assert b["result"] == "ABORTED"
    assert b["execution_status"] == execution
    assert b["quality_status"] == "NOT_EVALUATED"  # never ALL_PASS
    assert b["ended_at"] is not None


# --- disconnect ---------------------------------------------------------------

def test_fault_then_disconnect_ends_batch_keeping_fault(client):
    b = to_fault(client)
    assert b["result"] == "FAULT" and b["execution_status"] == "FAULTED"
    client.post("/api/device/disconnect")
    b = client.get(f"/api/batches/{b['id']}").json()
    assert_aborted(b, "FAULTED")
    assert b["reject_reason"] == "FEELER_UNSAFE"
    assert device(client)["batch"] is None
    o = client.get("/api/batches/summary").json()["outcomes"]
    assert o["faulted"] == 1 and o["completed"] == 0


def test_after_fault_disconnect_reconnect_requires_home_then_next_batch_runs(client):
    to_fault(client)
    client.post("/api/device/disconnect")
    connect(client, "normal")
    assert device(client)["homed"] is False
    bid, r = create_and_begin(client, target=3)
    assert r.status_code == 409 and r.json()["detail"] == "not_homed"
    assert client.get(f"/api/batches/{bid}").json()["result"] == "CREATED"
    assert client.post("/api/device/home").status_code == 200
    r = client.post(f"/api/batches/{bid}/begin")
    assert r.status_code == 200 and r.json()["result"] == "RUNNING"


def test_paused_then_disconnect_is_connection_lost(client):
    b = to_fault(client, "empty_pocket")
    assert b["result"] == "PAUSED"
    client.post("/api/device/disconnect")
    b = client.get(f"/api/batches/{b['id']}").json()
    assert b["result"] == "CONNECTION_LOST" and b["execution_status"] == "UNRESOLVED"


def test_created_batch_is_preserved_across_disconnect(client):
    connect(client, "normal")
    bid = client.post("/api/batches/start", json={"product_id": 1, "target": 2}).json()["id"]
    client.post("/api/device/disconnect")
    assert client.get(f"/api/batches/{bid}").json()["result"] == "CREATED"
    connect(client, "normal")
    assert device(client)["batch"]["id"] == bid
    assert client.post("/api/device/home").status_code == 200
    assert client.post(f"/api/batches/{bid}/gate-open-confirm").status_code == 200
    assert client.post(f"/api/batches/{bid}/begin").json()["result"] == "RUNNING"


def test_batches_orphaned_by_a_previous_session_are_resolved_on_connect(client):
    svc = client.app.state.service
    with svc.Session() as s:
        for i, (result, execution) in enumerate([("FAULT", "FAULTED"), ("RUNNING", "UNRESOLVED"), ("CREATED", "UNRESOLVED")]):
            s.add(Batch(lot_number=f"OLD-{i}", product_id=1, target=3, result=result, execution_status=execution,
                        reject_reason="FEELER_UNSAFE" if result == "FAULT" else None, source="simulator", scenario="normal"))
        s.commit()
    connect(client, "normal")
    rows = {b["lot_number"]: b for b in client.get("/api/batches").json()["items"]}
    assert_aborted(rows["OLD-0"], "FAULTED")
    assert rows["OLD-0"]["reject_reason"] == "FEELER_UNSAFE"
    assert rows["OLD-1"]["result"] == "CONNECTION_LOST" and rows["OLD-1"]["execution_status"] == "UNRESOLVED"
    assert rows["OLD-2"]["result"] == "CREATED"


# --- reset ----------------------------------------------------------------------

def test_reset_after_fault_ends_batch_requires_rehome_and_never_resumes(client):
    b = to_fault(client)
    r = client.post("/api/device/reset")
    assert r.status_code == 200, r.text
    snap = r.json()
    assert snap["state"] == "READY" and snap["homed"] is False and snap["batch"] is None
    b = client.get(f"/api/batches/{b['id']}").json()
    assert_aborted(b, "FAULTED")
    time.sleep(0.2)  # nothing restarts on its own
    assert client.get(f"/api/batches/{b['id']}").json()["result"] == "ABORTED"
    assert device(client)["state"] == "READY"
    # the aborted batch can never be started or resumed again
    assert client.post(f"/api/batches/{b['id']}/begin").json()["detail"] == "batch_not_startable:ABORTED"
    assert client.post(f"/api/batches/{b['id']}/resume").status_code == 409
    # a new batch needs a fresh home
    bid, r = create_and_begin(client, target=3)
    assert r.status_code == 409 and r.json()["detail"] == "not_homed"
    assert client.post("/api/device/home").status_code == 200
    assert client.post(f"/api/batches/{bid}/begin").json()["result"] == "RUNNING"


def test_reset_after_pause_records_aborted_execution(client):
    b = to_fault(client, "empty_pocket")
    assert client.post("/api/device/reset").status_code == 200
    b = client.get(f"/api/batches/{b['id']}").json()
    assert_aborted(b, "ABORTED")
    assert device(client)["homed"] is False


def test_reset_without_fault_is_rejected(client):
    connect(client, "normal")
    r = client.post("/api/device/reset")
    assert r.status_code == 409 and r.json()["detail"] == "invalid_state:READY"


# --- homing -----------------------------------------------------------------

def test_home_is_refused_during_fault(client):
    b = to_fault(client)
    r = client.post("/api/device/home")
    assert r.status_code == 409 and r.json()["detail"] == "fault_reset_required"
    assert device(client)["state"] == "FAULT"
    assert client.get(f"/api/batches/{b['id']}").json()["result"] == "FAULT"


def test_home_is_refused_while_paused_on_an_unresolved_fault(client):
    to_fault(client, "empty_pocket")
    r = client.post("/api/device/home")
    assert r.status_code == 409 and r.json()["detail"] == "fault_reset_required"


# --- safe stop ----------------------------------------------------------------

def test_safe_stop_records_aborted_and_home_recovers(client):
    connect(client, "normal")
    client.post("/api/device/home")
    bid, _ = create_and_begin(client, target=50)
    time.sleep(0.1)
    b = client.post(f"/api/batches/{bid}/stop").json()
    assert_aborted(b, "ABORTED")
    assert device(client)["state"] == "PAUSED"  # operator stop, no fault
    assert client.post("/api/device/home").status_code == 200
    nid, r = create_and_begin(client, target=2)
    assert r.status_code == 200 and r.json()["result"] == "RUNNING"


def test_stop_never_rewrites_a_completed_batch(client):
    connect(client, "normal")
    client.post("/api/device/home")
    bid, _ = create_and_begin(client, target=2)
    wait_for(client, bid, ("GATE_CLOSE_REQUIRED",))
    client.post(f"/api/batches/{bid}/gate-closed-confirm")
    b = wait_for(client, bid, ("PASS",))
    assert b["execution_status"] == "COMPLETED"
    r = client.post(f"/api/batches/{bid}/stop")
    assert r.status_code == 409 and r.json()["detail"] == "batch_not_active:PASS"
    assert client.get(f"/api/batches/{bid}").json()["result"] == "PASS"


# --- direct API start attempts -------------------------------------------------

def test_new_batch_is_refused_while_a_fault_is_unresolved(client):
    b = to_fault(client)
    r = client.post("/api/batches/start", json={"product_id": 1, "target": 2})
    assert r.status_code == 409 and r.json()["detail"] == f"unresolved_batch:{b['lot_number']}:FAULT"
    assert client.post(f"/api/batches/{b['id']}/begin").json()["detail"] == "batch_not_startable:FAULT"


def test_begin_while_disconnected_leaves_batch_created(client):
    connect(client, "normal")
    client.post("/api/device/home")
    bid = client.post("/api/batches/start", json={"product_id": 1, "target": 2}).json()["id"]
    client.post(f"/api/batches/{bid}/gate-open-confirm")
    client.post("/api/device/disconnect")
    r = client.post(f"/api/batches/{bid}/begin")
    assert r.status_code == 409 and r.json()["detail"] == "not_connected"
    assert client.get(f"/api/batches/{bid}").json()["result"] == "CREATED"


# --- hardware: unsupported reset is refused, not guessed -----------------------

def test_hardware_fault_reset_is_refused(tmp_path):
    app = create_app(db_path=tmp_path / "hw.db", sim_delay_ms=5)
    with TestClient(app) as c:
        app.state.service.hardware_factory = lambda port, baud: HardwareTransport(
            FakeSerialStream(scenario="normal"), SerialConfig(port=port or "FAKE0", baud=baud or 115200))
        assert c.post("/api/device/connect", json={"mode": "hardware", "port": "FAKE0"}).status_code == 200
        stream = app.state.service.transport
        r = c.post("/api/device/reset")
        assert r.status_code == 409 and r.json()["detail"] == "hardware_fault_reset_unsupported"
        assert app.state.service.transport is stream  # still connected, nothing sent


def test_host_mirror_requires_rehome_after_fault_reset():
    m = MachineMirror()
    m.apply(HomeDoneEvent(seq=1, t=1))
    assert m.view.homed is True
    m.apply(FaultEvent(seq=2, t=2, code="FEELER_UNSAFE"))
    m.apply(FaultResetEvent(seq=3, t=3))
    assert m.view.state == MachineState.READY and m.view.homed is False


# --- simulator recovery contract -------------------------------------------------

def test_simulator_reset_always_clears_homed_and_home_needs_reset_first():
    d = SimulatorDevice(scenario="sort_hard_fault")
    d.connect()
    assert d.handle(HomeCommand(seq=1))[0].ok
    d.state, d.unresolved_fault = MachineState.FAULT, True
    ack, _ = d.handle(HomeCommand(seq=2))
    assert not ack.ok and ack.err == "fault_reset_required"
    ack, ev = d.handle(ResetFaultCommand(seq=3))
    assert ack.ok and ev[0].type == "FAULT_RESET"
    assert d.homed is False and d.state == MachineState.READY
    assert d.handle(HomeCommand(seq=4))[0].ok and d.homed is True
