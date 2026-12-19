// ============================================================================
// PackPilot-Teach — PCBCupid GLYPH C3 (ESP32-C3) Protocol v1 Firmware (v2.0.1-t1)
// Chunk 1 + Chunk 2 Audit-Clean Release:
//   - Aligns with firmware/include/packpilot/machine_core.hpp & board_config.hpp
//   - 100% non-blocking cooperative tick loop (HB & BATCH_STOP stay responsive)
//   - Hardened static 512-byte JSONL framer (discards oversized frames cleanly)
//   - Atomic SET_PROFILE parsing & validation (no partial mutation on error)
//   - Truthful HB telemetry (home_drift: null until measured; gate_confirmed_by)
//   - Safety gates FALSE by default for Stage T1 USB-only bring-up
//   - Zero external Arduino libraries required (works on ESP32 Core 2.x & 3.x)
//
// v2.0.1-t1 (Stage T1 integration fixes; protocol v1 and safety unchanged):
//   - HB home_drift is the protocol's boolean (false: no drift detector yet)
//     and HB carries only protocol v1 fields (gate_confirmed_by removed); the
//     backend rejected every v2.0 HB, so the heartbeat never became healthy.
//   - HELLO reply is DEVICE_READY then ACK, so the host has DEVICE_READY in
//     hand when the ACK arrives (see the HELLO handler).
//   - fw = "glyphc3-2.0.1-t1" so the dashboard shows which build is flashed.
//   - The three safety gates are locked FALSE at compile time for this build.
//
// Arduino IDE Settings:
//   Board: Pcbcupid GLYPH C3 (or ESP32C3 Dev Module)
//   USB CDC On Boot: Enabled  |  Baud: 115200
// ============================================================================

#include <Arduino.h>
#include <stdint.h>
#include <string.h>
#include <stdlib.h>

// -------------------- SAFETY & COMMISSIONING GATES --------------------------
// Stage T1 (Laptop + Breadboard USB-only test): KEEP MOTOR & SERVO GATES FALSE.
// Flip to true ONLY after H6 electrical/mechanical safety sign-off.
namespace packpilot {

inline constexpr bool kBoardPinsVerified        = true;   // Breadboard verified; re-check Carrier PCB
inline constexpr bool kAllowMotorOutputs        = false;  // H6 gate: 28BYJ-48 ULN2003 coils
inline constexpr bool kAllowServoOutputs        = false;  // H6 gate: Tower Pro MG995 PWM
inline constexpr bool kFeelerSafeDivertApproved = false;  // H6 gate: feeler -> REJECT vs FAULT

// Stage T1 build lock: this firmware identifies itself as a T1 build, so it
// must not compile with any gate open. Lifting a gate needs H6 sign-off and
// a new firmware version, not an edit to this file alone.
static_assert(!kAllowMotorOutputs && !kAllowServoOutputs && !kFeelerSafeDivertApproved,
              "Stage T1 build: motor, servo and feeler-divert gates must stay false");

// Verified As-Built GLYPH C3 Pin Map (Components UP, USB-C DOWN)
inline constexpr int kPinIr1Pocket = 0;   // Left Pin 9  (D0)  3.3V sensor
inline constexpr int kPinLedGreen  = 1;   // Left Pin 8  (D1)  Active-HIGH / Onboard LED
inline constexpr int kPinSw2Feeler = 2;   // Left Pin 7  (D2)  External 2.2k pull-up to 3.3V
inline constexpr int kPinIr2Exit   = 3;   // Left Pin 6  (D3)  3.3V sensor
inline constexpr int kPinStepIn1   = 4;   // Left Pin 2  (SDA) ULN2003 IN1
inline constexpr int kPinStepIn2   = 5;   // Left Pin 1  (SCL) ULN2003 IN2
inline constexpr int kPinStepIn3   = 6;   // Right Pin 5 (MO)  ULN2003 IN3
inline constexpr int kPinStepIn4   = 7;   // Right Pin 4 (MI)  ULN2003 IN4
inline constexpr int kPinLedRedN   = 8;   // Left Pin 3  (D8)  Active-LOW (strapping-safe)
inline constexpr int kPinServoY    = 10;  // Right Pin 6 (SCK) 50 Hz PWM -> MG995
inline constexpr int kPinSw1Home   = 20;  // Right Pin 3 (RX)  INPUT_PULLUP
inline constexpr int kPinBuzzer    = 21;  // Right Pin 2 (TX)  Active-HIGH

// -------------------- REPO MACHINE CORE (machine_core.hpp mirror) -----------
enum class Classification { Pass, Reject, Unknown };
enum class ServoState {
  Unconfigured, Idle, MovingToPass, MovingToReject,
  PassRouteReady, RejectRouteReady, Fault, Unknown
};

struct SortConfig {
  bool sort_enabled = false;
  bool has_pass_pulse = false;
  int pass_pulse_us = 0;
  bool has_reject_pulse = false;
  int reject_pulse_us = 0;
  bool has_settle_ms = false;
  int settle_ms = 0;
  bool valid() const {
    return sort_enabled && has_pass_pulse && has_reject_pulse && has_settle_ms &&
           pass_pulse_us >= 500 && pass_pulse_us <= 2500 &&
           reject_pulse_us >= 500 && reject_pulse_us <= 2500 &&
           settle_ms >= 50;
  }
};

inline Classification classify(bool item_present, bool feeler_trip, bool safely_divertible) {
  if (!item_present) return Classification::Unknown;
  if (feeler_trip) return safely_divertible ? Classification::Reject : Classification::Unknown;
  return Classification::Pass;
}

inline const char* toString(Classification c) {
  switch (c) {
    case Classification::Pass:   return "PASS";
    case Classification::Reject: return "REJECT";
    default:                     return "UNKNOWN";
  }
}

inline const char* servoStateToString(ServoState s) {
  switch (s) {
    case ServoState::Unconfigured:     return "UNCONFIGURED";
    case ServoState::Idle:             return "IDLE";
    case ServoState::MovingToPass:     return "MOVING_TO_PASS";
    case ServoState::MovingToReject:   return "MOVING_TO_REJECT";
    case ServoState::PassRouteReady:   return "PASS_ROUTE_READY";
    case ServoState::RejectRouteReady: return "REJECT_ROUTE_READY";
    case ServoState::Fault:            return "FAULT";
    default:                           return "UNKNOWN";
  }
}

}  // namespace packpilot

