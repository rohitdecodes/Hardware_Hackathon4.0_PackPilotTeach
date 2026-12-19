"""Virtual T2 end-to-end scenarios 1-23: dashboard backend <-> firmware integration.

Every scenario runs the real backend API against the real firmware source in
a fresh real-time virtual device. Simulated: the machine. Not proven here:
anything physical (wiring, power, torque, sensor optics, servo travel).
"""
from __future__ import annotations

import csv
import io
import json
import sqlite3
import time

import pytest

from conftest import VIRTUAL_MACHINE


def safe_outputs(m: dict) -> bool:
    return m["coils"] == [0, 0, 0, 0] and not m["servo_attached"] and not m["fw_coils_energized"] and not m["fw_servo_attached"]


# 1 -------------------------------------------------------------------------
def test_t2_01_connect_handshake_and_reconnect(bench):
    s = bench.connect()
    assert s["connected"] and s["source"] == "hardware"
    assert s["fw"] == "glyphc3-3.0.0-rc2" and s["board"] == "VIRTUAL_GLYPH_C3" and s["protocol_version"] == 1
    assert "fault_reset_verified" in s["capabilities"] and "host_watchdog" in s["capabilities"]
    assert s["homed"] is False and s["pocket"] is None  # nothing invented
    first_session = bench.svc.session_id
    bench.post("/api/device/disconnect")
    assert bench.snap()["connected"] is False
    s = bench.connect()
    assert s["connected"] and bench.svc.session_id != first_session
    # HELLO was answered DEVICE_READY-before-ACK on both connects
    hellos = [i for i, l in enumerate(bench.dev.host_lines) if '"type":"HELLO"' in l]
    assert len(hellos) == 2


# 2 -------------------------------------------------------------------------
def test_t2_02_heartbeat_and_diagnostic_stream(bench):
    bench.connect()
    s = bench.wait(lambda: (x := bench.snap())["heartbeat_healthy"] and x, 5, "heartbeat")
    assert s["heartbeat_age_s"] is not None and s["heartbeat_age_s"] < 2.5
    assert s["sensors"] is None and s["diag_on"] is False
    bench.post("/api/device/diag", {"on": True})
    s = bench.wait(lambda: (x := bench.snap())["sensors"] and x, 3, "sensor sample")
    raw = s["sensors"]
    assert raw["ir1_level"] in ("HIGH", "LOW") and "ir1" not in raw  # no profile yet: levels only
    assert raw["age_s"] < 1.0 and raw["stale"] is False
    bench.commission()
    bench.post("/api/products/1/apply")
    s = bench.wait(lambda: "ir1" in ((x := bench.snap())["sensors"] or {}) and x, 3, "interpreted sample")
    assert s["sensors"]["home"] in (True, False)
    bench.post("/api/device/diag", {"on": False})
    assert bench.snap()["sensors"] is None


# 3 -------------------------------------------------------------------------
def test_t2_03_profile_apply_invalid_and_incomplete(bench):
    bench.connect()
    r = bench.post("/api/products/1/apply", expect=422)  # seeded profile: nothing measured
    assert "machine_profile_incomplete" in r.text
    bad = {**VIRTUAL_MACHINE, "ir1_active_level": True, "sort_enabled": False}
    assert bench.client.put("/api/products/1", json={"profile": bad}).status_code == 200
    r = bench.post("/api/products/1/apply", expect=422)
    assert "invalid=ir1_active_level" in r.text
    assert not any('"SET_PROFILE"' in l for l in bench.dev.host_lines)  # nothing partial was sent
    good = {**VIRTUAL_MACHINE, "sort_enabled": False}
    assert bench.client.put("/api/products/1", json={"profile": good}).status_code == 200
    s = bench.post("/api/products/1/apply").json()
    assert s["applied_profile"]["calibration_status"] == "SIMULATION_ONLY"  # applied, still not READY
    sent = json.loads(next(l for l in bench.dev.host_lines if '"SET_PROFILE"' in l))["profile"]
    assert None not in sent.values() and "sku" not in sent and "calibration_records" not in sent
    assert sent["ir1_active_level"] == "LOW" and sent["sort_enabled"] is False
    assert not any(k.startswith("sort_") and k != "sort_enabled" for k in sent)
    # A batch can never run on a profile that is not READY.
    r = bench.post("/api/batches/start", {"product_id": 1, "target": 1}, expect=422)
    assert "hardware_profile_not_ready" in r.text
    # Firmware-side validation agrees with the host (contract): null is refused on the wire.
    from app.schemas.protocol import SetProfileCommand
    import asyncio
    ack, _ = asyncio.run(bench.svc.transport.send(SetProfileCommand(seq=9000, profile={**sent, "steps_per_rev": None})))
    assert not ack.ok and ack.err == "invalid_profile:null_not_allowed:steps_per_rev"


