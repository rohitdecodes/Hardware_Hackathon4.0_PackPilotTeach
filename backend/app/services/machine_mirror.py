"""Backend mirror of device state, built purely from protocol events.

Hardware has no in-process device object to inspect (unlike the
simulator), so PASS validation and the UI snapshot must derive from
the validated event stream. This mirror is that derivation; it never
invents counts — an exit only counts when its pocket was previously
inspected occupied, exactly once.
"""
from __future__ import annotations

from app.schemas.protocol import Event, MachineState
from app.services.device import DeviceStateView

_PAUSE_CODES = {"EMPTY_POCKET", "POCKET_EMPTY", "NO_EXIT_TIMEOUT", "EXTRA_EXIT", "FINAL_DRAIN_TIMEOUT"}


class MachineMirror:
    def __init__(self) -> None:
        self.view = DeviceStateView()
        self.batch: str | None = None
        self.target = 0
        self._pending_pocket: int | None = None
        self._draining = False

    def reset_session(self) -> None:
        self.__init__()

    def set_profile_valid(self, profile_id: int | None) -> None:
        self.view.profile_valid = True
        if profile_id is not None:
            self.view.profile_id = profile_id

    def apply(self, ev: Event) -> None:
        v = self.view
        t = ev.type
        if t == "DEVICE_READY":
            v.state = ev.state  # type: ignore[attr-defined]
            v.fw = ev.fw  # type: ignore[attr-defined]
            v.device_id = getattr(ev, "device_id", None)
            v.board = getattr(ev, "board", None)
            v.hardware_revision = getattr(ev, "hardware_revision", None)
            v.protocol_version = getattr(ev, "protocol_version", None)
            v.capabilities = list(getattr(ev, "capabilities", []) or [])
            if getattr(ev, "profile_id", None) is not None:
                v.profile_id = ev.profile_id  # type: ignore[attr-defined]
        elif t == "STATE":
            v.state = ev.state  # type: ignore[attr-defined]
            if getattr(ev, "pocket", None) is not None:
                v.pocket = ev.pocket  # type: ignore[attr-defined]
        elif t == "HOME_STARTED":
            v.state = MachineState.HOMING
        elif t == "HOME_DONE":
            v.homed = True
            v.unresolved_fault = False
            v.state = MachineState.READY
            v.pocket = 0
        elif t == "HOME_TIMEOUT":
            v.unresolved_fault = True
            v.state = MachineState.FAULT
        elif t == "BATCH_START":
            self.batch = ev.batch  # type: ignore[attr-defined]
            self.target = ev.target  # type: ignore[attr-defined]
            v.state = MachineState.RUNNING
            v.inspected, v.exits, v.in_flight = 0, 0, 0
            v.inspected_pockets, v.exited_pockets = [], []
            v.final_drain_completed = False
            v.unresolved_fault = False
            v.protocol_inconsistent = False
            self._pending_pocket = None
            self._draining = False
        elif t == "INSPECT_PRESENT":
            pocket = ev.pocket  # type: ignore[attr-defined]
            if pocket in v.inspected_pockets:
                v.protocol_inconsistent = True
            else:
                v.inspected_pockets.append(pocket)
            v.inspected = len(v.inspected_pockets)
            self._pending_pocket = pocket
            v.in_flight = 1
            v.pocket = pocket
        elif t == "POCKET_EMPTY":
            v.pocket = ev.pocket  # type: ignore[attr-defined]
        elif t == "EXIT_CONFIRMED":
            pocket = ev.pocket  # type: ignore[attr-defined]
            if pocket in v.inspected_pockets and pocket not in v.exited_pockets:
                v.exited_pockets.append(pocket)
                if self._pending_pocket == pocket:
                    self._pending_pocket = None
                    v.in_flight = 0
                if self._draining:
                    v.final_drain_completed = True
            else:
                v.protocol_inconsistent = True
            v.exits = len(v.exited_pockets)
        elif t == "NO_EXIT_TIMEOUT":
            v.unresolved_fault = True
        elif t == "EXTRA_EXIT":
            v.protocol_inconsistent = True
            v.unresolved_fault = True
        elif t == "GATE_CLOSE_REQUIRED":
            v.state = MachineState.GATE_CLOSE_REQUIRED
            if ev.inspected != v.inspected or ev.exits != v.exits:  # type: ignore[attr-defined]
                v.protocol_inconsistent = True
        elif t == "DRAIN_FINAL_ITEM":
            v.state = MachineState.DRAIN_FINAL_ITEM
            self._pending_pocket = ev.pending_pocket  # type: ignore[attr-defined]
            self._draining = True
        elif t == "FAULT":
            v.unresolved_fault = True
            v.state = MachineState.PAUSED if ev.code in _PAUSE_CODES else MachineState.FAULT  # type: ignore[attr-defined]
        elif t == "FAULT_RESET":
            v.unresolved_fault = False
            v.state = MachineState.READY
        elif t == "BATCH_PROGRESS":
            if (ev.inspected != v.inspected or ev.exits != v.exits  # type: ignore[attr-defined]
                    or ev.in_flight != v.in_flight):  # type: ignore[attr-defined]
                v.protocol_inconsistent = True
        elif t in ("BATCH_PASS", "BATCH_REJECT"):
            v.state = MachineState.BATCH_COMPLETE
        elif t == "HB":
            v.state = ev.state  # type: ignore[attr-defined]
            if getattr(ev, "pocket", None) is not None:
                v.pocket = ev.pocket  # type: ignore[attr-defined]
            v.in_flight = ev.in_flight  # type: ignore[attr-defined]
        # SENSOR_RAW / CAL_RESULT / FEELER_TRIP: recorded elsewhere, no counts
