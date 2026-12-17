from __future__ import annotations

import json
from enum import Enum

from pydantic import BaseModel, TypeAdapter, ValidationError

from app.schemas.protocol import Ack, Command, Event

_command_adapter = TypeAdapter(Command)
_event_adapter = TypeAdapter(Event)


class ProtocolError(Exception):
    """Malformed/unknown/version-mismatched message. Never crash caller."""


class SeqStatus(str, Enum):
    OK = "ok"
    DUPLICATE = "duplicate"
    OUT_OF_ORDER = "out_of_order"


def encode_message(msg: BaseModel) -> str:
    """Encode one model as a single JSONL line (no trailing newline)."""
    return msg.model_dump_json()


def encode_line(msg: BaseModel) -> bytes:
    return (encode_message(msg) + "\n").encode("utf-8")


def _load(line: str | bytes) -> dict:
    if isinstance(line, bytes):
        try:
            line = line.decode("utf-8")
        except UnicodeDecodeError as e:
            raise ProtocolError(f"invalid utf-8: {e}") from e
    line = line.strip()
    if not line:
        raise ProtocolError("empty line")
    try:
        obj = json.loads(line)
    except json.JSONDecodeError as e:
        raise ProtocolError(f"invalid json: {e}") from e
    if not isinstance(obj, dict):
        raise ProtocolError("message must be a JSON object")
    if obj.get("v") != 1:
        raise ProtocolError(f"unsupported protocol version: {obj.get('v')!r}")
    return obj


def parse_command(line: str | bytes) -> Command:
    obj = _load(line)
    if "type" not in obj:
        raise ProtocolError("missing field: type")
    try:
        return _command_adapter.validate_python(obj)
    except ValidationError as e:
        raise ProtocolError(f"invalid command: {e}") from e


def parse_event(line: str | bytes) -> Event:
    obj = _load(line)
    if "type" not in obj:
        raise ProtocolError("missing field: type")
    try:
        return _event_adapter.validate_python(obj)
    except ValidationError as e:
        raise ProtocolError(f"invalid event: {e}") from e


def parse_ack(line: str | bytes) -> Ack:
    obj = _load(line)
    if "ack" not in obj:
        raise ProtocolError("not an acknowledgement")
    try:
        return Ack.model_validate(obj)
    except ValidationError as e:
        raise ProtocolError(f"invalid ack: {e}") from e


def parse_any(line: str | bytes) -> BaseModel:
    """Parse ACK, event, or command depending on shape."""
    obj = _load(line)
    if "ack" in obj:
        return parse_ack(line)
    # events carry device uptime `t`; commands do not
    if "t" in obj:
        return parse_event(line)
    return parse_command(line)


class LineBuffer:
    """Reassembles fragmented JSONL input into complete lines."""

    def __init__(self) -> None:
        self._buf = ""

    def feed(self, chunk: str | bytes) -> list[str]:
        if isinstance(chunk, bytes):
            chunk = chunk.decode("utf-8", errors="replace")
        self._buf += chunk
        lines: list[str] = []
        while "\n" in self._buf:
            line, self._buf = self._buf.split("\n", 1)
            if line.strip():
                lines.append(line)
        return lines

    @property
    def pending(self) -> str:
        return self._buf


class DeviceSeqTracker:
    """Detects duplicate / out-of-order device sequence numbers."""

    def __init__(self) -> None:
        self.last_seq: int | None = None
        self.warnings: list[str] = []
        self._seen: set[int] = set()

    def check(self, seq: int) -> SeqStatus:
        if self.last_seq is not None and seq == self.last_seq:
            self.warnings.append(f"duplicate device seq {seq}")
            return SeqStatus.DUPLICATE
        if self.last_seq is not None and seq < self.last_seq:
            self.warnings.append(f"out-of-order device seq {seq} after {self.last_seq}")
            self._seen.add(seq)
            return SeqStatus.OUT_OF_ORDER
        self._seen.add(seq)
        self.last_seq = seq if self.last_seq is None else max(self.last_seq, seq)
        return SeqStatus.OK

    def reset(self) -> None:
        self.last_seq = None
        self._seen = set()
        self.warnings.clear()


class AckTracker:
    """Tracks pending host command seqs and matches ACKs."""

    def __init__(self) -> None:
        self._pending: set[int] = set()
        self._next = 0

    def next_seq(self) -> int:
        self._next += 1
        self._pending.add(self._next)
        return self._next

    def register(self, seq: int) -> None:
        self._pending.add(seq)
        self._next = max(self._next, seq)

    def match(self, ack: Ack) -> bool:
        if ack.ack in self._pending:
            self._pending.discard(ack.ack)
            return True
        return False

    @property
    def pending(self) -> set[int]:
        return set(self._pending)
