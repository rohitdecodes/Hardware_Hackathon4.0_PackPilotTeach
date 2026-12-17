"""Hardware transport via fake serial: same protocol/batch rules, no board."""
import asyncio
import time

from app.schemas.protocol import (
    BatchStartCommand, GateClosedConfirmCommand, GateOpenConfirmCommand,
    HelloCommand, HomeCommand,
)
from app.services.hardware import HardwareTransport
from app.services.serial_link import SerialConfig
from app.simulator.fake_serial import FakeSerialStream


def make(scenario="normal"):
    return HardwareTransport(FakeSerialStream(scenario=scenario),
                             SerialConfig(port="FAKE0", ack_timeout_s=2.0))


def wait_state(t, want, timeout=3.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        t.poll_events()
        if t.state_view().state.value == want:
            return True
        time.sleep(0.01)
    return False


def test_handshake_identity_and_home():
    async def run():
        t = make()
        await t.connect()
        ack, events = await t.send(HelloCommand(seq=1))
        assert ack.ok and any(e.type == "DEVICE_READY" for e in events + t.poll_events())
        v = t.state_view()
        assert v.device_id == "SIMULATOR"  # fake device, clearly not real hardware id
        ack, _ = await t.send(HomeCommand(seq=2))
        assert ack.ok and t.state_view().homed
        await t.disconnect()
        assert not t.connected

    asyncio.run(run())


def test_full_batch_mirror_counts_and_pass_events():
    async def run():
        t = make()
        await t.connect()
        await t.send(HelloCommand(seq=1))
        await t.send(HomeCommand(seq=2))
        await t.send(GateOpenConfirmCommand(seq=3, batch="HW-1"))
        ack, _ = await t.send(BatchStartCommand(seq=4, batch="HW-1", target=3, profile_id=1))
        assert ack.ok
        assert wait_state(t, "GATE_CLOSE_REQUIRED")
        v = t.state_view()
        assert (v.inspected, v.exits, v.in_flight) == (3, 2, 1)
        ack, _ = await t.send(GateClosedConfirmCommand(seq=5, batch="HW-1"))
        assert ack.ok
        types = [e.type for e in t.poll_events()]
        assert wait_state(t, "BATCH_COMPLETE")
        v = t.state_view()
        assert (v.inspected, v.exits, v.in_flight) == (3, 3, 0)
        assert v.final_drain_completed and not v.protocol_inconsistent
        await t.disconnect()

    asyncio.run(run())


def test_fault_scenario_mirror_no_clean_state():
    async def run():
        t = make(scenario="extra_exit")
        await t.connect()
        await t.send(HelloCommand(seq=1))
        await t.send(HomeCommand(seq=2))
        await t.send(GateOpenConfirmCommand(seq=3, batch="HW-2"))
        await t.send(BatchStartCommand(seq=4, batch="HW-2", target=3, profile_id=1))
        assert wait_state(t, "PAUSED")
        v = t.state_view()
        assert v.protocol_inconsistent and v.unresolved_fault
        await t.disconnect()

    asyncio.run(run())