# 4 -------------------------------------------------------------------------
def test_t2_04_homing_success_and_timeout(bench):
    bench.connect()
    bench.commission()
    s = bench.home()
    assert s["pocket"] == 0 and s["state"] == "READY"
    m = bench.model()
    assert m["fw_homed"] and safe_outputs(m) and m["coil_errors"] == 0
    bench.dev.control("homedisabled on")
    bench.post("/api/device/home")
    s = bench.wait(lambda: (x := bench.snap())["state"] == "FAULT" and x["fault"] and x, 8, "home timeout")
    assert s["fault"]["code"] == "HOME_TIMEOUT"
    assert s["fault"]["evidence"] == {"reason": "home_switch_not_found", "steps": 2560, "max_steps": 2560}
    assert s["homed"] is False and safe_outputs(bench.model())
    con = sqlite3.connect(bench.svc.engine.url.database)
    ev = [json.loads(r[0]) for r in con.execute("select evidence_json from fault_events where code='HOME_TIMEOUT'")]
    con.close()
    assert ev and ev[0]["reason"] == "home_switch_not_found"  # persisted with its evidence
    assert "home" in s["interlocks"] and "fault_reset_required" in s["interlocks"]["home"]["reasons"]


# 5 -------------------------------------------------------------------------
def test_t2_05_indexing_transitions_and_movement_timeout(bench):
    bench.ready()
    s = bench.post("/api/device/jog", {"pockets": 1}).json()
    s = bench.wait(lambda: (x := bench.snap())["state"] == "READY" and x["pocket"] == 1 and x, 3, "jog done")
    assert bench.model()["steps_forward"] >= 256
    bench.post("/api/device/jog", {"pockets": -1})
    bench.wait(lambda: bench.snap()["pocket"] == 0, 3, "jog back")
    r = bench.post("/api/device/jog", {"pockets": 9}, expect=422)
    bench.post("/api/device/jog", {"pockets": 4})
    time.sleep(0.15)
    bench.dev.control("stall 2500")  # the control loop is starved mid-move
    s = bench.wait(lambda: (x := bench.snap())["state"] == "FAULT" and x["fault"] and x, 6, "motion timeout")
    assert s["fault"]["code"] == "MOTION_TIMEOUT" and safe_outputs(bench.model())
    assert r.status_code == 422


# 6 + 10 ---------------------------------------------------------------------
def test_t2_06_10_normal_pass_route_and_expected_exits(bench):
    bench.ready()
    bid = bench.start(3, "1,1,1")
    b = bench.finish(bid)
    assert b["result"] == "PASS" and (b["execution_status"], b["quality_status"]) == ("COMPLETED", "ALL_PASS")
    assert (b["inspected_count"], b["exit_count"], b["in_flight"], b["pass_count"]) == (3, 3, 0, 3)
    cycles = bench.events(bid)["item_cycles"]
    assert [c["item_seq"] for c in cycles] == [1, 2, 3]
    assert all(c["classification"] == "PASS" and c["route"] == "PASS" and c["exit_detected"] for c in cycles)
    assert all(c["servo_state"] == "PASS_ROUTE_READY" and c["destination_confirmed"] is False for c in cycles)
    assert all(c["dt_ms"] and c["pulse_ms"] for c in cycles)
    m = bench.model()
    assert m["bin_pass"] == 3 and m["bin_reject"] == 0 and safe_outputs(m)  # physically in the PASS bin (model)


