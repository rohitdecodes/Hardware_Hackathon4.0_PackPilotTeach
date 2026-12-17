#pragma once
// Proposed hardware configuration ONLY. Not bench-verified.
// Hardware team owns schematic, voltage, strapping-pin and bench sign-off.
namespace packpilot {
inline constexpr bool kBoardPinsVerified = false;
inline constexpr bool kAllowMotorOutputs = false;
inline constexpr bool kAllowServoOutputs = false;
// Proposed in the 17 Dec handoff; verify against the actual PCB before use.
inline constexpr int kProposedServoGpio = 10;
inline constexpr int kProposedFeelerGpio = 2;  // strapping pin: review boot behaviour
inline constexpr int kProposedRedLedGpio = 8;  // strapping pin: review boot behaviour
}  // namespace packpilot
