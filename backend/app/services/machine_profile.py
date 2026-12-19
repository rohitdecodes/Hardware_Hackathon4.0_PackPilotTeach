"""Frozen SET_PROFILE machine schema (protocol v1, final firmware).

Single host-side definition of the parameters the firmware accepts. It must
match ``firmware/arduino/PackPilot_GLYPH_C3/src/packpilot/firmware.cpp``
(``kIntFields`` / levels / direction) and ``shared/protocol/protocol_v1.md``;
the contract tests compare all three.

Rules
- Only these keys are ever sent. Product data, evidence, notes, commissioning
  metadata and unused presentation fields are never machine parameters.
- No key is ever sent as ``null``: a value is either measured and sent, or
  the profile is incomplete and is not sent at all.
- ``sort_*`` keys are sent only when ``sort_enabled`` is true;
  ``sort_safe_pulse_us`` is the only optional key and is omitted when unset.
- Sensor active levels are the strings ``"LOW"`` / ``"HIGH"``; booleans are
  rejected (the meaning of ``true`` was ambiguous).
"""
from __future__ import annotations

from dataclasses import dataclass

LEVELS = ("LOW", "HIGH")
DIRECTIONS = ("CW", "CCW")


@dataclass(frozen=True)
class IntField:
    key: str
    lo: int
    hi: int
    unit: str
    sort: bool = False
    optional: bool = False


# Order and ranges mirror firmware.cpp kIntFields (profile_id / profile_version
# are added by the host from the product record, never typed in).
INT_FIELDS: tuple[IntField, ...] = (
    IntField("steps_per_rev", 64, 32768, "steps"),
    IntField("home_offset_steps", -32767, 32767, "steps"),
    IntField("step_interval_us", 500, 20000, "µs"),
    IntField("index_settle_ms", 0, 5000, "ms"),
    IntField("home_drift_tolerance_steps", 1, 4096, "steps"),
    IntField("ir1_debounce_ms", 0, 500, "ms"),
    IntField("home_debounce_ms", 0, 500, "ms"),
    IntField("feeler_debounce_ms", 0, 500, "ms"),
    IntField("ir2_min_pulse_ms", 1, 2000, "ms"),
    IntField("ir2_max_pulse_ms", 2, 10000, "ms"),
    IntField("exit_timeout_ms", 50, 30000, "ms"),
    IntField("max_empty_run", 1, 100, "pockets"),
    IntField("sort_pwm_hz", 40, 400, "Hz", sort=True),
    IntField("sort_pass_pulse_us", 500, 2500, "µs", sort=True),
    IntField("sort_reject_pulse_us", 500, 2500, "µs", sort=True),
    IntField("sort_safe_pulse_us", 500, 2500, "µs", sort=True, optional=True),
    IntField("sort_settle_ms", 50, 3000, "ms", sort=True),
    IntField("sort_clear_ms", 0, 3000, "ms", sort=True),
)
INT_BY_KEY = {f.key: f for f in INT_FIELDS}
LEVEL_FIELDS = ("ir1_active_level", "ir2_active_level", "home_active_level", "feeler_active_level")
DIRECTION_FIELD = "index_direction"

#: Machine parameters required for motion/inspection (READY needs all of them).
MOTION_FIELDS: tuple[str, ...] = (
    *(f.key for f in INT_FIELDS if not f.sort), *LEVEL_FIELDS, DIRECTION_FIELD,
)
#: Servo parameters required when automatic sorting is enabled.
SORT_FIELDS: tuple[str, ...] = tuple(f.key for f in INT_FIELDS if f.sort and not f.optional)
SORT_OPTIONAL_FIELDS: tuple[str, ...] = tuple(f.key for f in INT_FIELDS if f.sort and f.optional)
ALL_MACHINE_FIELDS: tuple[str, ...] = (*MOTION_FIELDS, "sort_enabled", *SORT_FIELDS, *SORT_OPTIONAL_FIELDS)

UNITS = {**{f.key: f.unit for f in INT_FIELDS}, **{k: "LOW/HIGH" for k in LEVEL_FIELDS}, DIRECTION_FIELD: "CW/CCW"}


def _is_int(v) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)


def check_value(key: str, value) -> bool:
    """True when ``value`` is a valid, non-null value for machine field ``key``."""
    if key in LEVEL_FIELDS:
        return value in LEVELS
    if key == DIRECTION_FIELD:
        return value in DIRECTIONS
    if key == "sort_enabled":
        return isinstance(value, bool)
    f = INT_BY_KEY.get(key)
    return f is not None and _is_int(value) and f.lo <= value <= f.hi


def assess(profile: dict, *, sort: bool) -> tuple[list[str], list[str]]:
    """Missing and invalid machine fields (per-field and cross-field rules)."""
    fields = SORT_FIELDS if sort else MOTION_FIELDS
    missing = [k for k in fields if profile.get(k) is None]
    invalid = [k for k in fields if profile.get(k) is not None and not check_value(k, profile[k])]
    if sort:
        safe = profile.get("sort_safe_pulse_us")
        if safe is not None and not check_value("sort_safe_pulse_us", safe):
            invalid.append("sort_safe_pulse_us")
        p, r = profile.get("sort_pass_pulse_us"), profile.get("sort_reject_pulse_us")
        if p is not None and p == r:
            invalid.append("sort_positions_must_differ")
        hz = profile.get("sort_pwm_hz")
        if check_value("sort_pwm_hz", hz):
            period = 1_000_000 // hz
            for k in ("sort_pass_pulse_us", "sort_reject_pulse_us", "sort_safe_pulse_us"):
                v = profile.get(k)
                if _is_int(v) and v >= period and "sort_pulse_exceeds_pwm_period" not in invalid:
                    invalid.append("sort_pulse_exceeds_pwm_period")
    else:
        lo, hi = profile.get("ir2_min_pulse_ms"), profile.get("ir2_max_pulse_ms")
        if _is_int(lo) and _is_int(hi) and hi <= lo:
            invalid.append("ir2_pulse_range")
        steps, tol, off = profile.get("steps_per_rev"), profile.get("home_drift_tolerance_steps"), profile.get("home_offset_steps")
        if check_value("steps_per_rev", steps):
            if _is_int(tol) and tol * 16 > steps:
                invalid.append("home_drift_tolerance_steps")
            if _is_int(off) and not (-steps < off < steps):
                invalid.append("home_offset_steps")
    return missing, invalid


def build_set_profile(profile: dict, *, profile_id: int, profile_version: int) -> dict:
    """The exact ``profile`` object of SET_PROFILE for a measured profile.

    Raises ``ValueError("machine_profile_incomplete:...")`` instead of sending
    anything partial, null or invalid.
    """
    missing, invalid = assess(profile, sort=False)
    sort_on = profile.get("sort_enabled") is True
    if sort_on:
        m2, i2 = assess(profile, sort=True)
        missing += m2
        invalid += i2
    if missing or invalid:
        raise ValueError(f"machine_profile_incomplete:missing={','.join(missing)}:invalid={','.join(invalid)}")
    out: dict = {"profile_id": int(profile_id), "profile_version": int(profile_version)}
    for k in MOTION_FIELDS:
        out[k] = profile[k]
    out["sort_enabled"] = sort_on
    if sort_on:
        for k in SORT_FIELDS:
            out[k] = profile[k]
        for k in SORT_OPTIONAL_FIELDS:
            if profile.get(k) is not None:
                out[k] = profile[k]
    return out