# 7 -------------------------------------------------------------------------
def test_t2_07_double_stack_routed_to_reject_when_divert_approved(bench_divert):
    bench = bench_divert
    bench.ready()
    bid = bench.start(3, "1,2,1")
    b = bench.finish(bid)
    assert b["result"] == "PASS"  # wire compatibility; quality below is authoritative
    assert (b["execution_status"], b["quality_status"]) == ("COMPLETED", "REJECTS_PRESENT")
    assert (b["pass_count"], b["reject_count"], b["unknown_count"]) == (2, 1, 0)
    rej = [c for c in bench.events(bid)["item_cycles"] if c["classification"] == "REJECT"]
    assert rej[0]["classification_reason"] == "FEELER_TRIP" and rej[0]["route"] == "REJECT"
    m = bench.model()
    assert m["bin_reject"] == 2 and m["bin_pass"] == 2  # the double stack (2 nuts) went to REJECT


# 8 -------------------------------------------------------------------------
def test_t2_08_unknown_classification_safe_hold(bench):
    bench.ready()
    bid = bench.start(3, "1,2,1")
    b = bench.wait_result(bid, "FAULT")
    assert b["execution_status"] == "FAULTED" and b["unknown_count"] == 1 and b["reject_reason"] == "FEELER_TRIP"
    cyc = bench.events(bid)["item_cycles"][-1]
    assert cyc["classification"] == "UNKNOWN" and cyc["route"] is None and not cyc["exit_detected"]
    m = bench.model()
    assert m["bin_reject"] == 0 and m["bin_unrouted"] == 0 and safe_outputs(m)  # never routed, held in place
    assert bench.snap()["in_flight"] == 1


# 9 -------------------------------------------------------------------------
def test_t2_09_servo_sequence_failure_and_interlock(bench, tmp_path):
    bench.ready()
    bench.dev.control("servofail on")
    bench.dev.control("feed 1")
    bid = bench.post("/api/batches/start", {"product_id": 1, "target": 1}, expect=201).json()["id"]
    bench.post(f"/api/batches/{bid}/gate-open-confirm")
    r = bench.post(f"/api/batches/{bid}/begin", expect=409)
    assert "servo_driver_unavailable" in r.text
    assert bench.batch(bid)["result"] == "CREATED" and bench.snap()["state"] == "READY"
    bench.dev.control("servofail off")
    bench.dev.control("gate open")
    bench.post(f"/api/batches/{bid}/begin")
    bench.finish(bid)
    types = bench.device_types(bid)
    assert types.index("SERVO_ROUTE") < types.index("EXIT_CONFIRMED")  # route ready before release


def test_t2_09b_real_gates_refuse_motion_with_reasons(bench_gates_off):
    bench = bench_gates_off
    s = bench.connect()
    assert "motor_outputs" not in s["capabilities"]
    assert "motor_outputs_disabled_by_safety_gate" in s["interlocks"]["home"]["reasons"]
    bench.commission()
    bench.post("/api/products/1/apply")
    r = bench.post("/api/device/home", expect=409)
    assert "motor_outputs_disabled_by_safety_gate" in r.text
    r = bench.post("/api/device/jog", {"pockets": 1}, expect=409)
    assert "motor_outputs_disabled_by_safety_gate" in r.text
    m = bench.model()
    assert m["actuator_high_writes"] == 0 and m["steps_forward"] == 0


# 11 ------------------------------------------------------------------------
def test_t2_11_unexpected_exit_while_routing(bench):
    bench.ready()
    bid = bench.start(4, "1,1,1,1")
    bench.wait_device_event(bid, "ITEM_CLASSIFIED")
    bench.dev.control("pulse 30")  # the item is still in its pocket (servo settling)
    b = bench.wait_result(bid, "FAULT")
    assert b["reject_reason"] == "EXTRA_EXIT"
    x = next(e for e in bench.events(bid)["device_events"] if e["event_type"] == "EXTRA_EXIT")["payload"]
    assert x["batch"] == b["lot_number"] and x["phase"] == "ROUTE" and x["in_flight"] == 1
    assert safe_outputs(bench.model())


