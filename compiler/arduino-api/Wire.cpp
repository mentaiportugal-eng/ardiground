#include "Wire.h"

#include "arduino_host.h"

TwoWire Wire(0);
TwoWire Wire1(1);

// The bytes of the transmission in progress. The Playground receives them whole when it ends,
// which is when a real controller would have clocked them out.
static uint8_t pending[I2C_BUFFER_LENGTH];

bool TwoWire::begin(int, int, uint32_t) { return true; }
bool TwoWire::begin(uint8_t) { return true; }

void TwoWire::beginTransmission(uint8_t address) {
  address_ = address;
  sent_ = 0;
}

// 0 when a simulated device acknowledged its address, 2 when nothing on the bus did.
uint8_t TwoWire::endTransmission(bool) {
  uint8_t length = sent_;
  sent_ = 0;
  return host_i2c_write(bus_, address_, pending, length) ? 0 : 2;
}

// No simulated device sends data back yet, so reads find nothing.
size_t TwoWire::requestFrom(uint16_t, size_t, bool) { return 0; }

size_t TwoWire::write(uint8_t data) {
  if (sent_ >= I2C_BUFFER_LENGTH) return 0;
  pending[sent_++] = data;
  return 1;
}

size_t TwoWire::write(const uint8_t* data, size_t length) {
  size_t written = 0;
  while (written < length && write(data[written])) written++;
  return written;
}

int TwoWire::available() { return 0; }
int TwoWire::read() { return -1; }
int TwoWire::peek() { return -1; }