using namespace packpilot;

// -------------------- PROFILE CONFIGURATION (ATOMIC UPDATE) -----------------
// PROVISIONAL DEFAULTS: every value below is a placeholder, NOT a bench
// measurement. They are unchanged from v2.0 and must be replaced through
// SET_PROFILE with measured values during commissioning (H7) before any
// hardware batch. Stage T1 exercises none of the motion/timing values;
// the active levels only decide how SENSOR_RAW reports each input.
struct ProfileConfig {
  int  profileId              = 1;
  int  stepsPerRev            = 4096;  // Nominal; update via SET_PROFILE after H7
  int  homeOffsetSteps        = 0;
  int  indexSettleMs          = 120;
  bool ir1ActiveLow           = true;
  bool ir2ActiveLow           = true;
  bool homeActiveLow          = true;
  bool feelerActiveLow        = true;
  int  ir2MinPulseMs          = 15;
  int  ir2MaxPulseMs          = 500;
  int  exitTimeoutMs          = 1200;
  int  maxEmptyRun            = 10;
  int  sortPwmHz              = 50;
  int  sortClearMs            = 150;
  SortConfig sort;
} cfg;

// -------------------- MACHINE & NON-BLOCKING SUB-STATES ---------------------
enum class MachineState {
  READY, HOMING, RUNNING, GATE_CLOSE_REQUIRED, DRAIN_FINAL_ITEM, PAUSED, FAULT
};

enum class RunPhase {
  IDLE,
  SERVO_MOVE,
  STEP_INDEX,
  INDEX_SETTLE,
  WAIT_EXIT,
  EXIT_CLEAR_WAIT
};

MachineState state = MachineState::READY;
RunPhase runPhase = RunPhase::IDLE;

bool homed = false;
bool gateOpen = false;
bool unresolvedFault = false;
bool diagStreamOn = false;
// Protocol v1 HB home_drift is a boolean fault flag. This firmware has no
// home-drift detector yet, so it always reports false (no drift detected).
bool homeDriftDetected = false;

unsigned long devSeq = 0;  // unsigned long matches every "%lu" in the emitters
int currentPocket = 0;
int stepPhase = 0;

char activeBatch[64] = "";
int  batchTarget = 0;
int  batchInspected = 0;
int  batchExits = 0;
int  batchRejects = 0;
int  emptyRunCount = 0;
int  inFlight = 0;
int  pendingItemSeq = 0;
int  pendingPocket = -1;
Classification pendingClass = Classification::Unknown;
ServoState currentServoState = ServoState::Unconfigured;

unsigned long batchStartMs = 0;
unsigned long phaseStartMs = 0;
unsigned long lastHbMs = 0;
unsigned long lastDiagMs = 0;

// Non-blocking stepper scheduler
int           stepRemaining = 0;
bool          stepDirCw = true;
unsigned long lastStepUs = 0;
bool          homingActive = false;
int           homingStepsTaken = 0;
int           homingMaxSteps = 0;
bool          homingApplyingOffset = false;

// Non-blocking 50 Hz servo pulse scheduler
bool          servoPulseActive = false;
int           servoTargetUs = 0;
int           servoCyclesRemaining = 0;
unsigned long lastServoCycleUs = 0;

// Non-blocking IR2 exit pulse tracker
bool          ir2WasBroken = false;
unsigned long ir2BreakStartMs = 0;

const int kHalfStep[8][4] = {
  {1,0,0,0},{1,1,0,0},{0,1,0,0},{0,1,1,0},
  {0,0,1,0},{0,0,1,1},{0,0,0,1},{1,0,0,1}
};

// -------------------- HARDWARE READ / WRITE HELPERS -------------------------
const char* stateToStr(MachineState s) {
  switch (s) {
    case MachineState::READY:               return "READY";
    case MachineState::HOMING:              return "HOMING";
    case MachineState::RUNNING:             return "RUNNING";
    case MachineState::GATE_CLOSE_REQUIRED: return "GATE_CLOSE_REQUIRED";
    case MachineState::DRAIN_FINAL_ITEM:    return "DRAIN_FINAL_ITEM";
    case MachineState::PAUSED:              return "PAUSED";
    case MachineState::FAULT:               return "FAULT";
  }
  return "FAULT";
}

bool readIR1Present()    { return (digitalRead(kPinIr1Pocket) == LOW) == cfg.ir1ActiveLow; }
bool readIR2Broken()     { return (digitalRead(kPinIr2Exit)   == LOW) == cfg.ir2ActiveLow; }
bool readHomePressed()   { return (digitalRead(kPinSw1Home)   == LOW) == cfg.homeActiveLow; }
bool readFeelerTripped() { return (digitalRead(kPinSw2Feeler) == LOW) == cfg.feelerActiveLow; }

void setIndicators(bool greenOn, bool redOn, bool buzzerOn) {
  digitalWrite(kPinLedGreen, greenOn ? HIGH : LOW);
  digitalWrite(kPinLedRedN, redOn ? LOW : HIGH);  // Active-LOW strapping-safe
  digitalWrite(kPinBuzzer, buzzerOn ? HIGH : LOW);
}

void releaseStepper() {
  digitalWrite(kPinStepIn1, LOW);
  digitalWrite(kPinStepIn2, LOW);
  digitalWrite(kPinStepIn3, LOW);
  digitalWrite(kPinStepIn4, LOW);
}

void haltAllActuators() {
  stepRemaining = 0;
  homingActive = false;
  homingApplyingOffset = false;
  servoPulseActive = false;
  servoCyclesRemaining = 0;
  runPhase = RunPhase::IDLE;
  releaseStepper();
  digitalWrite(kPinServoY, LOW);
}

void stepOneNow(bool cw) {
  if (!kAllowMotorOutputs) return;
  stepPhase = cw ? (stepPhase + 1) % 8 : (stepPhase + 7) % 8;
  digitalWrite(kPinStepIn1, kHalfStep[stepPhase][0]);
  digitalWrite(kPinStepIn2, kHalfStep[stepPhase][1]);
  digitalWrite(kPinStepIn3, kHalfStep[stepPhase][2]);
  digitalWrite(kPinStepIn4, kHalfStep[stepPhase][3]);
}

