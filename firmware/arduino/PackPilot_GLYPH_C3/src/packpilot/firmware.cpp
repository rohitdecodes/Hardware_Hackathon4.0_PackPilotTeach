// PackPilot-Teach GLYPH C3 firmware (glyphc3-3.0.0-rc2), protocol v1.
//
// Contract: shared/protocol/protocol_v1.md (sections "Framing", "SET_PROFILE
// machine schema", "Commands", "Events", "Faults"). Everything the host may
// send is validated here; nothing is assumed from earlier builds.
//
// Design rules
// - One cooperative loop: serial input, sensor sampling, motion, the run
//   state machine, heartbeat and diagnostics never block each other.
// - No measured calibration value is compiled in. The real board boots with
//   the PROVISIONAL T1 defaults (provisional_profile.hpp, profile_id 0) for
//   supervised HOME / JOG only; BATCH_START needs a profile applied by the
//   host. Without any profile (virtual board) the machine cannot move and
//   sensors are reported only as raw levels.
// - Physical outputs are written only through the gated helpers below; the
//   gates live in board_config.hpp and need an H6 sign-off reference.
// - Every fault halts motion, stops the servo PWM, latches, and is reported
//   with structured evidence. RESET_FAULT checks the observable recovery
//   conditions; it never clears a fault just because it was asked to.
#include <Arduino.h>
#include <stdarg.h>
#include <initializer_list>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "board_config.hpp"
#include "firmware.hpp"
#include "machine_core.hpp"
#include "provisional_profile.hpp"

