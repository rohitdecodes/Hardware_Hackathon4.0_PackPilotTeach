"""Thin pyserial ByteStream + port enumeration (Phase 2, S2).

Only this module imports `serial`. Everything above it works against
the ByteStream interface and is tested with the fake serial device.
"""
from __future__ import annotations


def list_serial_ports() -> list[dict]:
    try:
        from serial.tools import list_ports
    except ImportError:
        return []
    ports = []
    for p in list_ports.comports():
        ports.append({
            "port": p.device, "description": p.description or "",
            "vid": p.vid, "pid": p.pid, "serial_number": p.serial_number or "",
            "manufacturer": p.manufacturer or "",
        })
    return ports


class PySerialStream:
    def __init__(self, port: str, baud: int) -> None:
        import serial  # deferred: only needed when real hardware is used

        self._ser = serial.Serial(port=port, baudrate=baud, timeout=0.1, write_timeout=2.0)
        self.closed = False

    def read(self, size: int = 256) -> bytes:
        if self.closed:
            return b""
        try:
            return self._ser.read(size) or b""
        except Exception:
            self.closed = True
            raise

    def write(self, data: bytes) -> int:
        return int(self._ser.write(data))

    def close(self) -> None:
        self.closed = True
        try:
            self._ser.close()
        except Exception:  # noqa: BLE001
            pass