void startStepperMove(int steps, bool cw) {
  if (!kAllowMotorOutputs || steps <= 0) return;
  stepRemaining = steps;
  stepDirCw = cw;
  lastStepUs = micros();
}

void startServoMoveUs(int pulseUs) {
  if (!kAllowServoOutputs) return;
  releaseStepper();  // Never overlap stepper + MG995 peak draw
  servoTargetUs = pulseUs;
  servoCyclesRemaining = max(15, cfg.sort.settle_ms / 20);
  servoPulseActive = true;
  lastServoCycleUs = micros() - 20000UL;
}

// -------------------- PROTOCOL_V1 JSONL EMITTERS ----------------------------
void sendAck(long cmdSeq, bool ok, const char* err = nullptr) {
  if (ok) {
    Serial.printf("{\"v\":1,\"ack\":%ld,\"ok\":true}\n", cmdSeq);
  } else {
    Serial.printf("{\"v\":1,\"ack\":%ld,\"ok\":false,\"err\":\"%s\"}\n", cmdSeq, err ? err : "error");
  }
}

void emitDeviceReady() {
  devSeq++;
  const char* caps = kAllowServoOutputs
    ? "[\"usb_jsonl\",\"fault_reset\",\"diag_stream\",\"servo_sorting\"]"
    : "[\"usb_jsonl\",\"fault_reset\",\"diag_stream\"]";
  Serial.printf(
    "{\"v\":1,\"type\":\"DEVICE_READY\",\"seq\":%lu,\"t\":%lu,"
    "\"fw\":\"glyphc3-2.0.1-t1\",\"profile_id\":%d,\"state\":\"%s\","
    "\"device_id\":\"packpilot-glyph-c3-01\",\"board\":\"PCBCupid_GLYPH_C3\","
    "\"hardware_revision\":\"carrier_v1_breadboard_compat\","
    "\"protocol_version\":1,\"capabilities\":%s}\n",
    devSeq, millis(), cfg.profileId, stateToStr(state), caps
  );
}

void emitState() {
  devSeq++;
  if (activeBatch[0] != '\0') {
    Serial.printf("{\"v\":1,\"type\":\"STATE\",\"seq\":%lu,\"t\":%lu,\"state\":\"%s\",\"batch\":\"%s\",\"pocket\":%d}\n",
                  devSeq, millis(), stateToStr(state), activeBatch, currentPocket);
  } else {
    Serial.printf("{\"v\":1,\"type\":\"STATE\",\"seq\":%lu,\"t\":%lu,\"state\":\"%s\",\"pocket\":%d}\n",
                  devSeq, millis(), stateToStr(state), currentPocket);
  }
}

// HB carries exactly the protocol v1 fields; the host rejects any other field.
// gate_state reflects the operator's gate confirmations (there is no gate sensor).
void emitHeartbeat() {
  devSeq++;
  Serial.printf(
    "{\"v\":1,\"type\":\"HB\",\"seq\":%lu,\"t\":%lu,\"state\":\"%s\","
    "\"pocket\":%d,\"home_drift\":%s,\"uptime_s\":%lu,\"gate_state\":\"%s\","
    "\"in_flight\":%d}\n",
    devSeq, millis(), stateToStr(state), currentPocket,
    homeDriftDetected ? "true" : "false",
    millis() / 1000UL, gateOpen ? "OPEN" : "CLOSED", inFlight
  );
}

void emitSensorRaw() {
  devSeq++;
  Serial.printf(
    "{\"v\":1,\"type\":\"SENSOR_RAW\",\"seq\":%lu,\"t\":%lu,"
    "\"ir1\":%s,\"ir2\":%s,\"home\":%s,\"feeler\":%s}\n",
    devSeq, millis(),
    readIR1Present()    ? "true" : "false",
    readIR2Broken()     ? "true" : "false",
    readHomePressed()   ? "true" : "false",
    readFeelerTripped() ? "true" : "false"
  );
}

void enterFault(const char* code, const char* evidence) {
  haltAllActuators();
  state = MachineState::FAULT;
  unresolvedFault = true;
  setIndicators(false, true, false);
  devSeq++;
  if (activeBatch[0] != '\0') {
    Serial.printf("{\"v\":1,\"type\":\"FAULT\",\"seq\":%lu,\"t\":%lu,\"code\":\"%s\",\"batch\":\"%s\",\"pocket\":%d,\"evidence\":\"%s\"}\n",
                  devSeq, millis(), code, activeBatch, currentPocket, evidence);
  } else {
    Serial.printf("{\"v\":1,\"type\":\"FAULT\",\"seq\":%lu,\"t\":%lu,\"code\":\"%s\",\"evidence\":\"%s\"}\n",
                  devSeq, millis(), code, evidence);
  }
}

// -------------------- HARDENED STATIC JSONL PARSER --------------------------
// Fixed-size buffer; oversized lines are flagged and completely discarded at \n.
constexpr size_t kRxBufSize = 512;
char   rxBuf[kRxBufSize];
size_t rxLen = 0;
bool   rxOverflow = false;

const char* findJsonKey(const char* json, const char* key) {
  char pat[48];
  snprintf(pat, sizeof(pat), "\"%s\"", key);
  const char* p = strstr(json, pat);
  if (!p) return nullptr;
  p += strlen(pat);
  while (*p == ' ' || *p == '\t') p++;
  if (*p != ':') return nullptr;
  p++;
  while (*p == ' ' || *p == '\t') p++;
  return p;
}

bool parseJsonString(const char* json, const char* key, char* out, size_t outSize) {
  const char* p = findJsonKey(json, key);
  if (!p || *p != '"') return false;
  p++;
  size_t i = 0;
  while (*p && *p != '"') {
    if (*p == '\\' && *(p + 1)) p++;
    if (i + 1 < outSize) out[i++] = *p;
    p++;
  }
  if (*p != '"') return false;
  out[i] = '\0';
  return true;
}

