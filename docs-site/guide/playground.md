---
title: Playground
description: Run the project in a simulator before you build it.
---

# Playground

The **Playground** runs your compiled code in a simulator, in the browser, so you can see the project work before building it.

Press **Run** (<kbd>F5</kbd>). If the code hasn't been compiled yet, Ardiground compiles it first.

## What it simulates

The simulator runs real compiled firmware for ATmega328 boards, such as the Arduino Uno and Nano:

- pins, LEDs, buttons and buzzers;
- TM1637 four-digit displays;
- serial output, shown in the Serial monitor.

It doesn't model I²C or SPI displays, or sensors, and other boards can't be simulated yet. The Playground says when something in your project isn't simulated.
