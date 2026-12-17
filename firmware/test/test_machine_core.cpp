#include <cassert>
#include <iostream>
#include "packpilot/board_config.hpp"
#include "packpilot/machine_core.hpp"
using namespace packpilot;
int main() {
  static_assert(!kBoardPinsVerified && !kAllowMotorOutputs && !kAllowServoOutputs);
  assert(classify(true, false, false) == Classification::Pass);
  assert(classify(true, true, true) == Classification::Reject);   // safely divertible
  assert(classify(true, true, false) == Classification::Unknown); // unsafe -> fault path, never PASS
  SortConfig unmeasured; unmeasured.sort_enabled = true;
  ServoDiverter s1(unmeasured);
  assert(s1.commandRoute(Classification::Pass) == ServoState::Unconfigured);
  assert(!canReleaseItem(Classification::Pass, s1));
  SortConfig measured; measured.sort_enabled = true; measured.pass_pulse_us = 1500; measured.reject_pulse_us = 1000; measured.settle_ms = 100;
  ServoDiverter s2(measured);
  assert(s2.commandRoute(Classification::Reject) == ServoState::RejectRouteReady);
  assert(canReleaseItem(Classification::Reject, s2));
  assert(!canReleaseItem(Classification::Unknown, s2));
  std::cout << "firmware host tests passed\n";
}
