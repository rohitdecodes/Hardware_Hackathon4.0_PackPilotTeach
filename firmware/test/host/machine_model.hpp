// Simulated physical machine for host tests and the virtual device.
//
// EVERYTHING HERE IS SIMULATED. The geometry, polarities and timings below
// are test fixtures chosen to exercise the firmware; they are NOT hardware
// values and must never be copied into a machine profile.
//
// The model only observes what the real firmware drives (ULN2003 coil pins,
// servo LEDC duty) and answers digitalRead for the four inputs. It decodes
// the half-step coil sequence itself, so a wrong sequence or a gated output
// shows up as a wheel that does not move.
#pragma once
#include <cstdint>
#include <deque>
#include <string>
#include <vector>

#include "Arduino.h"

namespace sim {

struct Pulse {
  uint64_t start_us, end_us;
};

struct MachineModel {
  // --- simulated machine configuration (fixtures, not hardware values) ---
  int N = 2048;              // wheel steps per revolution in the model
  int home_cam_start = 1900; // wheel position where the home switch closes
  int home_cam_width = 60;
  bool home_low = true, ir1_low = true, ir2_low = true, feeler_low = true;  // electrical: active = LOW
  int fall_at = 128;         // items fall this many steps past the station
  uint32_t fall_delay_us = 15000, pulse_us = 30000;
  int pass_us = 1200, reject_us = 1800;  // servo positions that route to each bin

  // --- state ---
  int wheel = 0;  // forward = coil phase +1
  int phase = -1;
  int pockets[8] = {0, 0, 0, 0, 0, 0, 0, 0};  // items per physical pocket (2 = double stack)
  std::deque<int> feed;                       // hopper: next items to load (0 = gap)
  bool gate_open = false;
  std::vector<Pulse> pulses;
  long bin_pass = 0, bin_reject = 0, bin_unrouted = 0, items_fallen = 0;
  long coil_errors = 0, steps_forward = 0, steps_reverse = 0;
  // --- fault injection ---
  bool no_exit_next = false, ir2_blocked = false, home_disabled = false, home_stuck = false, feeler_stuck = false;
  bool stall = false;
  int slip = 0;
  long jammed_items = 0;

  static int decode(int a, int b, int c, int d) {
    static const int pat[8][4] = {{1, 0, 0, 0}, {1, 1, 0, 0}, {0, 1, 0, 0}, {0, 1, 1, 0},
                                  {0, 0, 1, 0}, {0, 0, 1, 1}, {0, 0, 0, 1}, {1, 0, 0, 1}};
    for (int i = 0; i < 8; i++)
      if (pat[i][0] == a && pat[i][1] == b && pat[i][2] == c && pat[i][3] == d) return i;
    return -1;
  }

  int mod(int x) const { return ((x % N) + N) % N; }
  int pocketOffset(int p) const { return mod(wheel - p * N / 8); }
  int alignedPocket() const {
    for (int p = 0; p < 8; p++) {
      int d = pocketOffset(p);
      if (d < N / 32 || d > N - N / 32) return p;
    }
    return -1;
  }

  void onWrite(int pin, int /*level*/) {
    if (pin < 4 || pin > 7) return;
    using hoststub::pin_out;
    int ph = decode(pin_out[4], pin_out[5], pin_out[6], pin_out[7]);
    if (ph < 0) return;  // released or mid-update
    if (phase < 0) {
      phase = ph;
      return;
    }
    int delta = ((ph - phase) % 8 + 8) % 8;
    phase = ph;
    if (delta == 0) return;
    if (delta != 1 && delta != 7) {
      coil_errors++;
      return;
    }
    if (stall) return;
    if (delta == 1 && slip > 0) {
      slip--;
      return;
    }
    move(delta == 1 ? 1 : -1);
  }

  void move(int dir) {
    int before[8];
    for (int p = 0; p < 8; p++) before[p] = pocketOffset(p);
    int alignedBefore = alignedPocket();
    wheel = mod(wheel + dir);
    if (dir > 0) steps_forward++;
    else steps_reverse++;
    for (int p = 0; p < 8; p++) {
      int after = pocketOffset(p);
      // Items drop when a loaded pocket passes the fall point moving forward.
      if (dir > 0 && before[p] < fall_at && after >= fall_at && pockets[p] > 0) dropItems(p);
    }
    int alignedAfter = alignedPocket();
    if (dir > 0 && alignedAfter >= 0 && alignedAfter != alignedBefore) load(alignedAfter);
  }

