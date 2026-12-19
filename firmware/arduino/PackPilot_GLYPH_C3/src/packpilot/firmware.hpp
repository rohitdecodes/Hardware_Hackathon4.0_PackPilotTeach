#pragma once
// PackPilot-Teach GLYPH C3 firmware: protocol v1 device, machine state
// machine, inspection, sorting and fault handling. The sketch only calls
// setup()/loop(); host tests drive the same functions with a stub Arduino.
#include <stdint.h>

namespace packpilot {
namespace fw {

inline constexpr char kFirmwareVersion[] = "glyphc3-3.0.0-rc2";
inline constexpr unsigned kMaxLineBytes = 1024;  // includes the JSON, excludes "\n"

void setup();
void loop();

// Read-only introspection for host tests (no effect on behaviour).
struct DebugView {
  const char* state;
  bool homed;
  bool profile_valid;
  long profile_id;
  bool profile_provisional;
  int pocket;        // -1 when not homed
  int in_flight;
  int inspected;
  int exits;
  int32_t abs_pos;   // steps from pocket 0 (homed) or since boot
  const char* fault_code;
  bool servo_attached;
  int servo_pulse_us;
  bool coils_energized;
  bool diag_on;
  bool watchdog_armed;
  bool home_drift;
  unsigned long tx_queued_bytes;   // serial output waiting for the USB driver
  unsigned long tx_dropped_lines;  // whole lines dropped while the host was not reading
};
DebugView debugView();

}  // namespace fw
}  // namespace packpilot
