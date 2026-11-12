# Ardiground compile service

Written for whoever deploys and maintains Ardiground.

This is a small web service that compiles Arduino sketches with `arduino-cli`. The API sends it each build when `COMPILER_URL` is set, and gets back the compiler output and, for AVR boards, the firmware the simulator runs.

## Why it is separate

Compiling processes code people wrote. A sketch can try to `#include` files from the machine, and compiler errors would echo them back. On the API, that would expose the database password and the session and encryption keys. This service has no database and none of those secrets. The API also rejects the obvious tricks (absolute or `..` includes, `.incbin`, `__has_include`) before sending anything, and the service checks them again.

The only secret here is `COMPILER_TOKEN`, which the API sends with each request. The service reads it at start-up and removes it from its environment, and the compiler runs with only `PATH` and its own folders.

## What it compiles

Arduino AVR boards (Uno, Nano and Mega 2560) and the classic ESP32 (`esp32:esp32:esp32`, arduino-esp32 3.3.12). The simulator only runs AVR firmware, so ESP32 builds are compiled and checked but not simulated. Other boards (Raspberry Pi Pico) get "isn't available yet", not a failed build. Adding one means installing its core in `Dockerfile.vercel`, adding its FQBN to `FQBNS` in `service.py`, and adding it to the image's test compile.

The ESP32 core is a 1.8 GB download because it carries compilers and libraries for every ESP32 family. The image keeps only what the classic ESP32 uses: it empties the RISC-V compiler, the debuggers and the other chips' libraries in the same step that installs them (Vercel allows 2 GB per compressed layer). The folders stay, empty, because arduino-cli expects every tool the core lists. The image build then compiles a test sketch for every board, so if trimming ever breaks a build, the deploy fails instead.

An ESP32 build compiles its whole Arduino core each time, which takes much longer than an AVR build on one CPU. If ESP32 builds time out, raise `COMPILE_TIMEOUT_SECONDS` (the API waits at most 280 seconds) or give the project a bigger instance under Settings → Functions.

## Libraries

The image installs the libraries Ardiground's code may include, each at an exact version and without pulling anything else: Adafruit GFX, BusIO, SSD1306, ST7735 and ST7789 (with seesaw and SD, which it needs), DHT sensor library, Adafruit Unified Sensor, and TM1637. The list lives in `PINNED_LIBRARIES` in `backend/app/firmware/services/dependency_resolver.py`. To add or update one, change it there, in `Dockerfile.vercel`, in `desktop/src/compiler.js` and in `backend/scripts/setup_toolchain.py`; `backend/tests/test_library_pins.py` fails until all four agree.

### Libraries people add

People can add any library from the Arduino Library Manager to a project, at an exact version. The API asks this service:

- `POST /libraries/search` searches a compact copy of the Library Manager's index (`catalogue.py`, made when the image builds). `arduino-cli lib search` isn't used: it downloads the whole 60 MB index again whenever the copy is more than a minute old.
- `POST /libraries/resolve` lists a library's dependencies at exact versions (`arduino-cli lib deps`).
- `POST /compile` takes the project's added libraries. Each one is installed once per instance with `arduino-cli lib install --no-deps name@version` into `LIBRARY_CACHE` (default: the temp folder), then passed to the compiler with `--libraries`. Installs come only from the index, which checks each download's checksum. Names and versions are checked first, so nothing else reaches the command line.

The index is as fresh as the image: redeploy to pick up newer library releases.

Versions are pinned in `Dockerfile.vercel`: arduino-cli 1.5.1 and `arduino:avr` 1.8.8.

## The Playground's Arduino-API simulator

Boards the Playground's chip emulator can't run (the ESP32, and any other board with a profile) run with the Arduino-API simulator instead. `POST /simulate` builds the project's sketch with zig as WebAssembly against `arduino-api/` (Ardiground's own `Arduino.h`, `String`, `Print` and `Serial`, over host imports the Playground answers). It simulates what the sketch asks of the Arduino API, not the chip, so one build works for any board; `wasm_build.py` adds the board family's defines (`ESP32`, `ARDUINO_ARCH_ESP32`…) and the function prototypes the Arduino IDE would.

Libraries a sketch includes are found the way the Arduino IDE finds them (by the headers it includes, following each library's own includes) among the pinned libraries in `/opt/arduino/user/libraries`, and compiled with the sketch. `arduino-api/` adds what they expect of a board: `SPI` (with the ESP32's `write`, `writePixels`…), `Wire`, `WiFi.h` (and `ESP8266WiFi.h`), `Stream`, `pgmspace.h` and `pins_arduino.h`. SPI bytes and whole I2C transmissions go to the Playground, which models the devices on each bus: today the ST7735 colour TFT (SPI) and the SSD1306 OLED (I2C, at 0x3C or 0x3D); other I2C addresses report "not found". `WiFi.h` has no radio behind it: a scan returns a fixed set of example networks (every name starts with "Example"), and joining a network never connects.

The image installs zig (pinned, checked against ziglang.org's SHA-256) and builds a sketch once, which fills zig's C library cache in `/opt/zig-cache`; each instance copies it to the temp folder on first use, so builds take a few seconds. In local development the API builds the same way with `ZIG_PATH` (`backend/scripts/dev_local.py` sets it when `backend/.tools/zig` exists).

## Deploy on Vercel

It runs on Vercel's Container Runtime (Beta, all plans) as its own project:

1. **New project** from this repository, with **Root Directory** `compiler`. Vercel selects the Container preset because of `Dockerfile.vercel` (named that way so it wins over the FastAPI it would otherwise detect from `requirements.txt`). If the project was created as FastAPI, set Settings → Build and Deployment → Framework Preset to **Container**.
2. **Environment variable** `COMPILER_TOKEN`: a long random value, for example from `python -c "import secrets; print(secrets.token_urlsafe(32))"`. Add nothing else; the service needs no other secrets.
3. Deploy. `https://<compiler address>/health` should answer `"status": "ok"`, with `arduino_cli` and `avr` true and the installed libraries listed.
4. On **ardiground-api**, set `COMPILER_URL` to `https://<compiler address>` and `COMPILER_TOKEN` to the same value, then redeploy the API.

The service scales to zero after 5 minutes without traffic, so the first compile after a quiet spell includes a cold start. The API waits up to 280 seconds, under the 300-second function limit on the Hobby plan.

## API

- `GET /health`: whether arduino-cli, the AVR and ESP32 cores and the libraries are installed, and which libraries.
- `POST /compile` with `Authorization: Bearer <COMPILER_TOKEN>` and `{"fqbn", "main", "files": [{"path", "content"}]}`. The answer is `{"status": "passed" | "failed" | "unavailable", "message", "output", "size", "hex"}`, where `hex` is the base64 Intel HEX file.

## Run it locally

With the toolchain from `backend/scripts/setup_toolchain.py`, from `backend/`:

```
set ARDUINO_CLI=.tools\arduino\arduino-cli.exe
set ARDUINO_DIRECTORIES_DATA=.tools\arduino\data
set COMPILER_TOKEN=local-test-token
.venv\Scripts\python.exe -m uvicorn --app-dir ..\compiler service:app --port 8200
```

Then start the API with `COMPILER_URL=http://127.0.0.1:8200` and the same `COMPILER_TOKEN`. Without `COMPILER_URL`, the API compiles with its own `ARDUINO_CLI_PATH`, as before.

The Docker image hasn't been built locally (no Docker on the development machine); Vercel builds it on deploy.
