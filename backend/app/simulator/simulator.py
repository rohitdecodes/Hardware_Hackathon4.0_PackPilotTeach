from __future__ import annotations

from typing import Any

from app.schemas.protocol import (
    Ack, BatchPassEvent, BatchProgressEvent, BatchRejectEvent, BatchStartEvent,
    Command, DeviceReadyEvent, DrainFinalItemEvent, Event, ExitConfirmedEvent,
    ExtraExitEvent, FaultEvent, FaultResetEvent, FeelerTripEvent,
    GateCloseRequiredEvent, HeartbeatEvent, HomeDoneEvent, HomeStartedEvent,
    HomeTimeoutEvent, InspectPresentEvent, MachineState, NoExitTimeoutEvent,
    PocketEmptyEvent, StateEvent,
)
from app.services.batch_rules import validate_pass
from app.services.device import DeviceStateView, DeviceTransport

SCENARIOS = {
    "normal", "empty_pocket", "feeler_trip", "no_exit", "extra_exit",
    "home_timeout", "home_drift", "final_drain_timeout",
}


class SimulatorDevice:
    """Deterministic protocol-compatible simulator core.

    Tests drive progression with advance(); no wall-clock sleeps needed.
    """

    def __init__(self, scenario: str = "normal") -> None:
        if scenario not in SCENARIOS:
            raise ValueError(f"unknown scenario: {scenario}")
        self.scenario = scenario
        self.connected = False
        self.state = MachineState.DISCONNECTED
        self._seq = 0
        self._t = 0
        self.pocket = 0
        self.homed = False
        self.profile_id: int | None = None
        self.profile_valid = False
        self.batch: str | None = None
        self.target = 0
        self.inspected = 0
        self.exits = 0
        self.in_flight = 0
        self.pending_pocket: int | None = None
        self.inspected_pockets: list[int] = []
        self.exited_pockets: list[int] = []
        self.gate_open_batch: str | None = None
        self.gate_closed = False
        self.final_drain_completed = False
        self.unresolved_fault = False
        self.protocol_inconsistent = False
        self.fault_code: str | None = None
        self.started_t = 0
        self._extra_exit_done = False

    # -- helpers --
    def _next(self) -> tuple[int, int]:
        self._seq += 1
        self._t += 100
        return self._seq, self._t

    def set_scenario(self, scenario: str) -> None:
        if scenario not in SCENARIOS:
            raise ValueError(f"unknown scenario: {scenario}")
        self.scenario = scenario

    def _fault(self, code: str, state: MachineState = MachineState.FAULT, **ev: Any) -> FaultEvent:
        seq, t = self._next()
        self.unresolved_fault = True
        self.fault_code = code
        self.state = state
        return FaultEvent(seq=seq, t=t, code=code, batch=self.batch, pocket=self.pending_pocket, evidence=ev)

    def _progress(self) -> BatchProgressEvent:
        seq, t = self._next()
        return BatchProgressEvent(seq=seq, t=t, batch=self.batch or "", exits=self.exits,
                                    inspected=self.inspected, target=self.target, in_flight=self.in_flight)

    def heartbeat(self) -> HeartbeatEvent:
        seq, t = self._next()
        return HeartbeatEvent(seq=seq, t=t, state=self.state, pocket=self.pocket,
                              home_drift=self.scenario == "home_drift" and self.unresolved_fault,
                              uptime_s=t // 1000, gate_state="closed" if self.gate_closed else "open",
                              in_flight=self.in_flight)

    # -- lifecycle --
    def connect(self) -> list[Event]:
        self.connected = True
        self.state = MachineState.READY
        seq, t = self._next()
        return [DeviceReadyEvent(seq=seq, t=t, fw="sim-1.0.0", profile_id=self.profile_id, state=self.state,
                                 device_id="SIMULATOR", board="SIMULATOR", protocol_version=1,
                                 capabilities=["simulator"])]

    def disconnect(self) -> None:
        self.connected = False
        self.state = MachineState.DISCONNECTED
        # No auto-resume / no events for old batch after disconnect.
        self.batch = None

    # -- command handling --
    def handle(self, cmd: Command) -> tuple[Ack, list[Event]]:
        if not self.connected:
            return Ack(ack=cmd.seq, ok=False, err="not_connected"), []
        handler = getattr(self, f"_cmd_{cmd.type.lower()}", None)
        if handler is None:
            return Ack(ack=cmd.seq, ok=False, err="unknown_command"), []
        return handler(cmd)

    def _ok(self, cmd: Command, events: list[Event] | None = None) -> tuple[Ack, list[Event]]:
        return Ack(ack=cmd.seq, ok=True), events or []

    def _reject(self, cmd: Command, err: str) -> tuple[Ack, list[Event]]:
        return Ack(ack=cmd.seq, ok=False, err=err), []

    def _cmd_hello(self, cmd: Command):
        seq, t = self._next()
        return self._ok(cmd, [DeviceReadyEvent(seq=seq, t=t, fw="sim-1.0.0", profile_id=self.profile_id, state=self.state,
                                               device_id="SIMULATOR", board="SIMULATOR", protocol_version=1,
                                               capabilities=["simulator"])])

    def _cmd_set_profile(self, cmd: Command):
        profile = getattr(cmd, "profile", {}) or {}
        pid = profile.get("id") or profile.get("profile_id")
        self.profile_id = int(pid) if pid else 1
        self.profile_valid = True
        return self._ok(cmd)

    def _cmd_home(self, cmd: Command):
        if self.state not in (MachineState.READY, MachineState.FAULT, MachineState.BATCH_COMPLETE, MachineState.PAUSED):
            return self._reject(cmd, f"invalid_state:{self.state.value}")
        seq, t = self._next()
        started = HomeStartedEvent(seq=seq, t=t)
        self.state = MachineState.HOMING
        if self.scenario == "home_timeout":
            seq, t = self._next()
            fault = self._fault("HOME_TIMEOUT")
            return self._ok(cmd, [started, HomeTimeoutEvent(seq=seq, t=t, evidence={"scenario": self.scenario}), fault])
        if self.scenario == "home_drift":
            fault = self._fault("HOME_DRIFT")
            return self._ok(cmd, [started, fault])
        seq, t = self._next()
        self.homed = True
        self.unresolved_fault = False
        self.fault_code = None
        self.state = MachineState.READY
        self.pocket = 0
        return self._ok(cmd, [started, HomeDoneEvent(seq=seq, t=t, steps_per_rev=2048)])

    def _cmd_gate_open_confirm(self, cmd: Command):
        if self.state not in (MachineState.READY, MachineState.BATCH_COMPLETE):
            return self._reject(cmd, f"invalid_state:{self.state.value}")
        self.gate_open_batch = cmd.batch  # type: ignore[attr-defined]
        self.gate_closed = False
        return self._ok(cmd)

    def _cmd_batch_start(self, cmd: Command):
        if self.state != MachineState.READY:
            return self._reject(cmd, f"invalid_state:{self.state.value}")
        if not self.homed:
            return self._reject(cmd, "not_homed")
        if self.gate_open_batch != cmd.batch:  # type: ignore[attr-defined]
            return self._reject(cmd, "gate_open_not_confirmed")
        if cmd.target <= 0:  # type: ignore[attr-defined]
            return self._reject(cmd, "invalid_target")
        # SET_PROFILE is optional in tests; profile_id on command validates profile
        self.profile_id = cmd.profile_id  # type: ignore[attr-defined]
        self.profile_valid = True
        self.batch = cmd.batch  # type: ignore[attr-defined]
        self.target = cmd.target  # type: ignore[attr-defined]
        self.inspected = self.exits = self.in_flight = 0
        self.inspected_pockets, self.exited_pockets = [], []
        self.pending_pocket = None
        self.gate_closed = False
        self.final_drain_completed = False
        self.unresolved_fault = False
        self.protocol_inconsistent = False
        self._extra_exit_done = False
        self.started_t = self._t
        self.state = MachineState.RUNNING
        seq, t = self._next()
        return self._ok(cmd, [BatchStartEvent(seq=seq, t=t, batch=self.batch, target=self.target)])

    def _cmd_gate_closed_confirm(self, cmd: Command):
        # Purge interlock uses batch="PURGE"
        if cmd.batch == "PURGE":  # type: ignore[attr-defined]
            self.gate_closed = True
            return self._ok(cmd)
        if self.state != MachineState.GATE_CLOSE_REQUIRED or cmd.batch != self.batch:  # type: ignore[attr-defined]
            return self._reject(cmd, f"invalid_state:{self.state.value}")
        self.gate_closed = True
        self.state = MachineState.DRAIN_FINAL_ITEM
        seq, t = self._next()
        return self._ok(cmd, [DrainFinalItemEvent(seq=seq, t=t, batch=self.batch, pending_pocket=self.pending_pocket or 0)])

    def _cmd_batch_stop(self, cmd: Command):
        if self.state != MachineState.RUNNING or cmd.batch != self.batch:  # type: ignore[attr-defined]
            return self._reject(cmd, f"invalid_state:{self.state.value}")
        self.state = MachineState.PAUSED
        seq, t = self._next()
        return self._ok(cmd, [StateEvent(seq=seq, t=t, state=self.state, batch=self.batch, pocket=self.pocket)])

    def _cmd_resume(self, cmd: Command):
        if self.state != MachineState.PAUSED or self.unresolved_fault:
            return self._reject(cmd, "not_resumable")
        self.state = MachineState.RUNNING
        return self._ok(cmd)

    def _cmd_reset_fault(self, cmd: Command):
        if self.state not in (MachineState.FAULT, MachineState.PAUSED):
            return self._reject(cmd, f"invalid_state:{self.state.value}")
        self.unresolved_fault = False
        self.fault_code = None
        if self.scenario in ("home_timeout", "home_drift"):
            self.homed = False
        self.state = MachineState.READY
        seq, t = self._next()
        return self._ok(cmd, [FaultResetEvent(seq=seq, t=t)])

    def _cmd_purge(self, cmd: Command):
        if self.state != MachineState.READY:
            return self._reject(cmd, f"invalid_state:{self.state.value}")
        if not self.gate_closed:
            return self._reject(cmd, "gate_closed_required_for_purge")
        self.state = MachineState.PURGING
        seq, t = self._next()
        ev = StateEvent(seq=seq, t=t, state=MachineState.PURGING, batch=None, pocket=self.pocket)
        self.state = MachineState.READY
        return self._ok(cmd, [ev])

    def _cmd_jog(self, cmd: Command):
        if self.state != MachineState.READY:
            return self._reject(cmd, f"invalid_state:{self.state.value}")
        self.pocket = (self.pocket + cmd.pockets) % 8  # type: ignore[attr-defined]
        return self._ok(cmd)

    def _cmd_diag_stream(self, cmd: Command):
        return self._ok(cmd)

    def _cmd_cal_run(self, cmd: Command):
        return self._reject(cmd, "calibration_not_implemented_phase_1")

    # -- batch progression (one deterministic step) --
    def advance(self) -> list[Event]:
        if not self.connected:
            return []
        if self.state == MachineState.DRAIN_FINAL_ITEM:
            return self._drain_step()
        if self.state != MachineState.RUNNING or self.batch is None:
            return []

        # Fault scenarios trigger on first running step
        if self.inspected == 0 and self.pending_pocket is None:
            if self.scenario == "empty_pocket":
                seq, t = self._next()
                self.state = MachineState.PAUSED
                ev = PocketEmptyEvent(seq=seq, t=t, batch=self.batch, pocket=self.pocket, ir1=False)
                return [ev, self._fault("EMPTY_POCKET", state=MachineState.PAUSED)]
            if self.scenario == "feeler_trip":
                seq, t = self._next()
                ev = FeelerTripEvent(seq=seq, t=t, batch=self.batch, pocket=self.pocket)
                return [ev, self._fault("FEELER_TRIP", state=MachineState.FAULT)]

        # Pending item exits before next inspection (except final item)
        if self.pending_pocket is not None and self.inspected < self.target:
            pocket = self.pending_pocket
            if self.scenario == "no_exit":
                seq, t = self._next()
                ev = NoExitTimeoutEvent(seq=seq, t=t, batch=self.batch, pocket=pocket, waited_ms=2000)
                return [ev, self._fault("NO_EXIT_TIMEOUT", state=MachineState.PAUSED)]
            self.pending_pocket = None
            self.in_flight = 0
            self.exits += 1
            self.exited_pockets.append(pocket)
            seq, t = self._next()
            events: list[Event] = [ExitConfirmedEvent(seq=seq, t=t, batch=self.batch, pocket=pocket, pulse_ms=42, dt_ms=380)]
            if self.scenario == "extra_exit" and not self._extra_exit_done:
                self._extra_exit_done = True
                self.protocol_inconsistent = True
                seq, t = self._next()
                events.append(ExtraExitEvent(seq=seq, t=t, batch=self.batch, pulse_ms=30))
                events.append(self._fault("EXTRA_EXIT", state=MachineState.PAUSED))
                return events
            events.append(self._progress())
            return events

        # Final pending item: ask for gate close, do not exit it yet
        if self.pending_pocket is not None and self.inspected == self.target:
            self.state = MachineState.GATE_CLOSE_REQUIRED
            seq, t = self._next()
            return [GateCloseRequiredEvent(seq=seq, t=t, batch=self.batch, target=self.target,
                                           inspected=self.inspected, exits=self.exits)]

        # Inspect next pocket
        if self.inspected < self.target:
            pocket = self.pocket
            self.pocket = (self.pocket + 1) % 8
            self.inspected += 1
            self.in_flight = 1
            self.pending_pocket = pocket
            self.inspected_pockets.append(pocket)
            seq, t = self._next()
            return [InspectPresentEvent(seq=seq, t=t, batch=self.batch, pocket=pocket, ir1=True), self._progress()]
        return []

    def _drain_step(self) -> list[Event]:
        if self.pending_pocket is None:
            return []
        pocket = self.pending_pocket
        if self.scenario == "final_drain_timeout":
            seq, t = self._next()
            ev = NoExitTimeoutEvent(seq=seq, t=t, batch=self.batch or "", pocket=pocket, waited_ms=2000)
            return [ev, self._fault("FINAL_DRAIN_TIMEOUT", state=MachineState.PAUSED)]
        self.pending_pocket = None
        self.in_flight = 0
        self.exits += 1
        self.exited_pockets.append(pocket)
        self.final_drain_completed = True
        seq, t = self._next()
        events: list[Event] = [ExitConfirmedEvent(seq=seq, t=t, batch=self.batch or "", pocket=pocket, pulse_ms=42, dt_ms=380),
                               self._progress()]
        check = validate_pass(
            homed=self.homed, profile_valid=self.profile_valid, target=self.target,
            inspected=self.inspected, exits=self.exits,
            inspected_pockets=self.inspected_pockets, exited_pockets=self.exited_pockets,
            gate_open_confirmed=self.gate_open_batch == self.batch,
            gate_closed_confirmed=self.gate_closed,
            final_drain_completed=self.final_drain_completed,
            in_flight=self.in_flight, unresolved_fault=self.unresolved_fault,
            protocol_inconsistent=self.protocol_inconsistent,
        )
        seq, t = self._next()
        duration = max(0, t - self.started_t)
        if check.ok:
            events.append(BatchPassEvent(seq=seq, t=t, batch=self.batch or "", exits=self.exits,
                                         target=self.target, reason="all exits matched", duration_ms=duration))
        else:
            events.append(BatchRejectEvent(seq=seq, t=t, batch=self.batch or "", exits=self.exits,
                                           target=self.target, reason=",".join(check.reasons), duration_ms=duration))
        self.state = MachineState.BATCH_COMPLETE
        return events


