import pytest

from app.schemas.protocol import Ack, BatchStartCommand
from app.services.protocol import (
    AckTracker, DeviceSeqTracker, LineBuffer, ProtocolError, SeqStatus,
    encode_line, encode_message, parse_ack, parse_any, parse_command, parse_event,
)

EXAMPLES_CMD = '{"v":1,"type":"BATCH_START","seq":4,"batch":"SIM-0001","target":5,"profile_id":1}'
EXAMPLE_EVENT = '{"v":1,"type":"EXIT_CONFIRMED","seq":6,"t":1800,"batch":"SIM-0001","pocket":0,"pulse_ms":42,"dt_ms":380}'


def test_command_roundtrip():
    cmd = parse_command(EXAMPLES_CMD)
    assert isinstance(cmd, BatchStartCommand)
    assert cmd.target == 5
    again = parse_command(encode_message(cmd))
    assert again == cmd


def test_event_roundtrip():
    ev = parse_event(EXAMPLE_EVENT)
    assert ev.type == "EXIT_CONFIRMED" and ev.pocket == 0
    assert parse_event(encode_line(ev)) == ev


def test_ack_success_and_failure():
    ok = parse_ack('{"v":1,"ack":4,"ok":true}')
    bad = parse_ack('{"v":1,"ack":5,"ok":false,"err":"invalid_state"}')
    assert ok.ok and not bad.ok and bad.err == "invalid_state"
    assert isinstance(parse_any('{"v":1,"ack":4,"ok":true}'), Ack)


def test_ack_sequence_mismatch():
    tracker = AckTracker()
    seq = tracker.next_seq()
    assert tracker.match(Ack(ack=seq, ok=True))
    assert not tracker.match(Ack(ack=999, ok=True))


@pytest.mark.parametrize("line", [
    "not json",
    '{"v":2,"type":"HELLO","seq":1}',
    '{"v":1,"type":"HELLO"}',
    '{"v":1,"type":"HELLO","seq":"x"}',
    '{"v":1,"type":"NOPE","seq":1}',
    '{"v":1,"seq":1}',
    "",
])
def test_invalid_messages_raise_protocol_error(line):
    with pytest.raises(ProtocolError):
        parse_command(line)


def test_unknown_event_does_not_crash_parser():
    with pytest.raises(ProtocolError):
        parse_event('{"v":1,"type":"MYSTERY","seq":1,"t":0}')
    # parser still usable afterwards
    assert parse_event(EXAMPLE_EVENT).seq == 6


def test_line_buffer_fragmented_and_batched():
    buf = LineBuffer()
    assert buf.feed('{"v":1,"type":"HEL') == []
    lines = buf.feed('LO","seq":1}\n{"v":1,"ack":1,"ok":true}\n')
    assert len(lines) == 2
    assert parse_command(lines[0]).type == "HELLO"


def test_duplicate_and_out_of_order_seq():
    tracker = DeviceSeqTracker()
    assert tracker.check(1) == SeqStatus.OK
    assert tracker.check(2) == SeqStatus.OK
    assert tracker.check(2) == SeqStatus.DUPLICATE
    assert tracker.check(1) == SeqStatus.OUT_OF_ORDER
    assert tracker.warnings


def test_all_critical_commands_parse():
    samples = [
        '{"v":1,"type":"HELLO","seq":1}',
        '{"v":1,"type":"HOME","seq":2}',
        '{"v":1,"type":"SET_PROFILE","seq":3,"profile":{"id":1}}',
        '{"v":1,"type":"GATE_OPEN_CONFIRM","seq":4,"batch":"B1"}',
        '{"v":1,"type":"GATE_CLOSED_CONFIRM","seq":5,"batch":"B1"}',
        '{"v":1,"type":"BATCH_STOP","seq":6,"batch":"B1"}',
        '{"v":1,"type":"PURGE","seq":7}',
        '{"v":1,"type":"RESET_FAULT","seq":8}',
        '{"v":1,"type":"JOG","seq":9,"pockets":1}',
        '{"v":1,"type":"DIAG_STREAM","seq":10,"on":true}',
        '{"v":1,"type":"CAL_RUN","seq":11,"step":"home","n":3}',
    ]
    for s in samples:
        assert parse_command(s).seq >= 1


def test_example_files_parse():
    from pathlib import Path
    root = Path(__file__).resolve().parents[2] / "shared" / "protocol" / "examples"
    for line in (root / "commands.jsonl").read_text().splitlines():
        if line.strip():
            parse_command(line)
    for line in (root / "events.jsonl").read_text().splitlines():
        if line.strip():
            parse_any(line)
