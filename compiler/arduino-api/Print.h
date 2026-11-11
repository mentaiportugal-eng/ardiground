// Arduino's Print: print/println for every type a sketch prints, over write(byte).
#pragma once
#include <stddef.h>
#include <stdint.h>

#include "WString.h"

#define DEC 10
#define HEX 16
#define OCT 8
#define BIN 2

class Print {
 public:
  virtual ~Print() = default;
  virtual size_t write(uint8_t byte) = 0;
  virtual size_t write(const uint8_t* data, size_t length);
  size_t write(const char* text);
  size_t write(const char* data, size_t length) { return write((const uint8_t*)data, length); }

  size_t print(const char* text);
  size_t print(const String& text);
  size_t print(char c);
  size_t print(unsigned char value, int base = DEC);
  size_t print(int value, int base = DEC);
  size_t print(unsigned int value, int base = DEC);
  size_t print(long value, int base = DEC);
  size_t print(unsigned long value, int base = DEC);
  size_t print(long long value, int base = DEC);
  size_t print(unsigned long long value, int base = DEC);
  size_t print(double value, int digits = 2);

  size_t println();
  template <class T>
  size_t println(const T& value) {
    size_t n = print(value);
    return n + println();
  }
  template <class T>
  size_t println(const T& value, int format) {
    size_t n = print(value, format);
    return n + println();
  }
  size_t printf(const char* format, ...) __attribute__((format(printf, 2, 3)));
  virtual void flush() {}

 private:
  size_t printNumber(unsigned long long value, int base, bool negative);
};