bool parseJsonLong(const char* json, const char* key, long& out) {
  const char* p = findJsonKey(json, key);
  if (!p) return false;
  if (!((*p >= '0' && *p <= '9') || *p == '-')) return false;
  char* endPtr = nullptr;
  long val = strtol(p, &endPtr, 10);
  if (endPtr == p) return false;
  out = val;
  return true;
}

bool parseJsonBool(const char* json, const char* key, bool& out) {
  const char* p = findJsonKey(json, key);
  if (!p) return false;
  if (strncmp(p, "true", 4) == 0)  { out = true;  return true; }
  if (strncmp(p, "false", 5) == 0) { out = false; return true; }
  return false;
}

bool parseActiveLevel(const char* json, const char* key, bool& activeLowOut) {
  char val[16];
  if (!parseJsonString(json, key, val, sizeof(val))) return false;
  if (strcmp(val, "LOW") == 0)  { activeLowOut = true;  return true; }
  if (strcmp(val, "HIGH") == 0) { activeLowOut = false; return true; }
  return false;
}

// -------------------- ATOMIC SET_PROFILE VALIDATOR --------------------------
bool handleSetProfileAtomic(const char* line, char* errBuf, size_t errSize) {
  ProfileConfig cand = cfg;
  long v = 0;
  bool b = false;

  if (findJsonKey(line, "profile_id")) {
    if (!parseJsonLong(line, "profile_id", v) || v <= 0) { snprintf(errBuf, errSize, "invalid_profile:profile_id"); return false; }
    cand.profileId = (int)v;
  }
  if (findJsonKey(line, "steps_per_rev")) {
    if (!parseJsonLong(line, "steps_per_rev", v) || v < 64 || v > 32768) { snprintf(errBuf, errSize, "invalid_profile:steps_per_rev"); return false; }
    cand.stepsPerRev = (int)v;
  }
  if (findJsonKey(line, "home_offset_steps")) {
    if (!parseJsonLong(line, "home_offset_steps", v) || v < -4096 || v > 4096) { snprintf(errBuf, errSize, "invalid_profile:home_offset_steps"); return false; }
    cand.homeOffsetSteps = (int)v;
  }
  if (findJsonKey(line, "index_settle_ms")) {
    if (!parseJsonLong(line, "index_settle_ms", v) || v < 0 || v > 5000) { snprintf(errBuf, errSize, "invalid_profile:index_settle_ms"); return false; }
    cand.indexSettleMs = (int)v;
  }
  if (findJsonKey(line, "ir2_min_pulse_ms")) {
    if (!parseJsonLong(line, "ir2_min_pulse_ms", v) || v < 1 || v > 2000) { snprintf(errBuf, errSize, "invalid_profile:ir2_min_pulse_ms"); return false; }
    cand.ir2MinPulseMs = (int)v;
  }
  if (findJsonKey(line, "ir2_max_pulse_ms")) {
    if (!parseJsonLong(line, "ir2_max_pulse_ms", v) || v < 10 || v > 10000) { snprintf(errBuf, errSize, "invalid_profile:ir2_max_pulse_ms"); return false; }
    cand.ir2MaxPulseMs = (int)v;
  }
  if (cand.ir2MinPulseMs >= cand.ir2MaxPulseMs) {
    snprintf(errBuf, errSize, "invalid_profile:ir2_pulse_range");
    return false;
  }
  if (findJsonKey(line, "exit_timeout_ms")) {
    if (!parseJsonLong(line, "exit_timeout_ms", v) || v < 50 || v > 10000) { snprintf(errBuf, errSize, "invalid_profile:exit_timeout_ms"); return false; }
    cand.exitTimeoutMs = (int)v;
  }
  if (findJsonKey(line, "max_empty_run")) {
    if (!parseJsonLong(line, "max_empty_run", v) || v < 1 || v > 100) { snprintf(errBuf, errSize, "invalid_profile:max_empty_run"); return false; }
    cand.maxEmptyRun = (int)v;
  }
  if (findJsonKey(line, "ir1_active_level") && !parseActiveLevel(line, "ir1_active_level", cand.ir1ActiveLow)) {
    snprintf(errBuf, errSize, "invalid_profile:ir1_active_level"); return false;
  }
  if (findJsonKey(line, "ir2_active_level") && !parseActiveLevel(line, "ir2_active_level", cand.ir2ActiveLow)) {
    snprintf(errBuf, errSize, "invalid_profile:ir2_active_level"); return false;
  }
  if (findJsonKey(line, "feeler_active_level") && !parseActiveLevel(line, "feeler_active_level", cand.feelerActiveLow)) {
    snprintf(errBuf, errSize, "invalid_profile:feeler_active_level"); return false;
  }
  if (findJsonKey(line, "home_switch_active_level") && !parseActiveLevel(line, "home_switch_active_level", cand.homeActiveLow)) {
    snprintf(errBuf, errSize, "invalid_profile:home_switch_active_level"); return false;
  }
  if (findJsonKey(line, "sort_pwm_hz")) {
    if (!parseJsonLong(line, "sort_pwm_hz", v) || v < 40 || v > 60) { snprintf(errBuf, errSize, "invalid_profile:sort_pwm_hz"); return false; }
    cand.sortPwmHz = (int)v;
  }
  if (findJsonKey(line, "sort_pass_pulse_us")) {
    if (!parseJsonLong(line, "sort_pass_pulse_us", v) || v < 500 || v > 2500) { snprintf(errBuf, errSize, "invalid_profile:sort_pass_pulse_us"); return false; }
    cand.sort.has_pass_pulse = true;
    cand.sort.pass_pulse_us = (int)v;
  }
  if (findJsonKey(line, "sort_reject_pulse_us")) {
    if (!parseJsonLong(line, "sort_reject_pulse_us", v) || v < 500 || v > 2500) { snprintf(errBuf, errSize, "invalid_profile:sort_reject_pulse_us"); return false; }
    cand.sort.has_reject_pulse = true;
    cand.sort.reject_pulse_us = (int)v;
  }
  if (findJsonKey(line, "sort_settle_ms")) {
    if (!parseJsonLong(line, "sort_settle_ms", v) || v < 50 || v > 3000) { snprintf(errBuf, errSize, "invalid_profile:sort_settle_ms"); return false; }
    cand.sort.has_settle_ms = true;
    cand.sort.settle_ms = (int)v;
  }
  if (findJsonKey(line, "sort_clear_ms")) {
    if (!parseJsonLong(line, "sort_clear_ms", v) || v < 0 || v > 3000) { snprintf(errBuf, errSize, "invalid_profile:sort_clear_ms"); return false; }
    cand.sortClearMs = (int)v;
  }
  if (findJsonKey(line, "sort_enabled")) {
    if (!parseJsonBool(line, "sort_enabled", b)) { snprintf(errBuf, errSize, "invalid_profile:sort_enabled"); return false; }
    cand.sort.sort_enabled = b;
    if (b && !cand.sort.valid()) {
      snprintf(errBuf, errSize, "invalid_profile:sort_calibration_incomplete");
      return false;
    }
  }

  // Atomic commit only after full validation succeeds
  cfg = cand;
  return true;
}

