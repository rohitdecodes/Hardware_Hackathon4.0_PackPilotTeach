"""PySerial-independent serial core (Phase 2, S2).

All framing/ACK/sequence/heartbeat logic lives here and is tested
against an in-memory byte stream. The real pyserial stream is only a
thin byte source/sink injected into SerialLink; importing this module
never imports serial hardware code.
"""
from __future__ import annotations

import threading
import time
from dataclasses import dataclass, field
from typing import Callable, Protocol

from app.schemas.protocol import Ack, Command, Event
from app.services.protocol import (
    DeviceSeqTracker, LineBuffer, ProtocolError, SeqStatus, encode_line, parse_any,
)

DEFAULT_BAUD = 115200  # single project constant (Phase 2 decision)
MAX_LINE_BYTES = 8192


class CommandTimeout(TimeoutError):
    """ACK not received in time. Caller must NOT blindly retry motion."""


class SerialDisconnected(ConnectionError):
    pass


class ByteStream(Protocol):
    def read(self, size: int = 256) -> bytes: ...
    def write(self, data: bytes) -> int: ...
    def close(self) -> None: ...


@dataclass
class SerialConfig:
    port: str
    baud: int = DEFAULT_BAUD
    ack_timeout_s: float = 2.0
    heartbeat_timeout_s: float = 5.0


@dataclass
class _Pending:
    event: threading.Event = field(default_factory=threading.Event)
    ack: Ack | None = None


class SerialLink:
    def __init__(self, stream: ByteStream, config: SerialConfig,
                 on_event: Callable[[Event], None] | None = None) -> None:
        self._stream = stream
        self.config = config
        self._on_event = on_event
        self._buffer = LineBuffer()
        self._seq_tracker = DeviceSeqTracker()
        self._write_lock = threading.Lock()
        self._pending: dict[int, _Pending] = {}
        self._pending_lock = threading.Lock()
        self._events: list[Event] = []
        self._events_lock = threading.Lock()
        self._reader: threading.Thread | None = None
        self._running = False
        self.connected = False
        self.disconnect_reason: str | None = None
        self.protocol_errors: list[str] = []
        self.serial_errors: list[str] = []
        self.last_heartbeat_at: float | None = None
        self.last_event_at: float | None = None
        self.session_id: str | None = None

    # -- lifecycle --
    def start(self, session_id: str) -> None:
        self.session_id = session_id
        self._seq_tracker.reset()
        self._running = True
        self.connected = True
        self.disconnect_reason = None
        self._reader = threading.Thread(target=self._read_loop, name="packpilot-serial", daemon=True)
        self._reader.start()

    def close(self, reason: str = "closed") -> None:
        self._running = False
        self.connected = False
        self.disconnect_reason = reason
        try:
            self._stream.close()
        except Exception:  # noqa: BLE001 - cleanup must not raise
            pass
        if self._reader and self._reader.is_alive() and threading.current_thread() is not self._reader:
            self._reader.join(timeout=1.0)
        self._fail_pending()

    def _fail_pending(self) -> None:
        """Wake every command waiting for an ACK: the link is gone, none will come."""
        with self._pending_lock:
            for p in self._pending.values():
                p.event.set()
            self._pending.clear()

    # -- reader --
    def _read_loop(self) -> None:
        while self._running:
            try:
                chunk = self._stream.read(256)
            except Exception as e:  # noqa: BLE001 - recorded, thread exits cleanly
                self.serial_errors.append(f"read_error:{e}")
                self.connected = False
                self.disconnect_reason = f"read_error:{e}"
                self._running = False
                self._fail_pending()
                break
            if not chunk:
                # A closed/EOF stream signals disconnect; a timeout
                # stream returns empty and we simply poll again.
                if getattr(self._stream, "closed", False):
                    self.connected = False
                    self.disconnect_reason = "stream_closed"
                    self._running = False
                    self._fail_pending()
                    break
                time.sleep(0.01)
                continue
            if len(self._buffer.pending.encode("utf-8", errors="ignore")) > MAX_LINE_BYTES:
                self.protocol_errors.append("oversized_line_discarded")
                self._buffer = LineBuffer()
            for line in self._buffer.feed(chunk):
                self._handle_line(line)

    def _handle_line(self, line: str) -> None:
        try:
            msg = parse_any(line)
        except ProtocolError as e:
            self.protocol_errors.append(str(e))
            return
        now = time.monotonic()
        if isinstance(msg, Ack):
            with self._pending_lock:
                pending = self._pending.pop(msg.ack, None)
            if pending is None:
                self.protocol_errors.append(f"unknown_ack:{msg.ack}")
                return
            pending.ack = msg
            pending.event.set()
            return
        # `Event` is an Annotated union (not isinstance-able); ACKs are
        # handled above, so anything else here is a device event.
        if hasattr(msg, "seq") and hasattr(msg, "type"):
            msg = msg  # type: ignore[assignment]
            status = self._seq_tracker.check(msg.seq)  # type: ignore[attr-defined]
            if status == SeqStatus.DUPLICATE:
                self.protocol_errors.append(f"duplicate device seq {msg.seq} ignored")
                return
            if status == SeqStatus.OUT_OF_ORDER:
                self.protocol_errors.append(f"out-of-order device seq {msg.seq}")
            self.last_event_at = now
            if msg.type == "HB":
                self.last_heartbeat_at = now
            with self._events_lock:
                self._events.append(msg)
            if self._on_event is not None:
                self._on_event(msg)

    # -- writer / commands --
    def send_command(self, cmd: Command, timeout: float | None = None) -> Ack:
        if not self.connected:
            raise SerialDisconnected("not_connected")
        pending = _Pending()
        with self._pending_lock:
            self._pending[cmd.seq] = pending
        try:
            with self._write_lock:  # single serialized writer
                self._stream.write(encode_line(cmd))
        except Exception as e:  # noqa: BLE001
            with self._pending_lock:
                self._pending.pop(cmd.seq, None)
            self.serial_errors.append(f"write_error:{e}")
            raise SerialDisconnected(str(e)) from e
        wait = self.config.ack_timeout_s if timeout is None else timeout
        if not pending.event.wait(wait):
            with self._pending_lock:
                self._pending.pop(cmd.seq, None)
            # No retry here: a motion command may already have executed.
            raise CommandTimeout(f"ack_timeout seq={cmd.seq} type={cmd.type}")
        if pending.ack is None:  # link closed while waiting
            raise SerialDisconnected("link_closed_while_waiting_for_ack")
        return pending.ack

    # -- events / health --
    def drain_events(self) -> list[Event]:
        with self._events_lock:
            out, self._events = self._events, []
            return out

    @property
    def protocol_warnings(self) -> list[str]:
        return [*self.protocol_errors, *self._seq_tracker.warnings]

    def heartbeat_age_s(self, now: float | None = None) -> float | None:
        if self.last_heartbeat_at is None:
            return None
        return (time.monotonic() if now is None else now) - self.last_heartbeat_at

    def heartbeat_healthy(self) -> bool:
        age = self.heartbeat_age_s()
        return age is not None and age <= self.config.heartbeat_timeout_s
