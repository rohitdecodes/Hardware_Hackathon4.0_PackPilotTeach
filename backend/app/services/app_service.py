from __future__ import annotations

import asyncio
import json
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import func, select

from app.core.config import settings
from app.db.database import init_db
from app.db.database import SORT_PROFILE_FIELDS
from app.db.models import Batch, DeviceEvent, FaultEvent, ItemCycle, ItemEvent, Product
from app.schemas.protocol import (
    BatchStartCommand, Event, GateClosedConfirmCommand, GateOpenConfirmCommand,
    HomeCommand, MachineState, PurgeCommand, ResetFaultCommand,
)
from app.services.batch_rules import derive_outcomes, summarize_outcomes, validate_pass
from app.services.device import DeviceStateView, DeviceTransport, HardwareNotAvailableInPhase1
from app.services.ws_hub import WsHub
from app.simulator.simulator import SCENARIOS, SimulatorTransport


# F2: batches that still need operator resolution (never CREATED, which is a
# harmless draft that survives disconnect and still requires gate-open + home + begin).
UNRESOLVED_RESULTS = ("RUNNING", "GATE_CLOSE_REQUIRED", "DRAINING", "PAUSED", "FAULT")
LIVE_RESULTS = ("RUNNING", "GATE_CLOSE_REQUIRED", "DRAINING", "PAUSED")
# A batch record in one of these results is final: late device events are kept
# as raw device events (and a warning) but never change its record.
FINAL_RESULTS = ("PASS", "REJECT", "INCONSISTENT", "ABORTED", "CONNECTION_LOST")
# Device states in which the machine may be moving or running a batch.
ACTIVE_DEVICE_STATES = ("HOMING", "JOGGING", "RUNNING", "GATE_CLOSE_REQUIRED", "DRAIN_FINAL_ITEM")
# profile_id the final firmware reports for its compiled-in PROVISIONAL boot
# profile (provisional_profile.hpp); product profile ids are always >= 1.
FIRMWARE_PROVISIONAL_PROFILE_ID = 0
LINK_POLL_S = 0.05
PING_EVERY_S = 1.0
SNAPSHOT_EVERY_S = 1.0
DIAG_SNAPSHOT_EVERY_S = 0.25
SENSOR_STALE_S = 1.0


def _abort_record(b: "Batch") -> None:
    """End a batch as ABORTED (F2).

    The legacy ``result`` becomes ABORTED for compatibility; ``execution_status``
    stays FAULTED for a faulted batch and is ABORTED otherwise. An aborted batch
    is never quality-evaluated (never ALL_PASS). The fault reason is kept.
    """
    b.result = "ABORTED"
    if b.execution_status != "FAULTED":
        b.execution_status = "ABORTED"
    b.quality_status = "NOT_EVALUATED"
    b.ended_at = b.ended_at or _now()


def _connection_lost_record(b: "Batch") -> None:
    b.result = "CONNECTION_LOST"
    b.reject_reason = "UNRESOLVED_CONNECTION_LOST"
    b.ended_at = _now()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def iso_utc(dt: datetime | None) -> str | None:
    """F7: ISO-8601 with an explicit UTC offset (``+00:00``).

    Every timestamp is written as UTC; SQLite hands it back without tzinfo, so a
    naive value is UTC by construction and is labelled as such, never re-shifted.
    """
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat()


def product_dict(p: Product) -> dict:
    from app.services.profile_readiness import assess_profile

    from app.services.profile_readiness import assess_sort_profile

    profile = json.loads(p.profile_json or "{}")
    return {"id": p.id, "name": p.name, "sku": p.sku, "ring_id": p.ring_id,
            "profile_version": p.profile_version, "profile": profile,
            "calibration_status": p.calibration_status, "active": p.active,
            "readiness": assess_profile(profile),
            "sort_readiness": assess_sort_profile(profile)}


def profile_snapshot(p: Product) -> tuple[str, str]:
    """Canonical immutable snapshot + sha256 hash of a product profile."""
    import hashlib

    snap = {"product_id": p.id, "name": p.name, "sku": p.sku, "ring_id": p.ring_id,
            "profile_version": p.profile_version, "calibration_status": p.calibration_status,
            "profile": json.loads(p.profile_json or "{}")}
    canonical = json.dumps(snap, sort_keys=True, separators=(",", ":"))
    return canonical, hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def sort_snapshot(p: Product) -> tuple[str, str]:
    """Immutable sorting-config snapshot + hash for a batch."""
    import hashlib

    profile = json.loads(p.profile_json or "{}")
    snap = {k: profile.get(k) for k in SORT_PROFILE_FIELDS}
    snap["product_id"] = p.id
    snap["profile_version"] = p.profile_version
    canonical = json.dumps(snap, sort_keys=True, separators=(",", ":"))
    return canonical, hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def batch_dict(b: Batch) -> dict:
    return {"id": b.id, "lot_number": b.lot_number, "product_id": b.product_id,
            "profile_version": b.profile_version,
            "profile_snapshot": json.loads(b.profile_snapshot or "{}"),
            "profile_hash": b.profile_hash, "target": b.target,
            "inspected_count": b.inspected_count, "exit_count": b.exit_count,
            "in_flight": b.in_flight, "result": b.result, "reject_reason": b.reject_reason,
            "pass_count": getattr(b, "pass_count", 0), "reject_count": getattr(b, "reject_count", 0),
            "unknown_count": getattr(b, "unknown_count", 0),
            "execution_status": getattr(b, "execution_status", "UNRESOLVED"),
            "quality_status": getattr(b, "quality_status", "NOT_EVALUATED"),
            "sort_snapshot": json.loads(getattr(b, "sort_snapshot", "{}") or "{}"),
            "sort_hash": getattr(b, "sort_hash", None),
            "source": b.source, "scenario": b.scenario,
            "started_at": iso_utc(b.started_at),
            "ended_at": iso_utc(b.ended_at),
            "duration_ms": b.duration_ms,
            "gate_open_confirmed_at": iso_utc(b.gate_open_confirmed_at),
            "gate_closed_confirmed_at": iso_utc(b.gate_closed_confirmed_at),
            "final_drain_completed": b.final_drain_completed}