// -------------------- NON-BLOCKING MOTION & BATCH TICKERS -------------------
void tickActuators() {
  unsigned long nowUs = micros();

  // 1. Non-blocking homing ticker
  if (homingActive && kAllowMotorOutputs) {
    if (nowUs - lastStepUs >= 1500UL) {
      lastStepUs = nowUs;
      if (!homingApplyingOffset) {
        if (readHomePressed()) {
          if (cfg.homeOffsetSteps != 0) {
            homingApplyingOffset = true;
            stepRemaining = abs(cfg.homeOffsetSteps);
            stepDirCw = (cfg.homeOffsetSteps > 0);
          } else {
            homingActive = false;
            releaseStepper();
            currentPocket = 0;
            homed = true;
            state = MachineState::READY;
            setIndicators(true, false, false);
            devSeq++;
            Serial.printf("{\"v\":1,\"type\":\"HOME_DONE\",\"seq\":%lu,\"t\":%lu,\"steps_per_rev\":%d}\n",
                          devSeq, millis(), cfg.stepsPerRev);
          }
          return;
        }
        if (homingStepsTaken >= homingMaxSteps) {
          homingActive = false;
          releaseStepper();
          devSeq++;
          Serial.printf("{\"v\":1,\"type\":\"HOME_TIMEOUT\",\"seq\":%lu,\"t\":%lu,\"evidence\":\"home switch not hit in %d steps\"}\n",
                        devSeq, millis(), homingStepsTaken);
          enterFault("HOME_TIMEOUT", "home switch not triggered within 1.25 rev");
          return;
        }
        stepOneNow(true);
        homingStepsTaken++;
      } else {
        if (stepRemaining > 0) {
          stepOneNow(stepDirCw);
          stepRemaining--;
        } else {
          homingActive = false;
          homingApplyingOffset = false;
          releaseStepper();
          currentPocket = 0;
          homed = true;
          state = MachineState::READY;
          setIndicators(true, false, false);
          devSeq++;
          Serial.printf("{\"v\":1,\"type\":\"HOME_DONE\",\"seq\":%lu,\"t\":%lu,\"steps_per_rev\":%d}\n",
                        devSeq, millis(), cfg.stepsPerRev);
        }
      }
    }
    return;
  }

  // 2. Non-blocking stepper move ticker
  if (stepRemaining > 0 && kAllowMotorOutputs) {
    if (nowUs - lastStepUs >= 1500UL) {
      lastStepUs = nowUs;
      stepOneNow(stepDirCw);
      stepRemaining--;
      if (stepRemaining == 0) releaseStepper();
    }
    return;
  }

  // 3. Non-blocking 50 Hz MG995 servo pulse ticker
  if (servoPulseActive && kAllowServoOutputs) {
    if (nowUs - lastServoCycleUs >= 20000UL) {
      lastServoCycleUs = nowUs;
      digitalWrite(kPinServoY, HIGH);
      delayMicroseconds(servoTargetUs);  // Short <=2.5 ms pulse only (never starves HB)
      digitalWrite(kPinServoY, LOW);
      servoCyclesRemaining--;
      if (servoCyclesRemaining <= 0) {
        servoPulseActive = false;
      }
    }
  }
}

void finishBatchTerminal() {
  unsigned long dur = millis() - batchStartMs;
  bool okPass = (batchExits == batchTarget && inFlight == 0 && !unresolvedFault);
  devSeq++;
  if (okPass) {
    Serial.printf(
      "{\"v\":1,\"type\":\"BATCH_PASS\",\"seq\":%lu,\"t\":%lu,\"batch\":\"%s\","
      "\"exits\":%d,\"target\":%d,\"reason\":\"all exits matched\",\"duration_ms\":%lu}\n",
      devSeq, millis(), activeBatch, batchExits, batchTarget, dur
    );
    setIndicators(true, false, false);
  } else {
    Serial.printf(
      "{\"v\":1,\"type\":\"BATCH_REJECT\",\"seq\":%lu,\"t\":%lu,\"batch\":\"%s\","
      "\"exits\":%d,\"target\":%d,\"reason\":\"exit_count_mismatch\",\"duration_ms\":%lu}\n",
      devSeq, millis(), activeBatch, batchExits, batchTarget, dur
    );
    setIndicators(false, true, false);
  }
  activeBatch[0] = '\0';
  runPhase = RunPhase::IDLE;
  state = MachineState::READY;
  emitState();
}