def test_t2_11b_unexpected_exit_waiting_for_gate_close(bench):
    bench.ready()
    bid = bench.start(1, "1")
    bench.wait_result(bid, "GATE_CLOSE_REQUIRED")
    bench.dev.control("pulse 30")
    b = bench.wait_result(bid, "FAULT")
    x = next(e for e in bench.events(bid)["device_events"] if e["event_type"] == "EXTRA_EXIT")["payload"]
    assert x["phase"] == "HOLD" and b["execution_status"] == "FAULTED"


def test_t2_11c_unexpected_exit_after_stop_is_kept_not_counted(bench):
    bench.ready()
    bid = bench.start(4, "1,1,1,1")
    bench.wait_device_event(bid, "EXIT_CONFIRMED")
    bench.post(f"/api/batches/{bid}/stop")
    before = bench.batch(bid)
    bench.dev.control("pulse 30")
    bench.wait(lambda: any(e["event_type"] == "EXTRA_EXIT" for e in bench.events(bid)["device_events"]), 3, "late exit")
    after = bench.batch(bid)
    assert after["result"] == "ABORTED" and after["exit_count"] == before["exit_count"]
    assert any(e["event_type"] == "LATE_EXTRA_EXIT" for e in bench.events(bid)["item_events"])
    assert any(w.startswith("late_event:EXTRA_EXIT") for w in bench.snap()["protocol_warnings"])


# 12 ------------------------------------------------------------------------
def test_t2_12_missing_exit_timeout(bench):
    bench.ready()
    bench.dev.control("noexit")
    bid = bench.start(2, "1,1")
    b = bench.wait_result(bid, "FAULT")
    assert b["reject_reason"] == "NO_EXIT_TIMEOUT"
    assert "NO_EXIT_TIMEOUT" in bench.device_types(bid)
    f = bench.snap()["fault"]
    assert f["evidence"]["reason"] == "item_not_seen_by_ir2" and f["evidence"]["exit_timeout_ms"] == 600


# 13 ------------------------------------------------------------------------
def test_t2_13_jam_and_sensor_contradiction(bench):
    bench.ready()
    bid = bench.start(3, "1,1,1")
    bench.wait_device_event(bid, "INSPECT_PRESENT")
    bench.dev.control("ir2block on")
    b = bench.wait_result(bid, "FAULT")
    assert b["reject_reason"] == "EXIT_JAM"
    assert bench.snap()["fault"]["evidence"]["reason"] == "ir2_blocked_beyond_max_pulse"


def test_t2_13b_sensor_contradiction(bench):
    bench.ready()
    bid = bench.start(2, "0,0")
    bench.dev.control("feelerstuck on")
    b = bench.wait_result(bid, "FAULT")
    assert b["reject_reason"] == "SENSOR_CONTRADICTION"


# 14 + 15 -------------------------------------------------------------------
def test_t2_14_15_fault_persists_until_condition_clears(bench):
    bench.ready()
    bid = bench.start(3, "1,1,1")
    bench.wait_device_event(bid, "INSPECT_PRESENT")
    bench.dev.control("ir2block on")
    bench.wait_result(bid, "FAULT")
    r = bench.post("/api/device/reset", expect=409)
    assert "fault_condition_present:IR2_ACTIVE" in r.text
    assert bench.snap()["state"] == "FAULT" and bench.batch(bid)["result"] == "FAULT"
    r = bench.post("/api/device/home", expect=409)
    assert "fault_reset_required" in r.text
    bench.dev.control("ir2block off")
    time.sleep(0.1)
    s = bench.post("/api/device/reset").json()
    assert s["state"] == "READY" and s["homed"] is False and s["fault"] is None
    b = bench.batch(bid)
    assert b["result"] == "ABORTED" and b["execution_status"] == "FAULTED" and b["reject_reason"] == "EXIT_JAM"
    assert safe_outputs(bench.model())
    bench.home()  # recovery needs a fresh home before the next batch


