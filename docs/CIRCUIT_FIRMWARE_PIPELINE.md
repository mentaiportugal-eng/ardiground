# Circuit and firmware generation

Written for developers working on the Ardiground backend.

## Pipeline

`project/services/project_orchestrator.py` runs when a user confirms hardware:

1. **Pins and wires.** `circuit/services/pin_allocator.py` assigns every required pin. `circuit_generator.py` turns that into connections and `wire_router.py` places the parts. No model is involved, so the same hardware always gets the same circuit.
2. **Firmware.** `firmware/services/firmware_generator.py` asks the model for code, showing it the generated pin header.
3. **Checks.** Each attempt goes through `firmware_validator.py`, then Arduino CLI when available. Failures go back to the model, up to `AI_MAX_VALIDATION_ATTEMPTS` times.
4. **Save.** The project is created. If the model fails, the circuit is still saved and the reason is recorded as a warning.

## The rule that keeps code and circuit in step

Every pin number lives in `ardiground_pins.h`, generated from the wiring. The model never writes it and may only use its constant names. `firmware_validator.py` then checks that the header matches the wiring byte for byte, and treats a numeric pin in `pinMode`, `digitalWrite` and similar calls as an error.

Changing the circuit by hand makes the header stale, and the project reports an error until **Sync Circuit and Code** rewrites it. Sync needs no model.

## Project status

`project_consistency_validator.py` combines the wiring checks, firmware checks and latest build:

| Status | Meaning |
|---|---|
| Valid | Nothing outstanding |
| Warning | Notes to read, or the build is outstanding |
| Error | Conflicts, invalid wiring, code out of step, or a failed build |
| Requires user confirmation | Something a person must do by hand, such as adding an LED resistor |

`ready` is true only with no blocking items, no unconfirmed checks, and a passing build of the exact current code and board. A server without a compiler can never report a project as ready.

## Changing an existing project

Ask Ardiground plans hardware changes, the allocator wires anything new without moving existing wires, firmware is rewritten against the result, and it is all checked and compiled before review. Applying creates a new revision. Regenerate Circuit, Regenerate Code and Sync use the same review.

## Board facts

`circuit/board_profiles.py` holds default buses, PWM pins and pins to avoid, read from each Arduino core's `pins_arduino.h` and the ESP32-WROOM-32E datasheet. Pin names come from `services/hardware/seed_board_pins.py`.

## Canvas data

`circuit/footprints.py` gives every catalogue part an art name, a drawn size and each pin's position and side. The API returns it with the part, and both placement and the browser's wire ends use it, so wires attach to real pin coordinates. Art is not to scale for very small parts.

`pin_layout` says how far to trust a part's pin order: `documented` follows the source's header tables, `standard` follows the Pico's published pinout figure, which couldn't be machine-read, and `catalogue_order` is evenly spaced. Where a module's physical pin order isn't documented, follow the printed labels on the real part.

## Compiling

`firmware/services/arduino_compiler.py` builds in a throwaway directory with a timeout, and rejects includes that reach outside the sketch. **Those checks are not a sandbox.** A compiler reads user-supplied source, so production refuses to compile unless `COMPILE_SANDBOXED=true` declares that the deployment isolates it.

Install locally, where it stays inside `backend/.tools`:

```bash
python scripts/setup_toolchain.py --cores avr         # add esp32 or rp2040 as needed
```

The AVR core needs roughly 1 GB free, and ESP32 several GB. `dev_local.py` finds the local install automatically. Elsewhere, set `ARDUINO_CLI_PATH`.

## Simulation

The Playground runs compiled firmware on an emulated ATmega328 in the browser, using avr8js (MIT). It covers the CPU, GPIO, timers and USART, so it applies to the UNO and Nano. It does not model I2C or SPI displays or sensors, and the page names those parts. Other boards are not simulated. Wokwi remains unused pending written permission.

## Verification status

The real compiler has not run yet: this machine had no disk space for the toolchain. The wrapper is tested with Arduino CLI replaced, and the simulator with hand-assembled machine code. Firmware from a real model has not been generated.
