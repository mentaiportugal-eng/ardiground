#include "WString.h"

#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

namespace {

void formatInteger(char* out, size_t size, unsigned long long value, bool negative, unsigned char base) {
  if (base < 2 || base > 36) base = 10;
  char digits[72];
  int n = 0;
  do {
    int d = (int)(value % base);
    digits[n++] = (char)(d < 10 ? '0' + d : 'A' + d - 10);
    value /= base;
  } while (value && n < 70);
  size_t at = 0;
  if (negative && at + 1 < size) out[at++] = '-';
  while (n && at + 1 < size) out[at++] = digits[--n];
  out[at] = '\0';
}

void formatSigned(char* out, size_t size, long long value, unsigned char base) {
  if (base == 10 && value < 0) {
    formatInteger(out, size, (unsigned long long)(-(value + 1)) + 1, true, base);
  } else {
    // Other bases print a negative number's bits, like Arduino does.
    formatInteger(out, size, (unsigned long long)(base == 10 ? value : (unsigned long)value), false, base);
  }
}

}  // namespace

String::String(const char* text) : buffer_(nullptr), len_(0), capacity_(0) { set(text ? text : "", text ? strlen(text) : 0); }
String::String(const String& other) : buffer_(nullptr), len_(0), capacity_(0) { set(other.buffer_, other.len_); }
String::String(String&& other) noexcept : buffer_(other.buffer_), len_(other.len_), capacity_(other.capacity_) {
  other.buffer_ = nullptr;
  other.len_ = other.capacity_ = 0;
  other.set("", 0);
}
String::String(char c) : buffer_(nullptr), len_(0), capacity_(0) {
  char text[2] = {c, 0};
  set(text, 1);
}
String::String(unsigned char value, unsigned char base) : String((unsigned long)value, base) {}
String::String(int value, unsigned char base) : String((long)value, base) {}
String::String(unsigned int value, unsigned char base) : String((unsigned long)value, base) {}
String::String(long value, unsigned char base) : buffer_(nullptr), len_(0), capacity_(0) {
  char text[72];
  formatSigned(text, sizeof text, value, base);
  set(text, strlen(text));
}
String::String(unsigned long value, unsigned char base) : buffer_(nullptr), len_(0), capacity_(0) {
  char text[72];
  formatInteger(text, sizeof text, value, false, base);
  set(text, strlen(text));
}
String::String(long long value, unsigned char base) : buffer_(nullptr), len_(0), capacity_(0) {
  char text[72];
  formatSigned(text, sizeof text, value, base);
  set(text, strlen(text));
}
String::String(unsigned long long value, unsigned char base) : buffer_(nullptr), len_(0), capacity_(0) {
  char text[72];
  formatInteger(text, sizeof text, value, false, base);
  set(text, strlen(text));
}
String::String(float value, unsigned char decimals) : String((double)value, decimals) {}
String::String(double value, unsigned char decimals) : buffer_(nullptr), len_(0), capacity_(0) {
  char text[64];
  snprintf(text, sizeof text, "%.*f", decimals, value);
  set(text, strlen(text));
}
String::~String() { free(buffer_); }

String& String::operator=(const String& other) {
  if (this != &other) set(other.buffer_, other.len_);
  return *this;
}
String& String::operator=(String&& other) noexcept {
  if (this != &other) {
    free(buffer_);
    buffer_ = other.buffer_;
    len_ = other.len_;
    capacity_ = other.capacity_;
    other.buffer_ = nullptr;
    other.len_ = other.capacity_ = 0;
    other.set("", 0);
  }
  return *this;
}
String& String::operator=(const char* text) {
  set(text ? text : "", text ? strlen(text) : 0);
  return *this;
}

bool String::grow(unsigned int size) {
  if (size + 1 <= capacity_ && buffer_) return true;
  unsigned int wanted = size + 1 < 16 ? 16 : size + 1;
  char* next = (char*)realloc(buffer_, wanted);
  if (!next) return false;
  buffer_ = next;
  capacity_ = wanted;
  return true;
}

void String::set(const char* text, unsigned int length) {
  if (!grow(length)) return;
  memmove(buffer_, text, length);
  buffer_[length] = '\0';
  len_ = length;
}

void String::reserve(unsigned int size) { grow(size); }

bool String::concat(const char* text) {
  if (!text) return false;
  unsigned int extra = strlen(text);
  if (!grow(len_ + extra)) return false;
  memcpy(buffer_ + len_, text, extra + 1);
  len_ += extra;
  return true;
}
bool String::concat(const String& other) { return concat(other.c_str()); }
bool String::concat(char c) {
  char text[2] = {c, 0};
  return concat(text);
}
bool String::concat(int value) { return concat(String(value)); }
bool String::concat(unsigned int value) { return concat(String(value)); }
bool String::concat(long value) { return concat(String(value)); }
bool String::concat(unsigned long value) { return concat(String(value)); }
bool String::concat(float value) { return concat(String(value)); }
bool String::concat(double value) { return concat(String(value)); }

