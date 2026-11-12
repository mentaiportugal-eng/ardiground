// I2C (Wire) for the simulator. Each transmission goes to the Playground, where a simulated
// device (such as an SSD1306 display) may acknowledge it; any other address reports "not found",
// the way a bus with nothing at that address does. No simulated device sends data back yet.
#pragma once
#include "Arduino.h"

#define I2C_BUFFER_LENGTH 128

class TwoWire : public Stream {
 public:
  explicit TwoWire(uint8_t bus = 0) : bus_(bus) {}
  bool begin(int sda = -1, int scl = -1, uint32_t frequency = 0);
  bool begin(uint8_t address);
  bool end() { return true; }
  bool setClock(uint32_t) { return true; }
  void setTimeOut(uint16_t) {}
  size_t getBufferSize() { return 128; }
  size_t setBufferSize(size_t size) { return size; }

  void beginTransmission(uint8_t address);
  void beginTransmission(int address) { beginTransmission((uint8_t)address); }
  uint8_t endTransmission(bool sendStop = true);
  // The overloads arduino-esp32's Wire has, so every call a library makes picks one.
  size_t requestFrom(uint16_t address, size_t quantity, bool sendStop);
  uint8_t requestFrom(uint8_t address, uint8_t quantity, uint8_t sendStop) {
    return (uint8_t)requestFrom((uint16_t)address, (size_t)quantity, sendStop != 0);
  }
  uint8_t requestFrom(uint16_t address, uint8_t quantity, bool sendStop) {
    return (uint8_t)requestFrom(address, (size_t)quantity, sendStop);
  }
  uint8_t requestFrom(uint8_t address, uint8_t quantity) { return requestFrom(address, quantity, (uint8_t)1); }
  uint8_t requestFrom(uint16_t address, uint8_t quantity) { return requestFrom(address, quantity, true); }
  uint8_t requestFrom(int address, int quantity) { return requestFrom((uint8_t)address, (uint8_t)quantity, (uint8_t)1); }
  uint8_t requestFrom(int address, int quantity, int sendStop) {
    return requestFrom((uint8_t)address, (uint8_t)quantity, (uint8_t)(sendStop != 0));
  }

  size_t write(uint8_t data) override;
  size_t write(const uint8_t* data, size_t length) override;
  using Print::write;
  int available() override;
  int read() override;
  int peek() override;
  void flush() override {}
  void onReceive(void (*)(int)) {}
  void onRequest(void (*)(void)) {}

 private:
  uint8_t bus_;
  uint8_t address_ = 0;
  uint8_t sent_ = 0;
};

extern TwoWire Wire;
extern TwoWire Wire1;
