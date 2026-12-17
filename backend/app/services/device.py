from __future__ import annotations

from abc import ABC, abstractmethod

from app.schemas.protocol import Ack, Command, Event


class HardwareNotAvailableInPhase1(Exception):
    code = "HARDWARE_NOT_AVAILABLE_IN_PHASE_1"


class DeviceTransport(ABC):
    source: str = "unknown"

    @abstractmethod
    async def connect(self) -> list[Event]: ...

    @abstractmethod
    async def disconnect(self) -> None: ...

    @abstractmethod
    async def send(self, cmd: Command) -> tuple[Ack, list[Event]]: ...

    @property
    @abstractmethod
    def connected(self) -> bool: ...


class SerialTransport(DeviceTransport):
    """Phase 1 stub only. No pyserial import/scan; hardware arrives in Phase 2."""

    source = "hardware"

    @property
    def connected(self) -> bool:
        return False

    async def connect(self) -> list[Event]:
        raise HardwareNotAvailableInPhase1("Hardware mode is not implemented in Phase 1")

    async def disconnect(self) -> None:
        return None

    async def send(self, cmd: Command) -> tuple[Ack, list[Event]]:
        raise HardwareNotAvailableInPhase1("Hardware mode is not implemented in Phase 1")


class DeviceManager:
    """Owns the single selected source; rejects simultaneous sessions."""

    def __init__(self) -> None:
        self.active: DeviceTransport | None = None

    def select(self, transport: DeviceTransport) -> None:
        if self.active is not None and self.active.connected:
            raise RuntimeError("another device session is already active")
        self.active = transport

    def clear(self) -> None:
        self.active = None
