# Demo Script

## Simulator demo (available now)
1. Start backend + frontend (see `docs/development/LOCAL_SETUP.md`).
2. Simulator tools → scenario `sort_mixed`, Connect simulator.
3. Run Batch → Home → Create batch (Items to process: 10) → confirm
   gate open → Start. Show per-item classification/route, pocket reuse
   across 10 items on an 8-pocket wheel, PASS/REJECT counters.
4. At target, close gate + confirm; final item drains. Result:
   COMPLETED with rejects present, 10/10 exits.
5. Recent Batches: open the batch timeline, download CSV exports, open
   the printable certificate (labelled SIMULATOR, destination not
   confirmed), show analytics totals.
6. Reconnect with `sort_feeler_reject`, `sort_unknown` and
   `sort_settle_fail` to show item-reject vs hard-fault vs never-PASS
   unknown behaviour.

## Physical demo (deferred)
Flashing, live USB, motor/servo calibration and physical sorting
acceptance require the assembled machine and signed-off pin map; they
are not part of this software demo and must not be claimed from
simulator results.
