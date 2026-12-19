"""Build and run the firmware host tests (real firmware source, simulated time).

    python firmware/test/host/run_host_tests.py

Needs a C++17 g++ on PATH or in GXX. Builds three variants of the same
firmware.cpp into firmware/test/host/build (git-ignored):
  real     board_config.hpp exactly as shipped (H6 gates open, provisional boot profile)
  gatesoff -DPACKPILOT_HOST_GATES_OFF (real board, every output gate closed; host only)
  virtual  -DPACKPILOT_VIRTUAL_BOARD (host-only gates; cannot build for ESP32)
  divert   virtual board plus the feeler-divert gate
and runs every applicable scenario in its own process.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
FW = HERE.parents[1]
SRC = FW / "arduino" / "PackPilot_GLYPH_C3" / "src" / "packpilot"
BUILD = HERE / "build"
GXX = os.environ.get("GXX") or shutil.which("g++") or "g++"
FLAGS = ["-std=c++17", "-O2", "-Wall", "-Wextra", "-Werror", "-I", str(HERE)]
VARIANTS = {"real": [], "gatesoff": ["-DPACKPILOT_HOST_GATES_OFF"], "virtual": ["-DPACKPILOT_VIRTUAL_BOARD"],
            "divert": ["-DPACKPILOT_VIRTUAL_BOARD", "-DPACKPILOT_VIRTUAL_FEELER_DIVERT"]}


def build(name: str, defs: list[str], main: str, out: str) -> Path:
    exe = BUILD / (out + (".exe" if os.name == "nt" else ""))
    cmd = [GXX, *FLAGS, *defs, str(SRC / "firmware.cpp"), str(HERE / "arduino_stub.cpp"), str(HERE / main), "-o", str(exe)]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        print(r.stdout + r.stderr)
        raise SystemExit(f"build failed: {name}")
    return exe


def main() -> int:
    """Usage: run_host_tests.py [variant,...]   (default: every variant)."""
    only = set(sys.argv[1].split(",")) if len(sys.argv) > 1 else set(VARIANTS)
    variants = {k: v for k, v in VARIANTS.items() if k in only}
    BUILD.mkdir(exist_ok=True)
    total = failed = 0
    # Pure decision logic (machine_core.hpp) on its own.
    core = BUILD / ("test_machine_core" + (".exe" if os.name == "nt" else ""))
    r = subprocess.run([GXX, *FLAGS, "-I", str(SRC), str(HERE / "test_machine_core.cpp"), "-o", str(core)],
                       capture_output=True, text=True)
    if r.returncode != 0:
        print(r.stdout + r.stderr)
        return 1
    r = subprocess.run([str(core)], capture_output=True, text=True)
    total += 1
    ok = r.returncode == 0
    failed += not ok
    print(f"{'PASS' if ok else 'FAIL'}  core/test_machine_core")
    for name, defs in variants.items():
        exe = build(name, defs, "test_firmware.cpp", f"test_firmware_{name}")
        names = subprocess.run([str(exe), "--list"], capture_output=True, text=True, check=True).stdout.split()
        for n in names:
            r = subprocess.run([str(exe), n], capture_output=True, text=True, timeout=300)
            total += 1
            ok = r.returncode == 0
            failed += not ok
            print(f"{'PASS' if ok else 'FAIL'}  {name}/{n}")
            if not ok:
                print(r.stderr.rstrip())
    # Real-time virtual devices for the backend end-to-end suite (scripts/virtual_t2).
    for name, defs in variants.items():
        build(name, [*defs, "-static"], "vdevice.cpp", f"vdevice_{name}")
    print(f"\n{total - failed}/{total} host firmware scenarios passed (virtual devices built in {BUILD})")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
