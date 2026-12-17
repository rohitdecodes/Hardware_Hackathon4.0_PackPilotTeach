"""P3-7/P3-8: exports, certificate and analytics from persisted records only."""
from __future__ import annotations

import csv
import html
import io
from collections import Counter


def _csv(rows: list[dict], fields: list[str]) -> str:
    out = io.StringIO()
    w = csv.DictWriter(out, fieldnames=fields, extrasaction="ignore")
    w.writeheader()
    for r in rows:
        w.writerow(r)
    return out.getvalue()


def batch_csv(batches: list[dict]) -> str:
    return _csv(batches, ["id", "lot_number", "product_id", "profile_version", "profile_hash", "target",
                          "inspected_count", "exit_count", "pass_count", "reject_count", "unknown_count",
                          "execution_status", "quality_status", "result", "source", "started_at", "ended_at", "duration_ms"])


def item_csv(cycles: list[dict]) -> str:
    return _csv(cycles, ["item_seq", "pocket", "classification", "classification_reason", "route",
                         "servo_state", "exit_detected", "destination_confirmed", "pulse_ms", "dt_ms"])


def fault_csv(faults: list[dict]) -> str:
    return _csv(faults, ["id", "code", "pocket", "device_seq", "raised_at"])


def certificate_html(batch: dict, cycles: list[dict], faults: list[dict]) -> str:
    src = html.escape(str(batch.get("source", "")).upper())
    rows = "".join(
        "<tr><td>#{}</td><td>P{}</td><td>{}</td><td>{}</td><td>{}</td><td>{}</td></tr>".format(
            c["item_seq"], int(c["pocket"]) + 1, html.escape(str(c.get("classification") or "NOT_RECORDED")),
            html.escape(str(c.get("classification_reason") or "")), html.escape(str(c.get("route") or "")),
            "exit detected" if c.get("exit_detected") else "no exit")
        for c in cycles)
    fault_txt = html.escape(", ".join(f["code"] for f in faults) or "none")
    return f"""<!doctype html><html><head><meta charset="utf-8"><title>Batch certificate {html.escape(str(batch.get('lot_number')))}</title>
<style>body{{font-family:sans-serif}} table{{border-collapse:collapse}} td,th{{border:1px solid #ccc;padding:4px 8px}}</style></head>
<body><h1>PackPilot-Teach batch certificate</h1>
<p>Source: <strong>{src}</strong>{' — simulator output, not a physical production certificate' if src == 'SIMULATOR' else ''}</p>
<p>Lot: {html.escape(str(batch.get('lot_number')))} · Profile v{batch.get('profile_version')} · Hash {html.escape(str(batch.get('profile_hash') or ''))} · Sort hash {html.escape(str(batch.get('sort_hash') or ''))}</p>
<p>Items to process: {batch.get('target')} · Inspected: {batch.get('inspected_count')} · Exits: {batch.get('exit_count')} ·
PASS: {batch.get('pass_count', 0)} · REJECT: {batch.get('reject_count', 0)} · Unknown/in-flight: {batch.get('unknown_count', 0)}/{batch.get('in_flight', 0)}</p>
<p>Execution: <strong>{html.escape(str(batch.get('execution_status')))}</strong> · Quality: <strong>{html.escape(str(batch.get('quality_status')))}</strong></p>
<p>Route commanded and exit detected are recorded separately. Destination is <strong>not confirmed</strong> without a downstream bin sensor; this certificate does not claim PASS-bin delivery.</p>
<p>Faults: {fault_txt}</p>
<table><tr><th>Item</th><th>Pocket</th><th>Classification</th><th>Reason</th><th>Route commanded</th><th>Exit</th></tr>{rows}</table>
</body></html>"""


def compute_analytics(batches: list[dict], cycles: list[dict], faults: list[dict]) -> dict:
    inspected = sum(b.get("inspected_count", 0) for b in batches)
    exits = sum(b.get("exit_count", 0) for b in batches)
    passed = sum(b.get("pass_count", 0) for b in batches)
    rejected = sum(b.get("reject_count", 0) for b in batches)
    total_ms = sum(b.get("duration_ms") or 0 for b in batches)
    reasons = Counter(c.get("classification_reason") for c in cycles if c.get("classification") == "REJECT" and c.get("classification_reason"))
    pockets: dict[str, Counter] = {}
    for c in cycles:
        key = f"P{int(c['pocket']) + 1}"
        pockets.setdefault(key, Counter())[c.get("classification") or "UNKNOWN"] += 1
    return {
        "batches": len(batches),
        "completed": sum(1 for b in batches if b.get("execution_status") == "COMPLETED"),
        "inspected": inspected, "exits": exits, "pass_count": passed, "reject_count": rejected,
        "reject_rate": (rejected / inspected) if inspected else 0.0,
        "yield": (passed / inspected) if inspected else 0.0,
        "throughput_per_min": (exits / (total_ms / 60000)) if total_ms else 0.0,
        "fault_count": len(faults),
        "faults_by_code": dict(Counter(f["code"] for f in faults)),
        "reject_reasons": dict(reasons),
        "per_pocket": {k: dict(v) for k, v in sorted(pockets.items())},
    }
