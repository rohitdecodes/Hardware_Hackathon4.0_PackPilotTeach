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
    inspected_item_seqs: list[int] | None = None,
    exited_item_seqs: list[int] | None = None,
    pass_count: int = 0,
    reject_count: int = 0,
    unknown_count: int = 0,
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
    if inspected_item_seqs is not None and exited_item_seqs is not None:
        # Authoritative Phase 3 correlation: batch-scoped item_seq.
        # Pockets may legitimately repeat when the wheel reuses them.
        if len(inspected_item_seqs) != len(set(inspected_item_seqs)):
            reasons.append("duplicate_inspected_item_seq")
        if len(exited_item_seqs) != len(set(exited_item_seqs)):
            reasons.append("duplicate_exit_item_seq")
        if sorted(exited_item_seqs) != sorted(inspected_item_seqs):
            reasons.append("exit_item_seq_mismatch_or_unmatched")
        if len(inspected_item_seqs) != inspected or len(exited_item_seqs) != exits:
            reasons.append("count_event_mismatch")
        if unknown_count:
            reasons.append("unknown_items_present")
        if exits != pass_count + reject_count:
            reasons.append("exit_count_!=_pass_plus_reject")
    elif sorted(exited_pockets) != sorted(inspected_pockets) or len(exited_pockets) != len(set(exited_pockets)):
        reasons.append("exit_pocket_mismatch_or_duplicate")
    if inspected_item_seqs is None and len(inspected_pockets) != inspected or inspected_item_seqs is None and len(exited_pockets) != exits:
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


def derive_outcomes(*, terminal: str | None, validation_ok: bool,
                    pass_count: int, reject_count: int, unknown_count: int,
                    inspected: int) -> tuple[str, str]:
    """Separate execution outcome from quality outcome.

    BATCH_PASS/BATCH_REJECT wire events are retained for compatibility;
    this derivation is the authoritative persisted/displayed meaning.
    A cleanly processed batch with rejects is COMPLETED/REJECTS_PRESENT.
    """
    if terminal == "BATCH_PASS" and validation_ok and unknown_count == 0:
        execution = "COMPLETED"
    elif terminal in ("BATCH_PASS", "BATCH_REJECT"):
        execution = "COMPLETED" if (validation_ok and unknown_count == 0) else "UNRESOLVED"
    elif terminal == "FAULT":
        execution = "FAULTED"
    elif terminal == "ABORTED":
        execution = "ABORTED"
    else:
        execution = "UNRESOLVED"
    if execution != "COMPLETED" or inspected == 0:
        quality = "NOT_EVALUATED" if unknown_count == 0 and inspected == 0 else ("NOT_EVALUATED" if execution != "COMPLETED" else "ALL_PASS")
    elif reject_count > 0:
        quality = "REJECTS_PRESENT"
    elif unknown_count > 0:
        quality = "NOT_EVALUATED"
    else:
        quality = "ALL_PASS"
    if execution == "COMPLETED" and reject_count > 0:
        quality = "REJECTS_PRESENT"
    if execution == "COMPLETED" and unknown_count > 0:
        quality = "NOT_EVALUATED"
    return execution, quality


# --- Batch-record outcome summary (F6) --------------------------------------
#
# Counts come from the persisted execution/quality outcome (derive_outcomes),
# never from the legacy `result` field alone. Only execution_status COMPLETED
# counts as completed; running, unresolved, faulted and aborted batches never
# do. Every record lands in exactly one bucket, so the buckets sum to total.

#: Batch results that mean the batch has not finished yet.
NOT_STARTED_RESULTS = frozenset({"CREATED"})
IN_PROGRESS_RESULTS = frozenset({"RUNNING", "GATE_CLOSE_REQUIRED", "DRAINING"})

OUTCOME_KEYS = (
    "completed", "completed_all_pass", "completed_with_rejects", "completed_not_evaluated",
    "not_started", "in_progress", "faulted", "aborted", "unresolved",
)


def summarize_outcomes(rows) -> dict[str, int]:
    """Count batch records by outcome.

    ``rows`` yields ``(result, execution_status, quality_status)``. Precedence:

    1. ``execution_status == COMPLETED`` -> completed, split by quality
       (ALL_PASS / REJECTS_PRESENT / anything else = not evaluated).
    2. result CREATED -> not_started; RUNNING / GATE_CLOSE_REQUIRED /
       DRAINING -> in_progress.
    3. ``execution_status == FAULTED`` -> faulted (includes a faulted batch
       later marked ABORTED by a fault reset).
    4. ``execution_status == ABORTED`` or result ABORTED -> aborted (an
       operator stop sets result ABORTED but leaves execution UNRESOLVED).
    5. everything else -> unresolved: PAUSED, INCONSISTENT, CONNECTION_LOST,
       unvalidated REJECT, and legacy rows migrated without an outcome.
    """
    counts = dict.fromkeys(OUTCOME_KEYS, 0)
    for result, execution, quality in rows:
        if execution == "COMPLETED":
            counts["completed"] += 1
            if quality == "ALL_PASS":
                counts["completed_all_pass"] += 1
            elif quality == "REJECTS_PRESENT":
                counts["completed_with_rejects"] += 1
            else:
                counts["completed_not_evaluated"] += 1
        elif result in NOT_STARTED_RESULTS:
            counts["not_started"] += 1
        elif result in IN_PROGRESS_RESULTS:
            counts["in_progress"] += 1
        elif execution == "FAULTED":
            counts["faulted"] += 1
        elif execution == "ABORTED" or result == "ABORTED":
            counts["aborted"] += 1
        else:
            counts["unresolved"] += 1
    return counts