class SimulatorTransport(DeviceTransport):
    source = "simulator"

    def __init__(self, scenario: str = "normal") -> None:
        self.device = SimulatorDevice(scenario=scenario)

    @property
    def connected(self) -> bool:
        return self.device.connected

    async def connect(self) -> list[Event]:
        return self.device.connect()

    async def disconnect(self) -> None:
        self.device.disconnect()

    async def send(self, cmd: Command) -> tuple[Ack, list[Event]]:
        return self.device.handle(cmd)

    def advance(self) -> list[Event]:
        return self.device.advance()

    def poll_events(self) -> list[Event]:
        return self.advance()

    def set_scenario(self, scenario: str) -> None:
        self.device.set_scenario(scenario)

    def state_view(self) -> DeviceStateView:
        d = self.device
        return DeviceStateView(
            state=d.state, pocket=d.pocket, homed=d.homed,
            profile_valid=d.profile_valid, profile_id=d.profile_id,
            inspected=d.inspected, exits=d.exits, in_flight=d.in_flight,
            inspected_pockets=list(d.inspected_pockets),
            exited_pockets=list(d.exited_pockets),
            final_drain_completed=d.final_drain_completed,
            unresolved_fault=d.unresolved_fault,
            protocol_inconsistent=d.protocol_inconsistent,
            fw="sim-1.0.0", device_id="SIMULATOR", board="SIMULATOR",
            protocol_version=1, capabilities=["simulator"],
        )
