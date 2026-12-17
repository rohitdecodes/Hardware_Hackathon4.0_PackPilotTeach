"""Hardware profile readiness (Phase 2, S5).

A profile is hardware-ready only when every required parameter has an
actually-measured value. Unset values are reported as NOT_MEASURED by
name; non-empty fields alone never imply calibration.
"""
from __future__ import annotations

REQUIRED_FIELDS = [
    "steps_per_rev", "index_settle_ms", "ir1_active_level",
    "ir2_min_pulse_ms", "ir2_max_pulse_ms", "exit_timeout_ms",
    "feeler_active_level", "max_empty_run",
]


def assess_profile(profile: dict) -> dict:
    missing: list[str] = []
    invalid: list[str] = []
    for f in REQUIRED_FIELDS:
        if profile.get(f) is None:
            missing.append(f)
    def num(name):
        v = profile.get(name)
        return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None

    if profile.get("steps_per_rev") is not None and not (num("steps_per_rev") and num("steps_per_rev") > 0):
        invalid.append("steps_per_rev")
    if profile.get("ir2_min_pulse_ms") is not None and profile.get("ir2_max_pulse_ms") is not None:
        lo, hi = num("ir2_min_pulse_ms"), num("ir2_max_pulse_ms")
        if lo is None or hi is None or hi <= lo:
            invalid.append("ir2_pulse_range")
    if profile.get("exit_timeout_ms") is not None and not (num("exit_timeout_ms") and num("exit_timeout_ms") > 0):
        invalid.append("exit_timeout_ms")
    if profile.get("max_empty_run") is not None and not (num("max_empty_run") and num("max_empty_run") >= 1):
        invalid.append("max_empty_run")
    ready = not missing and not invalid
    return {"ready": ready, "missing": missing, "invalid": invalid,
            "status": "READY" if ready else "NOT_MEASURED"}


SORT_REQUIRED_FIELDS = ["sort_pass_pulse_us", "sort_reject_pulse_us", "sort_settle_ms"]


def assess_sort_profile(profile: dict) -> dict:
    """Sorting readiness: measured servo values only, never guessed.

    Missing/unmeasured servo values block hardware automatic sorting.
    Simulator measurements can never satisfy this gate for hardware.
    """
    missing: list[str] = []
    invalid: list[str] = []
    if not profile.get("sort_enabled"):
        return {"ready": False, "missing": ["sort_enabled"], "invalid": invalid,
                "status": "NOT_MEASURED", "sort_enabled": False}
    for f in SORT_REQUIRED_FIELDS:
        if profile.get(f) is None:
            missing.append(f)
    def num(name):
        v = profile.get(name)
        return v if isinstance(v, (int, float)) and not isinstance(v, bool) else None
    for f in SORT_REQUIRED_FIELDS:
        if profile.get(f) is not None and not (num(f) and num(f) > 0):
            invalid.append(f)
    if profile.get("sort_pass_pulse_us") is not None and profile.get("sort_pass_pulse_us") == profile.get("sort_reject_pulse_us"):
        invalid.append("sort_positions_must_differ")
    ready = not missing and not invalid
    return {"ready": ready, "missing": missing, "invalid": invalid,
            "status": "READY" if ready else "NOT_MEASURED", "sort_enabled": True}
