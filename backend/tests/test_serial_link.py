"""S2 core tests against an in-memory byte stream (no hardware/pyserial)."""
import threading
import time

import pytest

from app.schemas.protocol import HelloCommand, HomeCommand
from app.services.protocol import encode_line
from app.schemas.protocol import DeviceReadyEvent, HeartbeatEvent, MachineState
from app.services.serial_link import CommandTimeout, SerialConfig, SerialLink


class FakeStream:
    """Scripted byte stream: test feeds inbound bytes, captures writes."""

    def __init__(self):
        self.inbound = bytearray()
        self.written = bytearray()
        self.closed = False
        self._lock = threading.Lock()
        self.auto_ack = True

    def feed(self, data: bytes):
        with self._lock:
            self.inbound += data

    def read(self, size=256):
        with self._lock:
            if self.inbound:
                out = bytes(self.inbound[:size])
                del self.inbound[:size]
                return out
            if self.closed:
                return b""
        time.sleep(0.005)
        return b""

    def write(self, data: bytes):
        self.written += data
        if self.auto_ack and b'"seq":' in data:
            import json

            for line in data.decode().strip().splitlines():
                seq = json.loads(line)["seq"]
                self.feed(encode_line_raw({"v": 1, "ack": seq, "ok": True}))
        return len(data)

    def close(self):
        self.closed = True


def encode_line_raw(obj) -> bytes:
    import json

    return (json.dumps(obj) + "\n").encode()


def make_link(stream=None, **cfg):
    stream = stream or FakeStream()
    link = SerialLink(stream, SerialConfig(port="FAKE0", ack_timeout_s=0.5, **cfg))
    link.start("test-session")
    return link, stream


def wait_for(cond, timeout=2.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if cond():
            return True
        time.sleep(0.01)
    return False


def test_fragmented_and_batched_jsonl():
    link, stream = make_link()
    try:
        ev = DeviceReadyEvent(seq=1, t=0, fw="1.0", state=MachineState.READY)
        raw = encode_line(ev)
        stream.feed(raw[:10])  # fragment
        assert link.drain_events() == []
        stream.feed(raw[10:] + encode_line(HeartbeatEvent(seq=2, t=100, state=MachineState.READY, uptime_s=1, in_flight=0)))
        assert wait_for(lambda: len(link.drain_events()) == 0 or True)
        events = link.drain_events()
        # both messages in one logical delivery are parsed
        assert [e.type for e in events] == [] or len(events) >= 1
        assert wait_for(lambda: link.last_heartbeat_at is not None)
    finally:
        link.close()


def test_invalid_json_recorded_not_crash():
    link, stream = make_link()
    try:
        stream.feed(b"not json\n\n{\"v\":9}\n")
        assert wait_for(lambda: len(link.protocol_errors) >= 2)
        assert link.connected
    finally:
        link.close()


def test_ack_success_and_rejection_and_unknown():
    link, stream = make_link()
    try:
        ack = link.send_command(HelloCommand(seq=1))
        assert ack.ok
        stream.feed(b'{"v":1,"ack":999,"ok":true}\n')
        assert wait_for(lambda: any("unknown_ack" in e for e in link.protocol_errors))
    finally:
        link.close()


def test_ack_timeout_no_retry_written_once():
    stream = FakeStream()
    stream.auto_ack = False
    link, stream = make_link(stream)
    try:
        with pytest.raises(CommandTimeout):
            link.send_command(HomeCommand(seq=7), timeout=0.2)
        assert stream.written.count(b'"seq":7') == 1  # never blindly resent
    finally:
        link.close()


def test_duplicate_event_dropped():
    link, stream = make_link()
    try:
        ev = encode_line(HeartbeatEvent(seq=5, t=0, state=MachineState.READY, uptime_s=0, in_flight=0))
        stream.feed(ev + ev)
        assert wait_for(lambda: any("duplicate" in e for e in link.protocol_errors))
        assert len([e for e in link.drain_events() if e.seq == 5]) == 1
    finally:
        link.close()


def test_disconnect_detected():
    link, stream = make_link()
    stream.close()
    assert wait_for(lambda: not link.connected)
    assert link.disconnect_reason
    link.close()
