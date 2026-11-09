# 3D model editor

Written for developers working on the Ardiground 3D tab.

## The stored model

`spec.enclosure` is the source of truth, never a mesh. It holds parameters (sizes, wall, base, lid, corner radius, slope) and an ordered `features` list. Each feature is one operation: a primitive, an opening, a face extrusion or inset, or a bevel or rounded edge. Rebuilding replays the list, so every step stays editable, can be turned off, and survives a reload.

Face and edge operations store the point, normal or edge they were made on. If a later change removes that face, the step is reported as failed and skipped. It is not silently moved.

## Who does what

| Concern | Where |
|---|---|
| Sizes, part layout, hardware checks | `backend/app/model_3d/services/` |
| Solid geometry | `features/project/model/enclosure-geometry.ts` (three-bvh-csg) |
| Faces, edges, watertight analysis | `features/project/model/geometry-analysis.ts` |
| Export and export checks | `features/project/model/export-service.ts` |
| Picking, gizmos, camera | `features/project/model/model-viewport.ts` |

Geometry runs in the browser so edits appear immediately, and the same meshes are written to STL and 3MF. The server never builds geometry, so its checks use part boxes and feature bounds.

Boolean output contains T-junctions. `geometry-analysis.ts` splits every edge at the vertices lying along it before counting, which is what makes the watertight result meaningful.

## What counts as confirmed

`Connector.confirmed` is always false, and `compatible` needs every part to have a recorded or measured size. The catalogue names each board's connector but not its exact position, and records no PCB mounting holes, so a project with a board is reported as "Not confirmed" until those are known. Entering measured sizes in `overrides` clears the size notes.

## Circuit in 3D

The Circuit tab has an editable 3D view (`features/project/circuit/circuit-3d.ts`). It draws the same units, wires and positions as the Physical view, at 5.5 canvas units per mm, and reports the same edits (move, connect, select, remove) to `circuit-tab.ts`, so saving, undo and validation are shared. While the project runs it takes the same live part states as the 2D canvas, and buttons report presses through the same event. A part with a `model_url` uses that GLB, and wires land on its real header positions if `pinLocalMm` knows them, which today means the Uno. Every other part is a simplified shape drawn from its 2D footprint, so it is not to scale.

## Limits

- Vertices can be selected and measured, but not dragged. Corners move through their faces and edges.
- Move, rotate and scale apply when the drag ends. The tool object moves live.
- Only STL and 3MF exist. STEP needs a kernel such as OpenCascade on the server. Curved surfaces are facets.
- A feature's position is absolute, so it doesn't follow if the case is resized.
- Export checks sample wall thickness by ray casting, which can miss very small thin spots.
