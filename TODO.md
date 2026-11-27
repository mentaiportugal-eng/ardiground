# TODO

## Needs a person

- [ ] Add an `ANTHROPIC_API_KEY` and run the flow on real prompts. Project creation, code generation and Ask Ardiground have only run against a scripted stand-in, and real usage will cost money.
- [ ] Create a GitHub OAuth App and sign in once with real GitHub. The flow has only run against simulated GitHub so far.
- [ ] Run `docker compose up --build` on a machine with Docker. Those files are untested.
- [ ] Before Phase 4: get written permission from Wokwi for embedding or automating the simulator in a commercial product.
- [ ] Before a commercial launch: legal review of Arduino CLI (GPL-3.0 with a commercial licence option) and OpenSCAD (GPL-2.0). See [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md).

## Next: finish Phase 2

- [x] Compile against the real toolchain: Blink compiles for Uno, Nano and Mega through the compile service (2026-11-10)
- [x] Compile worker apart from the API: `compiler/`, a container with no secrets, deployed as its own Vercel project
- [ ] Block outbound network in the compile service (Vercel containers have network access), and add ESP32 and RP2040 cores
- [ ] Redis and Celery for background jobs
- [ ] Pin library versions in `scripts/setup_toolchain.py` once they have been installed and tested
- [ ] ZIP export of all source files
- [ ] Stream Ask Ardiground replies
- [ ] Record board connector positions and PCB mounting holes from mechanical drawings
- [ ] CAD kernel on the server for STEP export and true curved surfaces
- [ ] Drag vertices directly; keep features attached when the case is resized
- [ ] Breadboard view shows modules, rails and real wires, but not hole-by-hole placement
- [ ] Name button units from their role (Start, Pause, Reset) instead of numbering them
- [ ] Add a multi-colour (RGB) LED to the catalogue, once a datasheet is verified
- [ ] Use real product photos in the circuit canvas where licences allow; artwork is drawn SVG
- [ ] Simulate more than ATmega328 (Mega, ESP32, Pico), and model displays and sensors
- [ ] Serial monitor for a physically connected board (Web Serial)
- [ ] Assistant proposals have no retention policy
- [ ] Run AI steps as background jobs with progress updates instead of long HTTP requests
- [ ] Build an evaluation set of real prompts for tuning model, effort and prompts

## Organizations: security and evaluations

- [x] Organization switches: no public projects, no AI help; activity log for owners and admins that never carries a project's contents (2026-11-27)
- [x] Evaluations: an admin puts an organization on trial with an end date and a join link; downloads stay on the platform unless allowed, catalogue lookups capped per member per day, optional lower AI limit; after the end date members can only see and leave their organization (2026-11-27)
- [x] By invitation: with `INDIVIDUAL_ACCESS` off, people without an organization see a closed page where they paste their join link (2026-11-27)
- [ ] Run the closed page and the backoffice evaluation page in a browser against a restarted backend (checked by type-check, unit tests and backend tests only)
- [ ] Tell an organization's owner before its evaluation ends (no email is sent)

## New projects

- [x] One New project dialog: describe it to AI or build it by hand, on a development board or an industrial board; parts can be added to the circuit afterwards in both (2026-11-15)
- [x] AI board designer: the model composes an industrial board from the block library, the board checks run, findings go back for up to three tries (`POST /api/v1/custom-board/design`; scripted in tests, never run against a real model)
- [ ] Ask Ardiground can't yet change a custom board (add blocks or nets); it works on development-board projects only
- [ ] Run the board designer on real prompts and tune its prompt; the block library has no DHT11, relay driver variants or 3.3 V sensors beyond those listed

## Industrial boards: library parts and testing

- [x] Parts from the components library plug into an industrial board as a pin header: supply on the 5 V / 3.3 V net, ground on GND, each signal on its own free controller pin (ATmega328P and ESP32-DevKitC boards) (2026-11-15)
- [x] Test the board: the board's code compiles for its controller and runs in the simulator with the library parts attached (an ATmega328P board runs in the browser as an UNO would; an ESP32 board needs the Arduino-API simulator's builder)
- [ ] Not simulated on a board: its own blocks (relays, DHT22 input, GSM, Ethernet, current clamps): the pins show, nothing answers them
- [ ] Library parts show on the PCB as headers; they have no 3D body of their own beyond the socket
- [ ] Run it in a browser against a restarted backend (this was checked with the new endpoint mocked, and in tests)

## Batteries

