// SPI for the simulator: bytes go to the Playground, which hands them to the simulated device
// whose chip-select pin is low (an ST7735 display, for example). Includes the ESP32's extras
// (write, write16, writePixels…), which Adafruit's libraries use on that board.
#pragma once
#include "Arduino.h"

#define SPI_MODE0 0x00
#define SPI_MODE1 0x01
#define SPI_MODE2 0x02
#define SPI_MODE3 0x03
#define SPI_LSBFIRST 0
#define SPI_MSBFIRST 1
#define SPI_CLOCK_DIV2 0x04
#define SPI_CLOCK_DIV4 0x00
#define SPI_CLOCK_DIV8 0x05
#define SPI_CLOCK_DIV16 0x01
#define SPI_HAS_TRANSACTION 1
#define SPI_INTERFACES_COUNT 1

class SPISettings {
 public:
  SPISettings() : clock(1000000), bitOrder(MSBFIRST), dataMode(SPI_MODE0) {}
  SPISettings(uint32_t clockHz, uint8_t order, uint8_t mode) : clock(clockHz), bitOrder(order), dataMode(mode) {}
  uint32_t clock;
  uint8_t bitOrder;
  uint8_t dataMode;
};

class SPIClass {
 public:
  explicit SPIClass(uint8_t bus = 0) : bus_(bus) {}
  void begin(int8_t sck = -1, int8_t miso = -1, int8_t mosi = -1, int8_t ss = -1);
  void end() {}
  void setHwCs(bool) {}
  void setBitOrder(uint8_t order) { lsbFirst_ = order == LSBFIRST; }
  void setDataMode(uint8_t) {}
  void setFrequency(uint32_t) {}
  void setClockDivider(uint32_t) {}
  void beginTransaction(SPISettings settings) { lsbFirst_ = settings.bitOrder == LSBFIRST; }
  void endTransaction() {}

  uint8_t transfer(uint8_t data);
  uint16_t transfer16(uint16_t data);
  uint32_t transfer32(uint32_t data);
  void transfer(void* data, size_t count);
  void transferBytes(const uint8_t* data, uint8_t* out, uint32_t size);

  // ESP32
  void write(uint8_t data);
  void write16(uint16_t data);
  void write32(uint32_t data);
  void writeBytes(const uint8_t* data, uint32_t size);
  void writePixels(const void* data, uint32_t size);  // 16-bit pixels, sent high byte first
  void writePattern(const uint8_t* data, uint8_t size, uint32_t repeat);

 private:
  uint8_t bus_;
  bool lsbFirst_ = false;
  uint8_t order(uint8_t byte) const;
};

extern SPIClass SPI;
