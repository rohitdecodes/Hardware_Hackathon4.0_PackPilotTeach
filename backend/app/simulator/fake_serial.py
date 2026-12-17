"""Fake serial device: a SimulatorDevice behind a byte-stream interface.

Speaks exact protocol v1 JSONL over a ByteStream so the hardware
transport/serial link can be integration-tested with no board present.
Deterministic: after BATCH_START / GATE_CLOSED_CONFIRM it advances the
simulator synchronously to its next stable state and queues the events.
"""
from __future__ import annotations

import json
import threading

from app.schemas.protocol import MachineState
from app.services.protocol import encode_line, parse_command
from app.simulator.simulator import SimulatorDevice

_STOP_STATES = {
    MachineState.GATE_CLOSE_REQUIRED, MachineState.BATCH_COMPLETE,
    MachineState.FAULT, MachineState.PAUSED, MachineState.READY,
}


class FakeSerialStream:
    """ByteStream endpoint. `write` = host->device, `read` = device->host."""

    def __init__(self, scenario: str = "normal") -> None:
        self.device = SimulatorDevice(scenario=scenario)
        self._inbound = bytearray()
        self._lock = threading.Lock()
        self.closed = False
        self.written = bytearray()
        for ev in self.device.connect():
            self._queue(ev)

    def _queue(self, ev) -> None:
        with self._lock:
            self._inbound += encode_line(ev)

    def _pump(self) -> None:
        for _ in range(100):
            if self.device.state in _STOP_STATES and self.device.state != MachineState.RUNNING:
                # RUNNING is transient during pumping; others are stable
                if self.device.state != MachineState.DRAIN_FINAL_ITEM:
                    break
            events = self.device.advance()
            if not events:
                break
            for ev in events:
                self._queue(ev)
            if self.device.state in _STOP_STATES:
                break

    # ByteStream interface
    def read(self, size: int = 256) -> bytes:
        with self._lock:
            if self._inbound:
                out = bytes(self._inbound[:size])
                del self._inbound[:size]
                return out
            if self.closed:
                return b""
        return b""

    def write(self, data: bytes) -> int:
        self.written += data
        for line in data.decode("utf-8").splitlines():
            if not line.strip():
                continue
            cmd = parse_command(line)
            ack, events = self.device.handle(cmd)
            with self._lock:
                self._inbound += (json.dumps({"v": 1, "ack": ack.ack, "ok": ack.ok,
                                              **({"err": ack.err} if ack.err else {})}) + "\n").encode()
            for ev in events:
                self._queue(ev)
            if cmd.type in ("BATCH_START", "GATE_CLOSED_CONFIRM", "RESUME"):
                self._pump()
        return len(data)

    def close(self) -> None:
        self.closed = True
        self.device.disconnect()
