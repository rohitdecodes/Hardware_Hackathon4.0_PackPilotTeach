# Firmware build

Controller: PCBCupid GLYPH C3 / ESP32-C3-MINI-1-N4 (proposed target from
handoff; exact Arduino/PlatformIO board id and toolchain version are
**not verified** — no PlatformIO/Arduino toolchain is installed in the
current development environment, so no target firmware binary was built).

What exists now (software-only):
- Safe-boot entry point with motor/servo output gates disabled.
- Pure C++17 machine-core (classification, servo route state, release
  interlock) with host tests — no Arduino dependency.

Host tests (any C++17 compiler):
```
g++ -std=c++17 -I firmware/include firmware/test/test_machine_core.cpp -o /tmp/test_machine_core
```

Deferred until hardware sign-off: USB CDC JSONL firmware loop, stepper /
sensor / servo drivers, calibration, flashing and bench tests.
Servo route selection is local firmware behaviour; the host never sends
PWM, angles or pulse widths.
