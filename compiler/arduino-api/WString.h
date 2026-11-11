// Arduino's String class: the parts sketches use, on the heap like the real one.
#pragma once
#include <stddef.h>
#include <stdint.h>

class __FlashStringHelper;
#define F(text) (text)
#define PROGMEM
#define PSTR(text) (text)

class String {
 public:
  String(const char* text = "");
  String(const String& other);
  String(String&& other) noexcept;
  explicit String(char c);
  explicit String(unsigned char value, unsigned char base = 10);
  explicit String(int value, unsigned char base = 10);
  explicit String(unsigned int value, unsigned char base = 10);
  explicit String(long value, unsigned char base = 10);
  explicit String(unsigned long value, unsigned char base = 10);
  explicit String(long long value, unsigned char base = 10);
  explicit String(unsigned long long value, unsigned char base = 10);
  explicit String(float value, unsigned char decimals = 2);
  explicit String(double value, unsigned char decimals = 2);
  ~String();

  String& operator=(const String& other);
  String& operator=(String&& other) noexcept;
  String& operator=(const char* text);

  unsigned int length() const { return len_; }
  const char* c_str() const { return buffer_; }
  bool isEmpty() const { return len_ == 0; }

  bool concat(const String& other);
  bool concat(const char* text);
  bool concat(char c);
  bool concat(int value);
  bool concat(unsigned int value);
  bool concat(long value);
  bool concat(unsigned long value);
  bool concat(float value);
  bool concat(double value);
  template <class T>
  String& operator+=(const T& value) {
    concat(value);
    return *this;
  }

  bool equals(const String& other) const;
  bool equals(const char* text) const;
  bool equalsIgnoreCase(const String& other) const;
  bool operator==(const String& other) const { return equals(other); }
  bool operator==(const char* text) const { return equals(text); }
  bool operator!=(const String& other) const { return !equals(other); }
  bool operator!=(const char* text) const { return !equals(text); }
  bool operator<(const String& other) const { return compareTo(other) < 0; }
  bool operator>(const String& other) const { return compareTo(other) > 0; }
  int compareTo(const String& other) const;
  bool startsWith(const String& prefix) const;
  bool endsWith(const String& suffix) const;

  char charAt(unsigned int index) const;
  void setCharAt(unsigned int index, char c);
  char operator[](unsigned int index) const { return charAt(index); }
  char& operator[](unsigned int index);
  int indexOf(char c, unsigned int from = 0) const;
  int indexOf(const String& text, unsigned int from = 0) const;
  int lastIndexOf(char c) const;
  String substring(unsigned int from) const;
  String substring(unsigned int from, unsigned int to) const;
  void replace(const String& find, const String& with);
  void remove(unsigned int index, unsigned int count = (unsigned int)-1);
  void toLowerCase();
  void toUpperCase();
  void trim();
  long toInt() const;
  float toFloat() const;
  double toDouble() const;
  void reserve(unsigned int size);
  void toCharArray(char* out, unsigned int size, unsigned int from = 0) const;
  void getBytes(unsigned char* out, unsigned int size, unsigned int from = 0) const;

 private:
  char* buffer_;
  unsigned int len_;
  unsigned int capacity_;
  bool grow(unsigned int size);
  void set(const char* text, unsigned int length);
};

String operator+(const String& left, const String& right);
String operator+(const String& left, const char* right);
String operator+(const char* left, const String& right);
String operator+(const String& left, char right);
String operator+(const String& left, int right);
String operator+(const String& left, unsigned int right);
String operator+(const String& left, long right);
String operator+(const String& left, unsigned long right);
String operator+(const String& left, float right);
String operator+(const String& left, double right);
