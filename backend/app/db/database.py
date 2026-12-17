from __future__ import annotations

import json
from pathlib import Path

from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker

from app.db.models import Base, Product

SCHEMA_VERSION = "1"

M3_PROFILE = {
    "name": "M3 hex nut", "sku": "M3-HEX-NUT", "ring_id": "M3-A",
    "steps_per_rev": None, "index_settle_ms": None, "ir1_active_level": None,
    "ir2_min_pulse_ms": None, "ir2_max_pulse_ms": None, "exit_timeout_ms": None,
    "feeler_active_level": None, "max_empty_run": None,
    "target_min": 1, "target_max": None, "taught_at": None,
    "weight_check_enabled": False, "unit_weight_g": None,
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


def init_db(db_path: Path):
    engine = make_engine(db_path)
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine, expire_on_commit=False)
    with Session() as s:
        existing = s.scalar(select(Product).where(Product.sku == "M3-HEX-NUT"))
        if existing is None:
            s.add(Product(name="M3 hex nut", sku="M3-HEX-NUT", ring_id="M3-A", profile_version=1,
                          profile_json=json.dumps(M3_PROFILE), calibration_status="SIMULATION_ONLY", active=True))
            s.commit()
    return engine, Session