# 16 ------------------------------------------------------------------------
def test_t2_16_failed_profile_transmission_and_start_rollback(bench):
    bench.ready()
    bid = bench.post("/api/batches/start", {"product_id": 1, "target": 1}, expect=201).json()["id"]
    bench.post(f"/api/batches/{bid}/gate-open-confirm")
    bench.dev.drop_next = "SET_PROFILE"  # the frame is lost on the wire: no ACK ever comes
    t0 = time.time()
    r = bench.post(f"/api/batches/{bid}/begin", expect=409)
    assert "set_profile_failed" in r.text and time.time() - t0 < 4
    assert bench.batch(bid)["result"] == "CREATED" and bench.snap()["state"] == "READY"
    # A device NACK fails promptly (correlated by seq), not by timeout.
    bench.dev.control("servofail on")
    t0 = time.time()
    r = bench.post(f"/api/batches/{bid}/begin", expect=409)
    assert "servo_driver_unavailable" in r.text and time.time() - t0 < 1.0
    assert bench.batch(bid)["result"] == "CREATED"
    assert bench.snap()["batch"]["result"] == "CREATED"  # nothing RUNNING anywhere


# 17 ------------------------------------------------------------------------
def test_t2_17_controlled_stop_and_completion(bench):
    bench.ready()
    bid = bench.start(6, "1,1,1,1,1,1")
    bench.wait_device_event(bid, "EXIT_CONFIRMED")
    b = bench.post(f"/api/batches/{bid}/stop").json()
    assert b["result"] == "ABORTED" and b["quality_status"] == "NOT_EVALUATED"
    s = bench.wait(lambda: (x := bench.snap())["state"] == "PAUSED" and x, 3, "paused")
    assert safe_outputs(bench.model())
    bench.exit_clear()  # an item released just before the stop may still be falling past IR2
    bench.post("/api/device/reset")
    bench.home()
    bid2 = bench.start(2, "1,1")
    assert bench.finish(bid2)["result"] == "PASS"


# 18 ------------------------------------------------------------------------
def test_t2_18_in_flight_item_during_stop_and_drain(bench):
    bench.ready()
    bid = bench.start(4, "1,1,1,1")
    bench.wait_device_event(bid, "ITEM_CLASSIFIED")
    b = bench.post(f"/api/batches/{bid}/stop").json()
    assert b["result"] == "ABORTED"
    s = bench.wait(lambda: (x := bench.snap())["state"] == "PAUSED" and x, 3, "paused")
    hb_in_flight = bench.wait(lambda: bench.snap()["in_flight"] == 1, 3, "in-flight item reported")
    assert hb_in_flight
    # drain path: the final in-flight item exits only after the gate-close confirmation
    bench.exit_clear()
    bench.post("/api/device/reset")
    bench.home()
    bid2 = bench.start(1, "1")
    bench.wait_result(bid2, "GATE_CLOSE_REQUIRED")
    assert bench.snap()["in_flight"] == 1
    b2 = bench.finish(bid2)
    assert b2["final_drain_completed"] and b2["in_flight"] == 0 and b2["result"] == "PASS"


# 19 ------------------------------------------------------------------------
def test_t2_19_duplicate_delayed_out_of_order_events(bench):
    bench.ready()
    bid = bench.start(2, "1,1")
    bench.wait_device_event(bid, "EXIT_CONFIRMED")
    dup = next(l for l in bench.dev.device_lines if '"type":"EXIT_CONFIRMED"' in l)
    bench.dev.inject_to_host(dup)  # duplicate (same device seq)
    b = bench.finish(bid)
    assert b["exit_count"] == 2 and b["result"] == "PASS"
    warnings = bench.snap()["protocol_warnings"] + bench.svc.transport.link.protocol_warnings
    assert any("duplicate device seq" in w for w in warnings)
    # delayed: an exit of the finished batch arriving with a new seq while the next batch runs
    bid2 = bench.start(2, "1,1")
    late = json.loads(dup)
    late["seq"] = 100000
    bench.dev.inject_to_host(json.dumps(late, separators=(",", ":")))
    b2 = bench.finish(bid2)
    assert b2["exit_count"] == 2 and bench.batch(bid)["exit_count"] == 2
    assert any(w.startswith("late_event:EXIT_CONFIRMED") for w in bench.svc.protocol_warnings)
    # out of order: an old seq is flagged
    old = json.loads(dup)
    old["seq"] = 3
    bench.dev.inject_to_host(json.dumps(old, separators=(",", ":")))
    bench.wait(lambda: any("out-of-order" in w or "duplicate" in w for w in bench.svc.transport.link.protocol_warnings[-5:]), 3, "ooo flagged")


