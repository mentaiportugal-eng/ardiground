// What the simulated board asks of the Playground. Each is a WebAssembly import from the
// "arduino" module, answered by the Playground's simulator (wasm-simulator.worker.ts).
#pragma once
#include <stddef.h>
#include <stdint.h>

#define ARDUINO_HOST(name) __attribute__((import_module("arduino"), import_name(name)))

#ifdef __cplusplus
extern "C" {
#endif

ARDUINO_HOST("pin_mode") void host_pin_mode(int pin, int mode);
ARDUINO_HOST("digital_write") void host_digital_write(int pin, int value);
ARDUINO_HOST("digital_read") int host_digital_read(int pin);
ARDUINO_HOST("analog_read") int host_analog_read(int pin);
// duty is 0..1000 (per mille), whatever resolution the sketch uses.
ARDUINO_HOST("analog_write") void host_analog_write(int pin, int duty);
ARDUINO_HOST("tone") void host_tone(int pin, uint32_t frequency, uint32_t duration_ms);
ARDUINO_HOST("no_tone") void host_no_tone(int pin);
// Milliseconds since the sketch started, as a double so micros() keeps its precision.
ARDUINO_HOST("now") double host_now(void);
// Pauses the sketch: the Playground resumes it after `ms` (0 just lets the page catch up).
ARDUINO_HOST("sleep") void host_sleep(double ms);
ARDUINO_HOST("serial_write") void host_serial_write(const uint8_t* data, size_t length);
// The next byte typed into the Serial monitor, or -1.
ARDUINO_HOST("serial_read") int host_serial_read(void);
ARDUINO_HOST("serial_available") int host_serial_available(void);
ARDUINO_HOST("random") uint32_t host_random(void);
// SPI: each byte goes to the simulated device whose chip-select is low; returns what it answers.
ARDUINO_HOST("spi_transfer") int host_spi_transfer(int byte);
ARDUINO_HOST("spi_write") void host_spi_write(const uint8_t* data, size_t length);
// I2C: one whole transmission to `address` on bus 0 or 1. Returns 1 if a simulated device
// acknowledged it, 0 if nothing on the bus answers at that address.
ARDUINO_HOST("i2c_write") int host_i2c_write(int bus, int address, const uint8_t* data, size_t length);

#ifdef __cplusplus
}
#endif
