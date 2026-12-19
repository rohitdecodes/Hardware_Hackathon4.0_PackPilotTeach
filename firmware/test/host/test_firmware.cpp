// Host tests of the real firmware source (firmware.cpp) with simulated time
// and a simulated machine. Each scenario runs in its own process because the
// firmware keeps its state in file-scope variables, exactly as on the chip.
//
//   test_firmware_real     board_config.hpp as shipped (H6-approved gates open,
//                          PROVISIONAL boot profile)
//   test_firmware_gatesoff real board with every output gate closed (host only)
//   test_firmware_virtual  PACKPILOT_VIRTUAL_BOARD (host-only gates; see board_config.hpp)
//   test_firmware_divert   virtual board with the feeler-divert gate as well
//
// Usage: test_firmware_<variant> --list | <scenario>
#pragma GCC diagnostic ignored "-Wunused-but-set-variable"
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <map>
#include <string>

#include "rig.hpp"

using rig::Rig;
using rig::virtualProfile;
namespace fwns = packpilot::fw;

static int g_fail = 0;
#define CHECK(c)                                                         \
  do {                                                                   \
    if (!(c)) {                                                          \
      std::fprintf(stderr, "  CHECK FAILED %s:%d: %s\n", __FILE__, __LINE__, #c); \
      g_fail++;                                                          \
    }                                                                    \
  } while (0)
#define CHECK_EQ(a, b)                                                                      \
  do {                                                                                      \
    auto _a = (a);                                                                          \
    auto _b = (b);                                                                          \
    if (!(_a == _b)) {                                                                      \
      std::fprintf(stderr, "  CHECK_EQ FAILED %s:%d: %s == %s\n", __FILE__, __LINE__, #a, #b); \
      g_fail++;                                                                             \
    }                                                                                       \
  } while (0)

static bool has(const std::string& s, const std::string& n) { return s.find(n) != std::string::npos; }
static std::string S(const char* s) { return s ? s : ""; }

static Rig& boot() {
  static Rig r;
  r.boot();
  return r;
}

// ---- helpers for the virtual machine ----
static void profileAndHome(Rig& r, bool sort = true) {
  long s = r.cmd("SET_PROFILE", virtualProfile(sort));
  CHECK(r.acked_ok(s));
  s = r.cmd("HOME");
  CHECK(r.acked_ok(s));
  CHECK(r.run_until("\"type\":\"HOME_DONE\"", 5000));
  r.run_ms(10);
}
static void startBatch(Rig& r, const std::string& id, int target) {
  long g = r.cmd("GATE_OPEN_CONFIRM", "\"batch\":\"" + id + "\"");
  CHECK(r.acked_ok(g));
  r.m.gate_open = true;
  long b = r.cmd("BATCH_START", "\"batch\":\"" + id + "\",\"target\":" + std::to_string(target) + ",\"profile_id\":7");
  if (!r.acked_ok(b)) std::fprintf(stderr, "  batch start nack: %s\n", r.ack(b).c_str());
  CHECK(r.acked_ok(b));
}
static void closeGateAndDrain(Rig& r, const std::string& id) {
  size_t start = 0;
  for (size_t i = 0; i < r.lines.size(); i++)
    if (has(r.lines[i].text, "\"type\":\"BATCH_START\"")) start = i;
  CHECK(r.run_until("\"type\":\"GATE_CLOSE_REQUIRED\"", 8000, start));
  r.m.gate_open = false;
  long c = r.cmd("GATE_CLOSED_CONFIRM", "\"batch\":\"" + id + "\"");
  CHECK(r.acked_ok(c));
  CHECK(r.run_until("\"duration_ms\"", 5000, r.index_of("DRAIN_FINAL_ITEM", start)));
  r.run_ms(10);
}
static void checkSafeOutputs(Rig&) {
  auto d = fwns::debugView();
  CHECK(!d.coils_energized);
  CHECK(!d.servo_attached);
  CHECK(hoststub::pin_out[4] == LOW && hoststub::pin_out[5] == LOW && hoststub::pin_out[6] == LOW && hoststub::pin_out[7] == LOW);
  CHECK(!hoststub::ledc_attached);
}

// =========================== scenarios ======================================
static std::map<std::string, std::function<void()>> scenarios() {
  std::map<std::string, std::function<void()>> t;

  // ---------- communications / framing (any build) ----------
  t["boot_identity"] = [] {
    Rig& r = boot();
    CHECK_EQ(r.count("\"type\":\"DEVICE_READY\""), 1);
    std::string dr = r.last("DEVICE_READY");
    CHECK(has(dr, "\"fw\":\"glyphc3-3.0.0-rc2\""));
    if (packpilot::kProvisionalBootProfile) CHECK(has(dr, "\"profile_id\":0"));  // provisional, never a product id
    else CHECK(!has(dr, "profile_id"));  // no profile at boot: nothing invented
    CHECK(has(dr, "\"homed\":false"));
    CHECK(has(dr, "\"protocol_version\":1"));
    CHECK(has(dr, "\"device_id\":\"glyphc3-a1b2c3d4e5f6\""));
    CHECK(has(dr, "fault_reset_verified") && has(dr, "host_watchdog"));
    CHECK_EQ(has(dr, "motor_outputs"), packpilot::kAllowMotorOutputs);
    CHECK_EQ(has(dr, "servo_outputs"), packpilot::kAllowServoOutputs);
    CHECK_EQ(has(dr, "feeler_divert"), packpilot::kFeelerSafeDivertApproved);
    CHECK_EQ(Serial.tx_timeout_ms, 0u);
    CHECK_EQ(fwns::debugView().profile_valid, packpilot::kProvisionalBootProfile);
    CHECK_EQ(fwns::debugView().profile_provisional, packpilot::kProvisionalBootProfile);
  };
  t["hello_device_ready_before_ack"] = [] {
    Rig& r = boot();
    size_t from = r.lines.size();
    long s = r.cmd("HELLO");
    int dr = r.index_of("DEVICE_READY", from), ak = r.index_of("\"ack\":" + std::to_string(s) + ",", from);
    CHECK(dr >= 0 && ak > dr);
    CHECK(r.acked_ok(s));
  };
  t["heartbeat_cadence_and_truth"] = [] {
    Rig& r = boot();
    r.run_ms(10050);
    CHECK_EQ(r.count("\"type\":\"HB\""), 5);
    std::string hb = r.last("\"type\":\"HB\"");
    CHECK(has(hb, "\"state\":\"READY\"") && has(hb, "\"homed\":false") && has(hb, "\"home_drift\":false"));
    CHECK(!has(hb, "\"pocket\""));  // unhomed: position is unknown, not 0
    CHECK(has(hb, "\"gate_state\":\"UNCONFIRMED\""));
    CHECK_EQ(has(hb, "\"profile_id\":0"), packpilot::kProvisionalBootProfile);
    if (!packpilot::kProvisionalBootProfile) CHECK(!has(hb, "profile_id"));
  };
  t["diag_stream_levels_then_interpretation"] = [] {
    Rig& r = boot();
    long s = r.cmd("DIAG_STREAM", "\"on\":true");
    CHECK(r.acked_ok(s));
    r.run_ms(1000);
    int n = r.count("SENSOR_RAW");
    CHECK(n >= 4 && n <= 6);
    std::string raw = r.last("SENSOR_RAW");
    CHECK(has(raw, "\"ir1_level\":") && has(raw, "\"feeler_level\":"));
    // No profile: no active/inactive claim. The provisional boot profile interprets
    // with its (provisional) levels; the raw pin level is always reported.
    CHECK_EQ(has(raw, "\"ir1\":"), packpilot::kProvisionalBootProfile);
    s = r.cmd("SET_PROFILE", virtualProfile(false));
    CHECK(r.acked_ok(s));
    r.run_ms(300);
    raw = r.last("SENSOR_RAW");
    CHECK(has(raw, "\"ir1\":") && has(raw, "\"ir2\":") && has(raw, "\"home\":") && has(raw, "\"feeler\":"));
    s = r.cmd("DIAG_STREAM", "\"on\":false");
    size_t before = r.lines.size();
    r.run_ms(1000);
    CHECK_EQ(r.count("SENSOR_RAW", before), 0);
    s = r.cmd("DIAG_STREAM", "\"on\":1");
    CHECK_EQ(r.nack_err(s), std::string("missing_on"));
  };
  t["framing_errors_are_correlated"] = [] {
    Rig& r = boot();
    r.raw("{\"v\":1,\"seq\":41,\"type\":\"HELLO\"\n");  // truncated JSON, seq recoverable
    r.run_ms(5);
    CHECK_EQ(r.nack_err(41), std::string("malformed_json_frame"));
    size_t from = r.lines.size();
    r.raw("garbage without seq\n");
    r.run_ms(5);
    CHECK(r.index_of("\"type\":\"PROTOCOL_ERROR\"", from) >= 0);
    CHECK_EQ(r.count("\"ack\":0"), 0);  // never an unmatchable ack
    std::string big = "{\"v\":1,\"seq\":42,\"type\":\"SET_PROFILE\",\"profile\":{\"x\":\"" + std::string(1500, 'a') + "\"}}\n";
    r.raw(big);
    r.run_ms(10);
    CHECK_EQ(r.nack_err(42), std::string("frame_too_large"));
    from = r.lines.size();
    r.raw(std::string(1500, 'b') + "\n");
    r.run_ms(10);
    CHECK(r.index_of("PROTOCOL_ERROR", from) >= 0);
    r.raw("{\"v\":1,\"seq\":43,\"type\":\"HELLO\"}\r\n");  // resynchronised, CRLF tolerated
    r.run_ms(5);
    CHECK(r.acked_ok(43));
    r.raw("{\"v\":2,\"seq\":44,\"type\":\"HELLO\"}\n");
    r.raw("{\"v\":1,\"seq\":45,\"type\":\"FLY\"}\n");
    r.raw("{\"v\":1,\"seq\":46,\"type\":\"HELLO\",\"extra\":1}\n");
    r.raw("{\"v\":1,\"seq\":47,\"seq\":48,\"type\":\"HELLO\"}\n");
    r.raw("{\"v\":1,\"seq\":49,\"type\":\"JOG\",\"pockets\":1.5}\n");
    r.raw("{\"v\":1,\"seq\":50,\"type\":\"HELLO\",\"a\":[1]}\n");
    r.raw("{\"v\":1,\"seq\":51,\"type\":\"SET_PROFILE\",\"profile\":{\"a\":{\"b\":1}}}\n");
    r.raw("{\"v\":1,\"seq\":0,\"type\":\"HELLO\"}\n");
    r.run_ms(20);
    CHECK_EQ(r.nack_err(44), std::string("unsupported_protocol_version"));
    CHECK_EQ(r.nack_err(45), std::string("unknown_command"));
    CHECK_EQ(r.nack_err(46), std::string("unknown_field:extra"));
    CHECK_EQ(r.nack_err(47), std::string("malformed_json_frame"));
    CHECK_EQ(r.nack_err(49), std::string("malformed_json_frame"));
    CHECK_EQ(r.nack_err(50), std::string("malformed_json_frame"));
    CHECK_EQ(r.nack_err(51), std::string("malformed_json_frame"));
    CHECK(r.last("PROTOCOL_ERROR").find("invalid_seq") != std::string::npos);
    long a = r.cmd("RESUME", "\"batch\":\"X\"");
    long b = r.cmd("PURGE");
    long c = r.cmd("CAL_RUN", "\"step\":\"x\",\"n\":1");
    CHECK_EQ(r.nack_err(a), std::string("unsupported_command"));
    CHECK_EQ(r.nack_err(b), std::string("unsupported_command"));
    CHECK_EQ(r.nack_err(c), std::string("unsupported_command"));
  };
  t["set_profile_validation_atomic"] = [] {
    Rig& r = boot();
    struct C {
      std::string profile, err;
    };
    auto withField = [](const std::string& from, const std::string& to) {
      std::string p = virtualProfile(true);
      size_t i = p.find(from);
      if (i == std::string::npos) std::fprintf(stderr, "  fixture missing %s\n", from.c_str());
      return p.replace(i, from.size(), to);
    };
    C cases[] = {
        {withField("\"ir1_active_level\":\"LOW\"", "\"ir1_active_level\":true"), "invalid_profile:ir1_active_level"},
        {withField("\"ir1_active_level\":\"LOW\"", "\"ir1_active_level\":\"low\""), "invalid_profile:ir1_active_level"},
        {withField("\"sort_pwm_hz\":50", "\"sort_pwm_hz\":null"), "invalid_profile:null_not_allowed:sort_pwm_hz"},
        {withField("\"steps_per_rev\":2048,", ""), "invalid_profile:missing:steps_per_rev"},
        {withField("\"max_empty_run\":4,", "\"max_empty_run\":4,\"unit_weight_g\":1,"), "invalid_profile:unknown_field:unit_weight_g"},
        {withField("\"ir2_min_pulse_ms\":10", "\"ir2_min_pulse_ms\":200"), "invalid_profile:ir2_pulse_range"},
        {withField("\"sort_reject_pulse_us\":1800", "\"sort_reject_pulse_us\":1200"), "invalid_profile:sort_positions_must_differ"},
        {withField("\"home_drift_tolerance_steps\":24", "\"home_drift_tolerance_steps\":200"), "invalid_profile:home_drift_tolerance_steps"},
        {withField("\"index_direction\":\"CW\"", "\"index_direction\":\"LEFT\""), "invalid_profile:index_direction"},
        {withField("\"step_interval_us\":1000", "\"step_interval_us\":10"), "invalid_profile:step_interval_us"},
        {withField("\"sort_settle_ms\":120,", ""), "invalid_profile:missing:sort_settle_ms"},
        {withField("\"sort_pwm_hz\":50,\"sort_pass_pulse_us\":1200,\"sort_reject_pulse_us\":1800", "\"sort_pwm_hz\":400,\"sort_pass_pulse_us\":1200,\"sort_reject_pulse_us\":2500"), "invalid_profile:sort_pulse_exceeds_pwm_period"},
    };
    for (const C& c : cases) {
      long s = r.cmd("SET_PROFILE", c.profile);
      if (r.nack_err(s) != c.err) std::fprintf(stderr, "  got %s want %s\n", r.nack_err(s).c_str(), c.err.c_str());
      CHECK_EQ(r.nack_err(s), c.err);
      CHECK_EQ(fwns::debugView().profile_valid, packpilot::kProvisionalBootProfile);  // nothing partially applied
      CHECK_EQ(fwns::debugView().profile_provisional, packpilot::kProvisionalBootProfile);
    }
    std::string sortFieldWithoutSort = virtualProfile(false, ",\"sort_pwm_hz\":50");
    long s = r.cmd("SET_PROFILE", sortFieldWithoutSort);
    CHECK_EQ(r.nack_err(s), std::string("invalid_profile:sort_field_without_sort_enabled:sort_pwm_hz"));
    s = r.cmd("SET_PROFILE", virtualProfile(true));
    CHECK(r.acked_ok(s));
    CHECK_EQ(fwns::debugView().profile_id, 7L);
    // A later invalid profile leaves the applied one untouched.
    s = r.cmd("SET_PROFILE", withField("\"exit_timeout_ms\":600", "\"exit_timeout_ms\":1"));
    CHECK_EQ(r.nack_err(s), std::string("invalid_profile:exit_timeout_ms"));
    CHECK(fwns::debugView().profile_valid);
    s = r.cmd("SET_PROFILE", "\"profile\":\"x\"");
    CHECK_EQ(r.nack_err(s), std::string("invalid_profile:profile_object_required"));
    // The full machine profile fits the frame limit with room to spare.
    CHECK(virtualProfile(true).size() + 60 < packpilot::fw::kMaxLineBytes);
  };
  t["reset_and_stop_when_idle"] = [] {
    Rig& r = boot();
    long s = r.cmd("RESET_FAULT");
    CHECK_EQ(r.nack_err(s), std::string("invalid_state:READY"));
    s = r.cmd("BATCH_STOP", "\"batch\":\"none\"");
    CHECK(r.acked_ok(s));
    CHECK_EQ(S(fwns::debugView().state), std::string("READY"));
    s = r.cmd("GATE_CLOSED_CONFIRM", "\"batch\":\"B\"");
    CHECK(r.acked_ok(s));
    s = r.cmd("GATE_OPEN_CONFIRM", "\"batch\":\"\"");
    CHECK_EQ(r.nack_err(s), std::string("invalid_batch_params"));
  };

  // ---------- shipped (gated) build ----------
  t["real_gates_refuse_all_motion"] = [] {
    if (packpilot::kAllowMotorOutputs) return;
    Rig& r = boot();
    long h = r.cmd("HOME");
    long j = r.cmd("JOG", "\"pockets\":1");
    long b = r.cmd("BATCH_START", "\"batch\":\"B\",\"target\":1,\"profile_id\":7");
    CHECK_EQ(r.nack_err(h), std::string("motor_outputs_disabled_by_safety_gate"));
    CHECK_EQ(r.nack_err(j), std::string("motor_outputs_disabled_by_safety_gate"));
    CHECK_EQ(r.nack_err(b), std::string("motor_outputs_disabled_by_safety_gate"));
    long p = r.cmd("SET_PROFILE", virtualProfile(true));
    CHECK(r.acked_ok(p));
    h = r.cmd("HOME");
    j = r.cmd("JOG", "\"pockets\":-1");
    CHECK_EQ(r.nack_err(h), std::string("motor_outputs_disabled_by_safety_gate"));
    CHECK_EQ(r.nack_err(j), std::string("motor_outputs_disabled_by_safety_gate"));
    r.run_ms(3000);
    CHECK_EQ(hoststub::high_writes_actuators, 0L);
    CHECK_EQ(hoststub::ledc_attach_calls, 0L);
    CHECK_EQ(r.m.steps_forward + r.m.steps_reverse, 0L);
  };

  // ---------- serial output: whole lines through the small USB CDC buffer ----------
  t["serial_tx_lines_never_cut_or_merged"] = [] {
    // Regression (rc1 on the bench): DEVICE_READY is longer than the 256-byte
    // HWCDC buffer; with the TX timeout at 0 it was cut at 256 bytes and the
    // HELLO ACK was glued to it, so the host never saw the ACK.
    Rig& r = boot();
    CHECK(!Serial.tx_size_set_after_begin);
    CHECK_EQ(Serial.tx_bytes_dropped, 0UL);
    Serial.tx_buf_size = 256;  // the driver default, whatever setup() asked for
    size_t from = r.lines.size();
    long h = r.cmd("HELLO");
    CHECK(r.acked_ok(h));
    std::string dr = r.last("\"type\":\"DEVICE_READY\"");
    CHECK(dr.size() > 256);  // the case that used to break
    CHECK(has(dr, "\"capabilities\":["));
    CHECK(dr.back() == '}');
    CHECK_EQ(Serial.tx_bytes_dropped, 0UL);
    for (size_t i = from; i < r.lines.size(); i++) {
      const std::string& l = r.lines[i].text;
      CHECK(l.front() == '{' && l.back() == '}' && l.find("}{") == std::string::npos);
    }
  };
  t["serial_tx_host_stops_reading_loop_continues_lines_stay_whole"] = [] {
    Rig& r = boot();
    long d = r.cmd("DIAG_STREAM", "\"on\":true");  // 4 Hz SENSOR_RAW + HB keep output flowing
    CHECK(r.acked_ok(d));
    Serial.host_reading = false;
    r.run_ms(30000);  // the queue fills; the loop must keep running
    CHECK(fwns::debugView().tx_dropped_lines > 0);
    CHECK_EQ(Serial.tx_bytes_dropped, 0UL);  // nothing ever cut inside the driver
    Serial.host_reading = true;
    Serial.hostRead();
    size_t from = r.lines.size();
    long h = r.cmd("HELLO");
    r.run_ms(200);
    CHECK(r.acked_ok(h));
    CHECK(has(r.last("\"type\":\"DEVICE_READY\""), "\"capabilities\":["));
    // Every line the host sees is complete: a dropped line is gone whole.
    for (size_t i = 0; i < r.lines.size(); i++) {
      const std::string& l = r.lines[i].text;
      CHECK(l.front() == '{' && l.back() == '}' && l.find("}{") == std::string::npos);
    }
    CHECK(from > 0 && fwns::debugView().tx_queued_bytes < 4096UL);
  };

  // ---------- shipped configuration: PROVISIONAL boot profile ----------
  t["provisional_boot_profile_supervised_commissioning"] = [] {
    Rig& r = boot();
    CHECK(fwns::debugView().profile_provisional && !fwns::debugView().homed);
    // Batches are refused on the provisional profile, whatever id is claimed.
    for (const char* id : {"0", "7"}) {
      long b = r.cmd("BATCH_START", std::string("\"batch\":\"P\",\"target\":1,\"profile_id\":") + id);
      CHECK_EQ(r.nack_err(b), std::string("profile_provisional"));
    }
    // Supervised HOME / JOG work with the T1 provisional values.
    long h = r.cmd("HOME");
    CHECK(r.acked_ok(h));
    CHECK(r.run_until("HOME_DONE", 12000));
    CHECK(has(r.last("HOME_DONE"), "\"steps_per_rev\":4096"));
    CHECK(fwns::debugView().homed && fwns::debugView().pocket == 0);
    long fwd = r.m.steps_forward;
    size_t from = r.lines.size();
    long j = r.cmd("JOG", "\"pockets\":1");
    CHECK(r.acked_ok(j));
    CHECK(r.run_until("\"state\":\"READY\"", 3000, from));
    CHECK(fwns::debugView().pocket == 1 && !fwns::debugView().coils_energized);
    CHECK_EQ(r.m.steps_forward - fwd, 512L);  // 4096 / 8 half-steps (provisional, not a measurement)
    CHECK_EQ(hoststub::ledc_attach_calls, 0L);  // no sorting: the servo is never driven
    // The first valid host profile replaces it; batches then follow the normal interlocks.
    long p = r.cmd("SET_PROFILE", virtualProfile());
    CHECK(r.acked_ok(p));
    CHECK(!fwns::debugView().profile_provisional && fwns::debugView().profile_id == 7L);
    CHECK(!fwns::debugView().homed);  // different geometry: the provisional home reference is dropped
    long b = r.cmd("BATCH_START", "\"batch\":\"P\",\"target\":1,\"profile_id\":7");
    CHECK_EQ(r.nack_err(b), std::string("not_homed"));
  };
  t["provisional_boot_profile_home_timeout_is_safe"] = [] {
    Rig& r = boot();
    r.m.home_disabled = true;
    long h = r.cmd("HOME");
    CHECK(r.acked_ok(h));
    CHECK(r.run_until("\"code\":\"HOME_TIMEOUT\"", 15000));
    CHECK(has(r.last("\"type\":\"HOME_TIMEOUT\""), "\"max_steps\":5120"));  // 1.25 x 4096
    CHECK(!fwns::debugView().coils_energized && !fwns::debugView().servo_attached);
    CHECK_EQ(std::string(fwns::debugView().state), std::string("FAULT"));
  };

  // ---------- virtual machine: motion ----------
  t["home_success_and_reference"] = [] {
    Rig& r = boot();
    profileAndHome(r);
    auto d = fwns::debugView();
    CHECK(d.homed);
    CHECK_EQ(d.pocket, 0);
    CHECK_EQ(S(d.state), std::string("READY"));
    CHECK(r.m.alignedPocket() >= 0);  // the wheel really stopped on a pocket
    CHECK(has(r.last("HOME_DONE"), "\"steps_per_rev\":2048"));
    CHECK(has(r.last("\"type\":\"STATE\""), "\"homed\":true"));
    checkSafeOutputs(r);
    CHECK_EQ(r.m.coil_errors, 0L);
  };
  t["home_backoff_when_switch_already_pressed"] = [] {
    Rig& r = boot();
    r.m.wheel = r.m.home_cam_start + 10;  // starts on the cam
    profileAndHome(r);
    CHECK(fwns::debugView().homed);
    CHECK(r.m.steps_forward > r.m.N - 100);  // backed off the cam, then went round to it
  };
  t["home_timeout_structured_and_recovery"] = [] {
    Rig& r = boot();
    r.m.home_disabled = true;
    long s = r.cmd("SET_PROFILE", virtualProfile());
    CHECK(r.acked_ok(s));
    s = r.cmd("HOME");
    CHECK(r.run_until("\"type\":\"HOME_TIMEOUT\"", 6000));
    std::string ht = r.last("HOME_TIMEOUT");
    CHECK(has(ht, "\"evidence\":{\"reason\":\"home_switch_not_found\",\"steps\":2560,\"max_steps\":2560}"));
    CHECK(has(r.last("\"type\":\"FAULT\""), "\"code\":\"HOME_TIMEOUT\""));
    CHECK_EQ(S(fwns::debugView().state), std::string("FAULT"));
    checkSafeOutputs(r);
    s = r.cmd("HOME");
    CHECK_EQ(r.nack_err(s), std::string("fault_reset_required"));
    s = r.cmd("RESET_FAULT");
    CHECK(r.acked_ok(s));
    CHECK(!fwns::debugView().homed);
    CHECK_EQ(S(fwns::debugView().state), std::string("READY"));
  };
  t["home_switch_stuck_reset_refused_until_clear"] = [] {
    Rig& r = boot();
    r.m.home_stuck = true;
    long s = r.cmd("SET_PROFILE", virtualProfile());
    s = r.cmd("HOME");
    CHECK(r.run_until("HOME_SWITCH_STUCK", 3000));
    s = r.cmd("RESET_FAULT");
    CHECK_EQ(r.nack_err(s), std::string("fault_condition_present:HOME_ACTIVE"));
    CHECK_EQ(S(fwns::debugView().state), std::string("FAULT"));
    r.m.home_stuck = false;
    r.run_ms(20);
    s = r.cmd("RESET_FAULT");
    CHECK(r.acked_ok(s));
  };
  t["jog_bounded_and_tracked"] = [] {
    Rig& r = boot();
    long s = r.cmd("SET_PROFILE", virtualProfile());
    s = r.cmd("JOG", "\"pockets\":1");  // allowed before homing, position stays unknown
    CHECK(r.acked_ok(s));
    CHECK(r.run_until("\"state\":\"READY\"", 2000, r.index_of("JOGGING")));
    CHECK_EQ(r.m.steps_forward, 256L);
    CHECK_EQ(fwns::debugView().pocket, -1);
    profileAndHome(r);
    s = r.cmd("JOG", "\"pockets\":-2");
    CHECK(r.run_until("\"state\":\"READY\"", 2000, r.index_of("JOGGING", r.index_of("HOME_DONE"))));
    CHECK_EQ(fwns::debugView().pocket, 6);
    s = r.cmd("JOG", "\"pockets\":9");
    CHECK_EQ(r.nack_err(s), std::string("invalid_pockets"));
    s = r.cmd("JOG", "\"pockets\":0");
    CHECK_EQ(r.nack_err(s), std::string("invalid_pockets"));
    checkSafeOutputs(r);
  };
  t["motion_timeout_when_loop_stalls"] = [] {
    Rig& r = boot();
    long s = r.cmd("SET_PROFILE", virtualProfile());
    s = r.cmd("JOG", "\"pockets\":4");
    r.run_ms(50);
    hoststub::now_us += 3000000;  // the control loop was starved for 3 s mid-move
    r.run_ms(5);
    CHECK(has(r.last("\"type\":\"FAULT\""), "\"code\":\"MOTION_TIMEOUT\""));
    checkSafeOutputs(r);
  };
  t["home_drift_detected"] = [] {
    Rig& r = boot();
    profileAndHome(r);
    startBatch(r, "DRIFT", 8);
    r.m.feed = {1, 1, 1, 1, 1, 1, 1, 1};
    r.m.slip = 60;  // the wheel loses 60 steps: open-loop position is now wrong
    CHECK(r.run_until("HOME_DRIFT", 10000));
    std::string f = r.last("\"type\":\"FAULT\"");
    CHECK(has(f, "\"code\":\"HOME_DRIFT\""));
    r.run_ms(2100);
    CHECK(has(r.last("\"type\":\"HB\""), "\"home_drift\":true"));
    checkSafeOutputs(r);
  };

  // ---------- virtual machine: batches ----------
  t["batch_all_pass_with_routing"] = [] {
    Rig& r = boot();
    profileAndHome(r);
    r.m.feed = {1, 1, 1};
    startBatch(r, "LOT-A", 3);
    closeGateAndDrain(r, "LOT-A");
    CHECK(has(r.last("\"duration_ms\""), "\"type\":\"BATCH_PASS\""));
    CHECK_EQ(r.count("\"type\":\"EXIT_CONFIRMED\""), 3);
    CHECK_EQ(r.count("\"servo_state\":\"PASS_ROUTE_READY\""), 3);
    CHECK_EQ(r.count("\"classification\":\"PASS\""), 3);
    CHECK_EQ(r.m.bin_pass, 3L);  // physically routed to the PASS bin in the model
    CHECK_EQ(r.m.bin_reject + r.m.bin_unrouted, 0L);
    for (int i = 1; i <= 3; i++) CHECK(r.index_of("\"item_seq\":" + std::to_string(i) + "}") >= 0);
    // Every route is ready before its item is released (SERVO_ROUTE precedes EXIT_CONFIRMED).
    CHECK(r.index_of("SERVO_ROUTE") < r.index_of("EXIT_CONFIRMED"));
    CHECK_EQ(S(fwns::debugView().state), std::string("READY"));
    checkSafeOutputs(r);
    CHECK(has(r.last("\"type\":\"STATE\""), "\"state\":\"READY\""));
  };
  t["batch_without_sorting_single_chute"] = [] {
    Rig& r = boot();
    profileAndHome(r, false);
    r.m.feed = {1, 1};
    startBatch(r, "NOSORT", 2);
    closeGateAndDrain(r, "NOSORT");
    CHECK(has(r.last("\"duration_ms\""), "BATCH_PASS"));
    CHECK_EQ(r.count("SERVO_ROUTE"), 0);
    CHECK_EQ(hoststub::ledc_attach_calls, 0L);
    CHECK_EQ(r.m.bin_unrouted, 2L);
  };
  t["empty_pockets_and_hopper_empty"] = [] {
    Rig& r = boot();
    profileAndHome(r);
    r.m.feed = {0, 1, 0, 0, 0, 0};
    startBatch(r, "EMPTY", 3);
    CHECK(r.run_until("HOPPER_EMPTY", 15000));
    CHECK(r.count("POCKET_EMPTY") >= 4);
    CHECK_EQ(r.count("\"type\":\"EXIT_CONFIRMED\""), 1);
    CHECK(has(r.last("\"type\":\"FAULT\""), "\"evidence\":{\"reason\":\"max_empty_run_reached\""));
    checkSafeOutputs(r);
  };
  t["feeler_unknown_hold_and_reset_conditions"] = [] {
    Rig& r = boot();
    profileAndHome(r);
    r.m.feed = {1, 2, 1};
    startBatch(r, "DBL", 3);
    CHECK(r.run_until("\"type\":\"FAULT\"", 8000));
    CHECK(has(r.last("ITEM_CLASSIFIED"), "\"classification\":\"UNKNOWN\",\"reason\":\"FEELER_UNSAFE\""));
    CHECK(has(r.last("\"type\":\"FAULT\""), "\"code\":\"FEELER_TRIP\""));
    CHECK_EQ(r.m.bin_reject, 0L);  // never routed without approval
    CHECK_EQ(fwns::debugView().in_flight, 1);
    checkSafeOutputs(r);
    long s = r.cmd("RESET_FAULT");
    CHECK_EQ(r.nack_err(s), std::string("fault_condition_present:FEELER_ACTIVE"));
    r.m.pockets[r.m.alignedPocket()] = 0;  // operator removes the double stack
    r.run_ms(20);
    s = r.cmd("RESET_FAULT");
    CHECK(r.acked_ok(s));
    CHECK(r.index_of("FAULT_RESET") >= 0);
    CHECK_EQ(fwns::debugView().in_flight, 0);
    CHECK(!fwns::debugView().homed);
  };
  t["feeler_reject_routed_when_approved"] = [] {
    if (!packpilot::kFeelerSafeDivertApproved) return;
    Rig& r = boot();
    profileAndHome(r);
    r.m.feed = {1, 2, 1};
    startBatch(r, "REJ", 3);
    closeGateAndDrain(r, "REJ");
    CHECK(has(r.last("\"duration_ms\""), "BATCH_PASS"));
    int ic = -1;
    for (size_t i = 0; i < r.lines.size(); i++)
      if (has(r.lines[i].text, "ITEM_CLASSIFIED") && has(r.lines[i].text, "\"item_seq\":2,")) ic = (int)i;
    CHECK(ic >= 0 && has(r.lines[ic].text, "\"classification\":\"REJECT\",\"reason\":\"FEELER_TRIP\""));
    CHECK_EQ(r.count("\"servo_state\":\"REJECT_ROUTE_READY\""), 1);
    CHECK_EQ(r.m.bin_reject, 2L);  // the double stack (2 nuts) went to REJECT
    CHECK_EQ(r.m.bin_pass, 2L);
  };
  t["sensor_contradiction"] = [] {
    Rig& r = boot();
    profileAndHome(r);
    r.m.feed = {};
    startBatch(r, "CONTRA", 2);
    r.m.feeler_stuck = true;
    CHECK(r.run_until("SENSOR_CONTRADICTION", 4000));
    checkSafeOutputs(r);
  };
  t["no_exit_timeout"] = [] {
    Rig& r = boot();
    profileAndHome(r);
    r.m.feed = {1, 1};
    r.m.no_exit_next = true;
    startBatch(r, "NOEXIT", 2);
    CHECK(r.run_until("\"type\":\"NO_EXIT_TIMEOUT\"", 5000));
    CHECK(has(r.last("\"type\":\"FAULT\""), "\"code\":\"NO_EXIT_TIMEOUT\""));
    checkSafeOutputs(r);
  };
  t["exit_jam"] = [] {
    Rig& r = boot();
    profileAndHome(r);
    r.m.feed = {1, 1};
    startBatch(r, "JAM", 2);
    r.run_ms(100);
    r.m.ir2_blocked = true;
    CHECK(r.run_until("EXIT_JAM", 3000));
    long s = r.cmd("RESET_FAULT");
    CHECK_EQ(r.nack_err(s), std::string("fault_condition_present:IR2_ACTIVE"));
    r.m.ir2_blocked = false;
    r.run_ms(10);
    s = r.cmd("RESET_FAULT");
    CHECK(r.acked_ok(s));
  };
  t["extra_exit_in_every_phase"] = [] {
    Rig& r = boot();
    profileAndHome(r);
    r.m.feed = {1, 1, 1, 1, 1, 1};
    startBatch(r, "XA", 6);
    // A pulse while the inspected item is still in its pocket (servo routing).
    CHECK(r.run_until("\"type\":\"ITEM_CLASSIFIED\"", 4000));
    r.run_ms(20);
    r.m.addPulse(30);
    CHECK(r.run_until("\"type\":\"EXTRA_EXIT\"", 500));
    std::string x = r.last("EXTRA_EXIT");
    CHECK(has(x, "\"batch\":\"XA\"") && has(x, "\"phase\":\"ROUTE\"") && has(x, "\"in_flight\":1"));
    CHECK(has(r.last("\"type\":\"FAULT\""), "\"code\":\"EXTRA_EXIT\""));
    // Further pulses while faulted are still reported, never dropped.
    size_t from = r.lines.size();
    r.m.addPulse(30);
    r.run_ms(100);
    CHECK(r.index_of("EXTRA_EXIT", from) >= 0);
    CHECK(has(r.last("EXTRA_EXIT"), "\"phase\":\"FAULT\""));
    checkSafeOutputs(r);
  };
  t["extra_exit_while_waiting_for_gate_close"] = [] {
    Rig& r = boot();
    profileAndHome(r);
    r.m.feed = {1};
    startBatch(r, "XG", 1);
    CHECK(r.run_until("GATE_CLOSE_REQUIRED", 4000));
    r.m.addPulse(30);
    CHECK(r.run_until("EXTRA_EXIT", 300));
    CHECK(has(r.last("EXTRA_EXIT"), "\"phase\":\"HOLD\""));
  };
  t["extra_exit_double_pulse_after_exit"] = [] {
    Rig& r = boot();
    profileAndHome(r);
    r.m.feed = {1, 1, 1};
    startBatch(r, "XC", 3);
    CHECK(r.run_until("\"type\":\"EXIT_CONFIRMED\"", 4000));
    r.run_ms(15);  // settle is not over yet: the item is out, a second pulse is not expected
    r.m.addPulse(25);
    CHECK(r.run_until("EXTRA_EXIT", 300));
    CHECK(has(r.last("EXTRA_EXIT"), "\"in_flight\":0"));
  };
  t["glitch_pulse_is_not_an_exit"] = [] {
    Rig& r = boot();
    profileAndHome(r);
    r.m.feed = {1, 1};
    startBatch(r, "GL", 2);
    CHECK(r.run_until("\"type\":\"ITEM_CLASSIFIED\"", 4000));
    r.m.addPulse(3);  // shorter than ir2_min_pulse_ms
    r.run_ms(50);
    CHECK_EQ(r.count("EXTRA_EXIT"), 0);
    CHECK_EQ(r.count("\"type\":\"FAULT\""), 0);
  };
  t["stop_with_item_in_flight_then_recover"] = [] {
    Rig& r = boot();
    profileAndHome(r);
    r.m.feed = {1, 1, 1, 1};
    startBatch(r, "STOP", 4);
    CHECK(r.run_until("\"type\":\"ITEM_CLASSIFIED\"", 4000));
    r.run_ms(150);  // mid index move carrying the item
    long s = r.cmd("BATCH_STOP", "\"batch\":\"STOP\"");
    CHECK(r.acked_ok(s));
    auto d = fwns::debugView();
    CHECK_EQ(S(d.state), std::string("PAUSED"));
    checkSafeOutputs(r);
    r.run_ms(2100);
    CHECK(has(r.last("\"type\":\"HB\""), "\"state\":\"PAUSED\""));
    s = r.cmd("BATCH_START", "\"batch\":\"NEXT\",\"target\":1,\"profile_id\":7");
    CHECK_EQ(r.nack_err(s), std::string("invalid_state"));
    s = r.cmd("RESET_FAULT");
    CHECK(r.acked_ok(s));
    CHECK_EQ(S(fwns::debugView().state), std::string("READY"));
    CHECK(!fwns::debugView().homed);
  };
  t["stop_during_homing"] = [] {
    Rig& r = boot();
    long s = r.cmd("SET_PROFILE", virtualProfile());
    s = r.cmd("HOME");
    r.run_ms(200);
    s = r.cmd("BATCH_STOP", "\"batch\":\"-\"");
    CHECK(r.acked_ok(s));
    CHECK_EQ(S(fwns::debugView().state), std::string("READY"));
    CHECK(!fwns::debugView().homed);
    checkSafeOutputs(r);
  };
  t["consecutive_batches_isolated"] = [] {
    Rig& r = boot();
    profileAndHome(r);
    r.m.feed = {1, 1};
    startBatch(r, "B1", 2);
    closeGateAndDrain(r, "B1");
    size_t from = r.lines.size();
    long s = r.cmd("BATCH_START", "\"batch\":\"B2\",\"target\":2,\"profile_id\":7");
    CHECK_EQ(r.nack_err(s), std::string("gate_open_required"));  // gate confirmations are per batch
    r.m.feed = {1, 1};
    startBatch(r, "B2", 2);
    closeGateAndDrain(r, "B2");
    for (size_t i = from; i < r.lines.size(); i++) CHECK(!has(r.lines[i].text, "\"batch\":\"B1\""));
    CHECK(r.index_of("\"batch\":\"B2\",\"pocket\"", from) >= 0);
    CHECK(r.index_of("\"item_seq\":1}", from) >= 0);  // item_seq restarts per batch
    CHECK(has(r.last("\"duration_ms\""), "\"batch\":\"B2\""));
    CHECK_EQ(r.m.bin_pass, 4L);
  };
  t["batch_start_interlocks"] = [] {
    Rig& r = boot();
    long s = r.cmd("BATCH_START", "\"batch\":\"I\",\"target\":1,\"profile_id\":7");
    CHECK_EQ(r.nack_err(s), std::string(packpilot::kProvisionalBootProfile ? "profile_provisional" : "profile_required"));
    s = r.cmd("SET_PROFILE", virtualProfile());
    s = r.cmd("BATCH_START", "\"batch\":\"I\",\"target\":1,\"profile_id\":8");
    CHECK_EQ(r.nack_err(s), std::string("profile_mismatch"));
    s = r.cmd("BATCH_START", "\"batch\":\"I\",\"target\":1,\"profile_id\":7");
    CHECK_EQ(r.nack_err(s), std::string("not_homed"));
    profileAndHome(r);
    s = r.cmd("BATCH_START", "\"batch\":\"I\",\"target\":1,\"profile_id\":7");
    CHECK_EQ(r.nack_err(s), std::string("gate_open_required"));
    s = r.cmd("BATCH_START", "\"batch\":\"I\",\"target\":0,\"profile_id\":7");
    CHECK_EQ(r.nack_err(s), std::string("invalid_batch_params"));
    s = r.cmd("GATE_OPEN_CONFIRM", "\"batch\":\"I\"");
    hoststub::ledc_fail_attach = true;
    s = r.cmd("BATCH_START", "\"batch\":\"I\",\"target\":1,\"profile_id\":7");
    CHECK_EQ(r.nack_err(s), std::string("servo_driver_unavailable"));
    hoststub::ledc_fail_attach = false;
    s = r.cmd("BATCH_START", "\"batch\":\"I\",\"target\":1,\"profile_id\":7");
    CHECK(r.acked_ok(s));
    s = r.cmd("SET_PROFILE", virtualProfile());
    CHECK_EQ(r.nack_err(s), std::string("invalid_state:RUNNING"));
    s = r.cmd("HOME");
    CHECK_EQ(r.nack_err(s), std::string("invalid_state"));
    s = r.cmd("JOG", "\"pockets\":1");
    CHECK_EQ(r.nack_err(s), std::string("invalid_state"));
  };
  t["host_link_watchdog"] = [] {
    Rig& r = boot();
    profileAndHome(r);
    r.m.feed = {1, 1, 1, 1, 1, 1, 1, 1};
    long s = r.cmd("PING");
    CHECK(r.acked_ok(s));
    startBatch(r, "WD", 8);
    r.run_ms(1000);
    r.cmd("PING");
    CHECK(r.run_until("HOST_LINK_LOST", 7000));  // host went silent
    CHECK_EQ(S(fwns::debugView().state), std::string("FAULT"));
    checkSafeOutputs(r);
    long h = r.cmd("HELLO");  // the host comes back: identity and state, no surprise motion
    CHECK(r.acked_ok(h));
    CHECK(has(r.last("DEVICE_READY"), "\"state\":\"FAULT\""));
  };
  t["watchdog_not_armed_without_ping"] = [] {
    Rig& r = boot();
    profileAndHome(r);
    r.m.feed = {1};
    startBatch(r, "NW", 1);
    r.run_ms(7000);
    CHECK_EQ(r.count("HOST_LINK_LOST"), 0);
  };
  t["reconnect_mid_batch_keeps_running"] = [] {
    Rig& r = boot();
    profileAndHome(r);
    r.m.feed = {1, 1};
    startBatch(r, "RC", 2);
    r.run_ms(200);
    long h = r.cmd("HELLO");
    CHECK(r.acked_ok(h));
    CHECK(has(r.last("DEVICE_READY"), "\"state\":\"RUNNING\""));
    closeGateAndDrain(r, "RC");
    CHECK(has(r.last("\"duration_ms\""), "BATCH_PASS"));
  };
  t["geometry_change_requires_rehome"] = [] {
    Rig& r = boot();
    profileAndHome(r);
    long s = r.cmd("SET_PROFILE", virtualProfile());  // identical geometry
    CHECK(fwns::debugView().homed);
    std::string p = virtualProfile();
    p.replace(p.find("\"home_offset_steps\":148"), 23, "\"home_offset_steps\":150");
    s = r.cmd("SET_PROFILE", p);
    CHECK(r.acked_ok(s));
    CHECK(!fwns::debugView().homed);
    CHECK(has(r.last("\"type\":\"STATE\""), "\"homed\":false"));
  };
  return t;
}

// Scenarios that need no output gate run on every build; the rest drive the
// simulated machine and need the virtual board's motor/servo permissions.
static bool applicable(const std::string& n) {
  static const char* any[] = {"boot_identity", "hello_device_ready_before_ack", "heartbeat_cadence_and_truth",
                              "diag_stream_levels_then_interpretation", "framing_errors_are_correlated",
                              "set_profile_validation_atomic", "reset_and_stop_when_idle",
                              "serial_tx_lines_never_cut_or_merged",
                              "serial_tx_host_stops_reading_loop_continues_lines_stay_whole"};
  for (const char* a : any)
    if (n == a) return true;
  if (n == "real_gates_refuse_all_motion") return !packpilot::kAllowMotorOutputs;
  if (n.rfind("provisional_boot_profile", 0) == 0) return packpilot::kProvisionalBootProfile && packpilot::kAllowMotorOutputs;
  if (n == "feeler_reject_routed_when_approved") return packpilot::kFeelerSafeDivertApproved;
  if (n == "feeler_unknown_hold_and_reset_conditions") return packpilot::kAllowMotorOutputs && !packpilot::kFeelerSafeDivertApproved;
  return packpilot::kAllowMotorOutputs;
}

int main(int argc, char** argv) {
  auto t = scenarios();
  if (argc > 1 && std::strcmp(argv[1], "--list") == 0) {
    for (auto& kv : t)
      if (applicable(kv.first)) std::printf("%s\n", kv.first.c_str());
    return 0;
  }
  if (argc < 2 || !t.count(argv[1])) {
    std::fprintf(stderr, "usage: %s --list | <scenario>\n", argv[0]);
    return 2;
  }
  t[argv[1]]();
  return g_fail ? 1 : 0;
}
