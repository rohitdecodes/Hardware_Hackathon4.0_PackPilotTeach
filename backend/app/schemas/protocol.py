from __future__ import annotations

from enum import Enum
from typing import Annotated, Any, Literal, Union

from pydantic import BaseModel, ConfigDict, Field


class CommandType(str, Enum):
    HELLO = "HELLO"
    HOME = "HOME"
    SET_PROFILE = "SET_PROFILE"
    BATCH_START = "BATCH_START"
    BATCH_STOP = "BATCH_STOP"
    RESUME = "RESUME"
    GATE_OPEN_CONFIRM = "GATE_OPEN_CONFIRM"
    GATE_CLOSED_CONFIRM = "GATE_CLOSED_CONFIRM"
    RESET_FAULT = "RESET_FAULT"
    PURGE = "PURGE"
    JOG = "JOG"
    DIAG_STREAM = "DIAG_STREAM"
    CAL_RUN = "CAL_RUN"
    PING = "PING"


class EventType(str, Enum):
    DEVICE_READY = "DEVICE_READY"
    STATE = "STATE"
    HOME_STARTED = "HOME_STARTED"
    HOME_DONE = "HOME_DONE"
    HOME_TIMEOUT = "HOME_TIMEOUT"
    BATCH_START = "BATCH_START"
    INSPECT_PRESENT = "INSPECT_PRESENT"
    POCKET_EMPTY = "POCKET_EMPTY"
    FEELER_TRIP = "FEELER_TRIP"
    ITEM_CLASSIFIED = "ITEM_CLASSIFIED"
    SERVO_ROUTE = "SERVO_ROUTE"
    EXIT_CONFIRMED = "EXIT_CONFIRMED"
    NO_EXIT_TIMEOUT = "NO_EXIT_TIMEOUT"
    EXTRA_EXIT = "EXTRA_EXIT"
    GATE_CLOSE_REQUIRED = "GATE_CLOSE_REQUIRED"
    DRAIN_FINAL_ITEM = "DRAIN_FINAL_ITEM"
    FAULT = "FAULT"
    FAULT_RESET = "FAULT_RESET"
    BATCH_PROGRESS = "BATCH_PROGRESS"
    BATCH_PASS = "BATCH_PASS"
    BATCH_REJECT = "BATCH_REJECT"
    HB = "HB"
    CAL_RESULT = "CAL_RESULT"
    SENSOR_RAW = "SENSOR_RAW"
    PROTOCOL_ERROR = "PROTOCOL_ERROR"


class ItemClassification(str, Enum):
    PASS = "PASS"
    REJECT = "REJECT"
    UNKNOWN = "UNKNOWN"


class ServoState(str, Enum):
    UNCONFIGURED = "UNCONFIGURED"
    IDLE = "IDLE"
    MOVING_TO_PASS = "MOVING_TO_PASS"
    MOVING_TO_REJECT = "MOVING_TO_REJECT"
    PASS_ROUTE_READY = "PASS_ROUTE_READY"
    REJECT_ROUTE_READY = "REJECT_ROUTE_READY"
    FAULT = "FAULT"
    UNKNOWN = "UNKNOWN"


class MachineState(str, Enum):
    DISCONNECTED = "DISCONNECTED"
    BOOT = "BOOT"
    HOMING = "HOMING"
    JOGGING = "JOGGING"
    READY = "READY"
    TEACH = "TEACH"
    RUNNING = "RUNNING"
    GATE_CLOSE_REQUIRED = "GATE_CLOSE_REQUIRED"
    DRAIN_FINAL_ITEM = "DRAIN_FINAL_ITEM"
    BATCH_COMPLETE = "BATCH_COMPLETE"
    PAUSED = "PAUSED"
    FAULT = "FAULT"
    PURGING = "PURGING"


class _Base(BaseModel):
    model_config = ConfigDict(extra="forbid")
    v: Literal[1] = 1


# --- Commands (host -> device) ---
class CommandBase(_Base):
    seq: int = Field(ge=1)


class HelloCommand(CommandBase):
    type: Literal["HELLO"] = "HELLO"


class HomeCommand(CommandBase):
    type: Literal["HOME"] = "HOME"


class SetProfileCommand(CommandBase):
    type: Literal["SET_PROFILE"] = "SET_PROFILE"
    profile: dict[str, Any]


class BatchStartCommand(CommandBase):
    type: Literal["BATCH_START"] = "BATCH_START"
    batch: str = Field(min_length=1)
    target: int = Field(gt=0)
    profile_id: int = Field(gt=0)


class BatchStopCommand(CommandBase):
    type: Literal["BATCH_STOP"] = "BATCH_STOP"
    batch: str = Field(min_length=1)


class ResumeCommand(CommandBase):
    type: Literal["RESUME"] = "RESUME"
    batch: str = Field(min_length=1)


