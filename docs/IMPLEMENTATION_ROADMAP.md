# Implementation roadmap

| Phase | Scope | Status |
|---|---|---|
| 0. Discovery and architecture | Docs, integration research, canonical spec | Done |
| 1. Foundation and first vertical slice | Angular, FastAPI, PostgreSQL, sign-in, projects, catalogue | Done, see below |
| 2. AI project generation | Providers, tools, spec and code generation, editor, export | In progress: prompt-to-project done, code generation next |
| 3. Circuit designer | Canvas, pins, wiring, electrical validation | Not started |
| 4. Simulation | Adapter, job lifecycle, serial output | Blocked on Wokwi permission |
| 5. Parametric enclosure | OpenSCAD worker, Three.js preview, STL | Not started |
| 6. Advanced product | Repository sync, collaboration, PCB, billing, hardening | Not started |

## Phase 1 acceptance evidence

The acceptance journey runs in `frontend/angular-app/e2e/journey.spec.ts` through a real browser, the Angular app, the API and PostgreSQL. It signs in, creates a project, edits it through autosave, reloads and sees the data, browses hardware with sources, and signs out.

Not covered by that run: real github.com (a local stand-in replaces it) and the Docker files (no Docker available).

## Notes for upcoming phases

**Phase 2.** Introduce Redis and Celery with the first long-running job. Install arduino-cli in a locked-down container. Treat all model output as untrusted and pass it through `ProjectSpec` before saving.

**Phase 3.** Needs complete pin data for each supported board, from the pinout PDFs already linked in the catalogue. Add a `circuit` section as spec version 2 with a migration.

**Phase 4.** Do not start integration until Wokwi's position is known. If permission isn't available, build the provider interface and show simulation as unavailable. Never present a fake success.

**Phase 5.** The catalogue doesn't yet hold board outlines for Uno, Mega or ESP32-DevKitC (their documents give these only as drawings). These are needed before enclosures can be traceable to catalogue data.