void inspectCurrentPocket() {
  bool present = readIR1Present();
  bool feeler  = readFeelerTripped();

  if (!present) {
    emptyRunCount++;
    devSeq++;
    Serial.printf("{\"v\":1,\"type\":\"POCKET_EMPTY\",\"seq\":%lu,\"t\":%lu,\"batch\":\"%s\",\"pocket\":%d,\"ir1\":false}\n",
                  devSeq, millis(), activeBatch, currentPocket);
    if (emptyRunCount >= cfg.maxEmptyRun) {
      enterFault("HOPPER_EMPTY", "max_empty_run consecutive empty pockets");
      return;
    }
    runPhase = RunPhase::IDLE;
    return;
  }

  emptyRunCount = 0;
  batchInspected++;
  pendingItemSeq = batchInspected;
  pendingPocket  = currentPocket;
  inFlight       = 1;

  devSeq++;
  Serial.printf("{\"v\":1,\"type\":\"INSPECT_PRESENT\",\"seq\":%lu,\"t\":%lu,\"batch\":\"%s\",\"pocket\":%d,\"ir1\":true,\"item_seq\":%d}\n",
                devSeq, millis(), activeBatch, currentPocket, pendingItemSeq);

  if (feeler) {
    devSeq++;
    Serial.printf("{\"v\":1,\"type\":\"FEELER_TRIP\",\"seq\":%lu,\"t\":%lu,\"batch\":\"%s\",\"pocket\":%d,\"item_seq\":%d}\n",
                  devSeq, millis(), activeBatch, currentPocket, pendingItemSeq);
  }

  pendingClass = classify(present, feeler, kFeelerSafeDivertApproved);

  if (pendingClass == Classification::Unknown) {
    devSeq++;
    Serial.printf("{\"v\":1,\"type\":\"ITEM_CLASSIFIED\",\"seq\":%lu,\"t\":%lu,\"batch\":\"%s\",\"item_seq\":%d,\"pocket\":%d,\"classification\":\"UNKNOWN\",\"reason\":\"FEELER_UNSAFE\"}\n",
                  devSeq, millis(), activeBatch, pendingItemSeq, currentPocket);
    enterFault("FEELER_TRIP", "double-stack/oversize detected (safe divert not approved)");
    return;
  }

  if (pendingClass == Classification::Reject) {
    batchRejects++;
    setIndicators(false, true, false);
    devSeq++;
    Serial.printf("{\"v\":1,\"type\":\"ITEM_CLASSIFIED\",\"seq\":%lu,\"t\":%lu,\"batch\":\"%s\",\"item_seq\":%d,\"pocket\":%d,\"classification\":\"REJECT\",\"reason\":\"FEELER_TRIP\"}\n",
                  devSeq, millis(), activeBatch, pendingItemSeq, currentPocket);
  } else {
    setIndicators(true, false, false);
    devSeq++;
    Serial.printf("{\"v\":1,\"type\":\"ITEM_CLASSIFIED\",\"seq\":%lu,\"t\":%lu,\"batch\":\"%s\",\"item_seq\":%d,\"pocket\":%d,\"classification\":\"PASS\"}\n",
                  devSeq, millis(), activeBatch, pendingItemSeq, currentPocket);
  }

  devSeq++;
  Serial.printf("{\"v\":1,\"type\":\"BATCH_PROGRESS\",\"seq\":%lu,\"t\":%lu,\"batch\":\"%s\",\"exits\":%d,\"inspected\":%d,\"target\":%d,\"in_flight\":%d}\n",
                devSeq, millis(), activeBatch, batchExits, batchInspected, batchTarget, inFlight);

  runPhase = RunPhase::IDLE;
  if (batchInspected >= batchTarget) {
    state = MachineState::GATE_CLOSE_REQUIRED;
    devSeq++;
    Serial.printf("{\"v\":1,\"type\":\"GATE_CLOSE_REQUIRED\",\"seq\":%lu,\"t\":%lu,\"batch\":\"%s\",\"target\":%d,\"inspected\":%d,\"exits\":%d}\n",
                  devSeq, millis(), activeBatch, batchTarget, batchInspected, batchExits);
  }
}

