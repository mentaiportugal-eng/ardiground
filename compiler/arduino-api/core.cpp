// The Arduino API's functions, over the Playground's host imports, and the sketch's main loop.
#include "Arduino.h"

namespace {

// Calls that read the world (millis, digitalRead…) since the sketch last paused. A sketch that
// polls in a tight loop without delay() still pauses now and then, so the page stays responsive
// and button presses get through.
unsigned polls = 0;
const unsigned POLLS_BEFORE_YIELD = 4000;

uint8_t readBits = 10;   // analogReadResolution: the ESP32's default is 12, set per board below
uint8_t writeBits = 8;   // analogWriteResolution / LEDC resolution

// LEDC channels (arduino-esp32 2.x): which pin each channel drives, and its resolution.
struct Channel {
  int pin = -1;
  uint8_t bits = 8;
};
Channel channels[16];
uint8_t pinBits[64];

void poll() {
  if (++polls >= POLLS_BEFORE_YIELD) {
    polls = 0;
    host_sleep(0);
  }
}

int perMille(uint32_t duty, uint8_t bits) {
  uint32_t full = (bits >= 31) ? 0x7fffffffu : ((1u << bits) - 1);
  if (full == 0) return 0;
  if (duty >= full) return 1000;
  return (int)((uint64_t)duty * 1000 / full);
}

}  // namespace

volatile uint32_t arduino_sim_port_register = 0;

void pinMode(uint8_t pin, uint8_t mode) { host_pin_mode(pin, mode); }
void digitalWrite(uint8_t pin, uint8_t value) { host_digital_write(pin, value ? HIGH : LOW); }
int digitalRead(uint8_t pin) {
  poll();
  return host_digital_read(pin) ? HIGH : LOW;
}

int analogRead(uint8_t pin) {
  poll();
  // The host answers 0..1023; scale to the resolution the sketch asked for.
  long raw = host_analog_read(pin);
  if (readBits == 10) return (int)raw;
  return (int)((raw * ((1L << readBits) - 1)) / 1023);
}

void analogWrite(uint8_t pin, int value) {
  if (value < 0) value = 0;
  host_analog_write(pin, perMille((uint32_t)value, writeBits));
}

void analogReadResolution(uint8_t bits) { readBits = bits ? bits : 10; }
void analogWriteResolution(uint8_t bits) { writeBits = bits ? bits : 8; }

void tone(uint8_t pin, unsigned int frequency, unsigned long duration) { host_tone(pin, frequency, duration); }
void noTone(uint8_t pin) { host_no_tone(pin); }

unsigned long pulseIn(uint8_t pin, uint8_t state, unsigned long timeout) {
  unsigned long start = micros();
  while (digitalRead(pin) == state) {
    if (micros() - start > timeout) return 0;
  }
  while (digitalRead(pin) != state) {
    if (micros() - start > timeout) return 0;
  }
  unsigned long began = micros();
  while (digitalRead(pin) == state) {
    if (micros() - start > timeout) return 0;
  }
  return micros() - began;
}

void shiftOut(uint8_t dataPin, uint8_t clockPin, uint8_t bitOrder, uint8_t value) {
  for (uint8_t i = 0; i < 8; i++) {
    uint8_t bitValue = bitOrder == LSBFIRST ? (value >> i) & 1 : (value >> (7 - i)) & 1;
    digitalWrite(dataPin, bitValue);
    digitalWrite(clockPin, HIGH);
    digitalWrite(clockPin, LOW);
  }
}

uint8_t shiftIn(uint8_t dataPin, uint8_t clockPin, uint8_t bitOrder) {
  uint8_t value = 0;
  for (uint8_t i = 0; i < 8; i++) {
    digitalWrite(clockPin, HIGH);
    uint8_t bitValue = digitalRead(dataPin);
    value |= bitOrder == LSBFIRST ? (bitValue << i) : (bitValue << (7 - i));
    digitalWrite(clockPin, LOW);
  }
  return value;
}

// Interrupts aren't simulated yet: attaching one compiles, but the handler doesn't run.
int digitalPinToInterrupt(uint8_t pin) { return pin; }
void attachInterrupt(int, void (*)(void), int) {}
void detachInterrupt(int) {}
void interrupts() {}
void noInterrupts() {}

unsigned long millis() {
  poll();
  return (unsigned long)host_now();
}

unsigned long micros() {
  poll();
  return (unsigned long)(host_now() * 1000.0);
}

void delay(unsigned long ms) {
  polls = 0;
  host_sleep((double)ms);
}

void delayMicroseconds(unsigned int us) {
  // Too short to pause the page for; short waits just let time move on.
  if (us >= 1000) {
    delay(us / 1000);
    return;
  }
  double until = host_now() + us / 1000.0;
  while (host_now() < until) {
  }
}

void yield() {
  polls = 0;
  host_sleep(0);
}

long map(long x, long inMin, long inMax, long outMin, long outMax) {
  if (inMax == inMin) return outMin;
  return (x - inMin) * (outMax - outMin) / (inMax - inMin) + outMin;
}

long random(long howBig) {
  if (howBig <= 0) return 0;
  return (long)(host_random() % (uint32_t)howBig);
}

long random(long howSmall, long howBig) {
  if (howSmall >= howBig) return howSmall;
  return howSmall + random(howBig - howSmall);
}

void randomSeed(unsigned long) {}

// ---- ESP32 LEDC (PWM). 3.x attaches by pin; 2.x sets up a channel and attaches pins to it.
bool ledcAttach(uint8_t pin, uint32_t, uint8_t resolution) {
  if (pin < 64) pinBits[pin] = resolution;
  return true;
}

bool ledcAttachChannel(uint8_t pin, uint32_t freq, uint8_t resolution, uint8_t) {
  return ledcAttach(pin, freq, resolution);
}

uint32_t ledcSetup(uint8_t channel, uint32_t freq, uint8_t resolution) {
  if (channel < 16) channels[channel].bits = resolution;
  return freq;
}

void ledcAttachPin(uint8_t pin, uint8_t channel) {
  if (channel < 16) channels[channel].pin = pin;
}

bool ledcWrite(uint8_t pinOrChannel, uint32_t duty) {
  // 2.x writes to a channel; 3.x to a pin. A channel with a pin attached is the 2.x case.
  if (pinOrChannel < 16 && channels[pinOrChannel].pin >= 0) {
    const Channel& channel = channels[pinOrChannel];
    host_analog_write(channel.pin, perMille(duty, channel.bits));
    return true;
  }
  uint8_t bits = (pinOrChannel < 64 && pinBits[pinOrChannel]) ? pinBits[pinOrChannel] : 8;
  host_analog_write(pinOrChannel, perMille(duty, bits));
  return true;
}

bool ledcDetach(uint8_t pin) {
  if (pin < 64) pinBits[pin] = 0;
  return true;
}

uint32_t ledcWriteTone(uint8_t pin, uint32_t freq) {
  if (freq) host_tone(pin, freq, 0);
  else host_no_tone(pin);
  return freq;
}

uint32_t esp_random() { return host_random(); }

// ---- The sketch's lifetime: setup() once, then loop() for ever, pausing now and then.
extern "C" __attribute__((export_name("arduino_run"))) void arduino_run() {
#ifdef ARDUINO_ARCH_ESP32
  readBits = 12;
#endif
  setup();
  for (unsigned n = 1;; n++) {
    loop();
    if (n % 64 == 0) yield();
  }
}
