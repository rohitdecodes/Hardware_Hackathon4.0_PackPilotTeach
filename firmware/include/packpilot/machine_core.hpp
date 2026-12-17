#pragma once
#include <cstdint>
#include <optional>
#include <string>

namespace packpilot {

enum class Classification { Pass, Reject, Unknown };
enum class ServoState { Unconfigured, Idle, MovingToPass, MovingToReject, PassRouteReady, RejectRouteReady, Fault, Unknown };

struct SortConfig {
  bool sort_enabled = false;
  std::optional<int> pass_pulse_us;    // NOT_MEASURED until physically calibrated
  std::optional<int> reject_pulse_us;  // NOT_MEASURED until physically calibrated
  std::optional<int> settle_ms;        // NOT_MEASURED until physically calibrated
  bool safely_divertible_feeler_approved = false;  // requires hardware safety approval
  bool valid() const { return sort_enabled && pass_pulse_us && reject_pulse_us && settle_ms; }
};

// Deterministic classification. A safely divertible double-stack is an
// item REJECT; unsafe/uncertain conditions are handled as faults by the
// caller and never reach this function as a divert decision.
inline Classification classify(bool item_present, bool feeler_trip, bool safely_divertible) {
  if (!item_present) return Classification::Unknown;  // EMPTY creates no item cycle
  if (feeler_trip) return safely_divertible ? Classification::Reject : Classification::Unknown;
  return Classification::Pass;
}

class ServoDiverter {
 public:
  explicit ServoDiverter(SortConfig cfg) : cfg_(cfg) {}
  // Local firmware route selection only. No host PWM command exists.
  // With output gates disabled this records intent/state; it does not
  // energize any pin (physical driver arrives after board sign-off).
  ServoState commandRoute(Classification cls) {
    if (!cfg_.valid()) { state_ = ServoState::Unconfigured; return state_; }
    if (cls == Classification::Pass) state_ = ServoState::PassRouteReady;
    else if (cls == Classification::Reject) state_ = ServoState::RejectRouteReady;
    else { state_ = ServoState::Unknown; return state_; }
    return state_;
  }
  bool routeReady() const { return state_ == ServoState::PassRouteReady || state_ == ServoState::RejectRouteReady; }
  ServoState state() const { return state_; }
 private:
  SortConfig cfg_;
  ServoState state_ = ServoState::Unconfigured;
};

inline bool canReleaseItem(Classification cls, const ServoDiverter& servo) {
  return cls != Classification::Unknown && servo.routeReady();
}

inline const char* toString(Classification c) {
  switch (c) { case Classification::Pass: return "PASS"; case Classification::Reject: return "REJECT"; default: return "UNKNOWN"; }
}
}  // namespace packpilot