class GateOpenConfirmCommand(CommandBase):
    type: Literal["GATE_OPEN_CONFIRM"] = "GATE_OPEN_CONFIRM"
    batch: str = Field(min_length=1)


class GateClosedConfirmCommand(CommandBase):
    type: Literal["GATE_CLOSED_CONFIRM"] = "GATE_CLOSED_CONFIRM"
    batch: str = Field(min_length=1)


class ResetFaultCommand(CommandBase):
    type: Literal["RESET_FAULT"] = "RESET_FAULT"


class PurgeCommand(CommandBase):
    type: Literal["PURGE"] = "PURGE"


class JogCommand(CommandBase):
    type: Literal["JOG"] = "JOG"
    pockets: int = Field(ge=-8, le=8)


class DiagStreamCommand(CommandBase):
    type: Literal["DIAG_STREAM"] = "DIAG_STREAM"
    on: bool


class CalRunCommand(CommandBase):
    type: Literal["CAL_RUN"] = "CAL_RUN"
    step: str = Field(min_length=1)
    n: int = Field(gt=0)


class PingCommand(CommandBase):
    """Host keep-alive. Firmware with the ``host_watchdog`` capability halts
    and faults (HOST_LINK_LOST) when a host that has pinged goes silent while
    the machine is moving or a batch is active."""
    type: Literal["PING"] = "PING"


Command = Annotated[
    Union[
        HelloCommand, HomeCommand, SetProfileCommand, BatchStartCommand,
        BatchStopCommand, ResumeCommand, GateOpenConfirmCommand,
        GateClosedConfirmCommand, ResetFaultCommand, PurgeCommand,
        JogCommand, DiagStreamCommand, CalRunCommand, PingCommand,
    ],
    Field(discriminator="type"),
]


class Ack(_Base):
    ack: int = Field(ge=1)
    ok: bool
    err: str | None = None


# --- Events (device -> host) ---
class EventBase(_Base):
    seq: int = Field(ge=1)
    t: int = Field(ge=0, description="Device uptime ms")


class DeviceReadyEvent(EventBase):
    type: Literal["DEVICE_READY"] = "DEVICE_READY"
    fw: str
    profile_id: int | None = None
    state: MachineState
    # Phase 2 additive optional identity (v1-compatible; all optional)
    device_id: str | None = None
    board: str | None = None
    hardware_revision: str | None = None
    protocol_version: int | None = None
    capabilities: list[str] = Field(default_factory=list)
    homed: bool | None = None  # final firmware: truthful homing reference state


Level = Literal["HIGH", "LOW"]


class StateEvent(EventBase):
    type: Literal["STATE"] = "STATE"
    state: MachineState
    batch: str | None = None
    pocket: int | None = Field(default=None, ge=0, le=7)
    homed: bool | None = None


class HomeStartedEvent(EventBase):
    type: Literal["HOME_STARTED"] = "HOME_STARTED"


class HomeDoneEvent(EventBase):
    type: Literal["HOME_DONE"] = "HOME_DONE"
    steps_per_rev: int | None = None  # the applied profile value, echoed (never a measurement)
    steps_taken: int | None = Field(default=None, ge=0)  # steps the firmware drove during this HOME


class HomeTimeoutEvent(EventBase):
    type: Literal["HOME_TIMEOUT"] = "HOME_TIMEOUT"
    evidence: dict[str, Any] = Field(default_factory=dict)


class BatchStartEvent(EventBase):
    type: Literal["BATCH_START"] = "BATCH_START"
    batch: str
    target: int = Field(gt=0)


class InspectPresentEvent(EventBase):
    type: Literal["INSPECT_PRESENT"] = "INSPECT_PRESENT"
    batch: str
    pocket: int = Field(ge=0, le=7)
    ir1: bool
    ir1_raw: int | None = None
    item_seq: int | None = Field(default=None, ge=1)


class PocketEmptyEvent(EventBase):
    type: Literal["POCKET_EMPTY"] = "POCKET_EMPTY"
    batch: str
    pocket: int = Field(ge=0, le=7)
    ir1: bool


class FeelerTripEvent(EventBase):
    type: Literal["FEELER_TRIP"] = "FEELER_TRIP"
    batch: str
    pocket: int = Field(ge=0, le=7)
    item_seq: int | None = Field(default=None, ge=1)


class ItemClassifiedEvent(EventBase):
    type: Literal["ITEM_CLASSIFIED"] = "ITEM_CLASSIFIED"
    batch: str
    item_seq: int = Field(ge=1)
    pocket: int = Field(ge=0, le=7)
    classification: ItemClassification
    reason: str | None = None


class ServoRouteEvent(EventBase):
    type: Literal["SERVO_ROUTE"] = "SERVO_ROUTE"
    batch: str
    item_seq: int = Field(ge=1)
    pocket: int = Field(ge=0, le=7)
    route: ItemClassification
    servo_state: ServoState = ServoState.UNKNOWN
    destination_confirmed: bool = False