void tickBatchStateMachine() {
  if (state != MachineState::RUNNING && state != MachineState::DRAIN_FINAL_ITEM) {
    // Monitor unexpected EXTRA_EXIT while idle
    bool broken = readIR2Broken();
    if (broken && !ir2WasBroken) {
      ir2WasBroken = true;
      ir2BreakStartMs = millis();
    } else if (!broken && ir2WasBroken) {
      ir2WasBroken = false;
      unsigned long pMs = millis() - ir2BreakStartMs;
      if (pMs >= (unsigned long)cfg.ir2MinPulseMs && activeBatch[0] != '\0') {
        devSeq++;
        Serial.printf("{\"v\":1,\"type\":\"EXTRA_EXIT\",\"seq\":%lu,\"t\":%lu,\"pulse_ms\":%lu}\n",
                      devSeq, millis(), pMs);
      }
    }
    return;
  }

  unsigned long now = millis();

  switch (runPhase) {
    case RunPhase::IDLE: {
      if (inFlight > 0 && cfg.sort.sort_enabled) {
        if (!kAllowServoOutputs || !cfg.sort.valid()) {
          currentServoState = ServoState::Unconfigured;
          devSeq++;
          Serial.printf(
            "{\"v\":1,\"type\":\"SERVO_ROUTE\",\"seq\":%lu,\"t\":%lu,\"batch\":\"%s\","
            "\"item_seq\":%d,\"pocket\":%d,\"route\":\"%s\",\"servo_state\":\"UNCONFIGURED\",\"destination_confirmed\":false}\n",
            devSeq, now, activeBatch, pendingItemSeq, pendingPocket, toString(pendingClass)
          );
          enterFault("SERVO_NOT_READY", "servo unconfigured or output gate disabled");
          return;
        }
        int targetUs = (pendingClass == Classification::Pass) ? cfg.sort.pass_pulse_us : cfg.sort.reject_pulse_us;
        currentServoState = (pendingClass == Classification::Pass) ? ServoState::MovingToPass : ServoState::MovingToReject;
        startServoMoveUs(targetUs);
        runPhase = RunPhase::SERVO_MOVE;
      } else {
        startStepperMove(cfg.stepsPerRev / 8, true);
        runPhase = RunPhase::STEP_INDEX;
      }
      break;
    }

    case RunPhase::SERVO_MOVE: {
      if (!servoPulseActive) {
        currentServoState = (pendingClass == Classification::Pass) ? ServoState::PassRouteReady : ServoState::RejectRouteReady;
        devSeq++;
        Serial.printf(
          "{\"v\":1,\"type\":\"SERVO_ROUTE\",\"seq\":%lu,\"t\":%lu,\"batch\":\"%s\","
          "\"item_seq\":%d,\"pocket\":%d,\"route\":\"%s\",\"servo_state\":\"%s\",\"destination_confirmed\":false}\n",
          devSeq, now, activeBatch, pendingItemSeq, pendingPocket,
          toString(pendingClass), servoStateToString(currentServoState)
        );
        startStepperMove(cfg.stepsPerRev / 8, true);
        runPhase = RunPhase::STEP_INDEX;
      }
      break;
    }

    case RunPhase::STEP_INDEX: {
      if (stepRemaining == 0) {
        currentPocket = (currentPocket + 1) % 8;
        phaseStartMs = now;
        runPhase = RunPhase::INDEX_SETTLE;
      }
      break;
    }

    case RunPhase::INDEX_SETTLE: {
      if (now - phaseStartMs >= (unsigned long)cfg.indexSettleMs) {
        if (inFlight > 0) {
          phaseStartMs = now;
          ir2WasBroken = false;
          runPhase = RunPhase::WAIT_EXIT;
        } else {
          inspectCurrentPocket();
        }
      }
      break;
    }

    case RunPhase::WAIT_EXIT: {
      bool broken = readIR2Broken();
      if (broken && !ir2WasBroken) {
        ir2WasBroken = true;
        ir2BreakStartMs = now;
      } else if (broken && ir2WasBroken) {
        if (now - ir2BreakStartMs > (unsigned long)cfg.ir2MaxPulseMs) {
          enterFault("EXIT_JAM", "IR2 blocked beyond ir2_max_pulse_ms");
          return;
        }
      } else if (!broken && ir2WasBroken) {
        ir2WasBroken = false;
        unsigned long pMs = now - ir2BreakStartMs;
        if (pMs >= (unsigned long)cfg.ir2MinPulseMs) {
          unsigned long dtMs = now - phaseStartMs;
          batchExits++;
          inFlight = 0;
          devSeq++;
          Serial.printf(
            "{\"v\":1,\"type\":\"EXIT_CONFIRMED\",\"seq\":%lu,\"t\":%lu,\"batch\":\"%s\","
            "\"pocket\":%d,\"pulse_ms\":%lu,\"dt_ms\":%lu,\"item_seq\":%d}\n",
            devSeq, now, activeBatch, pendingPocket, pMs, dtMs, pendingItemSeq
          );
          phaseStartMs = now;
          runPhase = RunPhase::EXIT_CLEAR_WAIT;
          return;
        }
      }
      if (now - phaseStartMs >= (unsigned long)cfg.exitTimeoutMs) {
        devSeq++;
        Serial.printf("{\"v\":1,\"type\":\"NO_EXIT_TIMEOUT\",\"seq\":%lu,\"t\":%lu,\"batch\":\"%s\",\"pocket\":%d,\"waited_ms\":%d}\n",
                      devSeq, now, activeBatch, pendingPocket, cfg.exitTimeoutMs);
        enterFault("NO_EXIT_TIMEOUT", "expected item did not trigger IR2");
      }
      break;
    }

    case RunPhase::EXIT_CLEAR_WAIT: {
      if (now - phaseStartMs >= (unsigned long)cfg.sortClearMs) {
        if (state == MachineState::DRAIN_FINAL_ITEM) {
          finishBatchTerminal();
        } else {
          inspectCurrentPocket();
        }
      }
      break;
    }
  }
}

