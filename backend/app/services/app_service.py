from __future__ import annotations

import asyncio
import json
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
        return self._view().state.value if self.transport else "DISCONNECTED"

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
                "protocol_warnings": self.protocol_warnings[-10:]}

    async def _broadcast_state(self) -> None:
        await self.hub.broadcast(self.snapshot())

    # -- event persistence / processing --
    def _process_events(self, events: list[Event], batch_id: int | None = None) -> None:
        if not events:
            return
        with self.Session() as s:
            for ev in events:
                # duplicate device seq within session must not double-count
                if ev.seq in self._seen_device_seqs:
                    self.protocol_warnings.append(f"duplicate device seq {ev.seq} ignored")
                    continue
                self._seen_device_seqs.add(ev.seq)
                s.add(DeviceEvent(session_id=self.session_id or "no-session", device_seq=ev.seq,
                                  event_type=ev.type, device_time_ms=ev.t, source=self.source,
                                  payload_json=ev.model_dump_json()))
                # resolve batch
                ev_batch = getattr(ev, "batch", None)
                b: Batch | None = None
                if batch_id is not None:
                    b = s.get(Batch, batch_id)
                if b is None and ev_batch:
                    b = s.scalar(select(Batch).where(Batch.lot_number == ev_batch))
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
                    s.add(FaultEvent(batch_id=None, device_seq=ev.seq, code="HOME_TIMEOUT", evidence_json="{}"))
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
            self._process_events(events)
        await self._broadcast_state()
        return self.snapshot()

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
        await self._stop_driver()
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
        ack, events = await self.transport.send(cmd)
        if ack.ok:
            if on_ack is not None:
                on_ack()
            self._process_events(events, batch_id=batch_id)
            await self._broadcast_events(events)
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
        if self.source == "hardware":
            # F2: firmware does not implement RESET_FAULT yet and the protocol has no
            # verified reset contract; never send an unverified reset to hardware.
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

    def _start_driver(self, batch_id: int) -> None:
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
                if state in ("GATE_CLOSE_REQUIRED", "BATCH_COMPLETE", "FAULT", "PAUSED"):
                    break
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
            b.result = "RUNNING"
            b.started_at = _now()
            s.commit()
        if self.source == "hardware":
            # Firmware must acknowledge the exact snapshot before starting
            from app.schemas.protocol import SetProfileCommand
            from app.services.profile_readiness import assess_profile

            check = assess_profile(dict(snap.get("profile") or {}))
            from app.services.profile_readiness import assess_sort_profile

            sort_check = assess_sort_profile(dict(snap.get("profile") or {}))
            if sort_check["sort_enabled"] and not sort_check["ready"]:
                with self.Session() as s:
                    b = s.get(Batch, batch_id)
                    if b:
                        b.result = "CREATED"
                        s.commit()
                raise ValueError(f"sort_profile_not_measured:missing={','.join(sort_check['missing'])}:invalid={','.join(sort_check['invalid'])}")
            if not check["ready"]:
                with self.Session() as s:
                    b = s.get(Batch, batch_id)
                    if b:
                        b.result = "CREATED"
                        s.commit()
                raise ValueError(f"profile_not_measured:missing={','.join(check['missing'])}")
            profile = dict(snap.get("profile") or {})
            profile.update({"id": pid, "profile_id": pid, "profile_version": snap.get("profile_version"),
                            "sku": snap.get("sku"), "ring_id": snap.get("ring_id")})
            ack, _ = await self._send(SetProfileCommand(seq=self._seq(), profile=profile), batch_id=batch_id)
            if not ack.ok:
                raise RuntimeError(ack.err or "set_profile_rejected")
        ack, _ = await self._send(BatchStartCommand(seq=self._seq(), batch=lot, target=target, profile_id=pid), batch_id=batch_id)
        if not ack.ok:
            with self.Session() as s:
                b = s.get(Batch, batch_id)
                b.result = "CREATED"  # type: ignore[union-attr]
                s.commit()
            raise RuntimeError(ack.err or "batch_start_rejected")
        self._start_driver(batch_id)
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
        self._start_driver(batch_id)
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
        self._start_driver(batch_id)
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
                raise ValueError(f"profile_not_measured:missing={','.join(check['missing'])}:invalid={','.join(check['invalid'])}")
            profile["commissioned_at"] = _now().isoformat()
            profile["commissioned_by"] = technician
            profile["commissioning_evidence"] = evidence_note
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
