"""S1: services must depend on DeviceTransport/DeviceStateView only."""
import asyncio

from app.schemas.protocol import GateOpenConfirmCommand, HomeCommand, BatchStartCommand
from app.services.device import DeviceStateView, DeviceTransport
from app.simulator.simulator import SimulatorTransport


def test_simulator_implements_transport_interface():
    t = SimulatorTransport()
    assert isinstance(t, DeviceTransport)
    assert t.source == "simulator"
    view = t.state_view()
    assert isinstance(view, DeviceStateView)
    assert view.state.value == "DISCONNECTED"


def test_state_view_tracks_device_without_touching_internals():
    t = SimulatorTransport()

    async def run():
        await t.connect()
        ack, _ = await t.send(HomeCommand(seq=1))
        assert ack.ok
        v = t.state_view()
        assert v.homed and v.state.value == "READY"
        ack, _ = await t.send(GateOpenConfirmCommand(seq=2, batch="B1"))
        assert ack.ok
        ack, _ = await t.send(BatchStartCommand(seq=3, batch="B1", target=2, profile_id=1))
        assert ack.ok
        t.poll_events()  # inspect first pocket
        v = t.state_view()
        assert (v.inspected, v.exits, v.in_flight) == (1, 0, 1)
        assert v.inspected_pockets == [0]
        await t.disconnect()

    asyncio.run(run())
