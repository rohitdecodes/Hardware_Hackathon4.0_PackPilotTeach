# Operator Guide — PackPilot-Teach

Status: software-complete / hardware-pending. Simulator and physical
hardware are always labelled separately (SIMULATOR / HARDWARE banner).

1. Connect: choose Simulator (or Hardware with an explicit USB serial
   port) in the header. Controls stay disabled until connected.
2. Select product, enter **Items to process** (inspection target — not a
   guaranteed count of good items in the PASS bag).
3. Home the wheel, create the batch, confirm the manual gate is open,
   then start.
4. During the run, watch Inspected, Exited, PASS, REJECT, Unknown and
   In flight separately. Each item shows its classification, reason and
   servo route commanded. "Route commanded; exit detected" does not mean
   the bin destination was sensor-confirmed.
5. At target, physically close the gate and confirm; the final item
   drains. A batch can finish `COMPLETED — 8 PASS / 2 REJECT — 10/10
   exits`: execution and quality are reported separately.
6. Faults: stop, isolate power before reaching into the mechanism,
   reconcile any pending item, then re-home/purge as instructed. There
   is no automatic resume after a fault or USB disconnect.
7. History, CSV exports, printable certificates and analytics are under
   Recent Batches. Simulator certificates are not production certificates.
