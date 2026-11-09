# Product requirements

## Problem

Going from an electronics idea to a working prototype means juggling part selection, datasheets, firmware, wiring, simulation and enclosure design in separate tools that don't agree with each other.

## Product

A user describes a project in natural language and gets one connected, buildable project: requirements, compatible hardware, validated connections, firmware, a circuit view, a simulation where supported, an editable parametric enclosure, exports and documentation.

Success means **engineering consistency**. Code, wiring, simulation and enclosure all reflect the same specification. Correctness, transparent limits and safety take priority over feature count.

## Users

Makers, students and engineers building Arduino, ESP32 and similar microcontroller projects, at varied skill levels.

## Non-negotiable behaviour

- The AI must not fabricate hardware specifications or claim that unsupported simulations work.
- Generated CAD is a proposal until dimensions and fit are verified, and is never labelled manufacturing-ready.
- Visual wiring is not an electrical simulation. Unknown or unverified constraints are shown as such.
- User code and generated CAD never execute on the API host without a sandbox.

## Scope by module

| Module | Status |
|---|---|
| 1. Authentication and users | GitHub sign-in done; collaboration later |
| 2. Dashboard and project library | CRUD, search, autosave, snapshots done; restore and ZIP pending |
| 3. AI project creator | Phase 2 |
| 4. Hardware library | Browsing and provenance done; admin and coverage pending |
| 5. Circuit designer | Phase 3 |
| 6. Code generator | Phase 2 |
| 7. 3D enclosure generator | Phase 5 |
| 8. Simulation playground | Phase 4, blocked on Wokwi licensing |
| 9. GitHub repository integration | Phase 6 |

## Phase 1 acceptance

A user can sign in, create, edit and save a project, refresh and see persisted data, and browse seeded verified hardware.
