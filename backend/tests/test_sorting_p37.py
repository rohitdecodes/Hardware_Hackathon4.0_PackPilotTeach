"""P3-7/P3-8: exports, certificate, analytics."""
from fastapi.testclient import TestClient

from app.main import create_app
from app.services.reports import compute_analytics


def _app(tmp_path):
    return create_app(db_path=tmp_path / "t.db", sim_delay_ms=5)


def test_analytics_math():
    batches = [{"inspected_count": 10, "exit_count": 10, "pass_count": 8, "reject_count": 2,
                "duration_ms": 60000, "execution_status": "COMPLETED", "source": "simulator"}]
    cycles = [{"item_seq": 1, "pocket": 0, "classification": "REJECT", "classification_reason": "FEELER_TRIP"}]
    a = compute_analytics(batches, cycles, [{"code": "X"}])
    assert a["yield"] == 0.8 and a["reject_rate"] == 0.2 and a["throughput_per_min"] == 10
    assert a["reject_reasons"] == {"FEELER_TRIP": 1} and a["per_pocket"]["P1"]["REJECT"] == 1


def test_export_and_certificate_endpoints(tmp_path):
    app = _app(tmp_path)
    with TestClient(app) as c:
        b = c.post("/api/batches/start", json={"product_id": 1, "target": 2}).json()
        bid = b["id"]
        assert "lot_number" in c.get(f"/api/batches/{bid}/export?kind=batch").text
        assert "item_seq" in c.get(f"/api/batches/{bid}/export?kind=items").text
        cert = c.get(f"/api/batches/{bid}/certificate").text
        assert "SIMULATOR" in cert and "not confirmed" in cert and "Execution" in cert
        an = c.get("/api/analytics").json()
        assert an["batches"] >= 1 and "yield" in an
        # history filters
        assert c.get("/api/batches?source=simulator").json()["total"] >= 1
        assert c.get("/api/batches?source=hardware").json()["total"] == 0
