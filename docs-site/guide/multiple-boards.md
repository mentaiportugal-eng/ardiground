---
title: More than one board
description: Build projects where two or more boards work together, each running its own code.
---

# More than one board

A project can have up to four boards: its **main board** and up to three more. Each board runs its own code, and you can wire boards to each other as well as to parts. For example, an Arduino Uno that reads buttons and sends commands over serial to an ESP32 that drives a display.

## Add a board

1. Choose the main board first, in the **Overview** tab or by adding a board in the **Circuit** tab.
2. In the Circuit tab's **Library**, press **+** on another board. It's added below the main board, and the view zooms out to show it.
3. To tell boards apart, select one on the canvas and give it a **Name in this project**, such as "Remote". The name appears on the canvas, in the Code tab and in the Serial monitor.

To remove a board, select it and press **Delete**. Its wires and its code go with it; **Undo** brings them back.

To change which board is the main one, use the board list in the **Overview** tab.

## Wire boards together

Wire a pin of one board to a pin of another the same way you wire a part. Ardiground checks these wires too:

- **Ground to ground** is fine, and needed: boards that talk to each other must share ground.
- **Signal to signal** is checked against each board's logic level. A 5 V board's pin (Uno, Nano) wired straight to a 3.3 V board's pin (ESP32) is an error: add a level shifter between them.
- **Supply pins:** joining a 5 V and a 3.3 V supply is an error. Joining two supply outputs gets a warning, because usually one board powers the other.

Parts are checked against the board they're wired to, with that board's pins, limits and power budget.

## Code for each board

In the **Code** tab, the buttons above the editor switch between boards. Files, libraries, checks, **Compile** and the compile output are all for the board you've chosen.

A new board starts without code: press **Start a sketch**. Then use **Sync Circuit and Code** so its pin header (`ardiground_pins.h`) gets the names of the pins wired on that board. A pin wired to another board is named after that board and its pin, such as `ESP32_RX` on the Uno, or `UNO_D1` on the ESP32. A board you've named uses its name, such as `REMOTE_RX`.

AI code generation writes code for the main board for now. Write the other boards' code yourself, or ask Ardiground for help in the chat.

## Run them together

Press **Run** (<kbd>F5</kbd>). Ardiground compiles each board whose code changed and starts all of them at once in the Playground:

- **Pins:** when one board drives a pin that is wired to another board, the other board reads that level.
- **Serial:** a wire from one board's **TX** to another board's **RX** carries the bytes. Use `Serial` on both boards, at the same speed. Bytes that arrive before a board has called `Serial.begin` are lost, as on real hardware.
- The **Serial monitor** shows each board's output on its own lines, starting with the board's name, such as `[Arduino Nano] got ping`.

Every board must be one the Playground can simulate (see [Playground](./playground.md)).

## What isn't supported yet

- **Export for Wokwi** exports only the main board. The export notes which boards to add in Wokwi by hand.
- Only the board's first serial port (`Serial`) is connected between boards in the Playground; I²C and SPI between boards aren't simulated.
- Automatic wiring (**Regenerate circuit**) wires parts to the main board. Parts and wires on other boards are kept as they are.
