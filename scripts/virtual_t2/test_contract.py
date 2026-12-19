"""Stage 1 contract tests: firmware source, backend schema and protocol_v1.md agree,
and every line the real firmware emits parses with the backend's strict models."""
from __future__ import annotations

import json
import re
import time

import pytest

from conftest import BUILD, REPO, SUFFIX, VIRTUAL_MACHINE

from app.schemas.protocol import Ack
from app.services import machine_profile as mp
from app.services.protocol import parse_any
from vdevice_stream import VirtualDeviceStream

FW = (REPO / "firmware/arduino/PackPilot_GLYPH_C3/src/packpilot/firmware.cpp").read_text(encoding="utf-8")
DOC = (REPO / "shared/protocol/protocol_v1.md").read_text(encoding="utf-8")


def firmware_int_fields() -> dict[str, tuple[int, int, bool, bool]]:
    block = FW[FW.index("const IntField kIntFields[] = {"):]
    block = block[:block.index("};")]
    out = {}
    for key, lo, hi, sort, opt in re.findall(r'\{"(\w+)",\s*(-?\d+)L?,\s*(-?\d+)L?,\s*(true|false),\s*(true|false)\}', block):
        out[key] = (int(lo), int(hi), sort == "true", opt == "true")
    return out


def test_int_fields_match_firmware_exactly():
    fw = firmware_int_fields()
    assert fw.pop("profile_id")[:2] == (1, 2147483647) and fw.pop("profile_version")[:2] == (1, 2147483647)
    host = {f.key: (f.lo, f.hi, f.sort, f.optional) for f in mp.INT_FIELDS}
    assert host == fw


def test_level_and_direction_fields_match_firmware():
    levels = re.search(r"kLevelFields\[\] = \{([^}]*)\}", FW).group(1)
    assert tuple(re.findall(r'"(\w+)"', levels)) == mp.LEVEL_FIELDS
    strs = re.search(r"kStrFields\[\] = \{([^}]*)\}", FW).group(1)
    assert re.findall(r'"(\w+)"', strs) == [mp.DIRECTION_FIELD]


def test_protocol_doc_lists_every_machine_field_with_its_range():
    for f in mp.INT_FIELDS:
        assert f"`{f.key}`" in DOC, f.key
        lo = f"{f.lo}".replace("-", "−")
        assert f"{lo}..{f.hi}" in DOC, (f.key, f.lo, f.hi)
    for k in (*mp.LEVEL_FIELDS, mp.DIRECTION_FIELD, "sort_enabled"):
        assert f"`{k}`" in DOC
    assert "1024 bytes" in DOC and '"ack":0' in DOC and "PROTOCOL_ERROR" in DOC


def test_fault_codes_documented():
    codes = set(re.findall(r'faultf\("([A-Z_]+)"', FW)) | {"HOME_TIMEOUT"}
    for c in codes:
        assert f"`{c}`" in DOC, c


@pytest.fixture()
def dev():
    exe = BUILD / f"vdevice_virtual{SUFFIX}"
    if not exe.exists():
        pytest.skip("virtual device not built")
    d = VirtualDeviceStream(exe)
    yield d
    d.kill()


def roundtrip(dev: VirtualDeviceStream, line: str, wait: float = 0.3) -> list[str]:
    n = len(dev.device_lines)
    dev.write((line + "\n").encode())
    time.sleep(wait)
    return dev.device_lines[n:]


def acks(lines):
    return [json.loads(l) for l in lines if '"ack"' in l]