  void load(int p) {
    if (!gate_open || pockets[p] != 0 || feed.empty()) return;
    pockets[p] = feed.front();
    feed.pop_front();
  }

  void dropItems(int p) {
    int count = pockets[p];
    pockets[p] = 0;
    if (no_exit_next) {
      no_exit_next = false;
      jammed_items += count;
      return;
    }
    items_fallen += count;
    uint64_t t0 = hoststub::now_us + fall_delay_us;
    pulses.push_back({t0, t0 + (uint64_t)pulse_us * (count > 1 ? 3 : 2) / 2});
    int us = servoPulseUs();
    if (us <= 0) bin_unrouted += count;
    else if (us > pass_us - 60 && us < pass_us + 60) bin_pass += count;
    else if (us > reject_us - 60 && us < reject_us + 60) bin_reject += count;
    else bin_unrouted += count;
  }

  int servoPulseUs() const {
    using namespace hoststub;
    if (!ledc_attached || ledc_freq == 0 || ledc_duty == 0) return 0;
    uint64_t period = 1000000ULL / ledc_freq;
    return (int)((ledc_duty * period) >> ledc_bits);
  }

  // Exit pulses not finished yet (an item still falling through IR2).
  int pendingPulses() const {
    int n = 0;
    for (const Pulse& p : pulses)
      if (p.end_us > hoststub::now_us) n++;
    return n;
  }

  bool ir2Active() const {
    if (ir2_blocked) return true;
    for (const Pulse& p : pulses)
      if (hoststub::now_us >= p.start_us && hoststub::now_us < p.end_us) return true;
    return false;
  }
  bool homeActive() const {
    if (home_stuck) return true;
    if (home_disabled) return false;
    int d = mod(wheel - home_cam_start);
    return d < home_cam_width;
  }
  bool ir1Active() const {
    int p = alignedPocket();
    return p >= 0 && pockets[p] > 0;
  }
  bool feelerActive() const {
    if (feeler_stuck) return true;
    int p = alignedPocket();
    return p >= 0 && pockets[p] > 1;
  }

  static int level(bool active, bool activeLow) { return active == activeLow ? LOW : HIGH; }

  int read(int pin) const {
    switch (pin) {
      case 0: return level(ir1Active(), ir1_low);
      case 3: return level(ir2Active(), ir2_low);
      case 20: return level(homeActive(), home_low);
      case 2: return level(feelerActive(), feeler_low);
      default: return LOW;
    }
  }

  void addPulse(uint32_t ms) {
    pulses.push_back({hoststub::now_us, hoststub::now_us + (uint64_t)ms * 1000ULL});
  }

  void install() {
    hoststub::read_pin = [this](int pin) { return read(pin); };
    hoststub::on_write = [this](int pin, int lvl) { onWrite(pin, lvl); };
  }

  std::string status() const {
    char b[512];
    snprintf(b, sizeof(b),
             "{\"wheel\":%d,\"bin_pass\":%ld,\"bin_reject\":%ld,\"bin_unrouted\":%ld,\"items_fallen\":%ld,"
             "\"jammed_items\":%ld,\"coil_errors\":%ld,\"steps_forward\":%ld,\"steps_reverse\":%ld,"
             "\"coils\":[%d,%d,%d,%d],\"servo_us\":%d,\"servo_attached\":%s,\"feed_left\":%d,"
             "\"pockets\":[%d,%d,%d,%d,%d,%d,%d,%d],\"actuator_high_writes\":%ld,"
             "\"ir2_active\":%s,\"exit_pulses_pending\":%d}",
             wheel, bin_pass, bin_reject, bin_unrouted, items_fallen, jammed_items, coil_errors,
             steps_forward, steps_reverse, hoststub::pin_out[4], hoststub::pin_out[5], hoststub::pin_out[6],
             hoststub::pin_out[7], servoPulseUs(), hoststub::ledc_attached ? "true" : "false", (int)feed.size(),
             pockets[0], pockets[1], pockets[2], pockets[3], pockets[4], pockets[5], pockets[6], pockets[7],
             hoststub::high_writes_actuators, ir2Active() ? "true" : "false", pendingPulses());
    return b;
  }
};

}  // namespace sim
