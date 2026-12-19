"""Hardware profile readiness (final demo).

A profile can run hardware only when every machine parameter of the frozen
SET_PROFILE schema (``machine_profile``) has a valid value AND each of those
values carries a calibration record marked MEASURED or VERIFIED, by a named
technician, for exactly that value. Present-but-unrecorded values are
PROVISIONAL: they may be applied to the device for commissioning moves, but
they never make a profile READY and never run a batch.

Statuses: NOT_MEASURED (values missing) / INVALID (a value breaks the schema)
/ PROVISIONAL (values complete, records incomplete) / READY.
"""
from __future__ import annotations

from app.services import machine_profile as mp

REQUIRED_FIELDS = list(mp.MOTION_FIELDS)
SORT_REQUIRED_FIELDS = list(mp.SORT_FIELDS)
RECORD_STATUSES = ("PROVISIONAL", "MEASURED", "VERIFIED")
ACCEPTED_RECORD_STATUSES = ("MEASURED", "VERIFIED")


def record_ok(profile: dict, key: str) -> bool:
    rec = (profile.get("calibration_records") or {}).get(key)
    return (isinstance(rec, dict) and rec.get("status") in ACCEPTED_RECORD_STATUSES
            and rec.get("value") == profile.get(key) and bool(str(rec.get("technician") or "").strip()))


def _status(missing: list[str], invalid: list[str], unrecorded: list[str]) -> str:
    if missing:
        return "NOT_MEASURED"
    if invalid:
        return "INVALID"
    if unrecorded:
        return "PROVISIONAL"
    return "READY"


def assess_profile(profile: dict) -> dict:
    missing, invalid = mp.assess(profile, sort=False)
    unrecorded = [k for k in REQUIRED_FIELDS if profile.get(k) is not None and not record_ok(profile, k)]
    status = _status(missing, invalid, unrecorded)
    return {"ready": status == "READY", "missing": missing, "invalid": invalid,
            "unrecorded": unrecorded, "values_complete": not missing and not invalid, "status": status}


def assess_sort_profile(profile: dict) -> dict:
    """Sorting readiness: measured servo values only, never guessed."""
    if profile.get("sort_enabled") is not True:
        return {"ready": False, "missing": ["sort_enabled"], "invalid": [], "unrecorded": [],
                "values_complete": False, "status": "NOT_MEASURED", "sort_enabled": False}
    missing, invalid = mp.assess(profile, sort=True)
    keys = [*SORT_REQUIRED_FIELDS, *[k for k in mp.SORT_OPTIONAL_FIELDS if profile.get(k) is not None]]
    unrecorded = [k for k in keys if profile.get(k) is not None and not record_ok(profile, k)]
    status = _status(missing, invalid, unrecorded)
    return {"ready": status == "READY", "missing": missing, "invalid": invalid, "unrecorded": unrecorded,
            "values_complete": not missing and not invalid, "status": status, "sort_enabled": True}
