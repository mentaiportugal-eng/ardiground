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

:::note
Arduino Uno, Nano and Mega compile today. Other boards say compiling isn't available yet.
:::
