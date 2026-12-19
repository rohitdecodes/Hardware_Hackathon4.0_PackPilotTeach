#pragma once
// PackPilot-Teach GLYPH C3 board configuration: the ONLY place that holds
// GPIO numbers and physical output permissions.
//
// Pin map source: the hardware team's GLYPH C3 sketch (v2.0, "as-built,
// breadboard verified"), carried unchanged through the T1 rollback build
// (firmware/legacy/t1). Stage T1 (2026-12-18) bench-verified on the real
// board: USB CDC link, and that the IR1 (GPIO0), IR2 (GPIO3), home (GPIO20)
// and feeler (GPIO2) inputs react. The hardware team's H6 safety approval
// (2026-12-19, docs/operation/H6_APPROVAL.md) covers the outputs: ULN2003
// IN1-IN4 on GPIO4-7, servo on GPIO10, and feeler divert. See
// firmware/docs/PIN_MAP.md.
//
// Output permissions (gates). Each is independent and defaults to false:
//   kAllowMotorOutputs        ULN2003 coil outputs (homing, JOG, indexing)
//   kAllowServoOutputs        Y-diverter PWM output (automatic sorting)
//   kFeelerSafeDivertApproved a feeler-tripped item may be routed to REJECT
//                             (otherwise it is held as UNKNOWN and faults)
// Setting any gate true requires a recorded H6 safety sign-off: write its
// reference into kH6SignoffRef, or the build fails. Code review, host tests
// and virtual tests are never H6 evidence.
//
// kProvisionalBootProfile: boot with the PROVISIONAL defaults of
// provisional_profile.hpp (supervised HOME / JOG only; BATCH_START is refused
// until the host applies a profile). Never a measurement: see that file.

namespace packpilot {

#if defined(PACKPILOT_VIRTUAL_BOARD)
// ---------------------------------------------------------------------------
// VIRTUAL BOARD: host simulation only (firmware/test/host). It runs the same
// firmware source against a simulated machine so motion and sorting logic can
// be tested end to end. It can never be compiled for the ESP32.
#if defined(ARDUINO_ARCH_ESP32) || defined(ESP_PLATFORM) || defined(ARDUINO)
#error "PACKPILOT_VIRTUAL_BOARD is host-simulation only and must never be built for hardware"
#endif
inline constexpr bool kAllowMotorOutputs = true;
inline constexpr bool kAllowServoOutputs = true;
#if defined(PACKPILOT_VIRTUAL_FEELER_DIVERT)
inline constexpr bool kFeelerSafeDivertApproved = true;
#else
inline constexpr bool kFeelerSafeDivertApproved = false;
#endif
inline constexpr char kH6SignoffRef[] = "VIRTUAL-BOARD-NOT-HARDWARE";
inline constexpr char kBoardName[] = "VIRTUAL_GLYPH_C3";
inline constexpr char kHardwareRevision[] = "virtual_machine_model";
inline constexpr bool kProvisionalBootProfile = false;  // virtual tests apply their own fixture profile
#else
// ---------------------------------------------------------------------------
// REAL BOARD: PCBCupid GLYPH C3 (ESP32-C3-MINI-1-N4).
#if defined(PACKPILOT_HOST_GATES_OFF)
// Host-test build only: the real board configuration with every output gate
// closed, so the gate refusals stay covered by tests. Never for the chip.
#if defined(ARDUINO_ARCH_ESP32) || defined(ESP_PLATFORM) || defined(ARDUINO)
#error "PACKPILOT_HOST_GATES_OFF is a host-test configuration only"
#endif
inline constexpr bool kAllowMotorOutputs = false;
inline constexpr bool kAllowServoOutputs = false;
inline constexpr bool kFeelerSafeDivertApproved = false;
inline constexpr char kH6SignoffRef[] = "";
#else
// Final configuration. Gates opened under the hardware team's H6 approval of
// 2026-12-19, recorded in docs/operation/H6_APPROVAL.md (no external
// certificate is held in this repository).
inline constexpr bool kAllowMotorOutputs = true;          // H6 approved
inline constexpr bool kAllowServoOutputs = true;          // H6 approved
inline constexpr bool kFeelerSafeDivertApproved = true;   // H6 approved (REJECT route for a double stack)
inline constexpr char kH6SignoffRef[] = "H6-HWTEAM-2026-12-19 docs/operation/H6_APPROVAL.md";
#endif
inline constexpr char kBoardName[] = "PCBCupid_GLYPH_C3";
inline constexpr char kHardwareRevision[] = "carrier_v1_breadboard_compat";
inline constexpr bool kProvisionalBootProfile = true;
#endif

static_assert(!(kAllowMotorOutputs || kAllowServoOutputs || kFeelerSafeDivertApproved) ||
                  kH6SignoffRef[0] != '\0',
              "an output gate is enabled without an H6 sign-off reference (kH6SignoffRef)");
static_assert(!kFeelerSafeDivertApproved || kAllowServoOutputs,
              "feeler divert needs the servo output gate: a REJECT cannot be routed without it");

// GPIO map (GLYPH C3, components up, USB-C down). 3.3 V logic only.
inline constexpr int kPinIr1 = 0;       // IR1 pocket inspection   INPUT   (T1: reacts)
inline constexpr int kPinLedGreen = 1;  // green PASS LED          active-HIGH
inline constexpr int kPinFeeler = 2;    // feeler switch           INPUT_PULLUP + ext. 2.2k (strapping pin)
inline constexpr int kPinIr2 = 3;       // IR2 exit                INPUT   (T1: reacts)
inline constexpr int kPinStepIn1 = 4;   // ULN2003 IN1             UNVERIFIED output
inline constexpr int kPinStepIn2 = 5;   // ULN2003 IN2             UNVERIFIED output
inline constexpr int kPinStepIn3 = 6;   // ULN2003 IN3             UNVERIFIED output
inline constexpr int kPinStepIn4 = 7;   // ULN2003 IN4             UNVERIFIED output
inline constexpr int kPinLedRedN = 8;   // red REJECT/FAULT LED    active-LOW (strapping pin)
inline constexpr int kPinServo = 10;    // Y-diverter servo signal UNVERIFIED output
inline constexpr int kPinHome = 20;     // home switch             INPUT_PULLUP (T1: reacts)
inline constexpr int kPinBuzzer = 21;   // active buzzer           active-HIGH (UART0 TX: chirps at boot)

}  // namespace packpilot
