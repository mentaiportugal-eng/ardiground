---
title: Circuit
description: Wire the circuit and understand the electrical checks.
---

# Circuit

The **Circuit** tab is where you place parts and wire them to the board.

## Drawing

| Tool | Does | Key |
| --- | --- | --- |
| Select | Pick a part or a wire to see its properties | <kbd>V</kbd> |
| Move | Drag parts around | <kbd>M</kbd> |
| Wire | Click a pin, then another pin | <kbd>W</kbd> |
| Delete | Click a part or wire to remove it | <kbd>X</kbd> |
| Component | Opens the library search to add a part | <kbd>A</kbd> |
| Rotate | Turns the selected part | <kbd>R</kbd> |

Use **Breadboard** or **No breadboard** to choose the work surface, and **Physical**, **Schematic** or **3D** to change the view. All shortcuts are listed in [Keyboard shortcuts](./keyboard-shortcuts.md).

Select a placed part to see its properties, and to give it a **Name in this project**.

## Checks

Every change is checked against each part's datasheet values. Results appear under **Validation**, grouped as pin configuration, voltage compatibility, GPIO conflicts, ground connections, missing connections and power.

| Check | Catches, for example |
| --- | --- |
| Supply voltage | A 5 V-only sensor wired to a 3.3 V rail |
| Signal level | A 5 V sensor's output wired to a 3.3 V board pin, which can damage the pin |
| Pin role | A signal wired to a ground pin, or a bus signal on the wrong pin |
| Pin current | An LED or buzzer drawing more current from a pin than the board allows |
| Analog inputs | An analog signal on a pin that can't read analog values |
| Short circuits | One part pin wired to two rails, or to a rail and ground |
| Conflicts | Two signals on the same board pin |
| Missing wires | A required pin left unconnected |

Each check is **ok**, a **warning**, an **error**, or **unknown**. *Unknown* means the library doesn't record the value needed to decide, for example a board's per-pin current limit. Ardiground never treats unknown as a pass.

:::tip
Some notes, such as an LED needing a series resistor, ask you to confirm you've handled them.
:::
