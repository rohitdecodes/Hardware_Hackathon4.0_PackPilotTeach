"""P3-2: simulator sorting scenarios."""
import asyncio
import time

from app.schemas.protocol import (
    BatchStartCommand, GateClosedConfirmCommand, GateOpenConfirmCommand,
    HelloCommand, HomeCommand,
)
from app.services.hardware import HardwareTransport
from app.services.serial_link import SerialConfig
from app.simulator.fake_serial import FakeSerialStream
from app.simulator.simulator import SimulatorDevice
from tests.test_simulator import run_until_gate_close, started_device


def run_sort(scenario, target=3):
    d = started_device(scenario=scenario, target=target)
    run_until_gate_close(d)
    if d.state.value == "GATE_CLOSE_REQUIRED":
        d.handle(GateClosedConfirmCommand(seq=9, batch="SIM-0001"))
        for _ in range(10):
            ev = d.advance()
            if any(e.type == "BATCH_PASS" for e in ev):
                return d, ev
    return d, []


def types_of(d, evs):
    return [e.type for e in evs]


def test_sort_all_pass():
    d, ev = run_sort("sort_all_pass", 3)
    assert any(e.type == "BATCH_PASS" for e in ev)
    assert (d.pass_count, d.reject_count, d.unknown_count) == (3, 0, 0)
    assert d.exited_item_seqs == [1, 2, 3]
    assert d.items[0]["servo_state"] == "PASS_ROUTE_READY"
    assert all(not i["destination_confirmed"] for i in d.items)


def test_sort_mixed_target10_pocket_reuse():
    d, ev = run_sort("sort_mixed", 10)
    assert any(e.type == "BATCH_PASS" for e in ev)
    assert d.inspected == 10 and d.exits == 10
    assert d.pass_count + d.reject_count == 10 and d.reject_count == 3
    assert d.exited_item_seqs == list(range(1, 11))


def test_sort_feeler_reject_is_not_machine_fault():
    d, ev = run_sort("sort_feeler_reject", 3)
    assert any(e.type == "BATCH_PASS" for e in ev)
    assert d.reject_count == 1 and d.items[0]["classification_reason"] == "FEELER_TRIP"
    assert d.items[0]["route"] == "REJECT"


def test_sort_hard_fault_no_pass():
    d = started_device(scenario="sort_hard_fault", target=3)
    ev = d.advance()
    assert any(e.type == "FEELER_TRIP" for e in ev)
    assert any(e.type == "FAULT" for e in ev)
    assert d.state.value == "FAULT" and d.pass_count == 0


def test_sort_unknown_and_unconfigured_never_pass():
    for sc in ("sort_unknown", "sort_unconfigured_servo"):
        d = started_device(scenario=sc, target=3)
        ev = d.advance()
        assert d.unknown_count == 1
        assert d.state.value == "PAUSED"
        assert not any(e.type == "BATCH_PASS" for e in ev)


def test_sort_settle_fail_is_fault():
    d = started_device(scenario="sort_settle_fail", target=3)
    ev = d.advance()
    assert any(e.type == "SERVO_ROUTE" and e.servo_state.value == "FAULT" for e in ev)
    assert d.state.value == "FAULT"


def test_sort_no_exit_extra_and_mismatch_never_pass():
    for sc in ("sort_no_exit", "sort_extra_exit", "sort_mismatch_exit"):
        d = started_device(scenario=sc, target=3)
        d.advance()
        ev = d.advance()
        assert not any(e.type == "BATCH_PASS" for e in ev), sc


def test_fake_serial_sorting_uses_same_mirror_validator():
    async def run():
        t = HardwareTransport(FakeSerialStream(scenario="sort_mixed"),
                              SerialConfig(port="FAKE0", ack_timeout_s=2.0))
        await t.connect()
        await t.send(HelloCommand(seq=1))
        await t.send(HomeCommand(seq=2))
        await t.send(GateOpenConfirmCommand(seq=3, batch="HW-SORT"))
        ack, _ = await t.send(BatchStartCommand(seq=4, batch="HW-SORT", target=10, profile_id=1))
        assert ack.ok
        deadline = time.time() + 3
        while time.time() < deadline and t.state_view().state.value != "GATE_CLOSE_REQUIRED":
            t.poll_events()
            time.sleep(0.01)
        assert t.state_view().state.value == "GATE_CLOSE_REQUIRED"
        await t.send(GateClosedConfirmCommand(seq=5, batch="HW-SORT"))
        deadline = time.time() + 3
        while time.time() < deadline and t.state_view().state.value != "BATCH_COMPLETE":
            t.poll_events()
            time.sleep(0.01)
        v = t.state_view()
        assert (v.inspected, v.exits, v.pass_count, v.reject_count) == (10, 10, 7, 3)
        assert not v.protocol_inconsistent and v.in_flight == 0
        await t.disconnect()
    asyncio.run(run())


def test_simulator_advertises_sorting_but_labeled_simulator():
    d = SimulatorDevice()
    ev = d.connect()
    assert ev[0].device_id == "SIMULATOR"
    assert "servo_sorting" in ev[0].capabilities