# 20 ------------------------------------------------------------------------
@pytest.mark.parametrize("phase", ["idle", "homing", "indexing", "inspection", "routing", "drain"])
def test_t2_20_usb_disconnect(bench, phase):
    bench.connect()
    bench.commission()
    bid = None
    if phase == "homing":
        bench.post("/api/products/1/apply")
        bench.post("/api/device/home")
        time.sleep(0.3)
    elif phase != "idle":
        bench.home()
        bid = bench.start(3 if phase != "drain" else 1, "1,1,1")
        if phase == "indexing":
            time.sleep(0.1)
        elif phase == "inspection":
            bench.wait_device_event(bid, "INSPECT_PRESENT")
        elif phase == "routing":
            bench.wait_device_event(bid, "ITEM_CLASSIFIED")
        elif phase == "drain":
            bench.wait_result(bid, "GATE_CLOSE_REQUIRED")
            bench.dev.control("gate closed")
            bench.post(f"/api/batches/{bid}/gate-closed-confirm")
    bench.dev.unplug()
    bench.wait(lambda: bench.svc.transport is None, 5, "link loss handled")
    s = bench.snap()
    assert not s["connected"] and any(w.startswith("link_lost:read_error") for w in s["protocol_warnings"])
    assert s["state"] == "DISCONNECTED"
    if bid is not None:
        b = bench.batch(bid)
        assert b["result"] in ("CONNECTION_LOST", "PASS"), b  # drain may finish before the cable is pulled
    m = bench.wait(lambda: (x := bench.model())["fw_state"] in ("FAULT", "READY") and not x["fw_coils_energized"] and x,
                   8, "device safe after link loss")
    if phase == "idle":
        assert m["fw_state"] == "READY" and m["fw_fault"] == ""  # nothing moving: nothing to stop
    elif m["fw_state"] == "FAULT":
        assert m["fw_fault"] == "HOST_LINK_LOST"
    assert safe_outputs(m)


# 21 ------------------------------------------------------------------------
def test_t2_21_consecutive_batches_isolated(bench):
    bench.ready()
    b1 = bench.start(2, "1,1")
    bench.finish(b1)
    b2 = bench.start(3, "1,1,1")
    r2 = bench.finish(b2)
    r1 = bench.batch(b1)
    assert (r1["inspected_count"], r1["exit_count"]) == (2, 2) and (r2["inspected_count"], r2["exit_count"]) == (3, 3)
    ev1 = bench.events(b1)
    assert all(e["payload"].get("batch") == r1["lot_number"] for e in ev1["device_events"])
    assert [c["item_seq"] for c in bench.events(b2)["item_cycles"]] == [1, 2, 3]
    assert bench.svc._driver is None and bench.svc._link_task is not None  # one consumer, no per-batch loop


# 22 ------------------------------------------------------------------------
def test_t2_22_safe_outputs_and_state_after_fault_reset_disconnect(bench):
    bench.ready()
    bid = bench.start(3, "1,1,1")
    bench.wait_device_event(bid, "INSPECT_PRESENT")
    bench.dev.control("noexit")
    bench.wait_result(bid, "FAULT")
    m = bench.model()
    assert safe_outputs(m) and m["fw_state"] == "FAULT"
    s = bench.snap()
    assert s["state"] == "FAULT" and not s["interlocks"]["start"]["allowed"]
    bench.exit_clear()
    bench.post("/api/device/reset")
    m = bench.model()
    assert safe_outputs(m) and m["fw_state"] == "READY" and not m["fw_homed"]
    assert bench.snap()["homed"] is False
    bench.post("/api/device/disconnect")
    m = bench.model()
    assert safe_outputs(m)


