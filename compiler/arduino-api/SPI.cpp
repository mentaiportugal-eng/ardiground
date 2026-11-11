#include "SPI.h"

SPIClass SPI;

void SPIClass::begin(int8_t, int8_t, int8_t, int8_t) {}

uint8_t SPIClass::order(uint8_t byte) const {
  if (!lsbFirst_) return byte;
  uint8_t out = 0;
  for (int i = 0; i < 8; i++) out |= ((byte >> i) & 1) << (7 - i);
  return out;
}

uint8_t SPIClass::transfer(uint8_t data) { return order((uint8_t)host_spi_transfer(order(data))); }

uint16_t SPIClass::transfer16(uint16_t data) {
  uint16_t high = transfer((uint8_t)(data >> 8));
  return (uint16_t)((high << 8) | transfer((uint8_t)data));
}

uint32_t SPIClass::transfer32(uint32_t data) {
  uint32_t high = transfer16((uint16_t)(data >> 16));
  return (high << 16) | transfer16((uint16_t)data);
}

void SPIClass::transfer(void* data, size_t count) {
  uint8_t* bytes = (uint8_t*)data;
  for (size_t i = 0; i < count; i++) bytes[i] = transfer(bytes[i]);
}

void SPIClass::transferBytes(const uint8_t* data, uint8_t* out, uint32_t size) {
  for (uint32_t i = 0; i < size; i++) {
    uint8_t in = transfer(data ? data[i] : 0xFF);
    if (out) out[i] = in;
  }
}

void SPIClass::write(uint8_t data) { host_spi_write(&data, 1); }

void SPIClass::write16(uint16_t data) {
  uint8_t bytes[2] = {(uint8_t)(data >> 8), (uint8_t)data};
  host_spi_write(bytes, 2);
}

void SPIClass::write32(uint32_t data) {
  uint8_t bytes[4] = {(uint8_t)(data >> 24), (uint8_t)(data >> 16), (uint8_t)(data >> 8), (uint8_t)data};
  host_spi_write(bytes, 4);
}

void SPIClass::writeBytes(const uint8_t* data, uint32_t size) {
  if (lsbFirst_) {
    for (uint32_t i = 0; i < size; i++) write(order(data[i]));
    return;
  }
  host_spi_write(data, size);
}

void SPIClass::writePixels(const void* data, uint32_t size) {
  // The ESP32 swaps each 16-bit pixel to send its high byte first; so does this, in chunks.
  const uint16_t* pixels = (const uint16_t*)data;
  uint8_t chunk[128];
  uint32_t count = size / 2, at = 0;
  while (at < count) {
    uint32_t n = 0;
    while (at < count && n + 1 < sizeof chunk) {
      chunk[n++] = (uint8_t)(pixels[at] >> 8);
      chunk[n++] = (uint8_t)pixels[at];
      at++;
    }
    host_spi_write(chunk, n);
  }
}

void SPIClass::writePattern(const uint8_t* data, uint8_t size, uint32_t repeat) {
  while (repeat--) writeBytes(data, size);
}
