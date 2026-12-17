from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field

from app.schemas.protocol import Ack, Command, Event, MachineState


class HardwareNotAvailableInPhase1(Exception):
    code = "HARDWARE_NOT_AVAILABLE_IN_PHASE_1"


@dataclass
class DeviceStateView:
    """Normalized, transport-independent view of device state.

    Services must use this view, never a transport's internal device
    object, so simulator and hardware adapters stay interchangeable.
    """

    state: MachineState = MachineState.DISCONNECTED
    pocket: int | None = None
    homed: bool = False
    profile_valid: bool = False
    profile_id: int | None = None
    inspected: int = 0
    exits: int = 0
    in_flight: int = 0
    inspected_pockets: list[int] = field(default_factory=list)
    exited_pockets: list[int] = field(default_factory=list)
    # Phase 3 sorting (item_seq is authoritative when present)
    pass_count: int = 0
    reject_count: int = 0
    unknown_count: int = 0
    inspected_item_seqs: list[int] = field(default_factory=list)
    exited_item_seqs: list[int] = field(default_factory=list)
    items: list[dict] = field(default_factory=list)
    final_drain_completed: bool = False
    unresolved_fault: bool = False
    protocol_inconsistent: bool = False
    fw: str | None = None
    device_id: str | None = None
    board: str | None = None
    hardware_revision: str | None = None
    protocol_version: int | None = None
    capabilities: list[str] = field(default_factory=list)


class DeviceTransport(ABC):
    source: str = "unknown"

    @abstractmethod
    async def connect(self) -> list[Event]: ...

    @abstractmethod
    async def disconnect(self) -> None: ...

    @abstractmethod
    async def send(self, cmd: Command) -> tuple[Ack, list[Event]]: ...

    @abstractmethod
    def state_view(self) -> DeviceStateView: ...

    def poll_events(self) -> list[Event]:
        """Return pending unsolicited events (simulator step / serial drain)."""
        return []

    def set_scenario(self, scenario: str) -> None:
        """Simulator-only hook; hardware transports ignore it."""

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

    def state_view(self) -> DeviceStateView:
        return DeviceStateView()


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
