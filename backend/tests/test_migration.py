"""Phase 2 DB: additive migration preserves Phase 1 data; snapshots immutable."""
import json
import sqlite3

from fastapi.testclient import TestClient

from app.db.database import init_db
from app.main import create_app


def _make_phase1_db(path):
    con = sqlite3.connect(path)
    con.executescript(
        """
        CREATE TABLE products (id INTEGER PRIMARY KEY, name VARCHAR NOT NULL, sku VARCHAR NOT NULL,
          ring_id VARCHAR, profile_version INTEGER, profile_json TEXT, calibration_status VARCHAR,
          active BOOLEAN, created_at DATETIME, updated_at DATETIME);
        CREATE TABLE batches (id INTEGER PRIMARY KEY, lot_number VARCHAR UNIQUE NOT NULL,
          product_id INTEGER NOT NULL REFERENCES products(id), profile_version INTEGER, target INTEGER NOT NULL,
          inspected_count INTEGER, exit_count INTEGER, in_flight INTEGER, result VARCHAR, reject_reason VARCHAR,
          source VARCHAR, scenario VARCHAR, started_at DATETIME, ended_at DATETIME, duration_ms INTEGER,
          gate_open_confirmed_at DATETIME, gate_closed_confirmed_at DATETIME, final_drain_completed BOOLEAN);
        INSERT INTO products VALUES (1,'M3 hex nut','M3-HEX-NUT','M3-A',1,'{"steps_per_rev": null}','SIMULATION_ONLY',1,NULL,NULL);
        INSERT INTO batches (id,lot_number,product_id,profile_version,target,result,source,scenario)
          VALUES (1,'SIM-OLD1',1,1,3,'PASS','simulator','normal');
        """
    )
    con.commit()
    con.close()


def test_migration_preserves_phase1_rows(tmp_path):
    db = tmp_path / "old.db"
    _make_phase1_db(db)
    engine, Session = init_db(db)
    with Session() as s:
        from app.db.models import Batch, Product

        p = s.get(Product, 1)
        b = s.get(Batch, 1)
        assert p is not None and p.sku == "M3-HEX-NUT" and p.calibration_status == "SIMULATION_ONLY"
        assert b is not None and b.result == "PASS" and b.profile_snapshot == "{}"
    cols = {r[1] for r in engine.raw_connection().execute("PRAGMA table_info(batches)")}
    assert {"profile_snapshot", "profile_hash"} <= cols


def test_batch_snapshot_immutable_after_product_edit(tmp_path):
    app = create_app(db_path=tmp_path / "t.db", sim_delay_ms=5)
    with TestClient(app) as c:
        b = c.post("/api/batches/start", json={"product_id": 1, "target": 2}).json()
        assert b["profile_hash"] and b["profile_snapshot"]["sku"] == "M3-HEX-NUT"
        assert b["profile_snapshot"]["profile"]["steps_per_rev"] is None
        # Editing the product must not rewrite the batch's snapshot
        c.put("/api/products/1", json={"profile": {"steps_per_rev": 9999}})
        b2 = c.get(f"/api/batches/{b['id']}").json()
        assert b2["profile_hash"] == b["profile_hash"]
        assert b2["profile_snapshot"]["profile"].get("steps_per_rev") is None


def test_duplicate_sku_rejected(tmp_path):
    app = create_app(db_path=tmp_path / "t2.db", sim_delay_ms=5)
    with TestClient(app) as c:
        r = c.post("/api/products", json={"name": "dup", "sku": "M3-HEX-NUT"})
        assert r.status_code == 409
        assert json.loads(c.get("/api/products").text)[0]["sku"] == "M3-HEX-NUT"
