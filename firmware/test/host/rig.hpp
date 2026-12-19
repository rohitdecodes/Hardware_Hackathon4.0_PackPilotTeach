// Test rig: boots the real firmware against the simulated machine in
// simulated time and records every device line.
#pragma once
#include <cstdio>
#include <string>
#include <vector>

#include "../../arduino/PackPilot_GLYPH_C3/src/packpilot/board_config.hpp"
#include "../../arduino/PackPilot_GLYPH_C3/src/packpilot/firmware.hpp"
#include "Arduino.h"
#include "machine_model.hpp"

namespace rig {

struct Line {
  uint64_t t_us;
  std::string text;
};

struct Rig {
  sim::MachineModel m;
  std::vector<Line> lines;
  long seq = 0;
  uint32_t loop_dt_us = 50;

  void boot() {
    m.install();
    hoststub::on_line = [this](const std::string& s) { lines.push_back({hoststub::now_us, s}); };
    packpilot::fw::setup();
  }
  void tick() {
    hoststub::now_us += loop_dt_us;
    packpilot::fw::loop();
  }
  void run_ms(uint64_t ms) {
    uint64_t end = hoststub::now_us + ms * 1000ULL;
    while (hoststub::now_us < end) tick();
  }
  // Run until a line containing `needle` appears after index `from`.
  bool run_until(const std::string& needle, uint64_t max_ms, size_t from = 0) {
    uint64_t end = hoststub::now_us + max_ms * 1000ULL;
    while (hoststub::now_us < end) {
      for (size_t i = from; i < lines.size(); i++)
        if (lines[i].text.find(needle) != std::string::npos) return true;
      from = lines.size();
      tick();
    }
    return false;
  }
  void raw(const std::string& s) { Serial.inject(s); }
  long cmd(const std::string& type, const std::string& fields = "") {
    ++seq;
    std::string s = "{\"v\":1,\"seq\":" + std::to_string(seq) + ",\"type\":\"" + type + "\"" +
                    (fields.empty() ? "" : "," + fields) + "}\n";
    Serial.inject(s);
    run_ms(5);
    return seq;
  }
  std::string ack(long s) const {
    std::string key = "\"ack\":" + std::to_string(s) + ",";
    for (const Line& l : lines)
      if (l.text.find(key) != std::string::npos) return l.text;
    return "";
  }
  bool acked_ok(long s) const { return ack(s).find("\"ok\":true") != std::string::npos; }
  std::string nack_err(long s) const {
    std::string a = ack(s);
    size_t p = a.find("\"err\":\"");
    if (p == std::string::npos) return "";
    p += 7;
    return a.substr(p, a.find('"', p) - p);
  }
  int count(const std::string& needle, size_t from = 0) const {
    int n = 0;
    for (size_t i = from; i < lines.size(); i++)
      if (lines[i].text.find(needle) != std::string::npos) n++;
    return n;
  }
  std::string last(const std::string& needle) const {
    for (size_t i = lines.size(); i-- > 0;)
      if (lines[i].text.find(needle) != std::string::npos) return lines[i].text;
    return "";
  }
  int index_of(const std::string& needle, size_t from = 0) const {
    for (size_t i = from; i < lines.size(); i++)
      if (lines[i].text.find(needle) != std::string::npos) return (int)i;
    return -1;
  }
};

// VIRTUAL TEST PROFILE: fixture values that match the simulated machine in
// machine_model.hpp. Not hardware values; never use them on the machine.
inline std::string virtualProfile(bool sort = true, const std::string& extra = "") {
  std::string p =
      "\"profile\":{\"profile_id\":7,\"profile_version\":3,\"steps_per_rev\":2048,\"home_offset_steps\":148,"
      "\"index_direction\":\"CW\",\"step_interval_us\":1000,\"index_settle_ms\":30,\"home_drift_tolerance_steps\":24,"
      "\"ir1_active_level\":\"LOW\",\"ir2_active_level\":\"LOW\",\"home_active_level\":\"LOW\",\"feeler_active_level\":\"LOW\","
      "\"ir1_debounce_ms\":5,\"home_debounce_ms\":3,\"feeler_debounce_ms\":5,\"ir2_min_pulse_ms\":10,"
      "\"ir2_max_pulse_ms\":120,\"exit_timeout_ms\":600,\"max_empty_run\":4,";
  if (sort)
    p += "\"sort_enabled\":true,\"sort_pwm_hz\":50,\"sort_pass_pulse_us\":1200,\"sort_reject_pulse_us\":1800,"
         "\"sort_settle_ms\":120,\"sort_clear_ms\":60";
  else
    p += "\"sort_enabled\":false";
  p += extra + "}";
  return p;
}

}  // namespace rig
