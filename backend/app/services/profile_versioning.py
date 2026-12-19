"""Profile version updates and commissioning invalidation (release hardening).

Every profile save creates a new profile version. A READY status attests the
values of one specific version (technician, evidence, confirmation), so a
change to any calibration-affecting value — or to the ring the profile was
measured on — must not inherit it: the profile becomes STALE and has to be
commissioned again before it can run hardware (begin requires READY).

Historical versions stay immutable: every batch keeps the exact profile
snapshot + hash it ran with, and the superseded commissioning record is kept
in the new version under ``superseded_commissioning``.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone

# Keys that describe the product or the commissioning record rather than a
# measured / configured machine value. Any other key — including keys added
# later — is treated as calibration-affecting (fail safe).
NON_CALIBRATION_KEYS = frozenset({
    "name", "sku", "target_min", "target_max", "taught_at",
    "commissioned_at", "commissioned_by", "commissioning_evidence", "commissioned_device",
    "superseded_commissioning",
    "sort_calibration_status", "sort_calibrated_at", "sort_calibrated_by", "sort_evidence",
    # Per-value attestations. They never change machine behaviour; a value change
    # downgrades its record to PROVISIONAL and readiness re-checks every record.
    "calibration_records",
})
COMMISSIONING_KEYS = ("commissioned_at", "commissioned_by", "commissioning_evidence", "commissioned_device")
STALE = "STALE"


def calibration_changes(old: dict, new: dict) -> list[str]:
    """Names of calibration-affecting profile keys whose value differs."""
    keys = (set(old) | set(new)) - NON_CALIBRATION_KEYS
    return sorted(k for k in keys if old.get(k) != new.get(k))


RECORD_SERVER_KEYS = ("value", "unit", "recorded_at", "fw", "device_id", "board", "source")


def stamp_calibration_records(old: dict, new: dict, device: dict | None) -> None:
    """Server-side stamping of per-value calibration records (in place).

    The client supplies, per machine field, ``status`` (PROVISIONAL / MEASURED /
    VERIFIED), ``method``, ``evidence`` and ``technician``. The server stamps
    the value the record attests, its unit, the time and the identity of the
    connected device and firmware. A value that changes without an updated
    record falls back to PROVISIONAL: a record never attests a value it was not
    made for. Records for non-machine keys are dropped.
    """
    from app.services import machine_profile as mp
    from app.services.profile_readiness import RECORD_STATUSES

    old_recs = dict(old.get("calibration_records") or {})
    new_recs = dict(new.get("calibration_records") or {})
    out: dict = {}
    now = datetime.now(timezone.utc).isoformat()
    for key in mp.ALL_MACHINE_FIELDS:
        if key == "sort_enabled":
            continue
        rec = new_recs.get(key)
        prev = old_recs.get(key)
        if not isinstance(rec, dict):
            if isinstance(prev, dict) and new.get(key) is not None:
                rec = dict(prev)
            else:
                continue
        client = {k: rec.get(k) for k in ("status", "method", "evidence", "technician")}
        if client["status"] not in RECORD_STATUSES:
            client["status"] = "PROVISIONAL"
        prev_client = {k: (prev or {}).get(k) for k in ("status", "method", "evidence", "technician")}
        value_changed = old.get(key) != new.get(key)
        if value_changed and client == prev_client:
            client["status"] = "PROVISIONAL"  # new value, old attestation: not measured yet
        if value_changed or client != prev_client or not isinstance(prev, dict):
            stamped = {**client, "value": new.get(key), "unit": mp.UNITS.get(key), "recorded_at": now,
                       "source": (device or {}).get("source"), "fw": (device or {}).get("fw"),
                       "device_id": (device or {}).get("device_id"), "board": (device or {}).get("board")}
        else:
            stamped = {**prev, **client}
        out[key] = stamped
    if out or "calibration_records" in new:
        new["calibration_records"] = out


def apply_profile_update(product, *, profile: dict | None, ring_id: str | None,
                         device: dict | None = None) -> list[str]:
    """Apply a profile and / or ring change to ``product`` (a Product row).

    Returns the calibration-affecting changes. A READY profile with any such
    change becomes STALE; its commissioning record moves to
    ``superseded_commissioning`` so the new version never claims it.
    """
    old_profile = json.loads(product.profile_json or "{}")
    new_profile = dict(profile) if profile is not None else dict(old_profile)
    if profile is not None:
        stamp_calibration_records(old_profile, new_profile, device)
    changed = calibration_changes(old_profile, new_profile) if profile is not None else []
    if ring_id is not None and ring_id != product.ring_id:
        changed.append("ring_id")
        product.ring_id = ring_id

    invalidate = product.calibration_status == "READY" and bool(changed)
    if invalidate:
        new_profile = {k: v for k, v in new_profile.items() if k not in COMMISSIONING_KEYS}
        new_profile["superseded_commissioning"] = {
            "profile_version": product.profile_version,
            **{k: old_profile.get(k) for k in COMMISSIONING_KEYS},
            "superseded_at": datetime.now(timezone.utc).isoformat(),
            "changed": changed,
        }
        product.calibration_status = STALE
    if profile is not None or invalidate:
        product.profile_json = json.dumps(new_profile)
        product.profile_version += 1
    return changed