namespace packpilot {
namespace fw {
namespace {

// ---------------------------------------------------------------------------
// Software policy constants (not calibration: they bound behaviour, they do
// not describe the machine).
constexpr uint32_t kHeartbeatMs = 2000;
constexpr uint32_t kDiagPeriodMs = 250;
constexpr uint32_t kHostLinkTimeoutMs = 5000;   // matches the host's HB timeout
constexpr uint32_t kMoveTimeoutMarginMs = 250;  // move timeout = 2 x nominal + margin
constexpr uint32_t kBuzzerChirpMs = 150;
constexpr int kMaxJogPockets = 8;               // one revolution
constexpr int kMaxTarget = 10000;
constexpr int kMaxBatchIdLen = 40;

// ---------------------------------------------------------------------------
// Machine profile. Valid only after an accepted SET_PROFILE.
enum class Level : uint8_t { Low, High };

struct Profile {
  long profile_id = 0;
  long profile_version = 0;
  int32_t steps_per_rev = 0;
  int32_t home_offset_steps = 0;
  bool index_cw = true;  // coil sequence IN1->IN4 ("CW") or reverse ("CCW")
  uint32_t step_interval_us = 0;
  uint32_t index_settle_ms = 0;
  int32_t home_drift_tolerance_steps = 0;
  Level ir1_level = Level::Low, ir2_level = Level::Low, home_level = Level::Low, feeler_level = Level::Low;
  uint32_t ir1_debounce_ms = 0, home_debounce_ms = 0, feeler_debounce_ms = 0;
  uint32_t ir2_min_pulse_ms = 0, ir2_max_pulse_ms = 0;
  uint32_t exit_timeout_ms = 0;
  int32_t max_empty_run = 0;
  bool sort_enabled = false;
  uint32_t sort_pwm_hz = 0;
  int32_t sort_pass_pulse_us = 0, sort_reject_pulse_us = 0, sort_safe_pulse_us = 0;
  bool has_safe_pulse = false;
  uint32_t sort_settle_ms = 0, sort_clear_ms = 0;
  bool provisional = false;  // the compiled-in boot profile (never from SET_PROFILE)
};

Profile prof;
bool profileValid = false;

// ---------------------------------------------------------------------------
// Machine state.
enum class St : uint8_t { READY, HOMING, JOGGING, RUNNING, GATE_CLOSE_REQUIRED, DRAIN_FINAL_ITEM, PAUSED, FAULT };
enum class Ph : uint8_t { IDLE, ROUTE, INDEX, SETTLE, WAIT_EXIT, CLEAR, HOLD };
enum class Gate : uint8_t { UNCONFIRMED, OPEN, CLOSED };

St state = St::READY;
St stateBeforeJog = St::READY;
Ph phase = Ph::IDLE;
Gate gateState = Gate::UNCONFIRMED;
char gateBatch[kMaxBatchIdLen + 1] = "";

bool homed = false;
int curPocket = 0;         // pocket at the inspection station (valid when homed)
int32_t absPos = 0;        // steps from pocket 0, kept in [0, steps_per_rev)
int32_t homeEdgePos = 0;   // where the home edge is seen, relative to pocket 0
bool driftEdgeSeen = false;
bool homeDrift = false;
int32_t homingSteps = 0;   // all steps of the current HOME (backoff + seek + offset)
int jogDestPocket = 0;

char faultCode[32] = "";
unsigned long devSeq = 0;

// Batch / item.
char batchId[kMaxBatchIdLen + 1] = "";
int target = 0, inspected = 0, exits = 0, passCount = 0, rejectCount = 0, emptyRun = 0;
int inFlight = 0, itemSeq = 0, itemPocket = 0;
Classification itemClass = Classification::Unknown;
bool itemReleased = false, itemExited = false;
uint32_t batchStartMs = 0, releaseStartMs = 0, exitAtMs = 0, phaseStartMs = 0;

// Host link.
bool diagOn = false;
bool watchdogArmed = false;
uint32_t lastHostRxMs = 0, lastHbMs = 0, lastDiagMs = 0;

// Indicators.
bool buzzerOn = false;
uint32_t buzzerOffAtMs = 0;

// ---------------------------------------------------------------------------
// Gated physical outputs.
const int kCoilPins[4] = {kPinStepIn1, kPinStepIn2, kPinStepIn3, kPinStepIn4};
const uint8_t kHalfStep[8][4] = {{1, 0, 0, 0}, {1, 1, 0, 0}, {0, 1, 0, 0}, {0, 1, 1, 0},
                                 {0, 0, 1, 0}, {0, 0, 1, 1}, {0, 0, 0, 1}, {1, 0, 0, 1}};
int coilPhase = 0;
bool coilsEnergized = false;

void releaseCoils() {
  for (int p : kCoilPins) digitalWrite(p, LOW);  // LOW is the safe, de-energized level
  coilsEnergized = false;
}

void driveCoils() {
  if (!kAllowMotorOutputs) return;  // defence in depth: callers are gated too
  for (int i = 0; i < 4; i++) digitalWrite(kCoilPins[i], kHalfStep[coilPhase][i] ? HIGH : LOW);
  coilsEnergized = true;
}

bool servoAttached = false;
int servoPulseUs = 0;
constexpr int kServoResolutionBits = 14;

bool servoAttach() {
  if (!kAllowServoOutputs) return false;
  if (servoAttached) return true;
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  servoAttached = ledcAttach(kPinServo, prof.sort_pwm_hz, kServoResolutionBits);
#else
  servoAttached = ledcSetup(0, prof.sort_pwm_hz, kServoResolutionBits) != 0;
  if (servoAttached) ledcAttachPin(kPinServo, 0);
#endif
  servoPulseUs = 0;
  return servoAttached;
}

void servoWriteUs(int us) {
  if (!kAllowServoOutputs || !servoAttached) return;
  const uint32_t period_us = 1000000UL / prof.sort_pwm_hz;
  const uint32_t duty = (uint32_t)(((uint64_t)us << kServoResolutionBits) / period_us);
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  ledcWrite(kPinServo, duty);
#else
  ledcWrite(0, duty);
#endif
  servoPulseUs = us;
}

void servoDetach() {
  if (servoAttached) {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
    ledcDetach(kPinServo);
#else
    ledcDetachPin(kPinServo);
#endif
  }
  servoAttached = false;
  servoPulseUs = 0;
  digitalWrite(kPinServo, LOW);  // no pulses: the servo holds no commanded position
}

void setIndicators(bool green, bool red) {
  digitalWrite(kPinLedGreen, green ? HIGH : LOW);
  digitalWrite(kPinLedRedN, red ? LOW : HIGH);  // active-LOW
}

void chirp(uint32_t now) {
  buzzerOn = true;
  buzzerOffAtMs = now + kBuzzerChirpMs;
  digitalWrite(kPinBuzzer, HIGH);
}

// ---------------------------------------------------------------------------
// Inputs: sampled every loop pass, debounced per the measured profile.
struct Input {
  int pin;
  bool rawHigh = false, candHigh = false, stableHigh = false;
  uint32_t candSinceMs = 0;
  void sample(uint32_t now, uint32_t debounce_ms) {
    rawHigh = digitalRead(pin) == HIGH;
    if (rawHigh != candHigh) {
      candHigh = rawHigh;
      candSinceMs = now;
    }
    if (stableHigh != candHigh && now - candSinceMs >= debounce_ms) stableHigh = candHigh;
  }
};
Input inIr1{kPinIr1}, inIr2{kPinIr2}, inHome{kPinHome}, inFeeler{kPinFeeler};

bool activeOf(bool high, Level lvl) { return high == (lvl == Level::High); }
bool ir1Active() { return activeOf(inIr1.stableHigh, prof.ir1_level); }
bool ir2ActiveRaw() { return activeOf(inIr2.rawHigh, prof.ir2_level); }  // pulse width is IR2's filter
bool homeActive() { return activeOf(inHome.stableHigh, prof.home_level); }
bool feelerActive() { return activeOf(inFeeler.stableHigh, prof.feeler_level); }

// ---------------------------------------------------------------------------
// Output framing. One event per line, built in a bounded buffer.
char ob[640];
int on = 0;

void outRaw(const char* fmt, ...) {
  if (on >= (int)sizeof(ob)) return;
  va_list ap;
  va_start(ap, fmt);
  int w = vsnprintf(ob + on, sizeof(ob) - on, fmt, ap);
  va_end(ap);
  if (w > 0) on = (on + w < (int)sizeof(ob)) ? on + w : (int)sizeof(ob);
}

void outStr(const char* key, const char* s) {
  outRaw(",\"%s\":\"", key);
  for (const char* p = s; *p; ++p) {
    unsigned char c = (unsigned char)*p;
    if (c == '"' || c == '\\') outRaw("\\%c", c);
    else if (c < 0x20) outRaw("\\u%04x", c);
    else outRaw("%c", c);
  }
  outRaw("\"");
}
void outInt(const char* key, long v) { outRaw(",\"%s\":%ld", key, v); }
void outBool(const char* key, bool v) { outRaw(",\"%s\":%s", key, v ? "true" : "false"); }

// Serial output queue. The ESP32-C3 USB CDC driver keeps a small TX buffer
// (256 bytes by default) and, with the TX timeout at 0 (the loop must never
// stall), silently drops whatever does not fit. So:
//  - nothing is handed to the driver beyond Serial.availableForWrite();
//  - each complete line is queued here first and drained as space frees up,
//    in order, without blocking;
//  - if the host stops reading and the queue fills, whole lines are dropped:
//    a line is never cut or glued to the next one.
constexpr size_t kTxQueueBytes = 4096;
char txq[kTxQueueBytes];
size_t txHead = 0, txLen = 0;
unsigned long txDroppedLines = 0;

void drainTx() {
  while (txLen > 0) {
    const int room = Serial.availableForWrite();
    if (room <= 0) return;
    size_t chunk = txLen;
    if (chunk > kTxQueueBytes - txHead) chunk = kTxQueueBytes - txHead;  // contiguous part
    if (chunk > (size_t)room) chunk = (size_t)room;
    const size_t w = Serial.write((const uint8_t*)txq + txHead, chunk);
    if (w == 0) return;
    txHead = (txHead + w) % kTxQueueBytes;
    txLen -= w;
  }
}

void queueLine(const char* p, size_t n) {
  if (n > kTxQueueBytes - txLen) {  // host not reading: drop the whole line
    txDroppedLines++;
    return;
  }
  size_t tail = (txHead + txLen) % kTxQueueBytes;
  for (size_t i = 0; i < n; i++) {
    txq[tail] = p[i];
    tail = (tail + 1) % kTxQueueBytes;
  }
  txLen += n;
}

void flushLine() {
  if (on >= (int)sizeof(ob) - 2) on = (int)sizeof(ob) - 3;  // never emit a cut line unterminated
  ob[on++] = '\n';
  queueLine(ob, (size_t)on);
  on = 0;
  drainTx();
}

void evBegin(const char* type) {
  on = 0;
  outRaw("{\"v\":1,\"type\":\"%s\",\"seq\":%lu,\"t\":%lu", type, ++devSeq, (unsigned long)millis());
}
void evEnd() {
  outRaw("}");
  flushLine();
}

void sendAck(long seq, bool ok, const char* err = nullptr) {
  on = 0;
  outRaw("{\"v\":1,\"ack\":%ld,\"ok\":%s", seq, ok ? "true" : "false");
  if (!ok) outStr("err", err ? err : "error");
  outRaw("}");
  flushLine();
}

const char* stName(St s) {
  switch (s) {
    case St::READY: return "READY";
    case St::HOMING: return "HOMING";
    case St::JOGGING: return "JOGGING";
    case St::RUNNING: return "RUNNING";
    case St::GATE_CLOSE_REQUIRED: return "GATE_CLOSE_REQUIRED";
    case St::DRAIN_FINAL_ITEM: return "DRAIN_FINAL_ITEM";
    case St::PAUSED: return "PAUSED";
    case St::FAULT: return "FAULT";
  }
  return "FAULT";
}
const char* phName(Ph p) {
  switch (p) {
    case Ph::IDLE: return "IDLE";
    case Ph::ROUTE: return "ROUTE";
    case Ph::INDEX: return "INDEX";
    case Ph::SETTLE: return "SETTLE";
    case Ph::WAIT_EXIT: return "WAIT_EXIT";
    case Ph::CLEAR: return "CLEAR";
    case Ph::HOLD: return "HOLD";
  }
  return "IDLE";
}
const char* gateName(Gate g) {
  return g == Gate::OPEN ? "OPEN_CONFIRMED" : g == Gate::CLOSED ? "CLOSED_CONFIRMED" : "UNCONFIRMED";
}
bool batchActive() { return batchId[0] != '\0'; }

void emitState() {
  evBegin("STATE");
  outStr("state", stName(state));
  if (batchActive()) outStr("batch", batchId);
  if (homed) outInt("pocket", curPocket);
  outBool("homed", homed);
  evEnd();
}

void setState(St s) {
  state = s;
  emitState();
}

void emitDeviceReady() {
  char devId[32];
  uint64_t mac = ESP.getEfuseMac();
  snprintf(devId, sizeof(devId), "glyphc3-%04x%08lx", (unsigned)((mac >> 32) & 0xFFFF), (unsigned long)(mac & 0xFFFFFFFFUL));
  evBegin("DEVICE_READY");
  outStr("fw", kFirmwareVersion);
  if (profileValid) outInt("profile_id", prof.profile_id);
  outStr("state", stName(state));
  outStr("device_id", devId);
  outStr("board", kBoardName);
  outStr("hardware_revision", kHardwareRevision);
  outInt("protocol_version", 1);
  outBool("homed", homed);
  outRaw(",\"capabilities\":[\"usb_jsonl\",\"diag_stream\",\"sensor_levels\",\"fault_reset_verified\","
         "\"host_watchdog\",\"jog\",\"structured_faults\"");
  if (kAllowMotorOutputs) outRaw(",\"motor_outputs\"");
  if (kAllowServoOutputs) outRaw(",\"servo_outputs\",\"servo_sorting\"");
  if (kFeelerSafeDivertApproved) outRaw(",\"feeler_divert\"");
  outRaw("]");
  evEnd();
}

void emitHeartbeat() {
  evBegin("HB");
  outStr("state", stName(state));
  if (homed) outInt("pocket", curPocket);
  outBool("home_drift", homeDrift);
  outInt("uptime_s", (long)(millis() / 1000UL));
  outStr("gate_state", gateName(gateState));
  outInt("in_flight", inFlight);
  outBool("homed", homed);
  if (profileValid) outInt("profile_id", prof.profile_id);
  if (faultCode[0]) outStr("fault", faultCode);
  evEnd();
}

void emitSensorRaw() {
  evBegin("SENSOR_RAW");
  outStr("ir1_level", inIr1.rawHigh ? "HIGH" : "LOW");
  outStr("ir2_level", inIr2.rawHigh ? "HIGH" : "LOW");
  outStr("home_level", inHome.rawHigh ? "HIGH" : "LOW");
  outStr("feeler_level", inFeeler.rawHigh ? "HIGH" : "LOW");
  if (profileValid) {  // interpretation only with measured active levels
    outBool("ir1", ir1Active());
    outBool("ir2", ir2ActiveRaw());
    outBool("home", homeActive());
    outBool("feeler", feelerActive());
  }
  evEnd();
}

void emitProtocolError(const char* code) {
  evBegin("PROTOCOL_ERROR");
  outStr("code", code);
  evEnd();
}

// ---------------------------------------------------------------------------
// Motion engine (non-blocking, one move at a time).
enum class MovePurpose : uint8_t { NONE, HOME_BACKOFF, HOME_SEEK, HOME_OFFSET, JOG, INDEX };
struct Move {
  MovePurpose purpose = MovePurpose::NONE;
  int dir = 1;  // +1 index direction, -1 reverse
  int32_t remaining = 0, taken = 0, limit = 0;
  uint32_t lastStepUs = 0, startMs = 0, expectedMs = 0;
} mv;

bool moving() { return mv.purpose != MovePurpose::NONE; }

void haltMotion() {
  mv = Move();
  releaseCoils();
}

void startMove(MovePurpose purpose, int dir, int32_t steps, int32_t limit, uint32_t now) {
  mv = Move();
  mv.purpose = purpose;
  mv.dir = dir;
  mv.remaining = steps;
  mv.limit = limit;
  mv.lastStepUs = micros() - prof.step_interval_us;  // first step on the next pass
  mv.startMs = now;
  int32_t nominal = steps > 0 ? steps : limit;
  mv.expectedMs = (uint32_t)(((uint64_t)nominal * prof.step_interval_us) / 1000ULL);
}

void stepOnce() {
  const int seqDir = (mv.dir > 0) == prof.index_cw ? 1 : -1;
  coilPhase = (coilPhase + seqDir + 8) % 8;
  driveCoils();
  absPos += mv.dir;
  if (state == St::HOMING) homingSteps++;
  if (absPos >= prof.steps_per_rev) absPos -= prof.steps_per_rev;
  if (absPos < 0) absPos += prof.steps_per_rev;
  mv.taken++;
  if (mv.remaining > 0) mv.remaining--;
}

// ---------------------------------------------------------------------------
// Faults.
void enterFault(const char* code, const char* evidenceJson, uint32_t now) {
  haltMotion();
  servoDetach();
  if (state == St::FAULT) return;  // first fault stays latched; later evidence arrives as events
  snprintf(faultCode, sizeof(faultCode), "%s", code);
  evBegin("FAULT");
  outStr("code", code);
  if (batchActive()) outStr("batch", batchId);
  if (batchActive() && inFlight) outInt("pocket", itemPocket);
  else if (homed) outInt("pocket", curPocket);
  outRaw(",\"evidence\":%s", evidenceJson);
  evEnd();
  setIndicators(false, true);
  chirp(now);
  setState(St::FAULT);
}

void faultf(const char* code, uint32_t now, const char* fmt, ...) {
  char ev[200];
  va_list ap;
  va_start(ap, fmt);
  vsnprintf(ev, sizeof(ev), fmt, ap);
  va_end(ap);
  enterFault(code, ev, now);
}

// ---------------------------------------------------------------------------
// Homing / drift.
void finishHoming(uint32_t now) {
  releaseCoils();
  mv = Move();
  const int32_t n = prof.steps_per_rev;
  absPos = 0;
  curPocket = 0;
  homeEdgePos = ((-prof.home_offset_steps) % n + n) % n;
  driftEdgeSeen = ringDistance(homeEdgePos, 0, n) <= prof.home_drift_tolerance_steps;
  homeDrift = false;
  homed = true;
  evBegin("HOME_DONE");
  outInt("steps_per_rev", prof.steps_per_rev);
  outInt("steps_taken", homingSteps);
  evEnd();
  setIndicators(true, false);
  setState(St::READY);
  (void)now;
}

void onHomeEdgeDuringRun(uint32_t now) {
  const int32_t n = prof.steps_per_rev;
  if (ringDistance(absPos, homeEdgePos, n) <= prof.home_drift_tolerance_steps) {
    driftEdgeSeen = true;
    return;
  }
  homeDrift = true;
  faultf("HOME_DRIFT", now, "{\"reason\":\"home_edge_out_of_tolerance\",\"expected_pos\":%ld,\"observed_pos\":%ld,\"tolerance_steps\":%ld}",
         (long)homeEdgePos, (long)absPos, (long)prof.home_drift_tolerance_steps);
}

void checkDriftWindowEnd(uint32_t now) {
  // Called after each forward run step: leaving the tolerance window without
  // having seen the home edge means the wheel did not move as commanded.
  const int32_t n = prof.steps_per_rev;
  const int32_t windowEnd = (homeEdgePos + prof.home_drift_tolerance_steps) % n;
  if (absPos != windowEnd) return;
  if (!driftEdgeSeen) {
    homeDrift = true;
    faultf("HOME_DRIFT", now, "{\"reason\":\"home_edge_missed\",\"expected_pos\":%ld,\"tolerance_steps\":%ld}",
           (long)homeEdgePos, (long)prof.home_drift_tolerance_steps);
    return;
  }
  driftEdgeSeen = false;  // re-arm for the next revolution
}

// ---------------------------------------------------------------------------
// Run cycle.
bool runState() { return state == St::RUNNING || state == St::DRAIN_FINAL_ITEM; }
bool batchState() { return state == St::RUNNING || state == St::GATE_CLOSE_REQUIRED || state == St::DRAIN_FINAL_ITEM; }

void emitProgress() {
  evBegin("BATCH_PROGRESS");
  outStr("batch", batchId);
  outInt("exits", exits);
  outInt("inspected", inspected);
  outInt("target", target);
  outInt("in_flight", inFlight);
  evEnd();
}

void clearBatch() {
  batchId[0] = '\0';
  target = inspected = exits = passCount = rejectCount = emptyRun = 0;
  inFlight = itemSeq = 0;
  itemReleased = itemExited = false;
  phase = Ph::IDLE;
}

void startIndex(uint32_t now) {
  const int32_t n = prof.steps_per_rev;
  const int next = curPocket + 1;
  const int32_t steps = pocketStepTarget(n, next) - pocketStepTarget(n, curPocket);
  if (inFlight && !itemReleased) {
    itemReleased = true;
    releaseStartMs = now;
  }
  phase = Ph::INDEX;
  startMove(MovePurpose::INDEX, 1, steps, 0, now);
}

void startRoute(uint32_t now) {
  const int us = itemClass == Classification::Pass ? prof.sort_pass_pulse_us : prof.sort_reject_pulse_us;
  releaseCoils();  // never overlap a servo move with energized coils
  servoWriteUs(us);
  phase = Ph::ROUTE;
  phaseStartMs = now;
}

void finishBatch(uint32_t now) {
  const bool ok = inspected == target && exits == target && inFlight == 0;
  evBegin(ok ? "BATCH_PASS" : "BATCH_REJECT");
  outStr("batch", batchId);
  outInt("exits", exits);
  outInt("target", target);
  outStr("reason", ok ? "all exits matched" : "exit_count_mismatch");
  outInt("duration_ms", (long)(now - batchStartMs));
  evEnd();
  servoDetach();
  setIndicators(ok, !ok);
  clearBatch();
  setState(St::READY);
}

void inspect(uint32_t now) {
  const bool present = ir1Active();
  const bool feeler = feelerActive();
  if (!present) {
    if (feeler) {
      faultf("SENSOR_CONTRADICTION", now, "{\"reason\":\"feeler_active_without_item\",\"ir1\":false,\"feeler\":true,\"pocket\":%d}", curPocket);
      return;
    }
    evBegin("POCKET_EMPTY");
    outStr("batch", batchId);
    outInt("pocket", curPocket);
    outBool("ir1", false);
    evEnd();
    if (++emptyRun >= prof.max_empty_run) {
      faultf("HOPPER_EMPTY", now, "{\"reason\":\"max_empty_run_reached\",\"empty_run\":%d,\"max_empty_run\":%ld}", emptyRun, (long)prof.max_empty_run);
      return;
    }
    phase = Ph::IDLE;
    return;
  }
  emptyRun = 0;
  inspected++;
  itemSeq = inspected;
  itemPocket = curPocket;
  inFlight = 1;
  itemReleased = itemExited = false;
  evBegin("INSPECT_PRESENT");
  outStr("batch", batchId);
  outInt("pocket", curPocket);
  outBool("ir1", true);
  outInt("item_seq", itemSeq);
  evEnd();
  if (feeler) {
    evBegin("FEELER_TRIP");
    outStr("batch", batchId);
    outInt("pocket", curPocket);
    outInt("item_seq", itemSeq);
    evEnd();
  }
  const bool divertAllowed = prof.sort_enabled && kAllowServoOutputs && kFeelerSafeDivertApproved;
  itemClass = classify(true, feeler, divertAllowed);
  evBegin("ITEM_CLASSIFIED");
  outStr("batch", batchId);
  outInt("item_seq", itemSeq);
  outInt("pocket", curPocket);
  outStr("classification", toString(itemClass));
  if (itemClass == Classification::Reject) outStr("reason", "FEELER_TRIP");
  if (itemClass == Classification::Unknown) outStr("reason", "FEELER_UNSAFE");
  evEnd();
  if (itemClass == Classification::Unknown) {
    // No approved safe route: hold the item where it is.
    faultf("FEELER_TRIP", now, "{\"reason\":\"feeler_trip_not_divertible\",\"item_seq\":%d,\"sort_enabled\":%s,\"divert_approved\":%s}",
           itemSeq, prof.sort_enabled ? "true" : "false", kFeelerSafeDivertApproved ? "true" : "false");
    return;
  }
  if (itemClass == Classification::Pass) passCount++;
  else rejectCount++;
  setIndicators(itemClass == Classification::Pass, itemClass == Classification::Reject);
  emitProgress();
  if (inspected >= target) {
    phase = Ph::HOLD;
    evBegin("GATE_CLOSE_REQUIRED");
    outStr("batch", batchId);
    outInt("target", target);
    outInt("inspected", inspected);
    outInt("exits", exits);
    evEnd();
    setState(St::GATE_CLOSE_REQUIRED);
    return;
  }
  phase = Ph::IDLE;
}

void onValidExitPulse(uint32_t pulseMs, uint32_t now) {
  const bool expected = batchState() && inFlight && itemReleased && !itemExited &&
                        (phase == Ph::INDEX || phase == Ph::SETTLE || phase == Ph::WAIT_EXIT);
  if (!expected) {
    if (!batchActive()) return;  // no batch to correlate with: diagnostics only (SENSOR_RAW)
    evBegin("EXTRA_EXIT");
    outStr("batch", batchId);
    outInt("pulse_ms", (long)pulseMs);
    outStr("phase", state == St::FAULT || state == St::PAUSED ? stName(state) : phName(phase));
    outInt("in_flight", inFlight);
    evEnd();
    if (batchState()) {
      faultf("EXTRA_EXIT", now, "{\"reason\":\"unexpected_ir2_exit\",\"pulse_ms\":%lu,\"phase\":\"%s\",\"in_flight\":%d}",
             (unsigned long)pulseMs, phName(phase), inFlight);
    }
    return;
  }
  exits++;
  inFlight = 0;
  itemExited = true;
  exitAtMs = now;
  evBegin("EXIT_CONFIRMED");
  outStr("batch", batchId);
  outInt("pocket", itemPocket);
  outInt("pulse_ms", (long)pulseMs);
  outInt("dt_ms", (long)(now - releaseStartMs));
  outInt("item_seq", itemSeq);
  evEnd();
  emitProgress();
  if (phase == Ph::WAIT_EXIT) phase = Ph::CLEAR;
}

// IR2 is watched on every loop pass in every state.
bool ir2Was = false, ir2JamReported = false;
uint32_t ir2StartMs = 0;

void tickIr2(uint32_t now) {
  if (!profileValid) return;
  const bool a = ir2ActiveRaw();
  if (a && !ir2Was) {
    ir2Was = true;
    ir2StartMs = now;
    ir2JamReported = false;
  } else if (a && ir2Was) {
    if (!ir2JamReported && batchState() && now - ir2StartMs > prof.ir2_max_pulse_ms) {
      ir2JamReported = true;
      faultf("EXIT_JAM", now, "{\"reason\":\"ir2_blocked_beyond_max_pulse\",\"blocked_ms\":%lu,\"ir2_max_pulse_ms\":%lu}",
             (unsigned long)(now - ir2StartMs), (unsigned long)prof.ir2_max_pulse_ms);
    }
  } else if (!a && ir2Was) {
    ir2Was = false;
    const uint32_t pulse = now - ir2StartMs;
    if (classifyIr2Pulse(pulse, prof.ir2_min_pulse_ms, prof.ir2_max_pulse_ms) == Ir2Pulse::Valid) onValidExitPulse(pulse, now);
  }
}

void tickRun(uint32_t now) {
  if (!runState()) return;
  if (inFlight && itemReleased && !itemExited && now - releaseStartMs > prof.exit_timeout_ms) {
    evBegin("NO_EXIT_TIMEOUT");
    outStr("batch", batchId);
    outInt("pocket", itemPocket);
    outInt("waited_ms", (long)(now - releaseStartMs));
    evEnd();
    faultf("NO_EXIT_TIMEOUT", now, "{\"reason\":\"item_not_seen_by_ir2\",\"item_seq\":%d,\"waited_ms\":%lu,\"exit_timeout_ms\":%lu}",
           itemSeq, (unsigned long)(now - releaseStartMs), (unsigned long)prof.exit_timeout_ms);
    return;
  }
  switch (phase) {
    case Ph::IDLE:
      if (inFlight && !itemReleased && prof.sort_enabled) startRoute(now);
      else startIndex(now);
      break;
    case Ph::ROUTE:
      if (now - phaseStartMs >= prof.sort_settle_ms) {
        evBegin("SERVO_ROUTE");
        outStr("batch", batchId);
        outInt("item_seq", itemSeq);
        outInt("pocket", itemPocket);
        outStr("route", toString(itemClass));
        outStr("servo_state", itemClass == Classification::Pass ? "PASS_ROUTE_READY" : "REJECT_ROUTE_READY");
        outBool("destination_confirmed", false);  // no bin sensor: IR2 proves exit, not the bin
        evEnd();
        startIndex(now);
      }
      break;
    case Ph::INDEX:
      break;  // the motion engine moves to SETTLE
    case Ph::SETTLE:
      if (now - phaseStartMs >= prof.index_settle_ms) {
        if (inFlight) phase = Ph::WAIT_EXIT;
        else if (itemExited) phase = Ph::CLEAR;
        else inspect(now);
      }
      break;
    case Ph::WAIT_EXIT:
      break;  // tickIr2 confirms the exit; the timeout is checked above
    case Ph::CLEAR: {
      const uint32_t clearMs = prof.sort_enabled ? prof.sort_clear_ms : 0;
      if (now - exitAtMs >= clearMs) {
        itemExited = false;
        if (state == St::DRAIN_FINAL_ITEM) finishBatch(now);
        else inspect(now);
      }
      break;
    }
    case Ph::HOLD:
      break;
  }
}

void onMoveDone(uint32_t now) {
  const MovePurpose p = mv.purpose;
  if (p == MovePurpose::INDEX) {
    releaseCoils();
    mv = Move();
    curPocket = (curPocket + 1) % 8;
    phase = Ph::SETTLE;
    phaseStartMs = now;
  } else if (p == MovePurpose::JOG) {
    releaseCoils();
    mv = Move();
    if (homed) curPocket = jogDestPocket;
    setState(stateBeforeJog);
  } else if (p == MovePurpose::HOME_OFFSET) {
    finishHoming(now);
  }
}

void tickMotion(uint32_t now) {
  if (!moving()) return;
  if (now - mv.startMs > 2 * mv.expectedMs + kMoveTimeoutMarginMs) {
    faultf("MOTION_TIMEOUT", now, "{\"reason\":\"move_overran_schedule\",\"steps_taken\":%ld,\"expected_ms\":%lu,\"elapsed_ms\":%lu}",
           (long)mv.taken, (unsigned long)mv.expectedMs, (unsigned long)(now - mv.startMs));
    return;
  }
  // Homing phases end on a sensor edge, not on a step count.
  if (mv.purpose == MovePurpose::HOME_BACKOFF && !homeActive()) {
    startMove(MovePurpose::HOME_SEEK, 1, 0, prof.steps_per_rev + prof.steps_per_rev / 4, now);
    return;
  }
  if (mv.purpose == MovePurpose::HOME_SEEK && homeActive()) {
    const int32_t off = prof.home_offset_steps;
    if (off == 0) {
      finishHoming(now);
    } else {
      startMove(MovePurpose::HOME_OFFSET, off > 0 ? 1 : -1, off > 0 ? off : -off, 0, now);
    }
    return;
  }
  const uint32_t us = micros();
  if (us - mv.lastStepUs < prof.step_interval_us) return;
  mv.lastStepUs = us;
  if (mv.purpose == MovePurpose::HOME_BACKOFF || mv.purpose == MovePurpose::HOME_SEEK) {
    if (mv.taken >= mv.limit) {
      const bool backoff = mv.purpose == MovePurpose::HOME_BACKOFF;
      const long taken = mv.taken, limit = mv.limit;
      haltMotion();
      homed = false;
      if (backoff) {
        faultf("HOME_SWITCH_STUCK", now, "{\"reason\":\"home_switch_never_released\",\"steps\":%ld,\"max_steps\":%ld}", taken, limit);
      } else {
        char ev[160];
        snprintf(ev, sizeof(ev), "{\"reason\":\"home_switch_not_found\",\"steps\":%ld,\"max_steps\":%ld}", taken, limit);
        evBegin("HOME_TIMEOUT");
        outRaw(",\"evidence\":%s", ev);
        evEnd();
        enterFault("HOME_TIMEOUT", ev, now);
      }
      return;
    }
    stepOnce();
    return;
  }
  stepOnce();
  if (mv.purpose == MovePurpose::INDEX && homed) checkDriftWindowEnd(now);
  if (state == St::FAULT) return;
  if (mv.remaining == 0) onMoveDone(now);
}

// ---------------------------------------------------------------------------
// JSON command parsing: one flat object, one optional nested "profile".
enum class JT : uint8_t { STR, INT, BOOL, NUL };
struct JEntry {
  char key[40];
  JT t;
  long i;
  bool b;
  bool truncated;
  char s[48];
};
JEntry jent[48];
int jn = 0;

struct JParser {
  const char* p;
  void ws() {
    while (*p == ' ' || *p == '\t') p++;
  }
  bool str(char* out, size_t cap, bool* truncated) {
    if (*p != '"') return false;
    p++;
    size_t n = 0;
    bool trunc = false;
    while (*p && *p != '"') {
      char c = *p++;
      if ((unsigned char)c < 0x20) return false;
      if (c == '\\') {
        char e = *p++;
        switch (e) {
          case '"': c = '"'; break;
          case '\\': c = '\\'; break;
          case '/': c = '/'; break;
          case 'n': c = '\n'; break;
          case 't': c = '\t'; break;
          case 'r': c = '\r'; break;
          default: return false;  // \u escapes are outside the contract
        }
      }
      if (n + 1 < cap) out[n++] = c;
      else trunc = true;
    }
    if (*p != '"') return false;
    p++;
    out[n] = '\0';
    if (truncated) *truncated = trunc;
    return true;
  }
  bool object(const char* prefix, int depth) {
    if (*p != '{') return false;
    p++;
    ws();
    if (*p == '}') {
      p++;
      return true;
    }
    for (;;) {
      ws();
      char k[32];
      bool kt = false;
      if (!str(k, sizeof(k), &kt) || kt) return false;
      ws();
      if (*p != ':') return false;
      p++;
      ws();
      char full[40];
      snprintf(full, sizeof(full), "%s%s", prefix, k);
      if (*p == '{') {
        if (depth > 0) return false;
        char np[40];
        snprintf(np, sizeof(np), "%s.", k);
        if (!object(np, depth + 1)) return false;
        if (jn >= 48) return false;  // record the object's presence
        JEntry& e = jent[jn++];
        memset(&e, 0, sizeof(e));
        snprintf(e.key, sizeof(e.key), "%s", full);
        e.t = JT::NUL;
        e.s[0] = '{';
      } else {
        for (int j = 0; j < jn; j++)
          if (strcmp(jent[j].key, full) == 0) return false;  // duplicate key
        if (jn >= 48) return false;
        JEntry& e = jent[jn++];
        memset(&e, 0, sizeof(e));
        snprintf(e.key, sizeof(e.key), "%s", full);
        if (*p == '"') {
          e.t = JT::STR;
          if (!str(e.s, sizeof(e.s), &e.truncated)) return false;
        } else if (*p == '-' || (*p >= '0' && *p <= '9')) {
          bool neg = *p == '-';
          if (neg) p++;
          if (!(*p >= '0' && *p <= '9')) return false;
          long long v = 0;
          while (*p >= '0' && *p <= '9') {
            v = v * 10 + (*p++ - '0');
            if (v > 2147483647LL) return false;
          }
          if (*p == '.' || *p == 'e' || *p == 'E') return false;  // integers only
          e.t = JT::INT;
          e.i = (long)(neg ? -v : v);
        } else if (strncmp(p, "true", 4) == 0) {
          e.t = JT::BOOL;
          e.b = true;
          p += 4;
        } else if (strncmp(p, "false", 5) == 0) {
          e.t = JT::BOOL;
          e.b = false;
          p += 5;
        } else if (strncmp(p, "null", 4) == 0) {
          e.t = JT::NUL;
          p += 4;
        } else {
          return false;  // arrays and anything else are outside the contract
        }
      }
      ws();
      if (*p == ',') {
        p++;
        continue;
      }
      if (*p == '}') {
        p++;
        return true;
      }
      return false;
    }
  }
};

const JEntry* jget(const char* key) {
  for (int j = 0; j < jn; j++)
    if (strcmp(jent[j].key, key) == 0) return &jent[j];
  return nullptr;
}

// Best-effort recovery of the command seq from an unparseable frame, so the
// NACK can be correlated instead of being sent with an unmatchable seq.
long recoverSeq(const char* s) {
  const char* p = strstr(s, "\"seq\"");
  if (!p) return 0;
  p += 5;
  while (*p == ' ' || *p == '\t') p++;
  if (*p != ':') return 0;
  p++;
  while (*p == ' ' || *p == '\t') p++;
  long v = 0;
  int digits = 0;
  while (*p >= '0' && *p <= '9' && digits < 10) {
    v = v * 10 + (*p++ - '0');
    digits++;
  }
  return digits ? v : 0;
}

void nackFrame(const char* frame, const char* code) {
  const long seq = recoverSeq(frame);
  if (seq > 0) sendAck(seq, false, code);
  else emitProtocolError(code);  // nothing to correlate with: never "ack":0
}

// ---------------------------------------------------------------------------
// SET_PROFILE: strict machine-only schema, validated atomically.
struct IntField {
  const char* key;
  long lo, hi;
  bool sort;      // allowed only when sort_enabled is true
  bool optional;  // may be omitted
};
const IntField kIntFields[] = {
    {"profile_id", 1, 2147483647L, false, false},
    {"profile_version", 1, 2147483647L, false, false},
    {"steps_per_rev", 64, 32768, false, false},
    {"home_offset_steps", -32767, 32767, false, false},
    {"step_interval_us", 500, 20000, false, false},
    {"index_settle_ms", 0, 5000, false, false},
    {"home_drift_tolerance_steps", 1, 4096, false, false},
    {"ir1_debounce_ms", 0, 500, false, false},
    {"home_debounce_ms", 0, 500, false, false},
    {"feeler_debounce_ms", 0, 500, false, false},
    {"ir2_min_pulse_ms", 1, 2000, false, false},
    {"ir2_max_pulse_ms", 2, 10000, false, false},
    {"exit_timeout_ms", 50, 30000, false, false},
    {"max_empty_run", 1, 100, false, false},
    {"sort_pwm_hz", 40, 400, true, false},
    {"sort_pass_pulse_us", 500, 2500, true, false},
    {"sort_reject_pulse_us", 500, 2500, true, false},
    {"sort_safe_pulse_us", 500, 2500, true, true},
    {"sort_settle_ms", 50, 3000, true, false},
    {"sort_clear_ms", 0, 3000, true, false},
};
const char* const kLevelFields[] = {"ir1_active_level", "ir2_active_level", "home_active_level", "feeler_active_level"};
const char* const kStrFields[] = {"index_direction"};

bool known(const char* name, bool* isSort) {
  *isSort = false;
  for (const IntField& f : kIntFields)
    if (strcmp(f.key, name) == 0) {
      *isSort = f.sort;
      return true;
    }
  for (const char* k : kLevelFields)
    if (strcmp(k, name) == 0) return true;
  for (const char* k : kStrFields)
    if (strcmp(k, name) == 0) return true;
  return strcmp(name, "sort_enabled") == 0;
}

bool applyProfile(char* err, size_t errCap) {
#define PERR(...)                       \
  do {                                  \
    snprintf(err, errCap, __VA_ARGS__); \
    return false;                       \
  } while (0)
  const JEntry* se = jget("profile.sort_enabled");
  if (!se) PERR("invalid_profile:missing:sort_enabled");
  if (se->t == JT::NUL) PERR("invalid_profile:null_not_allowed:sort_enabled");
  if (se->t != JT::BOOL) PERR("invalid_profile:sort_enabled");
  const bool sortOn = se->b;
  // Unknown, null and misplaced fields.
  for (int j = 0; j < jn; j++) {
    if (strncmp(jent[j].key, "profile.", 8) != 0) continue;
    const char* name = jent[j].key + 8;
    bool isSort = false;
    if (!known(name, &isSort)) PERR("invalid_profile:unknown_field:%.24s", name);
    if (jent[j].t == JT::NUL) PERR("invalid_profile:null_not_allowed:%.24s", name);
    if (isSort && !sortOn) PERR("invalid_profile:sort_field_without_sort_enabled:%.20s", name);
  }
  Profile c;
  long v[sizeof(kIntFields) / sizeof(kIntFields[0])] = {0};
  bool have[sizeof(kIntFields) / sizeof(kIntFields[0])] = {false};
  for (size_t i = 0; i < sizeof(kIntFields) / sizeof(kIntFields[0]); i++) {
    const IntField& f = kIntFields[i];
    char k[48];
    snprintf(k, sizeof(k), "profile.%s", f.key);
    const JEntry* e = jget(k);
    if (!e) {
      if (f.optional || (f.sort && !sortOn)) continue;
      PERR("invalid_profile:missing:%s", f.key);
    }
    if (e->t != JT::INT || e->i < f.lo || e->i > f.hi) PERR("invalid_profile:%s", f.key);
    v[i] = e->i;
    have[i] = true;
  }
  int idx = 0;
  c.profile_id = v[idx++];
  c.profile_version = v[idx++];
  c.steps_per_rev = (int32_t)v[idx++];
  c.home_offset_steps = (int32_t)v[idx++];
  c.step_interval_us = (uint32_t)v[idx++];
  c.index_settle_ms = (uint32_t)v[idx++];
  c.home_drift_tolerance_steps = (int32_t)v[idx++];
  c.ir1_debounce_ms = (uint32_t)v[idx++];
  c.home_debounce_ms = (uint32_t)v[idx++];
  c.feeler_debounce_ms = (uint32_t)v[idx++];
  c.ir2_min_pulse_ms = (uint32_t)v[idx++];
  c.ir2_max_pulse_ms = (uint32_t)v[idx++];
  c.exit_timeout_ms = (uint32_t)v[idx++];
  c.max_empty_run = (int32_t)v[idx++];
  c.sort_pwm_hz = (uint32_t)v[idx++];
  c.sort_pass_pulse_us = (int32_t)v[idx++];
  c.sort_reject_pulse_us = (int32_t)v[idx++];
  c.has_safe_pulse = have[idx];
  c.sort_safe_pulse_us = (int32_t)v[idx++];
  c.sort_settle_ms = (uint32_t)v[idx++];
  c.sort_clear_ms = (uint32_t)v[idx++];
  c.sort_enabled = sortOn;
  Level* lv[] = {&c.ir1_level, &c.ir2_level, &c.home_level, &c.feeler_level};
  for (int i = 0; i < 4; i++) {
    char k[48];
    snprintf(k, sizeof(k), "profile.%s", kLevelFields[i]);
    const JEntry* e = jget(k);
    if (!e) PERR("invalid_profile:missing:%s", kLevelFields[i]);
    if (e->t != JT::STR) PERR("invalid_profile:%s", kLevelFields[i]);
    if (strcmp(e->s, "LOW") == 0) *lv[i] = Level::Low;
    else if (strcmp(e->s, "HIGH") == 0) *lv[i] = Level::High;
    else PERR("invalid_profile:%s", kLevelFields[i]);
  }
  const JEntry* dir = jget("profile.index_direction");
  if (!dir) PERR("invalid_profile:missing:index_direction");
  if (dir->t != JT::STR || (strcmp(dir->s, "CW") != 0 && strcmp(dir->s, "CCW") != 0)) PERR("invalid_profile:index_direction");
  c.index_cw = strcmp(dir->s, "CW") == 0;
  // Cross-field rules.
  if (c.ir2_min_pulse_ms >= c.ir2_max_pulse_ms) PERR("invalid_profile:ir2_pulse_range");
  if (c.home_drift_tolerance_steps * 16 > c.steps_per_rev) PERR("invalid_profile:home_drift_tolerance_steps");
  if (c.home_offset_steps <= -c.steps_per_rev || c.home_offset_steps >= c.steps_per_rev) PERR("invalid_profile:home_offset_steps");
  if (sortOn) {
    if (c.sort_pass_pulse_us == c.sort_reject_pulse_us) PERR("invalid_profile:sort_positions_must_differ");
    const long period = 1000000L / (long)c.sort_pwm_hz;
    if (c.sort_pass_pulse_us >= period || c.sort_reject_pulse_us >= period || (c.has_safe_pulse && c.sort_safe_pulse_us >= period))
      PERR("invalid_profile:sort_pulse_exceeds_pwm_period");
  }
#undef PERR
  const bool geometryChanged = !profileValid || c.steps_per_rev != prof.steps_per_rev ||
                               c.home_offset_steps != prof.home_offset_steps || c.index_cw != prof.index_cw ||
                               c.home_level != prof.home_level || c.home_debounce_ms != prof.home_debounce_ms;
  prof = c;
  profileValid = true;
  if (geometryChanged) homed = false;  // the old home reference no longer applies
  absPos %= prof.steps_per_rev;
  return true;
}

// ---------------------------------------------------------------------------
// Commands.
bool onlyKeys(const char* const* allowed, size_t n, char* bad, size_t badCap) {
  for (int j = 0; j < jn; j++) {
    const char* k = jent[j].key;
    if (strncmp(k, "profile.", 8) == 0) continue;
    if (!strcmp(k, "v") || !strcmp(k, "seq") || !strcmp(k, "type")) continue;
    bool ok = false;
    for (size_t i = 0; i < n; i++)
      if (!strcmp(k, allowed[i])) ok = true;
    if (!ok) {
      snprintf(bad, badCap, "unknown_field:%.24s", k);
      return false;
    }
  }
  return true;
}

bool getBatch(char* out, const char** err) {
  const JEntry* e = jget("batch");
  if (!e || e->t != JT::STR || e->s[0] == '\0' || e->truncated || strlen(e->s) > (size_t)kMaxBatchIdLen) {
    *err = "invalid_batch_params";
    return false;
  }
  for (const char* p = e->s; *p; ++p)
    if ((unsigned char)*p < 0x20 || (unsigned char)*p > 0x7E) {
      *err = "invalid_batch_params";
      return false;
    }
  strcpy(out, e->s);
  return true;
}

void stopEverything() {
  haltMotion();
  servoDetach();
}

void handleCommand(const char* line, uint32_t now) {
  jn = 0;
  JParser jp{line};
  jp.ws();
  bool ok = jp.object("", 0);
  if (ok) {
    jp.ws();
    ok = *jp.p == '\0';
  }
  if (!ok) {
    nackFrame(line, "malformed_json_frame");
    return;
  }
  const JEntry* es = jget("seq");
  if (!es || es->t != JT::INT || es->i < 1) {
    emitProtocolError("invalid_seq");
    return;
  }
  const long seq = es->i;
  const JEntry* ev = jget("v");
  if (!ev || ev->t != JT::INT || ev->i != 1) {
    sendAck(seq, false, "unsupported_protocol_version");
    return;
  }
  const JEntry* et = jget("type");
  if (!et || et->t != JT::STR) {
    sendAck(seq, false, "invalid_protocol_frame");
    return;
  }
  const char* type = et->s;
  char bad[48];
  const char* err = nullptr;
  char b[kMaxBatchIdLen + 1];

#define KEYS(...)                                                  \
  do {                                                             \
    static const char* const ks[] = {"", ##__VA_ARGS__};           \
    if (!onlyKeys(ks, sizeof(ks) / sizeof(ks[0]), bad, sizeof(bad))) { \
      sendAck(seq, false, bad);                                    \
      return;                                                      \
    }                                                              \
  } while (0)

  if (!strcmp(type, "HELLO")) {
    KEYS();
    watchdogArmed = false;  // a new host session arms it with its first PING
    // DEVICE_READY precedes the ACK: the host accepts the handshake only if
    // it holds DEVICE_READY when the ACK arrives (T1 finding).
    emitDeviceReady();
    sendAck(seq, true);
  } else if (!strcmp(type, "PING")) {
    KEYS();
    watchdogArmed = true;
    sendAck(seq, true);
  } else if (!strcmp(type, "DIAG_STREAM")) {
    KEYS("on");
    const JEntry* e = jget("on");
    if (!e || e->t != JT::BOOL) {
      sendAck(seq, false, "missing_on");
      return;
    }
    diagOn = e->b;
    sendAck(seq, true);
    if (diagOn) {
      emitSensorRaw();
      lastDiagMs = now;
    }
  } else if (!strcmp(type, "SET_PROFILE")) {
    KEYS("profile");
    const JEntry* e = jget("profile");
    if (!e || e->t != JT::NUL || e->s[0] != '{') {
      sendAck(seq, false, "invalid_profile:profile_object_required");
      return;
    }
    if (state != St::READY) {
      snprintf(bad, sizeof(bad), "invalid_state:%s", stName(state));
      sendAck(seq, false, bad);
      return;
    }
    char perr[64];
    if (!applyProfile(perr, sizeof(perr))) {
      sendAck(seq, false, perr);
      return;
    }
    sendAck(seq, true);
    emitState();  // reports homed=false when the geometry changed
  } else if (!strcmp(type, "HOME")) {
    KEYS();
    if (!kAllowMotorOutputs) err = "motor_outputs_disabled_by_safety_gate";
    else if (state == St::FAULT) err = "fault_reset_required";
    else if (state != St::READY && state != St::PAUSED) err = "invalid_state";
    else if (!profileValid) err = "profile_required";
    if (err) {
      sendAck(seq, false, err);
      return;
    }
    sendAck(seq, true);
    clearBatch();
    homed = false;
    homeDrift = false;
    homingSteps = 0;
    setState(St::HOMING);
    evBegin("HOME_STARTED");
    evEnd();
    if (homeActive()) startMove(MovePurpose::HOME_BACKOFF, 1, 0, prof.steps_per_rev / 4, now);
    else startMove(MovePurpose::HOME_SEEK, 1, 0, prof.steps_per_rev + prof.steps_per_rev / 4, now);
  } else if (!strcmp(type, "JOG")) {
    KEYS("pockets");
    const JEntry* e = jget("pockets");
    if (!kAllowMotorOutputs) err = "motor_outputs_disabled_by_safety_gate";
    else if (state == St::FAULT) err = "fault_reset_required";
    else if (state != St::READY && state != St::PAUSED) err = "invalid_state";
    else if (!profileValid) err = "profile_required";
    else if (!e || e->t != JT::INT || e->i == 0 || e->i > kMaxJogPockets || e->i < -kMaxJogPockets) err = "invalid_pockets";
    if (err) {
      sendAck(seq, false, err);
      return;
    }
    const int pk = (int)e->i;
    const int32_t n = prof.steps_per_rev;
    int32_t steps;
    if (homed) {
      const int dest = curPocket + pk;
      int lo = dest < curPocket ? dest : curPocket, hi = dest < curPocket ? curPocket : dest;
      while (lo < 0) {
        lo += 8;
        hi += 8;
      }
      steps = pocketStepTarget(n, hi) - pocketStepTarget(n, lo);
      jogDestPocket = ((dest % 8) + 8) % 8;
    } else {
      steps = pocketStepTarget(n, pk > 0 ? pk : -pk);
    }
    sendAck(seq, true);
    stateBeforeJog = state;
    setState(St::JOGGING);
    startMove(MovePurpose::JOG, pk > 0 ? 1 : -1, steps, 0, now);
    // Drift monitoring restarts relative to where the jog leaves the wheel.
  } else if (!strcmp(type, "GATE_OPEN_CONFIRM")) {
    KEYS("batch");
    if (!getBatch(b, &err)) {
      sendAck(seq, false, err);
      return;
    }
    if (state != St::READY) {
      snprintf(bad, sizeof(bad), "invalid_state:%s", stName(state));
      sendAck(seq, false, bad);
      return;
    }
    gateState = Gate::OPEN;
    strcpy(gateBatch, b);
    sendAck(seq, true);
  } else if (!strcmp(type, "GATE_CLOSED_CONFIRM")) {
    KEYS("batch");
    if (!getBatch(b, &err)) {
      sendAck(seq, false, err);
      return;
    }
    if (state == St::GATE_CLOSE_REQUIRED) {
      if (strcmp(b, batchId) != 0) {
        sendAck(seq, false, "batch_mismatch");
        return;
      }
      gateState = Gate::CLOSED;
      sendAck(seq, true);
      evBegin("DRAIN_FINAL_ITEM");
      outStr("batch", batchId);
      outInt("pending_pocket", itemPocket);
      evEnd();
      phase = Ph::IDLE;
      setState(St::DRAIN_FINAL_ITEM);
    } else if (state == St::READY || state == St::PAUSED || state == St::FAULT) {
      gateState = Gate::CLOSED;
      sendAck(seq, true);
    } else {
      snprintf(bad, sizeof(bad), "invalid_state:%s", stName(state));
      sendAck(seq, false, bad);
    }
  } else if (!strcmp(type, "BATCH_START")) {
    KEYS("batch", "target", "profile_id");
    const JEntry* et2 = jget("target");
    const JEntry* ep = jget("profile_id");
    if (!kAllowMotorOutputs) err = "motor_outputs_disabled_by_safety_gate";
    else if (state == St::FAULT) err = "fault_reset_required";
    else if (state != St::READY) err = "invalid_state";
    else if (!profileValid) err = "profile_required";
    else if (prof.provisional) err = "profile_provisional";  // batches need a host-applied profile
    else if (!getBatch(b, &err)) {
    } else if (!et2 || et2->t != JT::INT || et2->i < 1 || et2->i > kMaxTarget) err = "invalid_batch_params";
    else if (!ep || ep->t != JT::INT || ep->i != prof.profile_id) err = "profile_mismatch";
    else if (!homed) err = "not_homed";
    else if (gateState != Gate::OPEN || strcmp(gateBatch, b) != 0) err = "gate_open_required";
    else if (prof.sort_enabled && !kAllowServoOutputs) err = "servo_outputs_disabled_by_safety_gate";
    else if (prof.sort_enabled && !servoAttach()) err = "servo_driver_unavailable";
    if (err) {
      sendAck(seq, false, err);
      return;
    }
    clearBatch();
    strcpy(batchId, b);
    target = (int)et2->i;
    batchStartMs = now;
    driftEdgeSeen = ringDistance(homeEdgePos, absPos, prof.steps_per_rev) <= prof.home_drift_tolerance_steps;
    sendAck(seq, true);
    evBegin("BATCH_START");
    outStr("batch", batchId);
    outInt("target", target);
    evEnd();
    setIndicators(false, false);
    if (prof.sort_enabled && prof.has_safe_pulse) servoWriteUs(prof.sort_safe_pulse_us);
    setState(St::RUNNING);
  } else if (!strcmp(type, "BATCH_STOP")) {
    KEYS("batch");
    // A stop always halts outputs first, whatever the correlation says.
    const bool wasMoving = moving();
    stopEverything();
    sendAck(seq, true);
    if (state == St::HOMING || state == St::JOGGING) {
      homed = false;
      setState(state == St::JOGGING ? stateBeforeJog : St::READY);
    } else if (batchState()) {
      if (wasMoving) homed = false;  // stopped between pockets: position must be re-referenced
      setState(St::PAUSED);
    }
  } else if (!strcmp(type, "RESET_FAULT")) {
    KEYS();
    if (state != St::FAULT && state != St::PAUSED) {
      snprintf(bad, sizeof(bad), "invalid_state:%s", stName(state));
      sendAck(seq, false, bad);
      return;
    }
    // Recovery conditions the firmware can observe. Anything still blocking
    // the exit path, a stuck feeler or a stuck home switch keeps the fault.
    if (profileValid) {
      if (ir2ActiveRaw()) err = "fault_condition_present:IR2_ACTIVE";
      else if (feelerActive()) err = "fault_condition_present:FEELER_ACTIVE";
      else if (!strcmp(faultCode, "HOME_SWITCH_STUCK") && homeActive()) err = "fault_condition_present:HOME_ACTIVE";
    }
    if (err) {
      sendAck(seq, false, err);
      return;
    }
    stopEverything();
    clearBatch();
    faultCode[0] = '\0';
    homed = false;  // re-home is mandatory after any reset
    homeDrift = false;
    setIndicators(false, false);
    sendAck(seq, true);
    evBegin("FAULT_RESET");
    evEnd();
    setState(St::READY);
  } else if (!strcmp(type, "RESUME") || !strcmp(type, "PURGE") || !strcmp(type, "CAL_RUN")) {
    sendAck(seq, false, "unsupported_command");
  } else {
    sendAck(seq, false, "unknown_command");
  }
#undef KEYS
}

// ---------------------------------------------------------------------------
// Serial framing: bounded buffer, oversize discarded to the next newline.
char rx[kMaxLineBytes + 1];
size_t rxLen = 0;
bool rxOverflow = false;

void pollSerial(uint32_t now) {
  while (Serial.available() > 0) {
    const int ci = Serial.read();
    if (ci < 0) break;
    const char c = (char)ci;
    if (c == '\r') continue;
    if (c == '\n') {
      rx[rxLen] = '\0';
      lastHostRxMs = now;
      if (rxOverflow) nackFrame(rx, "frame_too_large");  // rx holds the head of the frame
      else if (rxLen > 0) handleCommand(rx, now);
      rxLen = 0;
      rxOverflow = false;
      continue;
    }
    if (rxLen < kMaxLineBytes) rx[rxLen++] = c;
    else rxOverflow = true;
  }
}

template <class S>
auto setTxTimeoutIfSupported(S& s, int) -> decltype(s.setTxTimeoutMs(0), void()) {
  s.setTxTimeoutMs(0);  // never stall the control loop on a host that stopped reading
}
template <class S>
void setTxTimeoutIfSupported(S&, long) {}

// Larger USB CDC TX buffer (HWCDC: must be set before begin()). The queue above
// is what guarantees whole lines; this only reduces how often it is needed.
inline constexpr size_t kSerialTxBufferBytes = 1024;
template <class S>
auto setTxBufferSizeIfSupported(S& s, int) -> decltype(s.setTxBufferSize(kSerialTxBufferBytes), void()) {
  s.setTxBufferSize(kSerialTxBufferBytes);
}
template <class S>
void setTxBufferSizeIfSupported(S&, long) {}

}  // namespace

static void loadProvisionalProfile() {
  namespace pv = provisional;
  Profile c;
  c.profile_id = pv::kProfileId;
  c.profile_version = 0;
  c.steps_per_rev = pv::kStepsPerRev;
  c.home_offset_steps = pv::kHomeOffsetSteps;
  c.index_cw = pv::kIndexCw;
  c.step_interval_us = pv::kStepIntervalUs;
  c.index_settle_ms = pv::kIndexSettleMs;
  c.home_drift_tolerance_steps = pv::kHomeDriftToleranceSteps;
  c.ir1_level = pv::kIr1ActiveLow ? Level::Low : Level::High;
  c.ir2_level = pv::kIr2ActiveLow ? Level::Low : Level::High;
  c.home_level = pv::kHomeActiveLow ? Level::Low : Level::High;
  c.feeler_level = pv::kFeelerActiveLow ? Level::Low : Level::High;
  c.ir1_debounce_ms = c.home_debounce_ms = c.feeler_debounce_ms = pv::kDebounceMs;
  c.ir2_min_pulse_ms = pv::kIr2MinPulseMs;
  c.ir2_max_pulse_ms = pv::kIr2MaxPulseMs;
  c.exit_timeout_ms = pv::kExitTimeoutMs;
  c.max_empty_run = pv::kMaxEmptyRun;
  c.sort_enabled = false;  // no servo pulses exist to route with
  c.sort_pwm_hz = pv::kSortPwmHz;
  c.sort_clear_ms = pv::kSortClearMs;
  c.provisional = true;
  prof = c;
  profileValid = true;
  homed = false;
}

void setup() {
  pinMode(kPinIr1, INPUT);
  pinMode(kPinIr2, INPUT);
  pinMode(kPinHome, INPUT_PULLUP);
  pinMode(kPinFeeler, INPUT_PULLUP);
  pinMode(kPinLedGreen, OUTPUT);
  pinMode(kPinLedRedN, OUTPUT);
  pinMode(kPinBuzzer, OUTPUT);
  for (int p : kCoilPins) pinMode(p, OUTPUT);
  pinMode(kPinServo, OUTPUT);
  releaseCoils();
  digitalWrite(kPinServo, LOW);
  digitalWrite(kPinBuzzer, LOW);
  setIndicators(false, false);
  setTxBufferSizeIfSupported(Serial, 0);
  Serial.begin(115200);
  setTxTimeoutIfSupported(Serial, 0);
  if (kProvisionalBootProfile) loadProvisionalProfile();
  const uint32_t now = millis();
  for (Input* in : {&inIr1, &inIr2, &inHome, &inFeeler}) {
    in->sample(now, 0);
    in->stableHigh = in->candHigh = in->rawHigh;
  }
  lastHbMs = lastHostRxMs = now;
  emitDeviceReady();
}

void loop() {
  const uint32_t now = millis();
  drainTx();
  pollSerial(now);
  inIr1.sample(now, prof.ir1_debounce_ms);
  inIr2.sample(now, 0);
  const bool homeBefore = profileValid && homeActive();
  inHome.sample(now, prof.home_debounce_ms);
  inFeeler.sample(now, prof.feeler_debounce_ms);
  if (profileValid && homed && runState() && mv.purpose == MovePurpose::INDEX && !homeBefore && homeActive())
    onHomeEdgeDuringRun(now);

  if (watchdogArmed && (moving() || batchState()) && now - lastHostRxMs > kHostLinkTimeoutMs) {
    faultf("HOST_LINK_LOST", now, "{\"reason\":\"no_host_message\",\"silent_ms\":%lu,\"limit_ms\":%lu}",
           (unsigned long)(now - lastHostRxMs), (unsigned long)kHostLinkTimeoutMs);
  }
  tickIr2(now);
  tickMotion(now);
  tickRun(now);

  if (buzzerOn && (int32_t)(now - buzzerOffAtMs) >= 0) {
    buzzerOn = false;
    digitalWrite(kPinBuzzer, LOW);
  }
  if (now - lastHbMs >= kHeartbeatMs) {
    lastHbMs = now;
    emitHeartbeat();
  }
  if (diagOn && now - lastDiagMs >= kDiagPeriodMs) {
    lastDiagMs = now;
    emitSensorRaw();
  }
}

DebugView debugView() {
  DebugView d;
  d.state = stName(state);
  d.homed = homed;
  d.profile_valid = profileValid;
  d.profile_id = profileValid ? prof.profile_id : 0;
  d.profile_provisional = profileValid && prof.provisional;
  d.tx_queued_bytes = (unsigned long)txLen;
  d.tx_dropped_lines = txDroppedLines;
  d.pocket = homed ? curPocket : -1;
  d.in_flight = inFlight;
  d.inspected = inspected;
  d.exits = exits;
  d.abs_pos = absPos;
  d.fault_code = faultCode;
  d.servo_attached = servoAttached;
  d.servo_pulse_us = servoPulseUs;
  d.coils_energized = coilsEnergized;
  d.diag_on = diagOn;
  d.watchdog_armed = watchdogArmed;
  d.home_drift = homeDrift;
  return d;
}

}  // namespace fw
}  // namespace packpilot
