// Serial: what the sketch prints goes to the Playground's Serial monitor, and what's typed
// there comes back through read().
#pragma once
#include "Stream.h"

class HardwareSerial : public Stream {
 public:
  void begin(unsigned long baud, uint32_t config = 0, int8_t rx = -1, int8_t tx = -1, bool invert = false);
  void end() {}
  int available() override;
  int read() override;
  int peek() override;
  size_t write(uint8_t byte) override;
  size_t write(const uint8_t* data, size_t length) override;
  using Print::write;
  operator bool() const { return true; }

 private:
  int peeked_ = -1;
};

extern HardwareSerial Serial;
