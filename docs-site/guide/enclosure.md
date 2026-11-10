---
title: 3D Model
description: Design an enclosure for the project and export it for 3D printing.
---

# 3D Model

The **3D Model** tab designs a case around the project's real parts.

## Shaping the case

- Set the size, wall thickness, base and lid, corner radius and slope.
- Add openings, such as side ventilation slots and corner mounting holes.
- Work on faces and edges: extrude, inset, cut and combine shapes.
- Each step goes in a list you can reorder, turn off or remove. **Undo** and **Redo** work as usual.

If a later change removes the face a step was built on, the step is reported as failed and skipped; it isn't silently moved.

## Export

Export the case as **STL** or **3MF** for 3D printing. Ardiground checks the model first, for example that it's watertight.

:::caution Not manufacturing-ready
Enclosure sizes are estimates from the recorded part sizes. Connector positions, such as the USB port, aren't in the library yet, so add those openings yourself and check the fit before printing.
:::