class ExitConfirmedEvent(EventBase):
    type: Literal["EXIT_CONFIRMED"] = "EXIT_CONFIRMED"
    batch: str
    pocket: int = Field(ge=0, le=7)
    pulse_ms: int = Field(ge=0)
    dt_ms: int = Field(ge=0)
    item_seq: int | None = Field(default=None, ge=1)


class NoExitTimeoutEvent(EventBase):
    type: Literal["NO_EXIT_TIMEOUT"] = "NO_EXIT_TIMEOUT"
    batch: str
    pocket: int = Field(ge=0, le=7)
    waited_ms: int = Field(ge=0)


class ExtraExitEvent(EventBase):
    type: Literal["EXTRA_EXIT"] = "EXTRA_EXIT"
    batch: str
    pulse_ms: int = Field(ge=0)
    phase: str | None = None  # firmware run phase (or FAULT/PAUSED) when the pulse ended
    in_flight: int | None = Field(default=None, ge=0)


class GateCloseRequiredEvent(EventBase):
    type: Literal["GATE_CLOSE_REQUIRED"] = "GATE_CLOSE_REQUIRED"
    batch: str
    target: int
    inspected: int
    exits: int


class DrainFinalItemEvent(EventBase):
    type: Literal["DRAIN_FINAL_ITEM"] = "DRAIN_FINAL_ITEM"
    batch: str
    pending_pocket: int = Field(ge=0, le=7)


class FaultEvent(EventBase):
    type: Literal["FAULT"] = "FAULT"
    code: str
    batch: str | None = None
    pocket: int | None = Field(default=None, ge=0, le=7)
    evidence: dict[str, Any] = Field(default_factory=dict)


class FaultResetEvent(EventBase):
    type: Literal["FAULT_RESET"] = "FAULT_RESET"


class BatchProgressEvent(EventBase):
    type: Literal["BATCH_PROGRESS"] = "BATCH_PROGRESS"
    batch: str
    exits: int = Field(ge=0)
    inspected: int = Field(ge=0)
    target: int = Field(gt=0)
    in_flight: int = Field(ge=0)


class BatchPassEvent(EventBase):
    type: Literal["BATCH_PASS"] = "BATCH_PASS"
    batch: str
    exits: int
    target: int
    reason: str
    duration_ms: int = Field(ge=0)


class BatchRejectEvent(EventBase):
    type: Literal["BATCH_REJECT"] = "BATCH_REJECT"
    batch: str
    exits: int
    target: int
    reason: str
    duration_ms: int = Field(ge=0)


class HeartbeatEvent(EventBase):
    type: Literal["HB"] = "HB"
    state: MachineState
    pocket: int | None = Field(default=None, ge=0, le=7)
    home_drift: bool = False
    uptime_s: int = Field(ge=0)
    gate_state: str = "unknown"
    in_flight: int = Field(ge=0)
    homed: bool | None = None
    profile_id: int | None = None
    fault: str | None = None  # latched fault code, if any


class CalResultEvent(EventBase):
    type: Literal["CAL_RESULT"] = "CAL_RESULT"
    step: str
    values: dict[str, Any] = Field(default_factory=dict)


class SensorRawEvent(EventBase):
    """Raw electrical levels are always reported by the final firmware; the
    active/inactive booleans only once a profile with measured active levels
    is applied (T1 firmware sent booleans only)."""
    type: Literal["SENSOR_RAW"] = "SENSOR_RAW"
    ir1: bool | None = None
    ir2: bool | None = None
    home: bool | None = None
    feeler: bool | None = None
    ir1_level: Level | None = None
    ir2_level: Level | None = None
    home_level: Level | None = None
    feeler_level: Level | None = None


class ProtocolErrorEvent(EventBase):
    """A host frame the device could not correlate to a command seq."""
    type: Literal["PROTOCOL_ERROR"] = "PROTOCOL_ERROR"
    code: str


Event = Annotated[
    Union[
        DeviceReadyEvent, StateEvent, HomeStartedEvent, HomeDoneEvent,
        HomeTimeoutEvent, BatchStartEvent, InspectPresentEvent,
        PocketEmptyEvent, FeelerTripEvent, ItemClassifiedEvent, ServoRouteEvent, ExitConfirmedEvent,
        NoExitTimeoutEvent, ExtraExitEvent, GateCloseRequiredEvent,
        DrainFinalItemEvent, FaultEvent, FaultResetEvent,
        BatchProgressEvent, BatchPassEvent, BatchRejectEvent,
        HeartbeatEvent, CalResultEvent, SensorRawEvent, ProtocolErrorEvent,
    ],
    Field(discriminator="type"),
]
