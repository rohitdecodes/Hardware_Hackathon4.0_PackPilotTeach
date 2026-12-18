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
    "commissioned_at", "commissioned_by", "commissioning_evidence", "superseded_commissioning",
    "sort_calibration_status", "sort_calibrated_at", "sort_calibrated_by", "sort_evidence",
})
COMMISSIONING_KEYS = ("commissioned_at", "commissioned_by", "commissioning_evidence")
STALE = "STALE"


def calibration_changes(old: dict, new: dict) -> list[str]:
    """Names of calibration-affecting profile keys whose value differs."""
    keys = (set(old) | set(new)) - NON_CALIBRATION_KEYS
    return sorted(k for k in keys if old.get(k) != new.get(k))


def apply_profile_update(product, *, profile: dict | None, ring_id: str | None) -> list[str]:
    """Apply a profile and / or ring change to ``product`` (a Product row).

    Returns the calibration-affecting changes. A READY profile with any such
    change becomes STALE; its commissioning record moves to
    ``superseded_commissioning`` so the new version never claims it.
    """
    old_profile = json.loads(product.profile_json or "{}")
    new_profile = dict(profile) if profile is not None else dict(old_profile)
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
