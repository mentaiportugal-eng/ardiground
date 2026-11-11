// Ardiground's Arduino API for the Playground simulator.
//
// A sketch compiled against these files runs as WebAssembly in the browser. It simulates what
// the sketch asks the Arduino API to do (pins, time, Serial), not the board's chip, so the same
// sketch runs for any board. Everything that talks to the outside world goes through the host
// imports in "arduino_host.h", which the Playground answers.
#pragma once

#include <math.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "arduino_host.h"
#include "pgmspace.h"
#include "pins_arduino.h"

#define HIGH 0x1
#define LOW 0x0
#define INPUT 0x0
#define OUTPUT 0x1
#define INPUT_PULLUP 0x2
#define INPUT_PULLDOWN 0x3

#define CHANGE 1
#define FALLING 2
#define RISING 3

#define PI 3.1415926535897932384626433832795
#define HALF_PI 1.5707963267948966192313216916398
#define TWO_PI 6.283185307179586476925286766559
#define DEG_TO_RAD 0.017453292519943295769236907684886
#define RAD_TO_DEG 57.295779513082320876798154814105

#define LSBFIRST 0
#define MSBFIRST 1

#ifndef LED_BUILTIN
#define LED_BUILTIN 2
#endif

typedef bool boolean;
typedef uint8_t byte;
typedef unsigned int word;

#define lowByte(w) ((uint8_t)((w) & 0xff))
#define highByte(w) ((uint8_t)((w) >> 8))
#define bitRead(value, bit) (((value) >> (bit)) & 0x01)
#define bitSet(value, bit) ((value) |= (1UL << (bit)))
#define bitClear(value, bit) ((value) &= ~(1UL << (bit)))
#define bitWrite(value, bit, bitvalue) ((bitvalue) ? bitSet(value, bit) : bitClear(value, bit))
#define bit(b) (1UL << (b))
#define radians(deg) ((deg) * DEG_TO_RAD)
#define degrees(rad) ((rad) * RAD_TO_DEG)
#define sq(x) ((x) * (x))

#ifdef __cplusplus
template <class T, class U>
auto min(const T& a, const U& b) -> decltype(a < b ? a : b) {
  return b < a ? b : a;
}
template <class T, class U>
auto max(const T& a, const U& b) -> decltype(a < b ? a : b) {
  return a < b ? b : a;
}
template <class T, class L, class H>
auto constrain(const T& x, const L& low, const H& high) -> decltype(x < low ? low : x) {
  return x < low ? low : (x > high ? high : x);
}
#endif

// ---- Pins
void pinMode(uint8_t pin, uint8_t mode);
void digitalWrite(uint8_t pin, uint8_t value);
int digitalRead(uint8_t pin);
int analogRead(uint8_t pin);
void analogWrite(uint8_t pin, int value);
void analogReadResolution(uint8_t bits);
void analogWriteResolution(uint8_t bits);
void tone(uint8_t pin, unsigned int frequency, unsigned long duration = 0);
void noTone(uint8_t pin);
unsigned long pulseIn(uint8_t pin, uint8_t state, unsigned long timeout = 1000000UL);
void shiftOut(uint8_t dataPin, uint8_t clockPin, uint8_t bitOrder, uint8_t value);
uint8_t shiftIn(uint8_t dataPin, uint8_t clockPin, uint8_t bitOrder);
int digitalPinToInterrupt(uint8_t pin);
void attachInterrupt(int interrupt, void (*handler)(void), int mode);
void detachInterrupt(int interrupt);
void interrupts();
void noInterrupts();

// ---- Direct port access. Some libraries write a pin's register instead of calling
// digitalWrite on fast boards. The simulator has no registers: those writes land in a stand-in
// and change nothing, so such code paths aren't simulated (Adafruit's displays don't use them
// on the ESP32).
extern volatile uint32_t arduino_sim_port_register;
#define digitalPinToPort(pin) (0)
#define digitalPinToBitMask(pin) (1UL << ((pin) % 32))
#define portOutputRegister(port) (&arduino_sim_port_register)
#define portInputRegister(port) (&arduino_sim_port_register)
#define portModeRegister(port) (&arduino_sim_port_register)
#define NOT_A_PIN 255
#define NOT_A_PORT 255

// ---- Time
unsigned long millis();
unsigned long micros();
void delay(unsigned long ms);
void delayMicroseconds(unsigned int us);
void yield();

// ---- Numbers
long map(long x, long inMin, long inMax, long outMin, long outMax);
long random(long howBig);
long random(long howSmall, long howBig);
void randomSeed(unsigned long seed);

// ---- ESP32 extras (arduino-esp32 2.x and 3.x), so ESP32 sketches compile and their LEDs dim.
bool ledcAttach(uint8_t pin, uint32_t freq, uint8_t resolution);
bool ledcAttachChannel(uint8_t pin, uint32_t freq, uint8_t resolution, uint8_t channel);
bool ledcWrite(uint8_t pinOrChannel, uint32_t duty);
uint32_t ledcSetup(uint8_t channel, uint32_t freq, uint8_t resolution);
void ledcAttachPin(uint8_t pin, uint8_t channel);
bool ledcDetach(uint8_t pin);
uint32_t ledcWriteTone(uint8_t pin, uint32_t freq);
uint32_t esp_random();

#include "WString.h"
#include "Print.h"
#include "Stream.h"
#include "HardwareSerial.h"

void setup();
void loop();
