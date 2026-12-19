from __future__ import annotations

import json
from pathlib import Path

from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.db.models import Base, Product

SCHEMA_VERSION = "3"

SORT_PROFILE_FIELDS = {
    "sort_enabled": False, "sorter_type": "Y_DIVERTER",
    "sort_pass_pulse_us": None, "sort_reject_pulse_us": None,
    "sort_safe_pulse_us": None, "sort_pwm_hz": None,
    "sort_settle_ms": None, "sort_clear_ms": None,
    "sort_calibration_status": "NOT_MEASURED", "sort_calibrated_at": None,
    "sort_calibrated_by": None, "sort_evidence": None,
    "sort_policy_version": None,
}

M3_PROFILE = {
    "name": "M3 hex nut", "sku": "M3-HEX-NUT", "ring_id": "M3-A",
    # Machine parameters (frozen SET_PROFILE schema, app/services/machine_profile.py).
    # None = NOT MEASURED. Nothing here is a default: every value comes from H7.
    "steps_per_rev": None, "home_offset_steps": None, "index_direction": None,
    "step_interval_us": None, "index_settle_ms": None, "home_drift_tolerance_steps": None,
    "ir1_active_level": None, "ir2_active_level": None, "home_active_level": None,
    "feeler_active_level": None, "ir1_debounce_ms": None, "home_debounce_ms": None,
    "feeler_debounce_ms": None, "ir2_min_pulse_ms": None, "ir2_max_pulse_ms": None,
    "exit_timeout_ms": None, "max_empty_run": None, "calibration_records": {},
    "target_min": 1, "target_max": None, "taught_at": None,
    "weight_check_enabled": False, "unit_weight_g": None,
    **SORT_PROFILE_FIELDS,
}


def make_engine(db_path: Path):
    db_path.parent.mkdir(parents=True, exist_ok=True)
    engine = create_engine(f"sqlite:///{db_path}", connect_args={"check_same_thread": False})

    from sqlalchemy import event

    @event.listens_for(engine, "connect")
    def _fk_on(dbapi_conn, _rec):  # pragma: no cover
        cur = dbapi_conn.cursor()
        cur.execute("PRAGMA foreign_keys=ON")
        cur.close()

    return engine


def _migrate(engine) -> None:
    """Additive, non-destructive migrations for pre-Phase-2 databases.

    Never drops/recreates tables. Adds missing columns and the SKU
    unique index only; existing rows are preserved untouched.
    """
    from sqlalchemy import text

    with engine.begin() as conn:
        batch_cols = {r[1] for r in conn.execute(text("PRAGMA table_info(batches)"))}
        if batch_cols:
            if "profile_snapshot" not in batch_cols:
                conn.execute(text("ALTER TABLE batches ADD COLUMN profile_snapshot TEXT DEFAULT '{}'"))
            if "profile_hash" not in batch_cols:
                conn.execute(text("ALTER TABLE batches ADD COLUMN profile_hash VARCHAR"))
            # Phase 3 v3: sorting counters/outcomes/snapshot (additive only)
            for col, ddl in {
                "pass_count": "INTEGER DEFAULT 0", "reject_count": "INTEGER DEFAULT 0",
                "unknown_count": "INTEGER DEFAULT 0",
                "execution_status": "VARCHAR DEFAULT 'UNRESOLVED'",
                "quality_status": "VARCHAR DEFAULT 'NOT_EVALUATED'",
                "sort_snapshot": "TEXT DEFAULT '{}'", "sort_hash": "VARCHAR",
            }.items():
                if col not in batch_cols:
                    conn.execute(text(f"ALTER TABLE batches ADD COLUMN {col} {ddl}"))
        item_cols = {r[1] for r in conn.execute(text("PRAGMA table_info(item_events)"))}
        if item_cols and "item_seq" not in item_cols:
            conn.execute(text("ALTER TABLE item_events ADD COLUMN item_seq INTEGER"))
        # Unique SKU (index form is additive on SQLite; fails loudly on
        # pre-existing duplicates rather than silently deleting data).
        conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS uq_products_sku ON products (sku)"))


def init_db(db_path: Path):
    engine = make_engine(db_path)
    Base.metadata.create_all(engine)
    _migrate(engine)
    Session = sessionmaker(bind=engine, expire_on_commit=False)
    with Session() as s:
        existing = s.scalar(select(Product).where(Product.sku == "M3-HEX-NUT"))
        if existing is None:
            s.add(Product(name="M3 hex nut", sku="M3-HEX-NUT", ring_id="M3-A", profile_version=1,
                          profile_json=json.dumps(M3_PROFILE), calibration_status="SIMULATION_ONLY", active=True))
        from app.db.models import AppSetting

        row = s.get(AppSetting, "schema_version")
        if row is None:
            s.add(AppSetting(key="schema_version", value_json=json.dumps(SCHEMA_VERSION)))
        else:
            row.value_json = json.dumps(SCHEMA_VERSION)
        s.commit()
    return engine, Session
