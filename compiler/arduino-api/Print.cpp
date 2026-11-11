#include "Arduino.h"

size_t Print::write(const uint8_t* data, size_t length) {
  size_t n = 0;
  while (length--) n += write(*data++);
  return n;
}

size_t Print::write(const char* text) { return text ? write((const uint8_t*)text, strlen(text)) : 0; }

size_t Print::print(const char* text) { return write(text); }
size_t Print::print(const String& text) { return write(text.c_str()); }
size_t Print::print(char c) { return write((uint8_t)c); }
size_t Print::print(unsigned char value, int base) { return print((unsigned long)value, base); }
size_t Print::print(int value, int base) { return print((long)value, base); }
size_t Print::print(unsigned int value, int base) { return print((unsigned long)value, base); }
size_t Print::print(long value, int base) {
  if (base == 0) return write((uint8_t)value);
  if (base == 10 && value < 0) return printNumber((unsigned long long)(-(value + 1)) + 1, 10, true);
  return printNumber(base == 10 ? (unsigned long long)value : (unsigned long)value, base, false);
}
size_t Print::print(unsigned long value, int base) {
  if (base == 0) return write((uint8_t)value);
  return printNumber(value, base, false);
}
size_t Print::print(long long value, int base) {
  if (base == 10 && value < 0) return printNumber((unsigned long long)(-(value + 1)) + 1, 10, true);
  return printNumber((unsigned long long)value, base, false);
}
size_t Print::print(unsigned long long value, int base) { return printNumber(value, base, false); }

size_t Print::print(double value, int digits) {
  if (isnan(value)) return print("nan");
  if (isinf(value)) return print("inf");
  char text[64];
  snprintf(text, sizeof text, "%.*f", digits < 0 ? 0 : digits, value);
  return print(text);
}

size_t Print::println() { return write("\r\n"); }

size_t Print::printf(const char* format, ...) {
  char small[128];
  va_list args;
  va_start(args, format);
  int needed = vsnprintf(small, sizeof small, format, args);
  va_end(args);
  if (needed < 0) return 0;
  if ((size_t)needed < sizeof small) return write((const uint8_t*)small, (size_t)needed);
  char* big = new char[needed + 1];
  va_start(args, format);
  vsnprintf(big, needed + 1, format, args);
  va_end(args);
  size_t n = write((const uint8_t*)big, (size_t)needed);
  delete[] big;
  return n;
}

size_t Print::printNumber(unsigned long long value, int base, bool negative) {
  if (base < 2 || base > 36) base = 10;
  char digits[72];
  int n = 0;
  do {
    int d = (int)(value % (unsigned)base);
    digits[n++] = (char)(d < 10 ? '0' + d : 'A' + d - 10);
    value /= (unsigned)base;
  } while (value && n < 70);
  char text[74];
  int at = 0;
  if (negative) text[at++] = '-';
  while (n) text[at++] = digits[--n];
  return write((const uint8_t*)text, (size_t)at);
}

// ---- Serial

HardwareSerial Serial;

void HardwareSerial::begin(unsigned long, uint32_t, int8_t, int8_t, bool) {}

size_t HardwareSerial::write(uint8_t byte) {
  host_serial_write(&byte, 1);
  return 1;
}

size_t HardwareSerial::write(const uint8_t* data, size_t length) {
  host_serial_write(data, length);
  return length;
}

int HardwareSerial::available() {
  // Polling Serial.available() in a loop must still let the page (and the typing) through.
  int waiting = host_serial_available() + (peeked_ >= 0 ? 1 : 0);
  if (!waiting) yield();
  return waiting;
}

int HardwareSerial::read() {
  if (peeked_ >= 0) {
    int c = peeked_;
    peeked_ = -1;
    return c;
  }
  return host_serial_read();
}

int HardwareSerial::peek() {
  if (peeked_ < 0) peeked_ = host_serial_read();
  return peeked_;
}

// ---- Stream

int Stream::timedRead() {
  unsigned long start = millis();
  do {
    int c = read();
    if (c >= 0) return c;
    delay(1);
  } while (millis() - start < timeout_);
  return -1;
}

size_t Stream::readBytes(char* buffer, size_t length) {
  size_t n = 0;
  while (n < length) {
    int c = timedRead();
    if (c < 0) break;
    buffer[n++] = (char)c;
  }
  return n;
}

size_t Stream::readBytesUntil(char terminator, char* buffer, size_t length) {
  size_t n = 0;
  while (n < length) {
    int c = timedRead();
    if (c < 0 || c == terminator) break;
    buffer[n++] = (char)c;
  }
  return n;
}

String Stream::readString() {
  String out;
  for (int c = timedRead(); c >= 0; c = timedRead()) out += (char)c;
  return out;
}

String Stream::readStringUntil(char terminator) {
  String out;
  for (int c = timedRead(); c >= 0 && c != terminator; c = timedRead()) out += (char)c;
  return out;
}

long Stream::parseInt() { return readStringUntil('\n').toInt(); }

float Stream::parseFloat() { return readStringUntil('\n').toFloat(); }

bool Stream::find(const char* target) {
  size_t length = strlen(target), matched = 0;
  if (!length) return true;
  for (int c = timedRead(); c >= 0; c = timedRead()) {
    matched = (c == target[matched]) ? matched + 1 : (c == target[0] ? 1 : 0);
    if (matched == length) return true;
  }
  return false;
}
