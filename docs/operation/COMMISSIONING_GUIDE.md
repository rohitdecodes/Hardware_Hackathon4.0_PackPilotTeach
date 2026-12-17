# Commissioning Guide — hardware team handoff

Nothing in this guide has been performed on physical hardware yet.

Required before any physical output is enabled:
1. Final EasyEDA project, schematic/PCB/Gerbers, BOM, pin map, connector
   table and board photos; verify rails, GPIO2/GPIO8 strapping behaviour,
   servo supply and USB isolation.
2. Sign off the actual GPIO map, then — and only then — set the firmware
   gates (`BOARD_PINS_VERIFIED`, motor/servo enables) from evidence.
3. Measure, with bench logs: steps/rev (≥3 home-to-home runs + spread),
   index settle, IR1 empty/present levels, IR2 pulse range + exit
   timeout, feeler single-vs-double behaviour, servo PASS/REJECT pulse
   widths, settle and clear timings. Enter only measured values in the
   Teach wizard; missing values stay NOT_MEASURED and block sorting.
4. Confirm mechanically that a feeler-tripped double-stack can safely
   travel to the REJECT route. Only that approved case is an item
   REJECT; obstruction/uncertain cases remain hard faults.
5. Supervised PASS-only, REJECT-only and mixed batches; record whether
   bin destinations are sensor-confirmed (currently route-commanded +
   exit-detected only).

Calibration values, pin verification and physical acceptance are owned
by the hardware team and remain outstanding.
