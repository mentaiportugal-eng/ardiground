---
title: Code
description: Edit, add files, compile, and read the build output.
---

# Code

The **Code** tab holds the project's Arduino sketch and any other source files.

## Files

- Press **+** next to **Files** to add a file. Names end in `.ino`, `.h`, `.hpp`, `.c` or `.cpp`: the kinds the compiler builds. Headers start with `#pragma once`, and C or C++ files with `#include <Arduino.h>`.
- Press **×** next to a file to delete it; a popup asks you to confirm.
- `ardiground_pins.h` names the board pins your circuit uses, so the code and the wiring stay in step.

## Writing code

The editor is the same one as Visual Studio Code, with Arduino syntax colouring. **Copy** and **Download** take the current file.

- **Regenerate code** writes the sketch again from the circuit.
- **Ask AI to improve this code** suggests a change you can apply or reject.

The badge next to the toolbar says whether the code **matches the circuit**.

## Compiling

**Compile** builds the code for the project's board. The panel at the bottom shows:

| Tab | Shows |
| --- | --- |
| Compile output | The result, and how much memory the sketch uses |
| Circuit checks | Findings that affect the code |
| Setup | Libraries and steps to prepare a real board |
| Serial monitor | What the program prints, while it runs in the Playground |

Drag the border above that panel to make it taller or shorter, like the Arduino IDE. Double-click the border to reset it. Ardiground remembers the height.

## Libraries

These libraries are ready to use, so `#include` them and compile:

| Library | For |
| --- | --- |
| Adafruit SSD1306 and Adafruit GFX | Small OLED displays |
| Adafruit ST7735 and ST7789 | Colour TFT displays |
| DHT sensor library and Adafruit Unified Sensor | DHT11 and DHT22 temperature and humidity sensors |
| TM1637 | Four-digit seven-segment displays |

Wire, SPI and EEPROM come with the board and are always there.

### Adding a library

Any library in the Arduino Library Manager can be added to a project:

1. In the Code tab, press **+** next to **Libraries**.
2. Search by name, such as *Servo* or *NeoPixel*. A note says when a library is made for other boards.
3. Pick a version (the newest release is chosen) and press **Add**.

The library is saved with the project at that exact version, together with any libraries it needs. Then `#include` it as usual. It's downloaded from the Arduino Library Manager the first time a project compiles with it, which takes a few extra seconds. To remove one, press **×** next to it.

A project can add up to 15 libraries. When you flash a real board, the **Setup** tab lists every library and version to install in the Arduino IDE.

Have code that isn't in the Library Manager? Add its `.h` and `.cpp` files to the project with **+** next to **Files**, then include it with quotes, such as `#include "MyLibrary.h"`.

:::note
Arduino Uno, Nano and Mega, and the ESP32-DevKitC, compile today. Other boards, such as the Raspberry Pi Pico, say compiling isn't available yet. Only the Uno, Nano and Mega can also run in the [Playground](./playground.md).
:::