# 23 ------------------------------------------------------------------------
def test_t2_23_dashboard_counts_history_reports_match_database(bench_divert):
    bench = bench_divert
    bench.ready()
    ids = []
    for feed, target in (("1,1,1", 3), ("1,2,1,1", 4)):
        bid = bench.start(target, feed)
        bench.finish(bid)
        ids.append(bid)
    bid3 = bench.start(3, "1,1,1")
    bench.wait_device_event(bid3, "EXIT_CONFIRMED")
    bench.post(f"/api/batches/{bid3}/stop")
    con = sqlite3.connect(bench.svc.engine.url.database)
    rows = {r[0]: r for r in con.execute(
        "select id, result, execution_status, quality_status, inspected_count, exit_count, pass_count, reject_count, unknown_count from batches")}
    cyc = con.execute("select batch_id, count(*), sum(classification='PASS'), sum(classification='REJECT') from item_cycles group by batch_id").fetchall()
    con.close()
    api = {b["id"]: b for b in bench.get("/api/batches?limit=50")["items"]}
    for bid, r in rows.items():
        b = api[bid]
        assert (b["result"], b["execution_status"], b["quality_status"], b["inspected_count"], b["exit_count"],
                b["pass_count"], b["reject_count"], b["unknown_count"]) == r[1:]
    for bid, n, p, rj in cyc:
        assert (api[bid]["pass_count"], api[bid]["reject_count"]) == (p, rj) or api[bid]["result"] == "ABORTED"
    summary = bench.get("/api/batches/summary")
    assert summary["total"] == 3 and summary["outcomes"]["completed_all_pass"] == 1
    assert summary["outcomes"]["completed_with_rejects"] == 1 and summary["outcomes"]["aborted"] == 1
    text = bench.client.get(f"/api/batches/{ids[1]}/export?kind=items").text
    items = list(csv.DictReader(io.StringIO(text)))
    assert len(items) == 4 and sum(1 for i in items if i.get("classification") == "REJECT") == 1
    cert = bench.client.get(f"/api/batches/{ids[1]}/certificate").text
    assert api[ids[1]]["lot_number"] in cert
    m = bench.model()
    db_pass = sum(api[i]["pass_count"] for i in ids)
    assert m["bin_reject"] == 2 and m["bin_pass"] >= db_pass  # bins agree with records (stop left items in model)


# Shipped configuration -------------------------------------------------------
def test_shipped_config_provisional_profile_supervised_home_jog_only(bench_shipped):
    bench = bench_shipped
    s = bench.connect()
    assert s["board"] == "PCBCupid_GLYPH_C3"
    assert {"motor_outputs", "servo_outputs", "servo_sorting", "feeler_divert"} <= set(s["capabilities"])
    assert s["applied_profile"]["calibration_status"] == "PROVISIONAL_FIRMWARE_DEFAULTS"
    assert s["interlocks"]["home"]["allowed"] and s["interlocks"]["jog"]["allowed"]
    bench.post("/api/device/home")
    s = bench.wait(lambda: (x := bench.snap())["homed"] and x["state"] == "READY" and x, 12, "homed on provisional profile")
    assert s["pocket"] == 0
    bench.post("/api/device/jog", {"pockets": 1})
    bench.wait(lambda: bench.snap()["pocket"] == 1 and bench.snap()["state"] == "READY", 4, "jog")
    m = bench.model()
    assert m["servo_attached"] is False and m["fw_coils_energized"] is False
    # No batch on provisional values: the backend needs a READY product profile.
    r = bench.post("/api/batches/start", {"product_id": 1, "target": 1}, expect=422)
    assert "hardware_profile_not_ready" in r.text
