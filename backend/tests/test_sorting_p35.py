"""P3-5: sort readiness gates."""
from app.services.profile_readiness import assess_sort_profile


def test_unmeasured_servo_blocks_sorting():
    r = assess_sort_profile({"sort_enabled": True})
    assert not r["ready"] and r["status"] == "NOT_MEASURED"
    # Frozen SET_PROFILE schema: every servo value the firmware needs is required.
    assert set(r["missing"]) == {"sort_pwm_hz", "sort_pass_pulse_us", "sort_reject_pulse_us", "sort_settle_ms", "sort_clear_ms"}


def test_disabled_sorting_not_ready():
    assert not assess_sort_profile({})["ready"]


SERVO = {"sort_enabled": True, "sort_pwm_hz": 50, "sort_pass_pulse_us": 1500, "sort_reject_pulse_us": 1000,
         "sort_settle_ms": 120, "sort_clear_ms": 0}
RECORDS = {k: {"status": "MEASURED", "value": v, "technician": "t"} for k, v in SERVO.items() if k != "sort_enabled"}


def test_measured_servo_ready_and_equal_positions_invalid():
    provisional = assess_sort_profile(SERVO)
    assert not provisional["ready"] and provisional["status"] == "PROVISIONAL" and provisional["values_complete"]
    ok = assess_sort_profile({**SERVO, "calibration_records": RECORDS})
    assert ok["ready"] and ok["status"] == "READY"
    bad = assess_sort_profile({**SERVO, "sort_reject_pulse_us": 1500, "calibration_records": RECORDS})
    assert not bad["ready"] and "sort_positions_must_differ" in bad["invalid"]
    period = assess_sort_profile({**SERVO, "sort_pwm_hz": 400, "sort_pass_pulse_us": 2500, "calibration_records": RECORDS})
    assert "sort_pulse_exceeds_pwm_period" in period["invalid"]
