// Host stub of the Arduino-ESP32 API used by the PackPilot firmware.
// Host tests compile the real firmware source (arduino/PackPilot_GLYPH_C3/
// src/packpilot/firmware.cpp) against this file. Time is simulated, pins are
// routed to a pluggable machine model, serial output is captured per line.
// Nothing here is a reimplementation of firmware behaviour.
#pragma once
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <deque>
#include <functional>
#include <string>
#include <vector>

#define HIGH 1
#define LOW 0
#define INPUT 0x01
#define OUTPUT 0x03
#define INPUT_PULLUP 0x05
#define ESP_ARDUINO_VERSION_MAJOR 3

namespace hoststub {
extern uint64_t now_us;                                   // simulated clock
extern int pin_mode[32];
extern int pin_out[32];
extern std::function<int(int)> read_pin;                  // machine model input
extern std::function<void(int, int)> on_write;            // machine model output observer
extern std::function<void(const std::string&)> on_line;   // device -> host line
extern long high_writes_actuators;                        // HIGH writes on coil/servo pins
// LEDC (servo PWM)
extern bool ledc_attached;
extern uint32_t ledc_freq;
extern uint8_t ledc_bits;
extern uint32_t ledc_duty;
extern long ledc_attach_calls;
extern bool ledc_fail_attach;                             // fault injection
}  // namespace hoststub

inline unsigned long millis() { return (unsigned long)(hoststub::now_us / 1000ULL); }
inline unsigned long micros() { return (unsigned long)hoststub::now_us; }
inline void delay(unsigned long ms) { hoststub::now_us += (uint64_t)ms * 1000ULL; }

inline void pinMode(int pin, int mode) { hoststub::pin_mode[pin] = mode; }
inline int digitalRead(int pin) { return hoststub::read_pin ? hoststub::read_pin(pin) : LOW; }
inline void digitalWrite(int pin, int level) {
  hoststub::pin_out[pin] = level;
  if (level && ((pin >= 4 && pin <= 7) || pin == 10)) hoststub::high_writes_actuators++;
  if (hoststub::on_write) hoststub::on_write(pin, level);
}

inline bool ledcAttach(uint8_t pin, uint32_t freq, uint8_t bits) {
  (void)pin;
  hoststub::ledc_attach_calls++;
  if (hoststub::ledc_fail_attach) return false;
  hoststub::ledc_attached = true;
  hoststub::ledc_freq = freq;
  hoststub::ledc_bits = bits;
  hoststub::ledc_duty = 0;
  hoststub::high_writes_actuators++;  // PWM on the servo pin is an actuator output
  return true;
}
inline bool ledcWrite(uint8_t pin, uint32_t duty) {
  (void)pin;
  hoststub::ledc_duty = duty;
  return hoststub::ledc_attached;
}
inline bool ledcDetach(uint8_t pin) {
  (void)pin;
  hoststub::ledc_attached = false;
  hoststub::ledc_duty = 0;
  return true;
}

class HostSerial {
 public:
  std::deque<char> rx;
  std::string partial;
  // TX side modelled on the ESP32-C3 HWCDC driver: a fixed ring buffer
  // (256 bytes unless setTxBufferSize() is called before begin()); write()
  // accepts only what fits and drops the rest, which is what the real driver
  // does with the TX timeout at 0. The host drains the ring as it reads.
  size_t tx_buf_size = 256;
  bool begun = false, tx_size_set_after_begin = false;
  bool host_reading = true;  // false: the PC stopped reading the port
  std::string tx_ring;
  unsigned long tx_bytes_dropped = 0;
  void begin(unsigned long) { begun = true; }
  size_t setTxBufferSize(size_t n) {
    if (begun) { tx_size_set_after_begin = true; return 0; }
    tx_buf_size = n;
    return n;
  }
  int availableForWrite() { return (int)(tx_buf_size - tx_ring.size()); }
  void hostRead() {
    if (!host_reading) return;
    std::string data;
    data.swap(tx_ring);
    deliver(data);
  }
  int available() { return (int)rx.size(); }
  int read() {
    if (rx.empty()) return -1;
    char c = rx.front();
    rx.pop_front();
    return (unsigned char)c;
  }
  size_t write(const uint8_t* b, size_t n) {
    const size_t room = tx_buf_size - tx_ring.size();
    const size_t accepted = n < room ? n : room;
    tx_bytes_dropped += n - accepted;
    tx_ring.append((const char*)b, accepted);
    hostRead();
    return accepted;
  }
  void deliver(const std::string& data) {
    partial.append(data);
    size_t pos;
    while ((pos = partial.find('\n')) != std::string::npos) {
      std::string line = partial.substr(0, pos);
      partial.erase(0, pos + 1);
      if (hoststub::on_line) hoststub::on_line(line);
    }
  }
  void inject(const std::string& s) {
    for (char c : s) rx.push_back(c);
  }
  // HWCDC on the ESP32-C3 offers setTxTimeoutMs; record that it was used.
  uint32_t tx_timeout_ms = 100;
  void setTxTimeoutMs(uint32_t ms) { tx_timeout_ms = ms; }
};
extern HostSerial Serial;

class EspClass {
 public:
  uint64_t getEfuseMac() { return 0x0000A1B2C3D4E5F6ULL; }
};
extern EspClass ESP;
