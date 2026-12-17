"""P3-5: sort readiness gates."""
from app.services.profile_readiness import assess_sort_profile


def test_unmeasured_servo_blocks_sorting():
    r = assess_sort_profile({"sort_enabled": True})
    assert not r["ready"] and r["status"] == "NOT_MEASURED"
    assert set(r["missing"]) == {"sort_pass_pulse_us", "sort_reject_pulse_us", "sort_settle_ms"}


def test_disabled_sorting_not_ready():
    assert not assess_sort_profile({})["ready"]


def test_measured_servo_ready_and_equal_positions_invalid():
    ok = assess_sort_profile({"sort_enabled": True, "sort_pass_pulse_us": 1500, "sort_reject_pulse_us": 1000, "sort_settle_ms": 120})
    assert ok["ready"]
    bad = assess_sort_profile({"sort_enabled": True, "sort_pass_pulse_us": 1000, "sort_reject_pulse_us": 1000, "sort_settle_ms": 120})
    assert not bad["ready"] and "sort_positions_must_differ" in bad["invalid"]
