---
title: Playground
description: Run the project in a simulator before you build it.
---

# Playground

The **Playground** runs your compiled code in a simulator, in the browser, so you can see the project work before building it.

Press **Run** (<kbd>F5</kbd>). If the code hasn't been compiled yet, Ardiground compiles it first.

## What it simulates

The Playground runs your project in two ways, depending on the board:

- **Arduino Uno and Nano (ATmega328):** it runs the real compiled firmware on an emulated chip. Pins, LEDs, buttons and buzzers, TM1637 four-digit displays, and serial output, shown in the Serial monitor.
- **ESP32 and other boards:** it runs your sketch's Arduino calls in the browser instead of the chip: `pinMode`, `digitalWrite`, `digitalRead`, `analogWrite` and ESP32 PWM (`ledcWrite`), `millis` and `delay`, `tone`, `String`, `Serial`, and SPI. The first run of a new sketch takes a few seconds to build.
- **The 1.8" colour TFT (ST7735):** with Adafruit's ST7735 and GFX libraries, what your sketch draws appears on the display in the circuit, and larger in the Playground's **Displays** panel. Text, shapes, colours and `setRotation` all work.

- **The 0.96" OLED (SSD1306, on I²C):** with Adafruit's SSD1306 library, what your sketch draws appears on the OLED in the circuit, on ESP32 and ESP8266 boards.
- **Wi-Fi scans:** on ESP32 and ESP8266 boards, a scan finds a fixed set of example networks, each named "Example …", with signal strengths that change a little from scan to scan. There's no real radio, so joining a network never connects.

Other I²C parts and sensors aren't simulated yet. For ESP32 and other boards, interrupts (`attachInterrupt`) and code that uses the chip's registers directly aren't simulated either. Libraries Ardiground provides compile for the simulator; whether a library's part reacts depends on whether the Playground has a model of it. The Playground lists the limits for your board.

The ESP32 simulation needs a browser with WebAssembly JavaScript Promise Integration: current Chrome and Edge, or the Ardiground desktop app.

## Full ESP32 simulation in Wokwi
To simulate the ESP32 chip itself, with Wi-Fi and more parts, you can also export the project to Wokwi with **Export for Wokwi** in the Playground tab. [Wokwi](https://wokwi.com) is a separate online simulator that runs the ESP32; it's free for personal use.

1. Press **Export for Wokwi**. A zip downloads, and a new, empty Wokwi project for your board opens.
2. In Wokwi, replace `diagram.json` and `sketch.ino` with the files from the zip.
3. Add each of the other files (such as `ardiground_pins.h` and `libraries.txt`) with the **+** button above Wokwi's editor, using the same names.
4. Press Wokwi's green start button.

The README in the zip lists the steps, and anything Wokwi has no matching part for, such as the 1.8" colour TFT. Add those in Wokwi yourself. Wokwi can't open a project straight from Ardiground, which is why the files are copied by hand.
