// Real-time virtual GLYPH C3 for backend end-to-end tests (virtual T2).
//
// Runs the real firmware (firmware.cpp, PACKPILOT_VIRTUAL_BOARD) in wall-clock
// time against the simulated machine. Host protocol lines are read from
// stdin and device lines written to stdout, like the USB CDC port. Lines
// starting with '@' are out-of-band controls for the SIMULATED machine (they
// never reach the firmware) and their replies start with '@' too:
//   @feed 1,1,2,0   hopper contents loaded into empty pockets (2 = double stack)
//   @gate open|closed
//   @ir2block on|off  @pulse <ms>  @noexit  @slip <steps>
//   @homestuck on|off @homedisabled on|off @feelerstuck on|off
//   @servofail on|off servo PWM driver refuses to attach
//   @clearstation     remove items from the pocket at the inspection station
//   @stall <ms>       starve the control loop (blocks firmware loop calls)
//   @status           -> @status {...}   (model, outputs, firmware view)
#include <atomic>
#include <chrono>
#include <cstdio>
#include <deque>
#include <iostream>
#include <mutex>
#include <sstream>
#include <string>
#include <thread>

#include "rig.hpp"

namespace {
std::mutex mu;
std::deque<std::string> inbox;
std::atomic<bool> stdinClosed{false};

void reader() {
  std::string line;
  while (std::getline(std::cin, line)) {
    if (!line.empty() && line.back() == '\r') line.pop_back();
    std::lock_guard<std::mutex> g(mu);
    inbox.push_back(line);
  }
  stdinClosed = true;
}

void out(const std::string& s) {
  std::fwrite(s.data(), 1, s.size(), stdout);
  std::fputc('\n', stdout);
  std::fflush(stdout);
}

bool on(const std::string& arg) { return arg == "on" || arg == "open" || arg == "1"; }
}  // namespace

int main() {
  std::ios::sync_with_stdio(false);
  rig::Rig r;
  r.m.install();
  hoststub::on_line = [](const std::string& s) { out(s); };
  const auto t0 = std::chrono::steady_clock::now();
  bool jumpClock = false;  // @stall: the firmware loop really was blocked, time jumps
  // Simulated time follows the wall clock but never jumps more than 2 ms per loop
  // pass: if the OS starves this process (busy CI / test machine), the simulation
  // slows down instead of skipping sensor windows (a 30 ms exit pulse must be
  // sampled, as it is on the real board whose loop is never descheduled).
  auto clock = [&] {
    const uint64_t real = (uint64_t)std::chrono::duration_cast<std::chrono::microseconds>(
                              std::chrono::steady_clock::now() - t0)
                              .count();
    const uint64_t cap = jumpClock ? real : hoststub::now_us + 2000;
    jumpClock = false;
    hoststub::now_us = real < cap ? (real > hoststub::now_us ? real : hoststub::now_us) : cap;
  };
  clock();
  packpilot::fw::setup();
  std::thread th(reader);
  th.detach();
  for (;;) {
    std::deque<std::string> batch;
    {
      std::lock_guard<std::mutex> g(mu);
      batch.swap(inbox);
    }
    for (const std::string& l : batch) {
      if (l.empty() || l[0] != '@') {
        Serial.inject(l + "\n");
        continue;
      }
      std::istringstream ss(l.substr(1));
      std::string c, a;
      ss >> c >> a;
      sim::MachineModel& m = r.m;
      if (c == "feed") {
        m.feed.clear();
        std::stringstream fs(a);
        std::string tok;
        while (std::getline(fs, tok, ',')) m.feed.push_back(std::stoi(tok));
      } else if (c == "gate") m.gate_open = on(a);
      else if (c == "ir2block") m.ir2_blocked = on(a);
      else if (c == "pulse") m.addPulse((uint32_t)std::stoul(a));
      else if (c == "noexit") m.no_exit_next = true;
      else if (c == "servofail") hoststub::ledc_fail_attach = on(a);
      else if (c == "slip") m.slip = std::stoi(a);
      else if (c == "homestuck") m.home_stuck = on(a);
      else if (c == "homedisabled") m.home_disabled = on(a);
      else if (c == "feelerstuck") m.feeler_stuck = on(a);
      else if (c == "clearstation") {
        int p = m.alignedPocket();
        if (p >= 0) m.pockets[p] = 0;
      } else if (c == "stall") {
        std::this_thread::sleep_for(std::chrono::milliseconds(std::stoi(a)));
        jumpClock = true;
      }
      else if (c == "quit") return 0;
      {  // every control is answered with the resulting status
        auto d = packpilot::fw::debugView();
        std::string s = m.status();
        char fwv[400];
        std::snprintf(fwv, sizeof(fwv),
                      ",\"fw_state\":\"%s\",\"fw_homed\":%s,\"fw_pocket\":%d,\"fw_in_flight\":%d,\"fw_fault\":\"%s\","
                      "\"fw_coils_energized\":%s,\"fw_servo_attached\":%s,\"fw_watchdog_armed\":%s,\"cmd\":\"%s\"}",
                      d.state, d.homed ? "true" : "false", d.pocket, d.in_flight, d.fault_code,
                      d.coils_energized ? "true" : "false", d.servo_attached ? "true" : "false",
                      d.watchdog_armed ? "true" : "false", c.c_str());
        s.pop_back();
        out("@status " + s + fwv);
      }
    }
    clock();
    packpilot::fw::loop();
    if (stdinClosed && batch.empty()) {
      // Host closed the pipe: keep the device alive briefly so the harness can observe
      // the watchdog, then exit (a cable pull is simulated by the harness, not here).
      std::this_thread::sleep_for(std::chrono::microseconds(100));
    }
    std::this_thread::yield();
  }
}