def test_every_device_line_parses_with_backend_models(dev):
    profile = {"profile_id": 1, "profile_version": 1, **VIRTUAL_MACHINE, "sort_enabled": False}
    roundtrip(dev, '{"v":1,"seq":1,"type":"HELLO"}')
    roundtrip(dev, '{"v":1,"seq":2,"type":"DIAG_STREAM","on":true}')
    roundtrip(dev, json.dumps({"v": 1, "seq": 3, "type": "SET_PROFILE", "profile": profile}, separators=(",", ":")))
    roundtrip(dev, '{"v":1,"seq":4,"type":"HOME"}', wait=3.5)
    roundtrip(dev, '{"v":1,"seq":5,"type":"JOG","pockets":2}', wait=1.0)
    roundtrip(dev, '{"v":1,"seq":6,"type":"PING"}', wait=2.2)
    lines = [l for l in dev.device_lines if l]
    types = set()
    for l in lines:
        m = parse_any(l)  # raises on any mismatch (extra="forbid")
        types.add("ACK" if isinstance(m, Ack) else m.type)
    assert {"DEVICE_READY", "ACK", "SENSOR_RAW", "STATE", "HOME_DONE", "HB"} <= types
    assert all(a["ok"] for a in acks(lines)), acks(lines)


@pytest.mark.parametrize("frame,err", [
    ('{"v":1,"seq":7,"type":"HELLO","x":1}', "unknown_field:x"),
    ('{"v":2,"seq":7,"type":"HELLO"}', "unsupported_protocol_version"),
    ('{"v":1,"seq":7,"type":"HELLO"', "malformed_json_frame"),
    ('{"v":1,"seq":7,"type":"JOG","pockets":1.5}', "malformed_json_frame"),
    ('{"v":1,"seq":7,"type":"HELLO","seq":8}', "malformed_json_frame"),
    ('{"v":1,"seq":7,"type":"FLY"}', "unknown_command"),
    ('{"v":1,"seq":7,"type":"RESUME","batch":"A"}', "unsupported_command"),
    ('{"v":1,"seq":7,"type":"SET_PROFILE","profile":{"sort_enabled":false,"steps_per_rev":null}}', "invalid_profile:null_not_allowed:steps_per_rev"),
    ('{"v":1,"seq":7,"type":"SET_PROFILE","profile":{"sort_enabled":false,"sku":"M3"}}', "invalid_profile:unknown_field:sku"),
    ('{"v":1,"seq":7,"type":"HOME"}', "profile_required"),
])
def test_invalid_frames_are_nacked_with_their_seq(dev, frame, err):
    a = acks(roundtrip(dev, frame))
    assert a == [{"v": 1, "ack": 7, "ok": False, "err": err}]


def test_oversized_frame_nacked_by_recovered_seq_and_next_line_works(dev):
    big = '{"v":1,"seq":11,"type":"SET_PROFILE","profile":{"x":"' + "A" * 1100 + '"}}'
    assert acks(roundtrip(dev, big)) == [{"v": 1, "ack": 11, "ok": False, "err": "frame_too_large"}]
    assert acks(roundtrip(dev, '{"v":1,"seq":12,"type":"PING"}')) == [{"v": 1, "ack": 12, "ok": True}]


def test_unrecoverable_seq_is_protocol_error_never_ack_zero(dev):
    time.sleep(0.2)  # let the boot DEVICE_READY pass
    lines = roundtrip(dev, "not json at all")
    assert not acks(lines)
    ev = [parse_any(l) for l in lines]
    assert [e.type for e in ev] == ["PROTOCOL_ERROR"] and ev[0].code == "malformed_json_frame"
    assert not any('"ack":0' in l for l in dev.device_lines)


def test_host_encoder_puts_seq_first_and_never_sends_null():
    from app.schemas.protocol import SetProfileCommand
    from app.services.protocol import encode_line

    payload = mp.build_set_profile({**VIRTUAL_MACHINE, "sort_enabled": False, "sku": "x", "notes": None},
                                   profile_id=3, profile_version=2)
    line = encode_line(SetProfileCommand(seq=5, profile=payload)).decode()
    assert line.startswith('{"v":1,"seq":5,"type":"SET_PROFILE"') and "null" not in line
    assert set(payload) == {"profile_id", "profile_version", *mp.MOTION_FIELDS, "sort_enabled"}
    with pytest.raises(ValueError, match="machine_profile_incomplete"):
        mp.build_set_profile({**VIRTUAL_MACHINE, "steps_per_rev": None, "sort_enabled": False},
                             profile_id=1, profile_version=1)