class PackPilotService:
    def __init__(self, db_path: Path | None = None, sim_delay_ms: int | None = None) -> None:
        self.engine, self.Session = init_db(db_path or settings.db_path)
        self.hub = WsHub()
        self.transport: DeviceTransport | None = None
        self.session_id = ""
        self.scenario = "normal"
        self._host_seq = 0
        self._driver: asyncio.Task | None = None
        self.sim_delay_ms = settings.sim_delay_ms if sim_delay_ms is None else sim_delay_ms
        self.protocol_warnings: list[str] = []
        self._seen_device_seqs: set[int] = set()
        self._last_source = "simulator"
        self.selected_port: str | None = None
        self.selected_baud: int = settings.serial_baud
        # Test/commissioning injection point: callable(port, baud) -> HardwareTransport
        self.hardware_factory = None
        # Hardware session: one link task owns every event read from the device.
        self._link_task: asyncio.Task | None = None
        # Commands awaiting their ACK. While > 0 the link task does not pump, so
        # events that follow an ACK are processed after the ACK's host-side effect
        # (e.g. the batch is RUNNING before its first item event is attributed).
        self._cmd_inflight = 0
        self.diag_on = False
        self.last_sensor: dict | None = None
        self._last_sensor_at: float | None = None
        self.last_fault: dict | None = None
        self.last_heartbeat: dict | None = None
        self.applied_profile: dict | None = None
        # The virtual device (firmware host build) identifies as a VIRTUAL board; it
        # can never commission a profile READY unless a test harness opts in.
        self.allow_virtual_commissioning = False

    # -- helpers --
    def _seq(self) -> int:
        self._host_seq += 1
        return self._host_seq

    @property
    def connected(self) -> bool:
        return bool(self.transport and self.transport.connected)

    @property
    def source(self) -> str:
        return self.transport.source if self.transport else self._last_source

    def _view(self) -> DeviceStateView:
        return self.transport.state_view() if self.transport else DeviceStateView()

    @property
    def device_state(self) -> str:
        # A transport whose link has dropped is not a device state anyone may act on.
        return self._view().state.value if self.connected else "DISCONNECTED"

    def snapshot(self) -> dict:
        d = self._view()
        active = None
        with self.Session() as s:
            b = s.scalar(select(Batch).where(Batch.result.in_(["RUNNING", "GATE_CLOSE_REQUIRED", "DRAINING", "PAUSED", "CREATED", "FAULT"])).order_by(Batch.id.desc()))
            active = batch_dict(b) if b else None
        link = getattr(self.transport, "link", None)
        return {"type": "snapshot", "source": self.source, "connected": self.connected,
                "state": self.device_state, "scenario": self.scenario,
                "pocket": d.pocket if self.transport else None, "homed": d.homed if self.transport else False,
                "inspected": d.inspected if self.transport else 0, "exits": d.exits if self.transport else 0,
                "in_flight": d.in_flight if self.transport else 0, "batch": active,
                "pass_count": d.pass_count if self.transport else 0,
                "reject_count": d.reject_count if self.transport else 0,
                "unknown_count": d.unknown_count if self.transport else 0,
                "items": d.items if self.transport else [],
                "device_id": d.device_id if self.transport else None,
                "fw": d.fw if self.transport else None,
                "board": d.board if self.transport else None,
                "hardware_revision": d.hardware_revision if self.transport else None,
                "protocol_version": d.protocol_version if self.transport else None,
                "capabilities": d.capabilities if self.transport else [],
                "port": self.selected_port, "baud": self.selected_baud,
                "heartbeat_healthy": link.heartbeat_healthy() if link is not None else None,
                "heartbeat_age_s": round(link.heartbeat_age_s(), 2) if link is not None and link.heartbeat_age_s() is not None else None,
                "diag_on": self.diag_on if self.connected else False,
                "heartbeat": self.last_heartbeat if self.connected else None,
                "sensors": self._sensor_snapshot(),
                "fault": self.last_fault if self.connected else None,
                "applied_profile": self.applied_profile if self.connected else None,
                "interlocks": self.interlocks(),
                "protocol_warnings": [*self.protocol_warnings,
                                      *[f"duplicate device seq {q} ignored" for q in getattr(self.transport, "duplicates_dropped", [])]][-10:]}

    def _sensor_snapshot(self) -> dict | None:
        if not self.connected or self.last_sensor is None or self._last_sensor_at is None:
            return None
        age = time.monotonic() - self._last_sensor_at
        return {**self.last_sensor, "age_s": round(age, 2), "stale": age > SENSOR_STALE_S or not self.diag_on}

    def device_identity(self) -> dict | None:
        if not self.connected:
            return None
        d = self._view()
        return {"source": self.source, "fw": d.fw, "device_id": d.device_id, "board": d.board}

    def interlocks(self) -> dict:
        """Why each machine control is (un)available, for the dashboard.

        Advisory only: the firmware re-checks every command and is the
        authority; these reasons explain, they never authorise anything.
        """
        d = self._view()
        connected = self.connected
        hw = connected and self.source == "hardware"
        caps = set(d.capabilities or []) if connected else set()
        state = self.device_state
        reasons: dict[str, list[str]] = {k: [] for k in ("home", "jog", "start", "reset", "diag", "apply_profile")}
        if not connected:
            for k in reasons:
                reasons[k].append("not_connected")
            return {k: {"allowed": False, "reasons": v} for k, v in reasons.items()}
        if hw and "motor_outputs" not in caps:
            for k in ("home", "jog", "start"):
                reasons[k].append("motor_outputs_disabled_by_safety_gate")
        if hw and "jog" not in caps:
            reasons["jog"].append("jog_not_supported_by_firmware")
        if not hw:
            reasons["jog"].append("jog_hardware_only")
            reasons["apply_profile"].append("apply_profile_hardware_only")
        if state == "FAULT" or (state == "PAUSED" and d.unresolved_fault):
            for k in ("home", "jog", "start"):
                reasons[k].append("fault_reset_required")
        if state in ACTIVE_DEVICE_STATES:
            for k in ("home", "jog", "start", "apply_profile"):
                reasons[k].append(f"device_busy:{state}")
        if hw and self.applied_profile is None and d.profile_id is None:
            for k in ("home", "jog"):
                reasons[k].append("profile_not_applied")
        if not d.homed:
            reasons["start"].append("not_homed")
        if state not in ("FAULT", "PAUSED"):
            reasons["reset"].append(f"nothing_to_reset:{state}")
        if hw and "fault_reset_verified" not in caps:
            reasons["reset"].append("hardware_fault_reset_unsupported")
        if hw and "diag_stream" not in caps:
            reasons["diag"].append("diag_stream_not_supported")
        return {k: {"allowed": not v, "reasons": v} for k, v in reasons.items()}

    async def _broadcast_state(self) -> None:
        await self.hub.broadcast(self.snapshot())

    # -- event persistence / processing --
    def _process_events(self, events: list[Event], batch_id: int | None = None) -> None:
        if not events:
            return
        mirror = getattr(self.transport, "mirror", None)
        with self.Session() as s:
            for ev in events:
                # duplicate device seq within session must not double-count
                if ev.seq in self._seen_device_seqs:
                    self.protocol_warnings.append(f"duplicate device seq {ev.seq} ignored")
                    continue
                self._seen_device_seqs.add(ev.seq)
                if ev.type == "SENSOR_RAW":
                    # Live diagnostics: newest sample in memory, never stored per sample.
                    self.last_sensor = json.loads(ev.model_dump_json(exclude_none=True))
                    self._last_sensor_at = time.monotonic()
                    continue
                if ev.type == "HB":
                    # Link health (SerialLink tracks its age) + latest reported gate / drift.
                    self.last_heartbeat = {k: getattr(ev, k, None) for k in ("gate_state", "home_drift", "uptime_s", "fault")}
                    continue
                s.add(DeviceEvent(session_id=self.session_id or "no-session", device_seq=ev.seq,
                                  event_type=ev.type, device_time_ms=ev.t, source=self.source,
                                  payload_json=ev.model_dump_json()))
                if ev.type == "PROTOCOL_ERROR":
                    self.protocol_warnings.append(f"device_protocol_error:{ev.code}")  # type: ignore[attr-defined]
                if ev.type in ("FAULT", "HOME_TIMEOUT"):
                    self.last_fault = {"code": getattr(ev, "code", "HOME_TIMEOUT"), "batch": getattr(ev, "batch", None),
                                       "pocket": getattr(ev, "pocket", None), "evidence": getattr(ev, "evidence", {}),
                                       "device_seq": ev.seq, "received_at": iso_utc(_now())}
                elif ev.type == "FAULT_RESET":
                    self.last_fault = None
                # Resolve the batch an event belongs to. Hardware: only by the batch
                # id the device put in the event, never by "whatever is active now".
                ev_batch = getattr(ev, "batch", None)
                b: Batch | None = None
                if batch_id is not None and self.source != "hardware":
                    b = s.get(Batch, batch_id)
                if b is None and ev_batch:
                    b = s.scalar(select(Batch).where(Batch.lot_number == ev_batch))
                if b is not None and b.result in FINAL_RESULTS:
                    # Late event for a batch whose record is final (e.g. an exit after an
                    # operator stop): kept as a raw device event, never rewrites the record.
                    self.protocol_warnings.append(f"late_event:{ev.type}:{b.lot_number}:{b.result}")
                    if ev.type in ("EXTRA_EXIT", "EXIT_CONFIRMED", "FAULT"):
                        s.add(ItemEvent(batch_id=b.id, device_seq=ev.seq, pocket=getattr(ev, "pocket", None),
                                        item_seq=getattr(ev, "item_seq", None), event_type=f"LATE_{ev.type}",
                                        pulse_ms=getattr(ev, "pulse_ms", None), flags_json=ev.model_dump_json()))
                    continue
                if (b is not None and mirror is not None and ev.type not in ("BATCH_START",)
                        and mirror.batch is not None and mirror.batch != b.lot_number):
                    self.protocol_warnings.append(f"foreign_batch_event:{ev.type}:{b.lot_number}")
                    continue
                if ev.type in ("INSPECT_PRESENT", "EXIT_CONFIRMED", "POCKET_EMPTY", "FEELER_TRIP", "NO_EXIT_TIMEOUT", "EXTRA_EXIT", "ITEM_CLASSIFIED", "SERVO_ROUTE"):
                    if b is not None:
                        s.add(ItemEvent(batch_id=b.id, device_seq=ev.seq, pocket=getattr(ev, "pocket", None),
                                        item_seq=getattr(ev, "item_seq", None),
                                        event_type=ev.type, pulse_ms=getattr(ev, "pulse_ms", None),
                                        flags_json=ev.model_dump_json()))
                        # Upsert the batch-scoped item cycle (inspect->classify->route->exit)
                        iseq = getattr(ev, "item_seq", None)
                        if iseq is not None and ev.type in ("INSPECT_PRESENT", "ITEM_CLASSIFIED", "SERVO_ROUTE", "EXIT_CONFIRMED"):
                            cyc = s.scalar(select(ItemCycle).where(ItemCycle.batch_id == b.id, ItemCycle.item_seq == iseq))
                            if cyc is None:
                                cyc = ItemCycle(batch_id=b.id, item_seq=iseq, pocket=getattr(ev, "pocket", 0) or 0)
                                s.add(cyc)
                            if ev.type == "INSPECT_PRESENT":
                                cyc.inspected_device_seq = ev.seq
                            elif ev.type == "ITEM_CLASSIFIED":
                                cyc.classification = ev.classification.value if hasattr(ev.classification, "value") else str(ev.classification)  # type: ignore[attr-defined]
                                cyc.classification_reason = getattr(ev, "reason", None)
                                cyc.classified_device_seq = ev.seq
                            elif ev.type == "SERVO_ROUTE":
                                cyc.route = ev.route.value if hasattr(ev.route, "value") else str(ev.route)  # type: ignore[attr-defined]
                                cyc.servo_state = ev.servo_state.value if hasattr(getattr(ev, "servo_state", None), "value") else getattr(ev, "servo_state", None)  # type: ignore[attr-defined]
                                cyc.destination_confirmed = bool(getattr(ev, "destination_confirmed", False))
                                cyc.route_device_seq = ev.seq
                            elif ev.type == "EXIT_CONFIRMED":
                                cyc.exit_detected = True
                                cyc.pulse_ms = getattr(ev, "pulse_ms", None)
                                cyc.dt_ms = getattr(ev, "dt_ms", None)
                                cyc.exit_device_seq = ev.seq
                if ev.type == "FAULT":
                    s.add(FaultEvent(batch_id=b.id if b else None, device_seq=ev.seq, code=ev.code,  # type: ignore[attr-defined]
                                     pocket=getattr(ev, "pocket", None), evidence_json=json.dumps(getattr(ev, "evidence", {}))))
                if ev.type in ("HOME_TIMEOUT",):
                    s.add(FaultEvent(batch_id=None, device_seq=ev.seq, code="HOME_TIMEOUT",
                                     evidence_json=json.dumps(getattr(ev, "evidence", {}) or {})))
                if b is not None:
                    d = self._view()
                    if self.transport is not None:
                        b.inspected_count, b.exit_count, b.in_flight = d.inspected, d.exits, d.in_flight
                        b.pass_count, b.reject_count, b.unknown_count = d.pass_count, d.reject_count, d.unknown_count
                    if ev.type == "GATE_CLOSE_REQUIRED":
                        b.result = "GATE_CLOSE_REQUIRED"
                    elif ev.type == "DRAIN_FINAL_ITEM":
                        b.result = "DRAINING"
                    elif ev.type == "BATCH_PASS":
                        check = self._validate_current(b)
                        if check.ok:
                            b.result = "PASS"
                        else:
                            b.result = "INCONSISTENT"
                            b.reject_reason = ",".join(check.reasons)
                        b.execution_status, b.quality_status = derive_outcomes(
                            terminal="BATCH_PASS", validation_ok=check.ok, pass_count=b.pass_count,
                            reject_count=b.reject_count, unknown_count=b.unknown_count, inspected=b.inspected_count)
                        if not check.ok:
                            b.execution_status = "UNRESOLVED"
                        b.ended_at = _now()
                        b.duration_ms = ev.duration_ms  # type: ignore[attr-defined]
                        b.final_drain_completed = bool(d and d.final_drain_completed)
                    elif ev.type == "BATCH_REJECT":
                        # Wire event retained for compatibility. A validated
                        # completed-with-rejects batch is COMPLETED, not a fault;
                        # an unvalidated reject is UNRESOLVED.
                        check = self._validate_current(b)
                        b.result = "REJECT"
                        b.reject_reason = ev.reason  # type: ignore[attr-defined]
                        b.execution_status, b.quality_status = derive_outcomes(
                            terminal="BATCH_REJECT", validation_ok=check.ok, pass_count=b.pass_count,
                            reject_count=b.reject_count, unknown_count=b.unknown_count, inspected=b.inspected_count)
                        b.ended_at = _now()
                        b.duration_ms = ev.duration_ms  # type: ignore[attr-defined]
                    elif ev.type == "FAULT":
                        if b.result not in ("PASS", "REJECT"):
                            b.result = "FAULT" if self.device_state == "FAULT" else "PAUSED"
                            b.reject_reason = ev.code  # type: ignore[attr-defined]
                            if b.execution_status == "UNRESOLVED":
                                b.execution_status = "FAULTED" if self.device_state == "FAULT" else "UNRESOLVED"
            s.commit()

    def _validate_current(self, b: Batch):
        d = self._view()
        use_seq = bool(d.inspected_item_seqs)
        return validate_pass(
            homed=d.homed, profile_valid=d.profile_valid, target=b.target,
            inspected=d.inspected, exits=d.exits,
            inspected_pockets=d.inspected_pockets, exited_pockets=d.exited_pockets,
            inspected_item_seqs=d.inspected_item_seqs if use_seq else None,
            exited_item_seqs=d.exited_item_seqs if use_seq else None,
            pass_count=d.pass_count, reject_count=d.reject_count, unknown_count=d.unknown_count,
            gate_open_confirmed=b.gate_open_confirmed_at is not None,
            gate_closed_confirmed=b.gate_closed_confirmed_at is not None,
            final_drain_completed=d.final_drain_completed, in_flight=d.in_flight,
            unresolved_fault=d.unresolved_fault, protocol_inconsistent=d.protocol_inconsistent,
        )

    # -- device operations --
    def _make_hardware_transport(self, port: str | None, baud: int | None):
        if self.hardware_factory is not None:
            return self.hardware_factory(port, baud or settings.serial_baud)
        if not port:
            raise ValueError("serial_port_required_for_hardware")
        from app.services.hardware import HardwareTransport
        from app.services.pyserial_stream import PySerialStream
        from app.services.serial_link import SerialConfig

        cfg = SerialConfig(port=port, baud=baud or settings.serial_baud)
        return HardwareTransport(PySerialStream(port, cfg.baud), cfg)

    async def connect(self, mode: str, scenario: str = "normal", port: str | None = None,
                      baud: int | None = None) -> dict:
        if mode not in ("simulator", "hardware"):
            raise ValueError(f"unknown mode: {mode}")
        if scenario not in SCENARIOS:
            raise ValueError(f"unknown scenario: {scenario}")
        if self.connected:
            if self.source == mode:
                return self.snapshot()
            raise RuntimeError("disconnect_current_source_first")  # never switch silently
        # F2: no device is connected, so any unresolved batch belongs to a previous
        # session that ended without a clean disconnect (backend restart, link loss).
        # Apply the disconnect rules now; CREATED drafts are preserved.
        self._resolve_orphaned_batches()
        self.scenario = scenario if mode == "simulator" else "normal"
        self._last_source = mode
        self.session_id = uuid.uuid4().hex[:12]
        self._seen_device_seqs = set()
        if mode == "simulator":
            self.selected_port = None
            self.transport = SimulatorTransport(scenario=scenario)
            events = await self.transport.connect()
            self._process_events(events)
        else:
            transport = self._make_hardware_transport(port, baud)
            self.transport = transport
            self.selected_port = port
            if baud:
                self.selected_baud = baud
            self.session_id = getattr(transport, "session_id", self.session_id) or self.session_id
            # S4 handshake: HELLO -> ACK + DEVICE_READY, protocol v1 check.
            # U8 (H2): a hardware session exists only after a completed handshake. Any
            # failure (no ACK in time, link error, refusal) leaves no transport behind,
            # so a port that opens but never answers is never "connected hardware" and
            # can never commission a profile READY or run a batch.
            from app.schemas.protocol import HelloCommand

            try:
                await transport.connect()
                self.session_id = getattr(transport, "session_id", self.session_id) or self.session_id
                ack, events = await transport.send(HelloCommand(seq=self._seq()))
            except Exception as e:  # noqa: BLE001 - CommandTimeout, SerialDisconnected, OS errors
                await self._drop_unconfirmed_transport(transport)
                raise RuntimeError(f"hardware_handshake_failed:{e}") from e
            ready = [e for e in events if e.type == "DEVICE_READY"]
            if not ack.ok or not ready:
                await self._drop_unconfirmed_transport(transport)
                raise RuntimeError("hardware_handshake_failed")
            if ready[0].protocol_version is not None and ready[0].protocol_version != 1:  # type: ignore[attr-defined]
                await self._drop_unconfirmed_transport(transport)
                raise RuntimeError("protocol_version_mismatch")
            self.diag_on = False
            self.last_sensor = self._last_sensor_at = None
            self.last_fault = None
            self.last_heartbeat = None
            self.applied_profile = None
            if getattr(ready[0], "profile_id", None) == FIRMWARE_PROVISIONAL_PROFILE_ID:
                # The firmware booted with its compiled-in PROVISIONAL defaults
                # (supervised HOME / JOG only; it refuses BATCH_START with them).
                self.applied_profile = {"product_id": None, "profile_version": 0,
                                        "calibration_status": "PROVISIONAL_FIRMWARE_DEFAULTS", "applied_at": None}
            self._pump_hardware()
            # A device found moving or mid-batch belongs to a host session that is
            # gone (its batch was just marked CONNECTION_LOST): stop it first.
            if ready[0].state.value in ACTIVE_DEVICE_STATES:  # type: ignore[attr-defined]
                from app.schemas.protocol import BatchStopCommand

                self.protocol_warnings.append(f"device_active_on_connect:{ready[0].state.value}:stopped")  # type: ignore[attr-defined]
                try:
                    await self._send(BatchStopCommand(seq=self._seq(), batch=transport.mirror.batch or "-"))
                except Exception as e:  # noqa: BLE001 - reported, the operator sees the state
                    self.protocol_warnings.append(f"stop_on_connect_failed:{e}")
            self._link_task = asyncio.create_task(self._link_loop())
        await self._broadcast_state()
        return self.snapshot()

    # -- hardware session pump --
    def _pump_hardware(self) -> list[Event]:
        """Persist + account every event read from the device since the last pump."""
        take = getattr(self.transport, "take_unprocessed", None)
        if take is None:
            return []
        events = take()
        if events:
            self._process_events(events)
        return events

    async def _link_loop(self) -> None:
        """The single consumer of a hardware session.

        Drains device events continuously (idle, homing, running, faulted) so
        heartbeat, diagnostics, faults and late events are persisted and
        broadcast live; pings the firmware watchdog; detects link loss.
        """
        last_ping = last_snapshot = 0.0
        try:
            while self.transport is not None and getattr(self.transport, "source", "") == "hardware":
                transport = self.transport
                if not transport.connected:
                    await self._handle_link_lost(getattr(getattr(transport, "link", None), "disconnect_reason", None))
                    return
                events = self._pump_hardware() if self._cmd_inflight == 0 else []
                # Telemetry (HB, SENSOR_RAW) reaches the dashboard through the
                # periodic snapshot (heartbeat age, latest sensor sample); only
                # machine events are pushed one by one.
                significant = [e for e in events if e.type not in ("HB", "SENSOR_RAW")]
                if significant:
                    await self._broadcast_events(significant)
                    await self._broadcast_state()
                    last_snapshot = time.monotonic()
                now = time.monotonic()
                caps = self._view().capabilities or []
                if "host_watchdog" in caps and now - last_ping >= PING_EVERY_S:
                    last_ping = now
                    from app.schemas.protocol import PingCommand

                    try:
                        ack, _ = await transport.send(PingCommand(seq=self._seq()))
                        if not ack.ok:
                            self.protocol_warnings.append(f"ping_rejected:{ack.err}")
                    except Exception as e:  # noqa: BLE001 - link loss is detected above next pass
                        self.protocol_warnings.append(f"ping_failed:{e}")
                if now - last_snapshot >= (DIAG_SNAPSHOT_EVERY_S if self.diag_on else SNAPSHOT_EVERY_S):
                    last_snapshot = now
                    await self._broadcast_state()  # heartbeat age / staleness stay live
                await asyncio.sleep(LINK_POLL_S)
        except asyncio.CancelledError:
            raise

    async def _handle_link_lost(self, reason: str | None) -> None:
        """USB unplugged / port error: the same rules as an operator disconnect."""
        self.protocol_warnings.append(f"link_lost:{reason}")
        self._pump_hardware()
        await self._stop_driver()
        with self.Session() as s:
            for b in s.scalars(select(Batch).where(Batch.result.in_(LIVE_RESULTS))):
                _connection_lost_record(b)
            for fb in s.scalars(select(Batch).where(Batch.result == "FAULT")):
                _abort_record(fb)
            s.commit()
        if self.transport is not None:
            try:
                await self.transport.disconnect()
            except Exception:  # noqa: BLE001
                pass
        self.transport = None
        self.selected_port = None
        self._link_task = None
        await self._broadcast_state()

    async def _stop_link_task(self) -> None:
        task, self._link_task = self._link_task, None
        if task is not None and not task.done() and task is not asyncio.current_task():
            task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):  # noqa: BLE001
                pass

    async def _drop_unconfirmed_transport(self, transport) -> None:
        """Close a hardware transport whose handshake did not complete and forget it."""
        try:
            await transport.disconnect()
        except Exception:  # noqa: BLE001 - closing a half-open port must not mask the cause
            pass
        self.transport = None
        self.selected_port = None

    def _resolve_orphaned_batches(self) -> None:
        with self.Session() as s:
            for b in s.scalars(select(Batch).where(Batch.result.in_(UNRESOLVED_RESULTS))):
                if b.result == "FAULT":
                    _abort_record(b)
                else:
                    _connection_lost_record(b)
            s.commit()

    async def disconnect(self) -> dict:
        await self._stop_link_task()
        await self._stop_driver()
        self._pump_hardware()
        # A live batch losing its device is unresolved, never PASS/resumed
        with self.Session() as s:
            b = s.scalar(select(Batch).where(
                Batch.result.in_(LIVE_RESULTS)
            ).order_by(Batch.id.desc()))
            if b is not None and self.connected:
                _connection_lost_record(b)
            # F2: a FAULT batch cannot be reset once its device is gone: end it as
            # ABORTED (execution stays FAULTED, fault reason kept). CREATED is kept.
            for fb in s.scalars(select(Batch).where(Batch.result == "FAULT")):
                _abort_record(fb)
            s.commit()
        if self.transport:
            await self.transport.disconnect()
        self.transport = None
        self.selected_port = None
        await self._broadcast_state()
        return self.snapshot()

    async def _send(self, cmd, batch_id: int | None = None, on_ack=None):
        """Send a command and process the events that arrived with its ACK.

        `on_ack` records what the accepted command means for the host record
        (e.g. the operator's gate-close confirmation). It runs after a positive
        ACK and before those events, matching the wire order: a device (or the
        fake-serial device) may report DRAIN_FINAL_ITEM … BATCH_PASS together
        with the ACK, and they must be judged with the confirmation already
        recorded, and must not be overwritten afterwards (U8).
        """
        if not self.transport:
            raise RuntimeError("not_connected")
        self._cmd_inflight += 1
        try:
            ack, events = await self.transport.send(cmd)
        finally:
            self._cmd_inflight -= 1
        if ack.ok and on_ack is not None:
            on_ack()
        if hasattr(self.transport, "take_unprocessed"):
            # Hardware: everything read so far, through the single event queue.
            processed = self._pump_hardware()
        else:
            processed = events
            if ack.ok:
                self._process_events(events, batch_id=batch_id)
        if ack.ok or processed:
            await self._broadcast_events(processed)
            await self._broadcast_state()
        return ack, events

    async def _broadcast_events(self, events: list[Event]) -> None:
        for ev in events:
            await self.hub.broadcast({"type": "event", "source": self.source,
                                      "event_type": ev.type, "payload": json.loads(ev.model_dump_json())})

    async def home(self):
        # F2: never home (move the wheel) out of an unresolved fault; the operator
        # must clear the cause and reset first. Enforced here as well as on the
        # device, because hardware firmware behaviour is not yet defined.
        v = self._view()
        if self.transport and (v.state == MachineState.FAULT
                               or (v.state == MachineState.PAUSED and v.unresolved_fault)):
            raise RuntimeError("fault_reset_required")
        ack, _ = await self._send(HomeCommand(seq=self._seq()))
        if not ack.ok:
            raise RuntimeError(ack.err or "home_rejected")
        return self.snapshot()

    async def reset(self):
        if not self.transport:
            raise RuntimeError("not_connected")
        if self.source == "hardware" and "fault_reset_verified" not in (self._view().capabilities or []):
            # Only firmware that checks the recovery conditions itself (IR2 clear,
            # feeler clear, home switch released) advertises fault_reset_verified.
            # Older builds (T1) cleared a fault on request: never send them a reset.
            raise RuntimeError("hardware_fault_reset_unsupported")
        ack, _ = await self._send(ResetFaultCommand(seq=self._seq()))
        if not ack.ok:
            raise RuntimeError(ack.err or "reset_rejected")
        # Reset ends the faulted / paused batch; it never restarts or resumes it.
        with self.Session() as s:
            b = s.scalar(select(Batch).where(Batch.result.in_(["FAULT", "PAUSED"])).order_by(Batch.id.desc()))
            if b:
                _abort_record(b)
                s.commit()
        await self._broadcast_state()
        return self.snapshot()

    async def jog(self, pockets: int) -> dict:
        """Bounded commissioning move (hardware). The firmware enforces the bound,
        the motor gate, the state and the applied profile; this only forwards."""
        from app.schemas.protocol import JogCommand

        if not self.transport:
            raise RuntimeError("not_connected")
        if self.source != "hardware":
            raise RuntimeError("jog_hardware_only")
        if not isinstance(pockets, int) or pockets == 0 or not -8 <= pockets <= 8:
            raise ValueError("invalid_pockets")
        ack, _ = await self._send(JogCommand(seq=self._seq(), pockets=pockets))
        if not ack.ok:
            raise RuntimeError(ack.err or "jog_rejected")
        return self.snapshot()

    async def set_diag(self, on: bool) -> dict:
        from app.schemas.protocol import DiagStreamCommand

        if not self.transport:
            raise RuntimeError("not_connected")
        ack, _ = await self._send(DiagStreamCommand(seq=self._seq(), on=bool(on)))
        if not ack.ok:
            raise RuntimeError(ack.err or "diag_stream_rejected")
        self.diag_on = bool(on)
        if not on:
            self.last_sensor = self._last_sensor_at = None
        await self._broadcast_state()
        return self.snapshot()

    async def apply_profile(self, product_id: int) -> dict:
        """Send a product's machine parameters to the device for commissioning.

        Allowed for a profile whose values are complete and valid even when they
        are still PROVISIONAL, because homing/JOG are needed to measure them.
        It never makes the profile READY, and batches still require READY.
        """
        from app.schemas.protocol import SetProfileCommand
        from app.services.machine_profile import build_set_profile

        if not self.transport:
            raise RuntimeError("not_connected")
        if self.source != "hardware":
            raise RuntimeError("apply_profile_hardware_only")
        with self.Session() as s:
            p = s.get(Product, product_id)
            if p is None:
                raise LookupError("product_not_found")
            profile = json.loads(p.profile_json or "{}")
            payload = build_set_profile(profile, profile_id=p.id, profile_version=p.profile_version)
            meta = {"product_id": p.id, "profile_version": p.profile_version,
                    "calibration_status": p.calibration_status}
        ack, _ = await self._send(SetProfileCommand(seq=self._seq(), profile=payload))
        if not ack.ok:
            raise RuntimeError(f"set_profile_rejected:{ack.err}")
        self.applied_profile = {**meta, "applied_at": iso_utc(_now())}
        await self._broadcast_state()
        return self.snapshot()

    async def purge(self):
        # gate-closed for purge first if device state allows (operator confirm in UI flow)
        ack, _ = await self._send(GateClosedConfirmCommand(seq=self._seq(), batch="PURGE"))
        ack, _ = await self._send(PurgeCommand(seq=self._seq()))
        if not ack.ok:
            raise RuntimeError(ack.err or "purge_rejected")
        return self.snapshot()

    # -- driver --
    async def _stop_driver(self) -> None:
        if self._driver and not self._driver.done():
            self._driver.cancel()
            try:
                await self._driver
            except asyncio.CancelledError:
                pass
        self._driver = None

    async def _start_driver(self, batch_id: int) -> None:
        """Simulator only: step the simulator for one batch.

        Exactly one driver exists at a time (a previous one is stopped first).
        Hardware has no per-batch driver: the session link task is the single
        consumer of device events and attributes them by batch id.
        """
        await self._stop_driver()
        if self.source == "hardware":
            return
        self._driver = asyncio.create_task(self._drive(batch_id))

    async def _drive(self, batch_id: int) -> None:
        try:
            while self.transport and self.transport.connected:
                events = self.transport.poll_events()
                if events:
                    self._process_events(events, batch_id=batch_id)
                    await self._broadcast_events(events)
                    await self._broadcast_state()
                state = self.device_state
                if state in ("GATE_CLOSE_REQUIRED", "BATCH_COMPLETE", "FAULT", "PAUSED", "READY"):
                    break
                with self.Session() as s:
                    b = s.get(Batch, batch_id)
                    if b is None or b.result not in LIVE_RESULTS:
                        break  # the batch ended (stop, terminal event): this driver is done
                await asyncio.sleep(max(self.sim_delay_ms, 1) / 1000)
        except asyncio.CancelledError:
            raise

    # -- batches --
    def create_batch(self, product_id: int, target: int, lot_number: str | None, gate_open_confirmed: bool, scenario: str) -> Batch:
        if scenario not in SCENARIOS:
            raise ValueError(f"unknown scenario: {scenario}")
        with self.Session() as s:
            p = s.get(Product, product_id)
            if p is None:
                raise LookupError("product_not_found")
            if not p.active:
                raise ValueError("product_inactive")
            open_batch = s.scalar(select(Batch).where(Batch.result.in_(UNRESOLVED_RESULTS)).order_by(Batch.id.desc()))
            if open_batch is not None:
                # F2: resolve the previous batch (finish, reset or disconnect) first.
                raise RuntimeError(f"unresolved_batch:{open_batch.lot_number}:{open_batch.result}")
            src = self.source
            if src == "hardware" and p.calibration_status != "READY":
                # SIMULATION_ONLY / NOT_CALIBRATED / INVALID / STALE never run hardware
                raise ValueError(f"hardware_profile_not_ready:{p.calibration_status}")
            if src == "hardware":
                from app.services.profile_readiness import assess_profile

                check = assess_profile(json.loads(p.profile_json or "{}"))
                if not check["ready"]:
                    # A READY status from an older schema (e.g. boolean levels) is not enough.
                    raise ValueError(f"hardware_profile_not_ready:{check['status']}")
            lot = lot_number or f"{'HW' if src == 'hardware' else 'SIM'}-{uuid.uuid4().hex[:6].upper()}"
            snap, snap_hash = profile_snapshot(p)
            s_snap, s_hash = sort_snapshot(p)
            b = Batch(lot_number=lot, product_id=p.id, profile_version=p.profile_version,
                      profile_snapshot=snap, profile_hash=snap_hash, sort_snapshot=s_snap, sort_hash=s_hash,
                      target=target,
                      # F3: record the scenario the simulator device actually runs (chosen at connect).
                      # The request field is still validated but never recorded in its place.
                      source=src, scenario=self.scenario if src == "simulator" else "normal", result="CREATED")
            if gate_open_confirmed:
                b.gate_open_confirmed_at = _now()
            s.add(b)
            s.commit()
            s.refresh(b)
            return b

    async def gate_open_confirm(self, batch_id: int) -> dict:
        with self.Session() as s:
            b = s.get(Batch, batch_id)
            if b is None:
                raise LookupError("batch_not_found")
            lot = b.lot_number
        if not self.transport:
            raise RuntimeError("not_connected")
        self.transport.set_scenario(self.scenario)  # device scenario chosen at connect
        ack, _ = await self._send(GateOpenConfirmCommand(seq=self._seq(), batch=lot), batch_id=batch_id)
        if not ack.ok:
            raise RuntimeError(ack.err or "gate_open_rejected")
        with self.Session() as s:
            b = s.get(Batch, batch_id)
            b.gate_open_confirmed_at = _now()  # type: ignore[union-attr]
            if b.source == "simulator":  # type: ignore[union-attr]
                b.scenario = self.scenario  # type: ignore[union-attr]  # F3: the scenario applied here
            s.commit()
        await self._broadcast_state()
        return self.get_batch(batch_id)

    async def begin_batch(self, batch_id: int) -> dict:
        """Start a CREATED batch on the device: all or nothing.

        Everything that can be checked is checked before the device is told
        anything. The record becomes RUNNING only when the device accepts
        BATCH_START (inside the ACK handler, before the events that came with
        it). Any refusal leaves the draft CREATED; an unconfirmed start (no ACK)
        stops the device and ends the draft as ABORTED, never RUNNING.
        """
        from app.schemas.protocol import BatchStopCommand, SetProfileCommand
        from app.services.machine_profile import build_set_profile
        from app.services.profile_readiness import assess_profile, assess_sort_profile
        from app.services.serial_link import CommandTimeout

        with self.Session() as s:
            b = s.get(Batch, batch_id)
            if b is None:
                raise LookupError("batch_not_found")
            if b.gate_open_confirmed_at is None:
                raise RuntimeError("gate_open_not_confirmed")
            # F2: only a CREATED draft can begin; an ended, faulted or aborted batch is
            # never restarted or resumed through begin.
            if b.result != "CREATED":
                raise RuntimeError(f"batch_not_startable:{b.result}")
            other = s.scalar(select(Batch).where(Batch.result.in_(UNRESOLVED_RESULTS), Batch.id != batch_id))
            if other is not None:
                raise RuntimeError(f"unresolved_batch:{other.lot_number}:{other.result}")
            if not self.connected:
                raise RuntimeError("not_connected")
            # Host-side homing requirement (re-home is mandatory after any fault reset).
            if not self._view().homed:
                raise RuntimeError("not_homed")
            lot, target, pid = b.lot_number, b.target, b.product_id
            snap = json.loads(b.profile_snapshot or "{}")
            machine_profile = None
            if self.source == "hardware":
                # A draft keeps the snapshot it was created with; it may only start while that
                # exact version is still the commissioned (READY) one. A STALE / re-versioned
                # profile needs a new batch, never the superseded READY.
                p = s.get(Product, pid)
                status = p.calibration_status if p else "MISSING"
                if status != "READY":
                    raise ValueError(f"hardware_profile_not_ready:{status}")
                if p.profile_version != snap.get("profile_version"):
                    raise ValueError(f"profile_changed_since_batch_created:v{snap.get('profile_version')}:v{p.profile_version}")
                profile = dict(snap.get("profile") or {})
                check = assess_profile(profile)
                if not check["ready"]:
                    raise ValueError(f"profile_not_measured:missing={','.join(check['missing'])}"
                                     f":invalid={','.join(check['invalid'])}:unrecorded={','.join(check['unrecorded'])}")
                sort_check = assess_sort_profile(profile)
                if sort_check["sort_enabled"] and not sort_check["ready"]:
                    raise ValueError(f"sort_profile_not_measured:missing={','.join(sort_check['missing'])}"
                                     f":invalid={','.join(sort_check['invalid'])}")
                if len(lot) > 40 or not lot.isascii() or not lot.isprintable():
                    raise ValueError("lot_number_not_device_compatible:max_40_printable_ascii")
                machine_profile = build_set_profile(profile, profile_id=pid, profile_version=int(snap.get("profile_version") or 1))

        if machine_profile is not None:
            try:
                ack, _ = await self._send(SetProfileCommand(seq=self._seq(), profile=machine_profile))
            except Exception as e:  # noqa: BLE001 - timeout / link loss: nothing started
                raise RuntimeError(f"set_profile_failed:{e}") from e
            if not ack.ok:
                raise RuntimeError(f"set_profile_rejected:{ack.err}")
            self.applied_profile = {"product_id": pid, "profile_version": snap.get("profile_version"),
                                    "calibration_status": "READY", "applied_at": iso_utc(_now())}

        def mark_running() -> None:
            with self.Session() as s:
                b = s.get(Batch, batch_id)
                b.result = "RUNNING"  # type: ignore[union-attr]
                b.started_at = _now()  # type: ignore[union-attr]
                s.commit()

        try:
            ack, _ = await self._send(BatchStartCommand(seq=self._seq(), batch=lot, target=target, profile_id=pid),
                                      batch_id=batch_id, on_ack=mark_running)
        except CommandTimeout as e:
            # The device may or may not have started: stop it, never leave RUNNING.
            try:
                await self._send(BatchStopCommand(seq=self._seq(), batch=lot), batch_id=batch_id)
            except Exception:  # noqa: BLE001
                pass
            with self.Session() as s:
                b = s.get(Batch, batch_id)
                _abort_record(b)  # type: ignore[arg-type]
                b.reject_reason = "BATCH_START_UNCONFIRMED"  # type: ignore[union-attr]
                s.commit()
            await self._broadcast_state()
            raise RuntimeError(f"batch_start_unconfirmed:{e}") from e
        except Exception as e:  # noqa: BLE001 - link loss before any ACK: nothing started
            raise RuntimeError(f"batch_start_failed:{e}") from e
        if not ack.ok:
            raise RuntimeError(ack.err or "batch_start_rejected")
        await self._start_driver(batch_id)
        await self._broadcast_state()
        return self.get_batch(batch_id)

    async def gate_closed_confirm(self, batch_id: int) -> dict:
        with self.Session() as s:
            b = s.get(Batch, batch_id)
            if b is None:
                raise LookupError("batch_not_found")
            lot = b.lot_number

        def record_gate_closed() -> None:
            with self.Session() as s:
                b = s.get(Batch, batch_id)
                b.gate_closed_confirmed_at = _now()  # type: ignore[union-attr]
                b.result = "DRAINING"  # type: ignore[union-attr]
                s.commit()

        ack, _ = await self._send(GateClosedConfirmCommand(seq=self._seq(), batch=lot), batch_id=batch_id,
                                  on_ack=record_gate_closed)
        if not ack.ok:
            raise RuntimeError(ack.err or "gate_closed_rejected")
        await self._start_driver(batch_id)
        await self._broadcast_state()
        return self.get_batch(batch_id)

    async def stop_batch(self, batch_id: int) -> dict:
        current = self.get_batch(batch_id)
        if current["result"] not in ("CREATED", *UNRESOLVED_RESULTS):
            # F2: an ended batch keeps its final record (a PASS is never rewritten as ABORTED).
            raise RuntimeError(f"batch_not_active:{current['result']}")
        await self._stop_driver()
        lot = current["lot_number"]
        if self.transport and self.connected:
            # Ask the device to stop at a safe boundary; local record is
            # still marked ABORTED even if the device already stopped.
            from app.schemas.protocol import BatchStopCommand

            try:
                await self._send(BatchStopCommand(seq=self._seq(), batch=lot), batch_id=batch_id)
            except Exception:  # noqa: BLE001 - stop record must still persist
                pass
        with self.Session() as s:
            b = s.get(Batch, batch_id)
            if b is None:
                raise LookupError("batch_not_found")
            _abort_record(b)
            s.commit()
        await self._broadcast_state()
        return self.get_batch(batch_id)

    async def resume_batch(self, batch_id: int) -> dict:
        with self.Session() as s:
            b = s.get(Batch, batch_id)
            if b is None:
                raise LookupError("batch_not_found")
            if b.result not in ("PAUSED",):
                raise RuntimeError("not_resumable")
        # No auto-resume: this is the explicit operator action endpoint.
        # Simulator RESUME only succeeds when no unresolved fault.
        from app.schemas.protocol import ResumeCommand
        ack, _ = await self._send(ResumeCommand(seq=self._seq(), batch=self.get_batch(batch_id)["lot_number"]), batch_id=batch_id)
        if not ack.ok:
            raise RuntimeError(ack.err or "not_resumable")
        with self.Session() as s:
            b = s.get(Batch, batch_id)
            b.result = "RUNNING"  # type: ignore[union-attr]
            s.commit()
        await self._start_driver(batch_id)
        return self.get_batch(batch_id)

    def commission_product(self, product_id: int, technician: str, evidence_note: str, confirmed: bool) -> dict:
        """Mark a profile READY only with measured values + explicit confirmation."""
        from app.services.profile_readiness import assess_profile

        # Release hardening (H2): READY attests measurements on the physical machine, so it
        # is only granted while a hardware device is connected. The simulator (or no device)
        # can never mark a profile READY, whatever values were entered.
        if not self.connected:
            raise RuntimeError("commissioning_requires_connected_hardware:not_connected")
        if self.source != "hardware":
            raise RuntimeError(f"commissioning_requires_connected_hardware:{self.source}")
        ident = self.device_identity() or {}
        if str(ident.get("board") or "").upper().startswith("VIRTUAL") and not self.allow_virtual_commissioning:
            # The firmware host build is a simulation: it can never attest a measurement.
            raise RuntimeError("commissioning_requires_physical_hardware:virtual_board")
        if not confirmed:
            raise ValueError("technician_confirmation_required")
        if not technician.strip() or not evidence_note.strip():
            raise ValueError("commissioning_evidence_required")
        with self.Session() as s:
            p = s.get(Product, product_id)
            if p is None:
                raise LookupError("product_not_found")
            profile = json.loads(p.profile_json or "{}")
            check = assess_profile(profile)
            if not check["ready"]:
                raise ValueError(f"profile_not_measured:missing={','.join(check['missing'])}:invalid={','.join(check['invalid'])}"
                                 f":unrecorded={','.join(check.get('unrecorded', []))}")
            from app.services.profile_readiness import assess_sort_profile

            sort_check = assess_sort_profile(profile)
            if sort_check["sort_enabled"] and not sort_check["ready"]:
                raise ValueError(f"sort_profile_not_measured:missing={','.join(sort_check['missing'])}"
                                 f":invalid={','.join(sort_check['invalid'])}:unrecorded={','.join(sort_check['unrecorded'])}")
            profile["commissioned_at"] = _now().isoformat()
            profile["commissioned_by"] = technician
            profile["commissioning_evidence"] = evidence_note
            profile["commissioned_device"] = {k: ident.get(k) for k in ("device_id", "fw", "board")}
            p.profile_json = json.dumps(profile)
            p.calibration_status = "READY"
            s.commit()
            s.refresh(p)
            return product_dict(p)

    def diagnostics(self) -> dict:
        snap = self.snapshot()
        link = getattr(self.transport, "link", None)
        snap["diagnostics"] = {
            "disconnect_reason": getattr(link, "disconnect_reason", None),
            "serial_errors": list(getattr(link, "serial_errors", []) or [])[-10:],
            "link_protocol_warnings": list(getattr(link, "protocol_warnings", []) or [])[-10:],
            "heartbeat_age_s": link.heartbeat_age_s() if link is not None else None,
            "session_id": self.session_id,
        }
        return snap

    # -- queries --
    def list_products(self) -> list[dict]:
        with self.Session() as s:
            return [product_dict(p) for p in s.scalars(select(Product).order_by(Product.id)).all()]

    def get_batch(self, batch_id: int) -> dict:
        with self.Session() as s:
            b = s.get(Batch, batch_id)
            if b is None:
                raise LookupError("batch_not_found")
            return batch_dict(b)

    def list_batches(self, limit: int = 20, offset: int = 0, source: str | None = None,
                     execution_status: str | None = None, quality_status: str | None = None,
                     product_id: int | None = None, sku: str | None = None) -> dict:
        with self.Session() as s:
            q = select(Batch)
            cq = select(func.count(Batch.id))
            if sku:
                q = q.join(Product, Product.id == Batch.product_id).where(Product.sku == sku)
                cq = cq.join(Product, Product.id == Batch.product_id).where(Product.sku == sku)
            for col, val in ((Batch.source, source), (Batch.execution_status, execution_status),
                             (Batch.quality_status, quality_status), (Batch.product_id, product_id)):
                if val is not None:
                    q = q.where(col == val)
                    cq = cq.where(col == val)
            total = s.scalar(cq) or 0
            rows = s.scalars(q.order_by(Batch.id.desc()).limit(limit).offset(offset)).all()
            return {"items": [batch_dict(b) for b in rows], "total": total}

    def batch_events(self, batch_id: int) -> dict:
        with self.Session() as s:
            b = s.get(Batch, batch_id)
            if b is None:
                raise LookupError("batch_not_found")
            lot = b.lot_number
            cycles = s.scalars(select(ItemCycle).where(ItemCycle.batch_id == batch_id).order_by(ItemCycle.item_seq)).all()
            items = s.scalars(select(ItemEvent).where(ItemEvent.batch_id == batch_id).order_by(ItemEvent.id)).all()
            faults = s.scalars(select(FaultEvent).where(FaultEvent.batch_id == batch_id).order_by(FaultEvent.id)).all()
            devices = [e for e in s.scalars(select(DeviceEvent).order_by(DeviceEvent.id)).all()
                       if json.loads(e.payload_json or "{}").get("batch") == lot]
            return {
                "batch": batch_dict(b),
                "item_cycles": [{"item_seq": c.item_seq, "pocket": c.pocket, "classification": c.classification,
                                 "classification_reason": c.classification_reason, "route": c.route,
                                 "servo_state": c.servo_state, "exit_detected": c.exit_detected,
                                 "destination_confirmed": c.destination_confirmed,
                                 "pulse_ms": c.pulse_ms, "dt_ms": c.dt_ms} for c in cycles],
                "item_events": [{"id": e.id, "device_seq": e.device_seq, "pocket": e.pocket, "item_seq": e.item_seq, "event_type": e.event_type,
                                 "pulse_ms": e.pulse_ms, "received_at": iso_utc(e.received_at)} for e in items],
                "fault_events": [{"id": f.id, "code": f.code, "pocket": f.pocket, "device_seq": f.device_seq,
                                  "raised_at": iso_utc(f.raised_at)} for f in faults],
                "device_events": [{"id": e.id, "device_seq": e.device_seq, "event_type": e.event_type,
                                   "payload": json.loads(e.payload_json or "{}")} for e in devices],
            }

    def export_data(self, batch_id: int) -> dict:
        data = self.batch_events(batch_id)
        return {"batch": data["batch"], "cycles": data.get("item_cycles", []), "faults": data["fault_events"]}

    def analytics(self) -> dict:
        from app.services.reports import compute_analytics

        with self.Session() as s:
            batches = [batch_dict(b) for b in s.scalars(select(Batch).order_by(Batch.id)).all()]
            cycles = [{"item_seq": c.item_seq, "pocket": c.pocket, "classification": c.classification,
                       "classification_reason": c.classification_reason, "route": c.route,
                       "servo_state": c.servo_state, "exit_detected": c.exit_detected,
                       "destination_confirmed": c.destination_confirmed, "pulse_ms": c.pulse_ms, "dt_ms": c.dt_ms}
                      for c in s.scalars(select(ItemCycle).order_by(ItemCycle.id)).all()]
            faults = [{"id": f.id, "code": f.code, "pocket": f.pocket, "device_seq": f.device_seq,
                       "raised_at": iso_utc(f.raised_at)} for f in s.scalars(select(FaultEvent).order_by(FaultEvent.id)).all()]
        by_source: dict[str, int] = {}
        for b in batches:
            by_source[b["source"]] = by_source.get(b["source"], 0) + 1
        result = compute_analytics(batches, cycles, faults)
        result["batches_by_source"] = by_source
        return result

    def summary(self) -> dict:
        """Batch-record summary.

        ``outcomes`` is the authoritative breakdown (see ``summarize_outcomes``).
        ``pass`` / ``reject`` are kept unchanged for API compatibility only: they
        count the legacy ``result`` field (PASS; REJECT/INCONSISTENT/FAULT) and
        are not completion or quality counts.
        """
        with self.Session() as s:
            total = s.scalar(select(func.count(Batch.id))) or 0
            passed = s.scalar(select(func.count(Batch.id)).where(Batch.result == "PASS")) or 0
            rejected = s.scalar(select(func.count(Batch.id)).where(Batch.result.in_(["REJECT", "INCONSISTENT", "FAULT"]))) or 0
            outcomes = summarize_outcomes(
                s.execute(select(Batch.result, Batch.execution_status, Batch.quality_status)).all())
            last = s.scalar(select(Batch).order_by(Batch.id.desc()))
            return {"total": total, "pass": passed, "reject": rejected, "outcomes": outcomes,
                    "last_batch": batch_dict(last) if last else None}
