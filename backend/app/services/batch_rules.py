from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class PassCheck:
    ok: bool
    reasons: list[str] = field(default_factory=list)


def validate_pass(
    *,
    homed: bool,
    profile_valid: bool,
    target: int,
    inspected: int,
    exits: int,
    inspected_pockets: list[int],
    exited_pockets: list[int],
    gate_open_confirmed: bool,
    gate_closed_confirmed: bool,
    final_drain_completed: bool,
    in_flight: int,
    unresolved_fault: bool,
    protocol_inconsistent: bool,
) -> PassCheck:
    """Independent PASS validation. Never infer PASS from target alone."""
    reasons: list[str] = []
    if not homed:
        reasons.append("not_homed")
    if not profile_valid or target <= 0:
        reasons.append("invalid_profile_or_target")
    if not gate_open_confirmed:
        reasons.append("gate_open_not_confirmed")
    if inspected != target:
        reasons.append(f"inspected_{inspected}_!=_target_{target}")
    if exits != target:
        reasons.append(f"exits_{exits}_!=_target_{target}")
    if sorted(exited_pockets) != sorted(inspected_pockets) or len(exited_pockets) != len(set(exited_pockets)):
        reasons.append("exit_pocket_mismatch_or_duplicate")
    if len(inspected_pockets) != inspected or len(exited_pockets) != exits:
        reasons.append("count_event_mismatch")
    if not gate_closed_confirmed:
        reasons.append("gate_close_not_confirmed")
    if not final_drain_completed:
        reasons.append("final_drain_not_completed")
    if in_flight != 0:
        reasons.append("in_flight_not_zero")
    if unresolved_fault:
        reasons.append("unresolved_fault")
    if protocol_inconsistent:
        reasons.append("protocol_inconsistent")
    return PassCheck(ok=not reasons, reasons=reasons)
