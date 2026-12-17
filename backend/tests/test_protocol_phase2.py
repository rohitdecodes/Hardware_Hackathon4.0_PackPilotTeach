from app.services.protocol import parse_event


def test_device_ready_phase2_fields_optional():
    old = parse_event('{"v":1,"type":"DEVICE_READY","seq":1,"t":0,"fw":"sim-1.0.0","profile_id":1,"state":"READY"}')
    assert old.device_id is None and old.capabilities == []
    new = parse_event(
        '{"v":1,"type":"DEVICE_READY","seq":1,"t":0,"fw":"1.2.0","profile_id":1,"state":"READY",'
        '"device_id":"PP-001","board":"GLYPH-C3","hardware_revision":"A","protocol_version":1,'
        '"capabilities":["homing","purge"]}'
    )
    assert new.device_id == "PP-001" and new.board == "GLYPH-C3"
    assert new.capabilities == ["homing", "purge"]


def test_simulator_advertises_simulator_identity():
    from app.simulator.simulator import SimulatorDevice

    ev = SimulatorDevice().connect()[0]
    assert ev.device_id == "SIMULATOR" and ev.protocol_version == 1
