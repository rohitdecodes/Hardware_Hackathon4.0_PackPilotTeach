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
        self._pending_item_seq: int | None = None
        self._seq_pocket: dict[int, int] = {}
        self._classified: set[int] = set()
        self._draining = False
        self.last_fault_code: str | None = None

    def _apply_homed(self, homed: bool | None) -> None:
        """Final firmware reports its homing reference; a device that is not
        homed has no known pocket, whatever an earlier event said."""
        if homed is None:
            return
        self.view.homed = bool(homed)
        if not homed:
            self.view.pocket = None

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
            if getattr(ev, "homed", None) is not None:
                v.homed = bool(ev.homed)  # type: ignore[attr-defined]
                if not v.homed:
                    v.pocket = None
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
            self._apply_homed(getattr(ev, "homed", None))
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
            v.pass_count, v.reject_count, v.unknown_count = 0, 0, 0
            v.inspected_item_seqs, v.exited_item_seqs, v.items = [], [], []
            v.final_drain_completed = False
            v.unresolved_fault = False
            v.protocol_inconsistent = False
            self._pending_pocket = None
            self._pending_item_seq = None
            self._seq_pocket, self._classified = {}, set()
            self._draining = False
        elif t == "INSPECT_PRESENT":
            pocket = ev.pocket  # type: ignore[attr-defined]
            item_seq = getattr(ev, "item_seq", None)
            if item_seq is not None:
                if item_seq in v.inspected_item_seqs:
                    v.protocol_inconsistent = True
                else:
                    v.inspected_item_seqs.append(item_seq)
                    self._seq_pocket[item_seq] = pocket
                    v.items.append({"item_seq": item_seq, "pocket": pocket, "classification": None,
                                    "classification_reason": None, "route": None, "servo_state": None,
                                    "exit_detected": False, "destination_confirmed": False})
                v.inspected = len(v.inspected_item_seqs)
                v.inspected_pockets.append(pocket)
                self._pending_item_seq = item_seq
            else:
                if pocket in v.inspected_pockets:
                    v.protocol_inconsistent = True
                else:
                    v.inspected_pockets.append(pocket)
                v.inspected = len(v.inspected_pockets)
            self._pending_pocket = pocket
            v.in_flight = 1
            v.pocket = pocket
        elif t == "ITEM_CLASSIFIED":
            item_seq = ev.item_seq  # type: ignore[attr-defined]
            cls = ev.classification.value if hasattr(ev.classification, "value") else str(ev.classification)  # type: ignore[attr-defined]
            if item_seq not in v.inspected_item_seqs or item_seq in self._classified:
                v.protocol_inconsistent = True
            else:
                self._classified.add(item_seq)
                if cls == "PASS":
                    v.pass_count += 1
                elif cls == "REJECT":
                    v.reject_count += 1
                else:
                    v.unknown_count += 1
                    v.protocol_inconsistent = True
            for it in v.items:
                if it["item_seq"] == item_seq:
                    it["classification"] = cls
                    it["classification_reason"] = getattr(ev, "reason", None)
        elif t == "SERVO_ROUTE":
            item_seq = ev.item_seq  # type: ignore[attr-defined]
            route = ev.route.value if hasattr(ev.route, "value") else str(ev.route)  # type: ignore[attr-defined]
            state = ev.servo_state.value if hasattr(getattr(ev, "servo_state", None), "value") else getattr(ev, "servo_state", None)  # type: ignore[attr-defined]
            if item_seq not in v.inspected_item_seqs:
                v.protocol_inconsistent = True
            for it in v.items:
                if it["item_seq"] == item_seq:
                    it["route"] = route
                    it["servo_state"] = state
                    it["destination_confirmed"] = bool(getattr(ev, "destination_confirmed", False))
        elif t == "POCKET_EMPTY":
            v.pocket = ev.pocket  # type: ignore[attr-defined]
        elif t == "EXIT_CONFIRMED":
            pocket = ev.pocket  # type: ignore[attr-defined]
            item_seq = getattr(ev, "item_seq", None)
            if item_seq is not None:
                if (item_seq in v.inspected_item_seqs and item_seq not in v.exited_item_seqs
                        and self._seq_pocket.get(item_seq) == pocket):
                    v.exited_item_seqs.append(item_seq)
                    v.exited_pockets.append(pocket)
                    for it in v.items:
                        if it["item_seq"] == item_seq:
                            it["exit_detected"] = True
                    if self._pending_item_seq == item_seq:
                        self._pending_item_seq = None
                        self._pending_pocket = None
                        v.in_flight = 0
                    if self._draining:
                        v.final_drain_completed = True
                else:
                    v.protocol_inconsistent = True
                v.exits = len(v.exited_item_seqs)
            elif pocket in v.inspected_pockets and pocket not in v.exited_pockets:
                v.exited_pockets.append(pocket)
                if self._pending_pocket == pocket:
                    self._pending_pocket = None
                    v.in_flight = 0
                if self._draining:
                    v.final_drain_completed = True
            else:
                v.protocol_inconsistent = True
            if item_seq is None:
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
            v.homed = False  # F2: re-home is mandatory after any fault reset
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
            self._apply_homed(getattr(ev, "homed", None))
            self.last_fault_code = getattr(ev, "fault", None)
        elif t == "PROTOCOL_ERROR":
            pass  # surfaced as a protocol warning by the service
        # SENSOR_RAW / CAL_RESULT / FEELER_TRIP: recorded elsewhere, no counts
