"""Hardware DeviceTransport over SerialLink (Phase 2).

Byte movement is delegated to SerialLink with an injected ByteStream
(pyserial stream in production, FakeSerialStream in tests). This class
owns ACK correlation waits, the machine mirror, and session identity.
"""
from __future__ import annotations

import asyncio
import uuid

from app.schemas.protocol import Ack, Command, Event
from app.services.device import DeviceStateView, DeviceTransport
from app.services.machine_mirror import MachineMirror
from app.services.serial_link import ByteStream, SerialConfig, SerialLink


class HardwareTransport(DeviceTransport):
    source = "hardware"

    def __init__(self, stream: ByteStream, config: SerialConfig) -> None:
        self.link = SerialLink(stream, config)
        self.config = config
        self.mirror = MachineMirror()
        self.session_id = ""

    @property
    def connected(self) -> bool:
        return self.link.connected

    async def connect(self) -> list[Event]:
        self.session_id = uuid.uuid4().hex[:12]
        self.mirror.reset_session()
        self.link.start(self.session_id)
        # Give the reader a moment to surface a boot DEVICE_READY if sent
        await asyncio.sleep(0.05)
        return self.poll_events()

    async def disconnect(self) -> None:
        self.link.close(reason="operator_disconnect")

    def _collect(self) -> list[Event]:
        events = self.link.drain_events()
        for ev in events:
            self.mirror.apply(ev)
        return events

    def poll_events(self) -> list[Event]:
        return self._collect()

    async def send(self, cmd: Command) -> tuple[Ack, list[Event]]:
        ack = await asyncio.to_thread(self.link.send_command, cmd)
        if ack.ok and cmd.type == "SET_PROFILE":
            profile = getattr(cmd, "profile", {}) or {}
            pid = profile.get("id") or profile.get("profile_id")
            self.mirror.set_profile_valid(int(pid) if pid else None)
        # Events may arrive with/just after the ACK; collect what is ready
        await asyncio.sleep(0.02)
        return ack, self._collect()

    def state_view(self) -> DeviceStateView:
        # Refresh from any queued events before reporting state
        self._collect()
        return self.mirror.view
