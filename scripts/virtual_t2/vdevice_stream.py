"""ByteStream over the real-time virtual GLYPH C3 (firmware/test/host/vdevice.cpp).

The backend's HardwareTransport reads/writes it exactly like a pyserial port.
Lines starting with '@' are out-of-band controls/replies of the SIMULATED
machine; they never reach the firmware or the backend.
"""
from __future__ import annotations

import json
import queue
import subprocess
import threading
import time
from pathlib import Path


class VirtualDeviceStream:
    def __init__(self, exe: Path) -> None:
        self.proc = subprocess.Popen([str(exe)], stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0)
        self._buf = bytearray()
        self._lock = threading.Lock()
        self._wlock = threading.Lock()
        self._status: queue.Queue[dict] = queue.Queue()
        self.device_lines: list[str] = []  # everything the firmware printed, in order
        self.host_lines: list[str] = []    # everything the host wrote
        self.closed = False
        self.unplugged = False
        self.drop_next: str | None = None  # drop the next host frame of this command type
        self._t = threading.Thread(target=self._reader, daemon=True)
        self._t.start()

    def _reader(self) -> None:
        assert self.proc.stdout is not None
        for raw in iter(self.proc.stdout.readline, b""):
            line = raw.decode("utf-8", errors="replace").rstrip("\r\n")
            if line.startswith("@status "):
                self._status.put(json.loads(line[8:]))
                continue
            self.device_lines.append(line)
            if self.unplugged:
                continue  # the cable is out: the host never sees it
            with self._lock:
                self._buf += (line + "\n").encode()

    # -- ByteStream (pyserial-like: timeout reads return b"") --
    def read(self, size: int = 256) -> bytes:
        if self.unplugged:
            raise OSError("ClearCommError: device unplugged (simulated)")
        with self._lock:
            if self._buf:
                out = bytes(self._buf[:size])
                del self._buf[:size]
                return out
        time.sleep(0.005)
        return b""

    def write(self, data: bytes) -> int:
        if self.unplugged:
            raise OSError("WriteFile: device unplugged (simulated)")
        text = data.decode()
        if self.drop_next and f'"type":"{self.drop_next}"' in text:
            self.drop_next = None
            self.host_lines.append("DROPPED " + text.strip())
            return len(data)
        self.host_lines.append(text.strip())
        with self._wlock:
            assert self.proc.stdin is not None
            self.proc.stdin.write(data)
            self.proc.stdin.flush()
        return len(data)

    def close(self) -> None:
        # Closing the port does not power the (virtual) device off.
        self.closed = True

    def reopen(self) -> "VirtualDeviceStream":
        """The host opens the port again (same physical device, same uptime)."""
        if self.unplugged:
            raise OSError("could not open port: device unplugged (simulated)")
        self.closed = False
        with self._lock:
            self._buf.clear()
        return self

    # -- simulation controls --
    def control(self, cmd: str, timeout: float = 3.0) -> dict:
        while not self._status.empty():
            self._status.get_nowait()
        with self._wlock:
            assert self.proc.stdin is not None
            self.proc.stdin.write(f"@{cmd}\n".encode())
            self.proc.stdin.flush()
        return self._status.get(timeout=timeout)

    def inject_to_host(self, line: str) -> None:
        """Deliver a raw device line to the host (duplicate / delayed / out-of-order tests)."""
        with self._lock:
            self._buf += (line + "\n").encode()

    def unplug(self) -> None:
        self.unplugged = True

    def kill(self) -> None:
        try:
            self.control("quit", timeout=0.5)
        except Exception:  # noqa: BLE001
            pass
        self.proc.kill()
        self.proc.wait(timeout=5)
