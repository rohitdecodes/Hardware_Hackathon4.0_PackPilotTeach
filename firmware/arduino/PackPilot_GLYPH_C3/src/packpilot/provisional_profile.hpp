#pragma once
// PROVISIONAL boot profile. NOT MEASURED, NOT VERIFIED.
//
// Every value is carried over unchanged from the "PROVISIONAL DEFAULTS" of
// the hardware team's T1 sketch (firmware/legacy/t1/..., ProfileConfig and its
// fixed step timing). Nothing here is new and nothing is a measurement; the
// numbers only let a supervised technician HOME and JOG the wheel at H7 to take
// the real measurements.
//
// Safety properties of this profile (firmware.cpp):
//  - profile_id 0: reported as such in DEVICE_READY / HB so the host can tell
//    it apart from any product profile (host profile ids are >= 1).
//  - BATCH_START is refused ("profile_provisional") while it is active; a batch
//    needs a profile applied by the host (and the backend demands READY).
//  - Automatic sorting is off: the project has no PASS / REJECT servo pulse or
//    servo settle time, and none is guessed. The servo is never driven by it.
//  - Home-drift tolerance is not configured (T1 had no drift detector); drift
//    checks only run during batches, which this profile cannot start.
//  - It is replaced by the first valid SET_PROFILE and restored only by reboot.
#include <stdint.h>

namespace packpilot {
namespace provisional {

inline constexpr long kProfileId = 0;                 // marker: firmware provisional profile
inline constexpr int32_t kStepsPerRev = 4096;         // T1: "Nominal; update via SET_PROFILE after H7"
inline constexpr int32_t kHomeOffsetSteps = 0;        // T1
inline constexpr bool kIndexCw = true;                // T1 indexes with the IN1->IN4 sequence ("CW")
inline constexpr uint32_t kStepIntervalUs = 1500;     // T1 fixed step timing
inline constexpr uint32_t kIndexSettleMs = 120;       // T1
inline constexpr int32_t kHomeDriftToleranceSteps = 0;  // not configured (T1 had no drift detection)
inline constexpr bool kIr1ActiveLow = true;           // T1
inline constexpr bool kIr2ActiveLow = true;           // T1
inline constexpr bool kHomeActiveLow = true;          // T1
inline constexpr bool kFeelerActiveLow = true;        // T1
inline constexpr uint32_t kDebounceMs = 0;            // T1 read inputs without debounce
inline constexpr uint32_t kIr2MinPulseMs = 15;        // T1
inline constexpr uint32_t kIr2MaxPulseMs = 500;       // T1
inline constexpr uint32_t kExitTimeoutMs = 1200;      // T1
inline constexpr int32_t kMaxEmptyRun = 10;           // T1
inline constexpr uint32_t kSortPwmHz = 50;            // T1 (recorded; sorting stays off)
inline constexpr uint32_t kSortClearMs = 150;         // T1 (recorded; sorting stays off)

// The same structural rules SET_PROFILE enforces.
static_assert(kStepsPerRev >= 64 && kStepsPerRev <= 32768, "steps_per_rev out of range");
static_assert(kHomeOffsetSteps > -kStepsPerRev && kHomeOffsetSteps < kStepsPerRev, "home offset beyond one revolution");
static_assert(kStepIntervalUs >= 500 && kStepIntervalUs <= 20000, "step interval out of range");
static_assert(kIr2MinPulseMs >= 1 && kIr2MinPulseMs < kIr2MaxPulseMs && kIr2MaxPulseMs <= 10000, "IR2 pulse range");
static_assert(kExitTimeoutMs >= 50 && kExitTimeoutMs <= 30000, "exit timeout out of range");
static_assert(kMaxEmptyRun >= 1 && kMaxEmptyRun <= 100, "max empty run out of range");
static_assert(kIndexSettleMs <= 5000 && kDebounceMs <= 500, "timing out of range");

}  // namespace provisional
}  // namespace packpilot
