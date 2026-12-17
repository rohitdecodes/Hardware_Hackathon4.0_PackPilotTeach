from app.schemas.protocol import (
    BatchStartCommand, GateClosedConfirmCommand, GateOpenConfirmCommand,
    HelloCommand, HomeCommand, PurgeCommand, ResetFaultCommand,
)
from app.services.batch_rules import validate_pass
from app.simulator.simulator import SimulatorDevice


def started_device(scenario="normal", target=3):
    d = SimulatorDevice(scenario=scenario)
    d.connect()
    ack, _ = d.handle(HomeCommand(seq=1))
    assert ack.ok, ack
    ack, _ = d.handle(GateOpenConfirmCommand(seq=2, batch="SIM-0001"))
    assert ack.ok, ack
    ack, ev = d.handle(BatchStartCommand(seq=3, batch="SIM-0001", target=target, profile_id=1))
    assert ack.ok, ack
    return d


def run_until_gate_close(d, limit=50):
    events = []
    for _ in range(limit):
        if d.state.value == "GATE_CLOSE_REQUIRED":
            break
        events += d.advance()
    return events


def test_hello_and_home():
    d = SimulatorDevice()
    ev = d.connect()
    assert ev[0].type == "DEVICE_READY"
    ack, _ = d.handle(HelloCommand(seq=1))
    assert ack.ok
    ack, ev = d.handle(HomeCommand(seq=2))
    assert ack.ok and ev[-1].type == "HOME_DONE" and d.homed


def test_batch_requires_home_and_gate():
    d = SimulatorDevice()
    d.connect()
    ack, _ = d.handle(BatchStartCommand(seq=1, batch="B1", target=2, profile_id=1))
    assert not ack.ok and ack.err == "not_homed"
    d.handle(HomeCommand(seq=2))
    ack, _ = d.handle(BatchStartCommand(seq=3, batch="B1", target=2, profile_id=1))
    assert not ack.ok and ack.err == "gate_open_not_confirmed"


def test_normal_batch_pass_only_after_drain():
    d = started_device(target=3)
    run_until_gate_close(d)
    assert d.state.value == "GATE_CLOSE_REQUIRED"
    assert (d.inspected, d.exits, d.in_flight) == (3, 2, 1)
    ack, ev = d.handle(GateClosedConfirmCommand(seq=9, batch="SIM-0001"))
    assert ack.ok and ev[0].type == "DRAIN_FINAL_ITEM"
    events = d.advance()
    types = [e.type for e in events]
    assert "EXIT_CONFIRMED" in types and "BATCH_PASS" in types
    assert (d.inspected, d.exits, d.in_flight) == (3, 3, 0)


def test_no_pass_without_gate_close():
    d = started_device(target=2)
    run_until_gate_close(d)
    # advance in GATE_CLOSE_REQUIRED does nothing; no PASS
    assert d.advance() == []
    ack, _ = d.handle(GateClosedConfirmCommand(seq=9, batch="WRONG"))
    assert not ack.ok


def test_home_timeout_fault():
    d = SimulatorDevice(scenario="home_timeout")
    d.connect()
    ack, ev = d.handle(HomeCommand(seq=1))
    assert ack.ok and any(e.type == "HOME_TIMEOUT" for e in ev)
    assert not d.homed and d.state.value == "FAULT"
    ack, _ = d.handle(BatchStartCommand(seq=2, batch="B1", target=1, profile_id=1))
    assert not ack.ok


def test_home_drift_fault():
    d = SimulatorDevice(scenario="home_drift")
    d.connect()
    _, ev = d.handle(HomeCommand(seq=1))
    assert any(e.type == "FAULT" and e.code == "HOME_DRIFT" for e in ev)


def test_empty_pocket_no_pass():
    d = started_device(scenario="empty_pocket")
    ev = d.advance()
    assert any(e.type == "POCKET_EMPTY" for e in ev)
    assert d.state.value == "PAUSED" and d.unresolved_fault


def test_feeler_trip_no_pass():
    d = started_device(scenario="feeler_trip")
    ev = d.advance()
    assert any(e.type == "FEELER_TRIP" for e in ev)
    assert d.state.value == "FAULT"


def test_no_exit_no_pass():
    d = started_device(scenario="no_exit")
    d.advance()  # inspect
    ev = d.advance()  # exit attempt -> timeout
    assert any(e.type == "NO_EXIT_TIMEOUT" for e in ev)
    assert d.exits == 0


def test_extra_exit_no_pass():
    d = started_device(scenario="extra_exit")
    d.advance()
    ev = d.advance()
    assert any(e.type == "EXTRA_EXIT" for e in ev)
    assert d.protocol_inconsistent


def test_final_drain_timeout_no_pass():
    d = started_device(scenario="final_drain_timeout", target=2)
    run_until_gate_close(d)
    d.handle(GateClosedConfirmCommand(seq=9, batch="SIM-0001"))
    ev = d.advance()
    assert not any(e.type == "BATCH_PASS" for e in ev)
    assert any(e.type == "NO_EXIT_TIMEOUT" for e in ev)


def test_invalid_command_state_and_reset():
    d = SimulatorDevice()
    d.connect()
    ack, _ = d.handle(GateClosedConfirmCommand(seq=1, batch="X"))
    assert not ack.ok
    ack, _ = d.handle(ResetFaultCommand(seq=2))
    assert not ack.ok  # not in fault


def test_purge_requires_gate_closed():
    d = SimulatorDevice()
    d.connect()
    d.handle(HomeCommand(seq=1))
    ack, _ = d.handle(PurgeCommand(seq=2))
    assert not ack.ok
    ack, _ = d.handle(GateClosedConfirmCommand(seq=3, batch="PURGE"))
    assert ack.ok
    ack, ev = d.handle(PurgeCommand(seq=4))
    assert ack.ok and ev[0].type == "STATE"


def test_validate_pass_rejects_short_exits():
    check = validate_pass(
        homed=True, profile_valid=True, target=3, inspected=3, exits=2,
        inspected_pockets=[0, 1, 2], exited_pockets=[0, 1],
        gate_open_confirmed=True, gate_closed_confirmed=True,
        final_drain_completed=False, in_flight=1,
        unresolved_fault=False, protocol_inconsistent=False,
    )
    assert not check.ok
