#include "Wire.h"

TwoWire Wire(0);
TwoWire Wire1(1);

bool TwoWire::begin(int, int, uint32_t) { return true; }
bool TwoWire::begin(uint8_t) { return true; }

void TwoWire::beginTransmission(uint8_t address) {
  address_ = address;
  sent_ = 0;
}

// 2: the address wasn't acknowledged, because no simulated device is on the bus yet.
uint8_t TwoWire::endTransmission(bool) { return 2; }

size_t TwoWire::requestFrom(uint16_t, size_t, bool) { return 0; }

size_t TwoWire::write(uint8_t) {
  sent_++;
  return 1;
}

size_t TwoWire::write(const uint8_t* data, size_t length) {
  (void)data;
  sent_ += (uint8_t)length;
  return length;
}

int TwoWire::available() { return 0; }
int TwoWire::read() { return -1; }
int TwoWire::peek() { return -1; }