- [x] Catalogue: 9 V, 4 x AA holder, LiPo, 18650 cell and the PowerBoost 1000C, with voltage checks against VIN and 5 V pins and battery-to-boost wiring (2026-11-15)
- [ ] AAA holders, a protected 18650 holder with a charger, and a 3.3 V regulator module (needs datasheets)
- [ ] Battery life estimate from capacity and the project's recorded current draw (capacity is recorded only for the LiPo and the 18650 cell)
- [ ] 3D models and drawn art for the battery parts (they show as generic modules)
- [ ] Draw part-to-part wires properly in the circuit canvas and let people draw them

## Custom boards (plan: docs/CUSTOM_BOARDS.md)

- [ ] Toolchain: KiCad 10 (`kicad-cli`), and Arduino cores for bare ATmega328P, STM32, RP2040 and ESP32-S3
- [x] Custom-board section in the canonical spec, `.ardg` and contracts (2026-11-12)
- [x] Block library and checks: ATmega328P core, 12–24 V input, buck to 5 V, LDO to 3.3 V (2026-11-12)
- [ ] Choose a specific buck inductor and 16 MHz crystal for the blocks (each has its ratings in `to_choose`)
- [x] KiCad export: project, schematic, placed PCB, BOM (2026-11-12; not yet opened in KiCad)
- [x] Install KiCad, run `test_kicad_finds_no_errors` (ERC, DRC with schematic parity) and fix what it finds (2026-11-13)
- [x] Factory ZIP: autorouting (Freerouting), ground planes, DRC with schematic parity, Gerber, drill, pick-and-place (2026-11-13)
- [x] Board builder stage 1: board view, drag, turn and nudge parts, placement saved and used by the export and factory files (2026-11-13)
- [x] Board builder stage 2: any KiCad part (search, place, connect pins; fetched and cached on first use) (2026-11-13)
- [ ] Library parts in production need network access to GitLab, or a pre-filled cache; decide which
- [x] Board builder stage 3: show the routed tracks and ground plane in the board view; routing cached per design (2026-11-13)
- [x] Board shape and size: rectangle, round, L-shape, cut corner, free outline (drag corners, draw, DXF import), standard sizes (2026-11-13)
- [x] Schematic view: textbook-style drawing (US zigzag resistors, wires, junction dots, ground and rail symbols, net labels), draggable symbols saved and used by the KiCad export (2026-11-13)
- [x] Alarms, stage 1: what fails first — every rated part against its datasheet maximum and ECSS-Q-ST-30-11C derating, at the hottest air around the board (2026-11-13)
- [x] Monitoring boards, stage 1: ESP32-DevKitC socket (own footprint, shipped with the export), relay output, DHT22, HC-SR04 and contact inputs (2026-11-13)
- [x] Monitoring boards, stage 2: MQ-2 gas, SCT-013 current, indicator LED, MCP23017 expander, I2C header; internal net names apart from board nets in any case; boards too small for their parts refused before routing (2026-11-13)
- [x] Monitoring boards, stage 3: 2 A LMR36520 (5 V, 4.0 V, 3.3 V), SIM800L and ENC28J60 sockets, Make monitoring code (MQTT over Wi-Fi/Ethernet/GSM, SMS alarms, USB readings) (2026-11-13)
- [x] MAXBOX starter: Afrizona's MAXBOX (AFRZ/MAXDT003-2025 v1.3) as a custom board with monitoring code, from My Projects (2026-11-15). Differs from the document: 19 V to 30 V in (the backup block charges from 18 V), DHT22 for the DHT11, no mains-supply sensing
- [ ] Compile the monitoring code in CI with the ESP32 core (this machine's toolchain has none; C: is full)
- [x] Monitoring boards, stage 4: 12 V lead-acid battery backup with float charging (17 V converter + LM317), supply and battery sensing, mains-lost and battery-low alarms (2026-11-13)
- [ ] Battery: low-voltage disconnect below 10.5 V, faster (switching) charging for cyclic use
- [x] Monitoring boards, stage 5: the Monitoring controller starter, from My Projects and the Circuit tab, with its code (2026-11-13)
- [ ] Live readings, Windows notifications and an alarm log in the desktop app (alarm stage 3), from the code's `ARDIGROUND {...}` lines
- [ ] Alarms, stage 2: monitoring blocks (voltage, current, temperature, brown-out, watchdog) and alarm outputs (buzzer, LED, relay), with firmware that raises the alarm
- [ ] Alarms, stage 3: live readings, Windows notifications and an alarm log in the desktop app
- [ ] Alarms, stage 4: fault injection in the Playground
- [ ] Holes and slots inside the outline (cut-outs), and DXF files with several outlines
- [ ] Clear old routes from the route cache (ARDIGROUND_ROUTE_CACHE grows with every design routed)
- [ ] Automatic placement that follows each block's layout notes (switching regulator loop, decoupling at pins, connectors on the edge)
- [ ] Import a board routed by hand in KiCad, check it against the spec, and make factory files from it
- [ ] Run fabrication as a background job with progress (it takes about a minute)
- [x] Firmware for bare chips: pin header from nets, compile profile per MCU block (2026-11-12)
- [ ] AI firmware generation for custom boards (the generator's prompt reads catalogue boards)
- [x] Circuit tab for custom boards: blocks, connectors, nets, checks, parts list, KiCad download (2026-11-13)
- [ ] AI creator and Ask Ardiground for custom boards (pick and connect blocks from a prompt)
- [ ] Custom boards in the Overview, 3D Model, Playground and Documentation tabs
- [ ] Remaining blocks: RP2040, ESP32-S3 and STM32 cores; RS-485, CAN; stepper, MOSFET, relay, fan; opto inputs, LoRa, RTC, 7-segment

## AI project creation gaps

- [ ] Resistors are not in the catalogue, so LEDs carry a warning (no retrievable datasheet yet)
- [ ] Verified product photos exist for only 4 parts; others show a labelled illustration
- [ ] Power-rail output limits are not recorded, so total power is always reported as unconfirmed
- [ ] Per-pin current limits are recorded only for the ESP32 module
- [ ] Simulator support is not evaluated, so it is never used to rank hardware
- [ ] Abandoned drafts are kept indefinitely; add a retention policy

## Phase 1 gaps

- [ ] Pico pin allocation (which GPIO is on which physical pin, and default buses) exists only as a datasheet figure
- [ ] Catalogue gaps: per-pin current limits, Uno, Mega and ESP32-DevKitC board outlines (these exist only in drawings), and the MCU datasheets
- [ ] Catalogue admin UI; catalogue edits are currently made in `seed.py`
- [ ] More hardware: motors, relays, servos and more sensors. SG90 and MPU-6050 were dropped because their datasheets couldn't be retrieved; DHT11 likewise
- [ ] Dashboard: templates, activity feed, recently used components
- [ ] Sharing controls beyond public/private (project export and import is done: the `.ardg` file)
- [ ] Rate limiter is per-process; move it to Redis before running multiple API workers
- [ ] Metrics, tracing, backups and recovery procedures
- [ ] Revoke the GitHub token on account deletion; handle token revocation (needed for Phase 6 repository sync)
- [ ] Editing while a save is in flight is handled, but Duplicate copies the last saved state, so a change made under 0.7 s earlier is not included
- [ ] Hardware catalogue: find licensed structured sources for third-party sensors, displays and actuators (review Adafruit's API terms first)
- [ ] Hardware catalogue: pin data for imported boards, so more of them become wireable
- [ ] Hardware catalogue: datasheet extraction with human review
- [ ] Hardware catalogue: schedule `import_scheduler` in deployment, and get legal advice on CC BY-SA share-alike before distributing the data
- [ ] Offer the hardware tool registry to the model as Anthropic tool definitions (recommendations currently use server-side retrieval)
- [ ] Hardware assets: connector positions and component heights per board, a STEP importer for the official CAD files, and models for non-board parts
- [ ] Hardware records: move board pin maps and connector names from code onto the record, and import the remaining KiCad libraries once there's disk space

## Realistic 3D models

- [ ] The `arduino-uno-r3` record is A000066 (through-hole) and its 3D model matches, but its photo shows the SMD edition. Find a through-hole photo with a reusable licence
- [ ] Before a commercial launch: review the Arduino name and logo on the 3D model against Arduino's trademark policy
- [ ] `drawBoard` maps KiCad's y straight onto +z, so boards drawn from `mechanical` appear mirrored from above

## Desktop app

- [x] Windows desktop app (`desktop/`) that opens and saves `.ardg` files, with the extension and media type registered by its installer
- [ ] Run the installer on a clean Windows machine and double-click a `.ardg` file in Explorer (only the generated NSIS script has been checked)
- [ ] Code-signing certificate for the installer; SmartScreen warns about it until then
- [ ] Auto-update, and macOS and Linux builds
- [ ] Offline use: the app is a window onto a server, so it needs one. Working offline would need a local catalogue and its update channel (files already carry hardware snapshots)

## Known quirks

- `ng test` can time out on its very first run on a cold machine while jsdom loads. The next run passes.
- Starlette warns that `httpx` in its test client is deprecated in favour of `httpx2`. Harmless for now.
- [ ] Organization projects: let members see and edit projects shared with their organization (accounts and plans exist; projects are still personal)
- [ ] Catalogue values the electrical checks need but don't have yet, each with a cited source: per-pin current limits (`ioh`) for the Uno, Mega and Nano (ATmega datasheets), and rail current limits (`rail_5v_current`, `rail_3v3_current`) for every board. Until then those checks report "unknown"
