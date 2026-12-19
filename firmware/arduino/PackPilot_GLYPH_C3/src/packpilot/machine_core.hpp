#pragma once
// Pure decision logic shared by the firmware and its host tests.
// No Arduino dependency; firmware.cpp calls these for every decision.
#include <stdint.h>

namespace packpilot {

enum class Classification { Pass, Reject, Unknown };

// Item classification at the inspection station.
//   item_present   debounced IR1 says an item is in the pocket
//   feeler_trip    debounced feeler says double-stack / protruding item
//   divert_allowed a REJECT can be physically routed: sorting enabled, the
//                  servo output gate is on and the feeler-divert gate is on
// An absent item is never classified (EMPTY creates no item cycle); the
// caller must not call this for an empty pocket. A feeler trip that cannot
// be diverted safely is UNKNOWN (held as a fault), never PASS.
inline Classification classify(bool item_present, bool feeler_trip, bool divert_allowed) {
  if (!item_present) return Classification::Unknown;
  if (feeler_trip) return divert_allowed ? Classification::Reject : Classification::Unknown;
  return Classification::Pass;
}

inline const char* toString(Classification c) {
  switch (c) {
    case Classification::Pass: return "PASS";
    case Classification::Reject: return "REJECT";
    default: return "UNKNOWN";
  }
}

// Absolute step target of pocket k (0..8) for a measured steps_per_rev that
// need not be divisible by 8: rounding per pocket keeps the error bounded
// to half a step instead of accumulating every index.
inline int32_t pocketStepTarget(int32_t steps_per_rev, int32_t k) {
  return (int32_t)(((int64_t)steps_per_rev * k * 2 + 8) / 16);
}

// Forward (index-direction) distance from `from` to `to` on a ring of n steps.
inline int32_t forwardDistance(int32_t from, int32_t to, int32_t n) {
  int32_t d = (to - from) % n;
  return d < 0 ? d + n : d;
}

// Shortest circular distance between two ring positions.
inline int32_t ringDistance(int32_t a, int32_t b, int32_t n) {
  int32_t d = forwardDistance(a, b, n);
  return d > n / 2 ? n - d : d;
}

// IR2 pulse classification by duration (ms) against the measured window.
enum class Ir2Pulse { Glitch, Valid, TooLong };
inline Ir2Pulse classifyIr2Pulse(uint32_t pulse_ms, uint32_t min_ms, uint32_t max_ms) {
  if (pulse_ms < min_ms) return Ir2Pulse::Glitch;
  if (pulse_ms > max_ms) return Ir2Pulse::TooLong;
  return Ir2Pulse::Valid;
}

}  // namespace packpilot
