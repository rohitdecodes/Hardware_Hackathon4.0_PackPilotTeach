from __future__ import annotations

from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Base(DeclarativeBase):
    pass


class Product(Base):
    __tablename__ = "products"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String, nullable=False)
    sku: Mapped[str] = mapped_column(String, nullable=False)
    ring_id: Mapped[str] = mapped_column(String, default="")
    profile_version: Mapped[int] = mapped_column(Integer, default=1)
    profile_json: Mapped[str] = mapped_column(Text, default="{}")
    calibration_status: Mapped[str] = mapped_column(String, default="SIMULATION_ONLY")
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class Batch(Base):
    __tablename__ = "batches"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    lot_number: Mapped[str] = mapped_column(String, unique=True, nullable=False)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"), nullable=False)
    profile_version: Mapped[int] = mapped_column(Integer, default=1)
    # Immutable snapshot of the exact profile applied to this batch (Phase 2).
    profile_snapshot: Mapped[str] = mapped_column(Text, default="{}")
    profile_hash: Mapped[str | None] = mapped_column(String, nullable=True)
    target: Mapped[int] = mapped_column(Integer, nullable=False)
    inspected_count: Mapped[int] = mapped_column(Integer, default=0)
    exit_count: Mapped[int] = mapped_column(Integer, default=0)
    # Phase 3 sorting (additive v3). Legacy rows keep defaults, shown as NOT_RECORDED.
    pass_count: Mapped[int] = mapped_column(Integer, default=0)
    reject_count: Mapped[int] = mapped_column(Integer, default=0)
    unknown_count: Mapped[int] = mapped_column(Integer, default=0)
    execution_status: Mapped[str] = mapped_column(String, default="UNRESOLVED")
    quality_status: Mapped[str] = mapped_column(String, default="NOT_EVALUATED")
    sort_snapshot: Mapped[str] = mapped_column(Text, default="{}")
    sort_hash: Mapped[str | None] = mapped_column(String, nullable=True)
    in_flight: Mapped[int] = mapped_column(Integer, default=0)
    result: Mapped[str] = mapped_column(String, default="CREATED")  # CREATED/RUNNING/PASS/REJECT/ABORTED/INCONSISTENT/GATE_CLOSE_REQUIRED/DRAINING/PAUSED/FAULT
    reject_reason: Mapped[str | None] = mapped_column(String, nullable=True)
    source: Mapped[str] = mapped_column(String, default="simulator")
    scenario: Mapped[str] = mapped_column(String, default="normal")
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    duration_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    gate_open_confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    gate_closed_confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    final_drain_completed: Mapped[bool] = mapped_column(Boolean, default=False)


class ItemEvent(Base):
    __tablename__ = "item_events"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    batch_id: Mapped[int] = mapped_column(ForeignKey("batches.id"), nullable=False)
    device_seq: Mapped[int] = mapped_column(Integer, nullable=False)
    pocket: Mapped[int | None] = mapped_column(Integer, nullable=True)
    item_seq: Mapped[int | None] = mapped_column(Integer, nullable=True)
    event_type: Mapped[str] = mapped_column(String, nullable=False)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    pulse_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    flags_json: Mapped[str] = mapped_column(Text, default="{}")


class ItemCycle(Base):
    """One batch-scoped item cycle: inspect -> classify -> route -> exit.

    item_seq is an internal correlation key within a batch, not a
    physical nut serial number. A pocket may be reused across cycles.
    """

    __tablename__ = "item_cycles"
    __table_args__ = (UniqueConstraint("batch_id", "item_seq", name="uq_batch_item_seq"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    batch_id: Mapped[int] = mapped_column(ForeignKey("batches.id"), nullable=False)
    item_seq: Mapped[int] = mapped_column(Integer, nullable=False)
    pocket: Mapped[int] = mapped_column(Integer, nullable=False)
    classification: Mapped[str | None] = mapped_column(String, nullable=True)
    classification_reason: Mapped[str | None] = mapped_column(String, nullable=True)
    route: Mapped[str | None] = mapped_column(String, nullable=True)
    servo_state: Mapped[str | None] = mapped_column(String, nullable=True)
    exit_detected: Mapped[bool] = mapped_column(Boolean, default=False)
    destination_confirmed: Mapped[bool] = mapped_column(Boolean, default=False)
    pulse_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    dt_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    inspected_device_seq: Mapped[int | None] = mapped_column(Integer, nullable=True)
    classified_device_seq: Mapped[int | None] = mapped_column(Integer, nullable=True)
    route_device_seq: Mapped[int | None] = mapped_column(Integer, nullable=True)
    exit_device_seq: Mapped[int | None] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class DeviceEvent(Base):
    __tablename__ = "device_events"
    __table_args__ = (UniqueConstraint("session_id", "device_seq", name="uq_session_seq"),)
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    session_id: Mapped[str] = mapped_column(String, nullable=False)
    device_seq: Mapped[int] = mapped_column(Integer, nullable=False)
    event_type: Mapped[str] = mapped_column(String, nullable=False)
    device_time_ms: Mapped[int] = mapped_column(Integer, default=0)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    source: Mapped[str] = mapped_column(String, default="simulator")
    payload_json: Mapped[str] = mapped_column(Text, default="{}")


class FaultEvent(Base):
    __tablename__ = "fault_events"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    batch_id: Mapped[int | None] = mapped_column(ForeignKey("batches.id"), nullable=True)
    device_seq: Mapped[int | None] = mapped_column(Integer, nullable=True)
    code: Mapped[str] = mapped_column(String, nullable=False)
    pocket: Mapped[int | None] = mapped_column(Integer, nullable=True)
    evidence_json: Mapped[str] = mapped_column(Text, default="{}")
    raised_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    cleared_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    resolution: Mapped[str | None] = mapped_column(String, nullable=True)


class AppSetting(Base):
    __tablename__ = "app_settings"
    key: Mapped[str] = mapped_column(String, primary_key=True)
    value_json: Mapped[str] = mapped_column(Text, default="{}")
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)
