// PackPilot-Teach firmware entry point (hardware-pending).
// Safe boot only: no motor/servo output is enabled in this build.
// Physical USB CDC, drivers and commissioning arrive after the hardware
// team's verified pin map / electrical sign-off (see docs/PIN_MAP.md).
#include "packpilot/board_config.hpp"
#include "packpilot/machine_core.hpp"

#if defined(ARDUINO)
#include <Arduino.h>
void setup() {
  static_assert(!packpilot::kAllowMotorOutputs, "motor outputs must stay disabled until sign-off");
  static_assert(!packpilot::kAllowServoOutputs, "servo outputs must stay disabled until sign-off");
  // USB CDC serial bring-up is added with the verified GLYPH C3 target.
}
void loop() {}
#else
int main() { return packpilot::kBoardPinsVerified ? 1 : 0; }
#endif