// -------------------- HOST COMMAND DISPATCHER -------------------------------
void handleCommand(const char* line) {
  // Basic single-object JSON framing check
  size_t len = strlen(line);
  if (len < 2 || line[0] != '{' || line[len - 1] != '}') {
    sendAck(0, false, "malformed_json_frame");
    return;
  }

  long ver = 0, cmdSeq = 0;
  char type[32] = "";
  if (!parseJsonLong(line, "v", ver) || ver != 1 ||
      !parseJsonLong(line, "seq", cmdSeq) ||
      !parseJsonString(line, "type", type, sizeof(type))) {
    sendAck(cmdSeq, false, "invalid_protocol_frame");
    return;
  }

  if (strcmp(type, "HELLO") == 0) {
    // DEVICE_READY goes out before the ACK. The host accepts the handshake
    // only if DEVICE_READY has been received by the time it sees the ACK
    // (it waits ~20 ms after the ACK). DEVICE_READY is ~290 bytes, and
    // pyserial on Windows returns at most 256 bytes per read, then waits up
    // to its 100 ms timeout for more. Sent after the ACK, the tail of
    // DEVICE_READY lands too late and the connect fails. Sent first, it is
    // parsed before the ACK on every read pattern.
    emitDeviceReady();
    sendAck(cmdSeq, true);
  }
  else if (strcmp(type, "DIAG_STREAM") == 0) {
    bool on = false;
    if (!parseJsonBool(line, "on", on)) { sendAck(cmdSeq, false, "missing_on"); return; }
    diagStreamOn = on;
    sendAck(cmdSeq, true);
    if (diagStreamOn) emitSensorRaw();
  }
  else if (strcmp(type, "SET_PROFILE") == 0) {
    char err[64] = "";
    if (!handleSetProfileAtomic(line, err, sizeof(err))) {
      sendAck(cmdSeq, false, err);
      return;
    }
    sendAck(cmdSeq, true);
  }
  else if (strcmp(type, "RESET_FAULT") == 0) {
    if (state != MachineState::FAULT && state != MachineState::PAUSED) {
      char err[48];
      snprintf(err, sizeof(err), "invalid_state:%s", stateToStr(state));
      sendAck(cmdSeq, false, err);
      return;
    }
    haltAllActuators();
    unresolvedFault = false;
    homed = false;
    inFlight = 0;
    activeBatch[0] = '\0';
    state = MachineState::READY;
    setIndicators(false, false, false);
    sendAck(cmdSeq, true);
    devSeq++;
    Serial.printf("{\"v\":1,\"type\":\"FAULT_RESET\",\"seq\":%lu,\"t\":%lu}\n", devSeq, millis());
    emitState();
  }
  else if (strcmp(type, "HOME") == 0) {
    if (state == MachineState::FAULT || (state == MachineState::PAUSED && unresolvedFault)) {
      sendAck(cmdSeq, false, "fault_reset_required");
      return;
    }
    if (!kAllowMotorOutputs) {
      sendAck(cmdSeq, false, "motor_outputs_disabled_by_safety_gate");
      return;
    }
    if (state != MachineState::READY && state != MachineState::PAUSED) {
      sendAck(cmdSeq, false, "invalid_state");
      return;
    }
    sendAck(cmdSeq, true);
    state = MachineState::HOMING;
    homingActive = true;
    homingApplyingOffset = false;
    homingStepsTaken = 0;
    homingMaxSteps = (int)(cfg.stepsPerRev * 1.25f);
    lastStepUs = micros();
    devSeq++;
    Serial.printf("{\"v\":1,\"type\":\"HOME_STARTED\",\"seq\":%lu,\"t\":%lu}\n", devSeq, millis());
  }
  else if (strcmp(type, "GATE_OPEN_CONFIRM") == 0) {
    gateOpen = true;
    sendAck(cmdSeq, true);
  }
  else if (strcmp(type, "GATE_CLOSED_CONFIRM") == 0) {
    gateOpen = false;
    sendAck(cmdSeq, true);
    if (state == MachineState::GATE_CLOSE_REQUIRED) {
      state = MachineState::DRAIN_FINAL_ITEM;
      runPhase = RunPhase::IDLE;
      devSeq++;
      Serial.printf("{\"v\":1,\"type\":\"DRAIN_FINAL_ITEM\",\"seq\":%lu,\"t\":%lu,\"batch\":\"%s\",\"pending_pocket\":%d}\n",
                    devSeq, millis(), activeBatch, pendingPocket);
    }
  }
  else if (strcmp(type, "BATCH_START") == 0) {
    if (!homed)                       { sendAck(cmdSeq, false, "not_homed"); return; }
    if (!gateOpen)                    { sendAck(cmdSeq, false, "gate_open_required"); return; }
    if (!kAllowMotorOutputs)          { sendAck(cmdSeq, false, "motor_outputs_disabled_by_safety_gate"); return; }
    if (state != MachineState::READY) { sendAck(cmdSeq, false, "invalid_state"); return; }
    char b[64] = ""; long tgt = 0, pid = cfg.profileId;
    if (!parseJsonString(line, "batch", b, sizeof(b)) || !parseJsonLong(line, "target", tgt) || tgt <= 0) {
      sendAck(cmdSeq, false, "invalid_batch_params"); return;
    }
    parseJsonLong(line, "profile_id", pid);
    strncpy(activeBatch, b, sizeof(activeBatch) - 1);
    activeBatch[sizeof(activeBatch) - 1] = '\0';
    batchTarget = (int)tgt; cfg.profileId = (int)pid;
    batchInspected = 0; batchExits = 0; batchRejects = 0; emptyRunCount = 0; inFlight = 0;
    batchStartMs = millis();
    runPhase = RunPhase::IDLE;
    state = MachineState::RUNNING;
    sendAck(cmdSeq, true);
    devSeq++;
    Serial.printf("{\"v\":1,\"type\":\"BATCH_START\",\"seq\":%lu,\"t\":%lu,\"batch\":\"%s\",\"target\":%d}\n",
                  devSeq, millis(), activeBatch, batchTarget);
  }
  else if (strcmp(type, "BATCH_STOP") == 0) {
    haltAllActuators();
    state = MachineState::PAUSED;
    sendAck(cmdSeq, true);
    emitState();
  }
  else if (strcmp(type, "JOG") == 0) {
    long pk = 0;
    if (!kAllowMotorOutputs) { sendAck(cmdSeq, false, "motor_outputs_disabled_by_safety_gate"); return; }
    if (state != MachineState::READY && !(state == MachineState::PAUSED && !unresolvedFault)) {
      sendAck(cmdSeq, false, "invalid_state"); return;
    }
    if (!parseJsonLong(line, "pockets", pk) || pk < -8 || pk > 8 || pk == 0) {
      sendAck(cmdSeq, false, "invalid_pockets"); return;
    }
    sendAck(cmdSeq, true);
    startStepperMove(abs((int)pk) * (cfg.stepsPerRev / 8), pk > 0);
    currentPocket = (currentPocket + (int)pk + 8) % 8;
    emitState();
  }
  else {
    // PURGE, RESUME, CAL_RUN remain explicitly unsupported until protocol approval
    sendAck(cmdSeq, false, "unsupported_command");
  }
}

// -------------------- ARDUINO SETUP & NON-BLOCKING LOOP ---------------------
void setup() {
  pinMode(kPinIr1Pocket, INPUT);
  pinMode(kPinIr2Exit,   INPUT);
  pinMode(kPinSw1Home,   INPUT_PULLUP);
  pinMode(kPinSw2Feeler, INPUT_PULLUP);
  pinMode(kPinLedGreen,  OUTPUT);
  pinMode(kPinLedRedN,   OUTPUT);
  pinMode(kPinBuzzer,    OUTPUT);
  pinMode(kPinStepIn1,   OUTPUT);
  pinMode(kPinStepIn2,   OUTPUT);
  pinMode(kPinStepIn3,   OUTPUT);
  pinMode(kPinStepIn4,   OUTPUT);
  pinMode(kPinServoY,    OUTPUT);

  haltAllActuators();
  setIndicators(false, false, false);

  Serial.begin(115200);
  delay(1000);
  emitDeviceReady();
}

void loop() {
  // 1. Always drain USB-CDC Serial first (strict overflow discard)
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      if (rxOverflow) {
        rxOverflow = false;
        rxLen = 0;
        sendAck(0, false, "frame_too_large");
      } else if (rxLen > 0) {
        rxBuf[rxLen] = '\0';
        handleCommand(rxBuf);
        rxLen = 0;
      }
    } else {
      if (!rxOverflow) {
        if (rxLen + 1 < kRxBufSize) {
          rxBuf[rxLen++] = c;
        } else {
          rxOverflow = true;
        }
      }
    }
  }

  // 2. Service non-blocking actuators & batch state machine
  tickActuators();
  tickBatchStateMachine();

  // 3. Always emit truthful HB (2 s) and optional DIAG_STREAM (250 ms)
  unsigned long now = millis();
  if (now - lastHbMs >= 2000UL) {
    lastHbMs = now;
    emitHeartbeat();
  }
  if (diagStreamOn && (now - lastDiagMs >= 250UL)) {
    lastDiagMs = now;
    emitSensorRaw();
  }
}
