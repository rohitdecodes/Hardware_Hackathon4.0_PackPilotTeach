// Pure decision logic used by firmware.cpp (machine_core.hpp).
#include <cassert>
#include <cstdio>

#include "machine_core.hpp"
using namespace packpilot;

int main() {
  assert(classify(true, false, false) == Classification::Pass);
  assert(classify(true, true, true) == Classification::Reject);     // divertible double-stack
  assert(classify(true, true, false) == Classification::Unknown);   // not divertible: hold, never PASS
  assert(classify(false, false, true) == Classification::Unknown);  // caller never classifies EMPTY
  // Pocket targets: a measured steps/rev not divisible by 8 never accumulates error.
  assert(pocketStepTarget(4076, 0) == 0);
  assert(pocketStepTarget(4076, 8) == 4076);
  int sum = 0;
  for (int k = 0; k < 8; k++) sum += pocketStepTarget(4076, k + 1) - pocketStepTarget(4076, k);
  assert(sum == 4076);
  assert(forwardDistance(2000, 10, 2048) == 58);
  assert(ringDistance(2040, 8, 2048) == 16);
  assert(classifyIr2Pulse(5, 10, 120) == Ir2Pulse::Glitch);
  assert(classifyIr2Pulse(10, 10, 120) == Ir2Pulse::Valid);
  assert(classifyIr2Pulse(121, 10, 120) == Ir2Pulse::TooLong);
  std::puts("machine_core host tests passed");
  return 0;
}