bool String::equals(const String& other) const { return len_ == other.len_ && strcmp(buffer_, other.buffer_) == 0; }
bool String::equals(const char* text) const { return strcmp(buffer_, text ? text : "") == 0; }
bool String::equalsIgnoreCase(const String& other) const {
  if (len_ != other.len_) return false;
  for (unsigned int i = 0; i < len_; i++) {
    if (tolower((unsigned char)buffer_[i]) != tolower((unsigned char)other.buffer_[i])) return false;
  }
  return true;
}
int String::compareTo(const String& other) const { return strcmp(buffer_, other.buffer_); }
bool String::startsWith(const String& prefix) const {
  return prefix.len_ <= len_ && strncmp(buffer_, prefix.buffer_, prefix.len_) == 0;
}
bool String::endsWith(const String& suffix) const {
  return suffix.len_ <= len_ && strcmp(buffer_ + len_ - suffix.len_, suffix.buffer_) == 0;
}

char String::charAt(unsigned int index) const { return index < len_ ? buffer_[index] : '\0'; }
void String::setCharAt(unsigned int index, char c) {
  if (index < len_) buffer_[index] = c;
}
char& String::operator[](unsigned int index) {
  static char dummy;
  if (index >= len_) {
    dummy = '\0';
    return dummy;
  }
  return buffer_[index];
}

int String::indexOf(char c, unsigned int from) const {
  if (from >= len_) return -1;
  const char* found = strchr(buffer_ + from, c);
  return found ? (int)(found - buffer_) : -1;
}
int String::indexOf(const String& text, unsigned int from) const {
  if (from > len_) return -1;
  const char* found = strstr(buffer_ + from, text.buffer_);
  return found ? (int)(found - buffer_) : -1;
}
int String::lastIndexOf(char c) const {
  const char* found = strrchr(buffer_, c);
  return found ? (int)(found - buffer_) : -1;
}

String String::substring(unsigned int from) const { return substring(from, len_); }
String String::substring(unsigned int from, unsigned int to) const {
  if (from > to) {
    unsigned int t = from;
    from = to;
    to = t;
  }
  if (from > len_) from = len_;
  if (to > len_) to = len_;
  String out;
  out.set(buffer_ + from, to - from);
  return out;
}

void String::replace(const String& find, const String& with) {
  if (find.len_ == 0) return;
  String out;
  unsigned int at = 0;
  while (at < len_) {
    const char* found = strstr(buffer_ + at, find.buffer_);
    if (!found) break;
    unsigned int index = (unsigned int)(found - buffer_);
    String part = substring(at, index);
    out.concat(part);
    out.concat(with);
    at = index + find.len_;
  }
  out.concat(substring(at));
  *this = out;
}

void String::remove(unsigned int index, unsigned int count) {
  if (index >= len_) return;
  if (count > len_ - index) count = len_ - index;
  memmove(buffer_ + index, buffer_ + index + count, len_ - index - count + 1);
  len_ -= count;
}

void String::toLowerCase() {
  for (unsigned int i = 0; i < len_; i++) buffer_[i] = (char)tolower((unsigned char)buffer_[i]);
}
void String::toUpperCase() {
  for (unsigned int i = 0; i < len_; i++) buffer_[i] = (char)toupper((unsigned char)buffer_[i]);
}
void String::trim() {
  unsigned int start = 0;
  while (start < len_ && isspace((unsigned char)buffer_[start])) start++;
  unsigned int end = len_;
  while (end > start && isspace((unsigned char)buffer_[end - 1])) end--;
  String out = substring(start, end);
  *this = out;
}

long String::toInt() const { return atol(buffer_); }
float String::toFloat() const { return (float)atof(buffer_); }
double String::toDouble() const { return atof(buffer_); }

void String::toCharArray(char* out, unsigned int size, unsigned int from) const {
  if (!out || size == 0) return;
  unsigned int n = 0;
  while (from + n < len_ && n + 1 < size) {
    out[n] = buffer_[from + n];
    n++;
  }
  out[n] = '\0';
}
void String::getBytes(unsigned char* out, unsigned int size, unsigned int from) const {
  toCharArray((char*)out, size, from);
}

String operator+(const String& left, const String& right) {
  String out(left);
  out.concat(right);
  return out;
}
String operator+(const String& left, const char* right) {
  String out(left);
  out.concat(right);
  return out;
}
String operator+(const char* left, const String& right) {
  String out(left);
  out.concat(right);
  return out;
}
String operator+(const String& left, char right) {
  String out(left);
  out.concat(right);
  return out;
}
String operator+(const String& left, int right) { return left + String(right); }
String operator+(const String& left, unsigned int right) { return left + String(right); }
String operator+(const String& left, long right) { return left + String(right); }
String operator+(const String& left, unsigned long right) { return left + String(right); }
String operator+(const String& left, float right) { return left + String(right); }
String operator+(const String& left, double right) { return left + String(right); }
