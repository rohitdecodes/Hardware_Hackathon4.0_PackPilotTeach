#include "Arduino.h"

namespace hoststub {
uint64_t now_us = 0;
int pin_mode[32] = {0};
int pin_out[32] = {0};
std::function<int(int)> read_pin;
std::function<void(int, int)> on_write;
std::function<void(const std::string&)> on_line;
long high_writes_actuators = 0;
bool ledc_attached = false;
uint32_t ledc_freq = 0;
uint8_t ledc_bits = 0;
uint32_t ledc_duty = 0;
long ledc_attach_calls = 0;
bool ledc_fail_attach = false;
}  // namespace hoststub

HostSerial Serial;
EspClass ESP;
