"""P3-1: sorting protocol, validator (item_seq), mirror, DB v3."""
import json

from app.db.database import init_db
from app.services.batch_rules import derive_outcomes, validate_pass
from app.services.machine_mirror import MachineMirror
from app.services.protocol import parse_event


def _ev(line):
    return parse_event(line)


def test_item_classified_and_servo_route_parse():
    c = _ev('{"v":1,"type":"ITEM_CLASSIFIED","seq":1,"t":0,"batch":"B1","item_seq":2,"pocket":1,"classification":"REJECT","reason":"FEELER_TRIP"}')
    assert c.classification.value == "REJECT" and c.reason == "FEELER_TRIP"
    r = _ev('{"v":1,"type":"SERVO_ROUTE","seq":2,"t":1,"batch":"B1","item_seq":2,"pocket":1,"route":"REJECT","servo_state":"REJECT_ROUTE_READY"}')
    assert r.route.value == "REJECT" and r.destination_confirmed is False


def test_backward_compat_exit_without_item_seq():
    e = _ev('{"v":1,"type":"EXIT_CONFIRMED","seq":6,"t":1800,"batch":"SIM-0001","pocket":0,"pulse_ms":42,"dt_ms":380}')
    assert e.item_seq is None
    e2 = _ev('{"v":1,"type":"EXIT_CONFIRMED","seq":6,"t":1800,"batch":"SIM-0001","pocket":0,"pulse_ms":42,"dt_ms":380,"item_seq":9}')
    assert e2.item_seq == 9


def _validate(**kw):
    base = dict(homed=True, profile_valid=True, target=10, inspected=10, exits=10,
                inspected_pockets=[i % 8 for i in range(10)], exited_pockets=[i % 8 for i in range(10)],
                gate_open_confirmed=True, gate_closed_confirmed=True, final_drain_completed=True,
                in_flight=0, unresolved_fault=False, protocol_inconsistent=False,
                inspected_item_seqs=list(range(1, 11)), exited_item_seqs=list(range(1, 11)),
                pass_count=8, reject_count=2, unknown_count=0)
    base.update(kw)
    return validate_pass(**base)


def test_target10_pocket_reuse_passes_with_item_seq():
    assert _validate().ok


def test_validator_rejects_unknown_duplicate_and_unmatched():
    assert not _validate(unknown_count=1, pass_count=7).ok
    assert not _validate(exited_item_seqs=list(range(1, 10)) + [9]).ok
    assert not _validate(exited_item_seqs=list(range(2, 12))).ok
    assert not _validate(pass_count=9, reject_count=2).ok


def test_legacy_pocket_validation_still_works():
    chk = validate_pass(homed=True, profile_valid=True, target=2, inspected=2, exits=2,
                        inspected_pockets=[0, 1], exited_pockets=[0, 1], gate_open_confirmed=True,
                        gate_closed_confirmed=True, final_drain_completed=True, in_flight=0,
                        unresolved_fault=False, protocol_inconsistent=False)
    assert chk.ok


def test_derive_outcomes_completed_with_rejects():
    assert derive_outcomes(terminal="BATCH_PASS", validation_ok=True, pass_count=8, reject_count=2,
                           unknown_count=0, inspected=10) == ("COMPLETED", "REJECTS_PRESENT")
    assert derive_outcomes(terminal="BATCH_PASS", validation_ok=True, pass_count=10, reject_count=0,
                           unknown_count=0, inspected=10) == ("COMPLETED", "ALL_PASS")
    assert derive_outcomes(terminal="BATCH_REJECT", validation_ok=False, pass_count=0, reject_count=0,
                           unknown_count=0, inspected=3)[0] == "UNRESOLVED"


def _mirror_events():
    m = MachineMirror()
    lines = [
        '{"v":1,"type":"BATCH_START","seq":1,"t":0,"batch":"B1","target":2}',
        '{"v":1,"type":"INSPECT_PRESENT","seq":2,"t":1,"batch":"B1","pocket":0,"ir1":true,"item_seq":1}',
        '{"v":1,"type":"ITEM_CLASSIFIED","seq":3,"t":2,"batch":"B1","item_seq":1,"pocket":0,"classification":"PASS"}',
        '{"v":1,"type":"SERVO_ROUTE","seq":4,"t":3,"batch":"B1","item_seq":1,"pocket":0,"route":"PASS","servo_state":"PASS_ROUTE_READY"}',
        '{"v":1,"type":"EXIT_CONFIRMED","seq":5,"t":4,"batch":"B1","pocket":0,"pulse_ms":42,"dt_ms":380,"item_seq":1}',
        '{"v":1,"type":"INSPECT_PRESENT","seq":6,"t":5,"batch":"B1","pocket":0,"ir1":true,"item_seq":2}',
        '{"v":1,"type":"ITEM_CLASSIFIED","seq":7,"t":6,"batch":"B1","item_seq":2,"pocket":0,"classification":"REJECT","reason":"FEELER_TRIP"}',
        '{"v":1,"type":"SERVO_ROUTE","seq":8,"t":7,"batch":"B1","item_seq":2,"pocket":0,"route":"REJECT","servo_state":"REJECT_ROUTE_READY"}',
        '{"v":1,"type":"EXIT_CONFIRMED","seq":9,"t":8,"batch":"B1","pocket":0,"pulse_ms":42,"dt_ms":380,"item_seq":2}',
    ]
    for ln in lines:
        m.apply(_ev(ln))
    return m


def test_mirror_pocket_reuse_and_counts():
    m = _mirror_events()
    v = m.view
    assert (v.pass_count, v.reject_count, v.unknown_count) == (1, 1, 0)
    assert v.inspected_item_seqs == [1, 2] and v.exited_item_seqs == [1, 2]
    assert v.in_flight == 0 and not v.protocol_inconsistent
    assert v.items[1]["classification"] == "REJECT" and v.items[1]["route"] == "REJECT"


def test_mirror_unmatched_exit_is_inconsistent():
    m = MachineMirror()
    m.apply(_ev('{"v":1,"type":"BATCH_START","seq":1,"t":0,"batch":"B1","target":1}'))
    m.apply(_ev('{"v":1,"type":"EXIT_CONFIRMED","seq":2,"t":1,"batch":"B1","pocket":3,"pulse_ms":1,"dt_ms":1,"item_seq":99}'))
    assert m.view.protocol_inconsistent and m.view.exits == 0


def test_db_v3_migration_preserves_and_adds_sorting(tmp_path):
    db = tmp_path / "v3.db"
    engine, Session = init_db(db)
    with Session() as s:
        from app.db.models import Batch, ItemCycle, Product
        p = s.get(Product, 1)
        assert json.loads(p.profile_json)["sort_calibration_status"] == "NOT_MEASURED"
        assert json.loads(p.profile_json)["sort_pass_pulse_us"] is None
        b = Batch(lot_number="SIM-V3", product_id=1, target=2)
        s.add(b)
        s.commit()
        s.add(ItemCycle(batch_id=b.id, item_seq=1, pocket=0, classification="PASS", route="PASS", exit_detected=True))
        s.commit()
        assert s.get(Batch, b.id).execution_status == "UNRESOLVED"
    cols = {r[1] for r in engine.raw_connection().execute("PRAGMA table_info(batches)")}
    assert {"pass_count", "reject_count", "unknown_count", "execution_status", "quality_status", "sort_snapshot", "sort_hash"} <= cols
    ver = engine.raw_connection().execute("SELECT value_json FROM app_settings WHERE key='schema_version'").fetchone()[0]
    assert json.loads(ver) == "3"
