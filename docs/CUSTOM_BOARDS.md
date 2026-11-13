# Custom boards

Written for developers working on Ardiground. Status: **plan, nothing built yet** (2026-11-12).

## Goal

Today a project is a dev board (Uno, ESP32 DevKit) wired to modules. A custom board is a PCB designed for the job: a bare microcontroller, its support parts, a power supply, connectors and interface chips, like a typical industrial controller board (STM32, 24 V buck converter, stepper and fan headers, LoRa module with SMA antennas, 7-segment display, RTC with coin cell).

First version, as decided on 2026-11-12:

- Ardiground designs the **schematic** and **places footprints**. It exports a **KiCad project**, and the person routes the copper in KiCad. `kicad-cli` runs ERC, DRC and the factory outputs (Gerber, drill, BOM, pick-and-place) on the server.
- Microcontrollers: **ATmega328P, RP2040, ESP32-S3 (WROOM module), STM32**. All compile through arduino-cli, so the firmware pipeline stays.
- Building blocks: **12–24 V power input**, **field buses** (RS-485, CAN), **motors and outputs** (stepper drivers, MOSFET outputs, relays, fan headers), **isolated inputs, LoRa and RTC**.

Not in the first version: in-app layout and routing, impedance-controlled RF layout, thermal and EMC analysis, and certification (CE, UL, IEC 61131-2). The app must say so, as it does for enclosures: a generated board is a design to review, not a manufacturing-ready product.

## Rules carried over

- The canonical spec stays the only source. Schematic, KiCad files, BOM and the pins header are generated from it.
- No invented values. Every part value in a block comes from a cited datasheet application circuit or reference design (document, revision, figure or page). Where the source leaves a choice (output voltage, current limit), the block computes it with the source's own formula and records the inputs.
- The model chooses and connects blocks. Deterministic code decides whether the result is valid.
- A check without the data is `unknown`, never a pass.

## Building blocks

A block is a reviewed subcircuit stored as data. It has:

- **Source**: the datasheet or reference design, its revision, and the figure it reproduces.
- **Parts**: KiCad symbol and footprint, value, and a manufacturer part number where the source names one.
- **Internal nets**.
- **Ports**: typed connections to the rest of the board, such as `power_in(9–28 V)`, `rail(3.3 V, ≤ 1 A)`, `uart`, `rs485_ab`, `gpio_out(3.3 V)`, `stepper_step_dir` or `antenna_sma`. Composition connects ports, never loose pins.
- **Parameters** with limits, and the formula that turns them into values (feedback resistors, current-sense resistors).
- **Constraints** for layout notes the person must follow in KiCad (keep the buck switching loop short, antenna keep-out), exported as text on the PCB's user layer.

First blocks, in build order:

| Group | Blocks |
|---|---|
| MCU cores | ATmega328P (crystal, reset, ICSP, bootloader), RP2040 (QSPI flash, crystal, USB, 1.1 V core), ESP32-S3-WROOM (enable/boot, USB), STM32 (one F4 or G0 part to start: crystal, BOOT0, SWD, decoupling) |
| Power | 12–24 V input with reverse-polarity protection, fuse and TVS; synchronous buck to 5 V; LDO to 3.3 V; USB-C power sink |
| Field buses | RS-485 transceiver with termination, bias and TVS; CAN transceiver with split termination |
| Motors and outputs | Stepper driver (STEP/DIR), low-side MOSFET output with flyback diode, relay with driver and flyback, 2/3/4-pin fan header |
| Inputs and radio | Opto-isolated 24 V digital input; LoRa module with SMA connector; I2C RTC with coin cell; 7-segment display driver |
| Connectors | Pin headers, JST-XH/PH, screw terminals, barrel jack, USB-C, SWD/ICSP |

Which exact chips are used is decided per block when its source is gathered, preferring parts with a complete datasheet, an application circuit and stock at common assembly houses.

## Milestones

Each one is done when its journey has run, not when its code exists.

1. **Toolchain.** KiCad 10 (`kicad-cli`) and the extra Arduino cores: the AVR core for a bare ATmega328P, STM32duino 3.0.0 and the Earle Philhower RP2040 core 6.3.1 (`setup_toolchain.py --cores stm32,rp2040_generic`), and the ESP32 core with S3. Check disk space first: KiCad without 3D models is about 1.5 GB, and STM32duino is more than 1 GB.
   *Done when:* `kicad-cli version` runs and Blink compiles for each of the four chips.
   *Status (2026-11-12):* Blink compiles for `arduino:avr:uno` (ATmega328P), `rp2040:rp2040:generic` and `STMicroelectronics:stm32:GenF4:pnum=GENERIC_F401RCTX`. KiCad 10.0.8 is installed (2026-11-13). The ESP32 core is not: the development machine had about 1 GB free.
   **STM32 needs a short install path on Windows.** Its GCC finds C++ headers through `bin/../lib/gcc/arm-none-eabi/14.2.1/../../../../arm-none-eabi/include/...`, and from `backend/.tools/arduino/data` that comes to about 270 characters, past the 260 limit, even with Windows long paths on (this GCC build ignores them). The build fails with `bits/c++config.h: No such file or directory`. It compiled when the same folder was reached through a drive letter (`subst Q: backend\.tools\arduino`). arduino-cli doesn't follow a directory junction. The backend compiler, `compiler/` and the desktop app (`%APPDATA%\ardiground-desktop\arduino`, about 1 character under the limit) need a short data directory for STM32, decided in milestone 5.
2. **Spec.** Add a custom-board section to `ProjectSpec`: block instances with parameters, extra parts, and nets joining ports. A project is either a dev-board project or a custom-board project. Raise the spec version, and update `.ardg` (`docs/PROJECT_FILE_FORMAT.md`) and the contracts.
   *Done when:* a hand-written custom-board spec round-trips through the API and an `.ardg` file.
   *Status (2026-11-12): done.* `ProjectSpec.custom_board` holds the outline, the microcontroller block (`mcu`), blocks with parameters, parts by KiCad symbol and footprint, and nets of `instance_id` + port. A project with it has no `board`, `boards`, `components` or `connections`. It is optional, so the spec stays at version 1 and older documents are unchanged; `.ardg` needs no change. `tests/test_custom_board_spec.py` covers the rules, the API and the file round trip. Block names aren't checked against a library yet (milestone 3), and the rest of the app (validation, compile, workspace) doesn't read the section yet.
3. **Block library and checks.** Block format and loader, then ATmega328P core, 12–24 V input, buck to 5 V and LDO to 3.3 V. Checks: port types match, voltage domains agree, rail current against each regulator's limit, every MCU pin used at most once and allowed for its function.
   *Done when:* a 24 V ATmega328P board passes the checks, and a deliberately wrong one (3.3 V MCU on the 5 V rail, overloaded LDO) fails with the right reasons.
   *Status (2026-11-12): done, with unknowns.* `backend/app/custom_board/`: `library.py` (block format and loader), `blocks/*.json` (the four blocks), `checks.py`, and `GET /api/v1/custom-board/blocks` and `POST /api/v1/custom-board/check`. `tests/test_custom_board_checks.py` has the reference 24 V board and 14 wrong ones.
   - Blocks: `power-input-24v` (Bourns SF-1206F fuse, onsemi MBRS3100T3G Schottky, Bourns SMAJ33A TVS), `buck-lmr36510` (TI LMR36510, Table 8-1, 5 V or 3.3 V), `ldo-tlv75533` (TI TLV75533P) and `mcu-atmega328p` (Microchip DS40002061B and AN2519). Every part cites its document, revision and table, figure or section. The LMR36015 was dropped for the LMR36510: KiCad has its symbol and an HSOIC footprint, and it accepts 65 V.
   - Checks: unknown blocks, ports and settings; required ports unconnected; supplies joined to ground or to each other; each powered input's voltage against its limits, through diode drops; a step-down converter's input above its output; each rail's current against its rating.
   - Reported as unknown, not passed: the buck inductor and the 16 MHz crystal, which the sources specify but don't name (`to_choose`); a buck converter's input current (efficiency is only given as curves), so the 24 V rail and the fuse are never confirmed; an LDO's ground current under load. The MCU budget uses the 200 mA absolute maximum on VCC as its worst case.
   - Not done: a pin's function (an output on an input-only pin), logic levels between blocks, and loose parts' pins, which are checked against their KiCad symbols in milestone 4.
4. **KiCad export.** Generate `.kicad_sch` (one hierarchical sheet per block) and `.kicad_pcb` (board outline, mounting holes, footprints placed in block groups, unrouted connections). Run `kicad-cli sch erc`. When a routed `.kicad_pcb` comes back, check that its netlist still matches the spec, then run `kicad-cli pcb drc` and export Gerber, drill, BOM and pick-and-place as one ZIP.
   *Done when:* the milestone 3 board opens in KiCad with no ERC errors, is routed by hand, passes DRC, and its Gerbers open in a Gerber viewer.
   *Status (2026-11-13): KiCad 10.0.8 opens the files; ERC has no errors and DRC finds no schematic parity problems.* Only unrouted connections remain, plus warnings when the computer's KiCad has no library tables yet (the files embed their parts). Three fixes came from KiCad's first run: global labels instead of local ones (KiCad prefixes local-label nets with the sheet, `/GND`); pins nothing connects to get no net, and their pads carry the name KiCad derives (`unconnected-(U1-PG-Pad4)`); and footprints carry the symbols' extra fields (Ardiground, MPN, Source). Mounting holes' references are on F.Fab so they don't clip the edge. Earlier status (2026-11-12): files generated. `backend/app/custom_board/kicad/` writes a ZIP (`POST /api/v1/custom-board/kicad`) with `board.kicad_pro`, `board.kicad_sch`, `board.kicad_pcb`, `bom.csv` and `README.txt`, in KiCad 8's formats, which KiCad 8 and later open. A board with check errors is refused.
   - Parts: symbols and footprints from KiCad's libraries at tag 8.0.9, copied into `kicad/parts/` by `scripts/fetch_kicad_parts.py` (run it after adding a block), with a SHA-256 manifest. Derived symbols are flattened. Loose parts are limited to screw terminals, pin headers and their footprints (`kicad/parts.py`); mounting holes to 2.2, 2.7, 3.2 and 4.3 mm.
   - Schematic: one sheet, one column of symbols per block, pins joined by net labels on their ends, no-connect flags on unused pins, PWR_FLAG on nets that feed power inputs but have no power output pin. Hidden pins are made visible, so KiCad 8's hidden power pins don't join a global net by their name.
   - PCB: outline with rounded corners, a mounting hole in each corner (board-only footprints), every footprint in a group per block, packed from the top-left inside the outline, each pad on its net and linked to its symbol. Nothing is routed. Block layout notes are on User.Comments.
   - Tests (`tests/test_custom_board_kicad.py`) rebuild the connectivity from the written files (labels on pin ends; pad nets) and compare it with the design, check placement and that exports are repeatable. `test_kicad_finds_no_errors` runs ERC and DRC with schematic parity when `kicad-cli` is on PATH, in `C:\Program Files\KiCad\*\bin`, or set in `KICAD_CLI`; otherwise it is skipped.
   - **Factory files (2026-11-13).** `kicad/fabricate.py` and `POST /api/v1/custom-board/fabricate` take a checked board to a ZIP a PCB maker accepts, in about a minute: KiCad's Python (pcbnew) writes a Specctra DSN, Freerouting 2.5.0 routes it headless, pcbnew imports the session and pours a ground plane on both sides (pads joined solidly), `kicad-cli pcb drc --schematic-parity` must report no errors, no unrouted connection and no parity problem, then `kicad-cli` writes Gerbers, drill files (plated and non-plated, with maps), the pick-and-place file and an SVG preview. The ZIP also holds the BOM, the routed KiCad project and `drc.json`. The project file sets the design rules (0.15 mm minimum track, 0.2 mm clearance) and a Power net class (0.5 mm tracks, 0.8 mm vias) for every supply and ground net and every net inside a power or protection block. The Circuit tab's **Make factory files** button runs it; `GET /capabilities` says whether the server has the tools. Setup: KiCad 8 or later, Java 21 or later, and `python scripts/setup_fabrication.py` (Freerouting, SHA-256 checked); paths can be set with `KICAD_CLI_PATH`, `JAVA_PATH` and `FREEROUTING_JAR`. Production refuses unless `COMPILE_SANDBOXED` declares the tools isolated. Tests: `tests/test_custom_board_fabrication.py` (two boards, routed for real) and `e2e/custom-board.spec.ts`.
   - Not done: placement is automatic grouping, not engineering: the switching regulator's input capacitors and loop are not placed as its datasheet asks, so a person must review placement before ordering. Importing a board routed by hand in KiCad and checking it against the spec; fabrication as a background job (it holds a request for about a minute); hierarchical sheets per block.
5. **Firmware.** Board profiles for the bare chips (FQBN, pin names, buses), and `ardiground_pins.h` generated from nets, as for dev boards.
   *Done when:* the milestone 3 board's firmware is generated, validated and compiled.
   *Status (2026-11-12): validated and compiled; generation by the model not wired yet.* On a custom board the microcontroller block is the main board: `ProjectSpec.board_slug()` returns its block slug and `firmware_of()` its code, and `app/circuit/board_profiles.py` gives every MCU block a compile profile from its `fqbn`. So compile jobs, desktop builds, build status and project validation work unchanged. `app/custom_board/firmware.py` turns each net on a microcontroller pin port into `<NET>_PIN` in `ardiground_pins.h`, using the block's Arduino pin map (for the ATmega328P, from ArduinoCore-avr 1.8.8's standard variant). Sync, the byte-for-byte header check and the fixed-pin check apply as for dev boards. `tests/test_custom_board_firmware.py` compiles the reference board's sketch for real with the AVR toolchain. Not done: the AI firmware generator still builds its prompt from catalogue boards, so custom boards need their code written or started by hand until milestone 6.
   **Flashing a bare ATmega328P:** the code builds as for an UNO (`arduino:avr:uno`, 16 MHz). A new chip has no bootloader, so program it through the ISP header with a programmer (Arduino IDE: Upload Using Programmer, or Burn Bootloader first to use a serial adapter later).
6. **Workspace.** Circuit tab for custom boards: block diagram, schematic (SVG from `kicad-cli sch export svg`), BOM, check results, and downloads (KiCad project, factory ZIP). The AI creator offers "custom board" and picks blocks.
   *Done when:* a prompt such as "24 V controller with RS-485 and two relay outputs" goes from the creator to a downloadable KiCad project in the browser and the desktop app.
   *Status (2026-11-13): the Circuit tab is done; the AI creator isn't.* An empty project's Circuit tab offers **Design a custom board**, which starts from `GET /api/v1/custom-board/starter` (24 V in, 5 V for an ATmega328P, 3.3 V out). The Circuit route (`features/project/circuit/circuit-route.ts`) then shows `custom-board/custom-board-tab.ts` instead of the canvas: board outline, blocks with their datasheet settings and sources, connectors (the allowed set), connections (nets, edited so every net keeps two ends or more, which the spec requires), the parts list, and the server's checks with a supply table, re-run 350 ms after each change. **Download KiCad project** is enabled only without errors. `e2e/custom-board.spec.ts` runs the whole journey in a browser: starter, a new connector and net, a 3.3 V supply caught as an error, the export, and a reload. Not done: the AI creator and Ask Ardiground don't propose custom boards yet; the block diagram and schematic preview (an SVG from `kicad-cli`) are missing; the Overview, 3D Model, Playground and Documentation tabs don't read the custom board yet.
7. **Remaining blocks.** RP2040, ESP32-S3 and STM32 cores, then field buses, motors and outputs, inputs and radio, each with its source.

## Board builder

A visual builder for custom boards, decided on 2026-11-13: a realistic board view with placement by hand, then any part from KiCad's libraries, then routing seen in the view. Built in stages.

1. **Board view and placement (done 2026-11-13).** The Circuit tab opens on **Board**: the board drawn as made (solder mask, gold pads, white silkscreen, mounting holes) from `POST /api/v1/custom-board/layout` (`kicad/layout.py`), which uses the same footprints and placement as the PCB file. Dashed lines are connections still to route (a shortest tree per net, ground left out because it gets a plane); yellow ones are supply nets. Drag a part, R turns it, arrow keys nudge it (Shift for 2.5 mm), red marks overlaps and parts off the board. Places are saved in `custom_board.placement`, keyed `<instance>/<ref>` or a loose part's id; parts without one are packed automatically around them (`pcb.place_parts`). KiCad export and factory files use the same places and turns; `tests/test_custom_board_kicad.py` checks with KiCad's own Python that every pad of a turned part lands where the view draws it. **Design** shows the earlier lists. Routing keeps 0.5 mm from the board edge: the outline the autorouter sees is moved in by the difference from the track clearance (`fabricate.keep_off_edge`).
2. **Any KiCad part (done 2026-11-13).** **Add a part from KiCad's library** in the Design view searches every symbol (21,563) and footprint (14,193) of KiCad 8.0.9, from the index in `kicad/index/` (`scripts/build_kicad_index.py` streams the libraries from GitLab and keeps only the index, about 0.7 MB). Footprints are suggested from the symbol's own footprint filters and pin count. A part's symbol and footprint are fetched from GitLab the first time a board uses them and cached (`ARDIGROUND_KICAD_CACHE`, default the system temp folder); parts blocks use stay in `kicad/parts/`. Endpoints: `GET /api/v1/custom-board/library/symbols`, `/library/footprints` and `/library/pins`. Symbols drawn in several units (a dual op-amp) get one schematic instance per unit, and unconnected pins carry the net names KiCad gives them, unit letter included, so DRC finds no parity problem; the alternate "De Morgan" drawing is left out. The checks report library parts outside blocks as unchecked (connectors excepted). Tests: `with_library_parts` (an LM358, resistors, an LED and a D-sub) passes KiCad's ERC and DRC and is routed into factory files; `e2e/custom-board.spec.ts` searches for a resistor, adds it and wires it.
3. **Routing in the view (done 2026-11-13).** **Route** in the Board view routes the board (`POST /api/v1/custom-board/route`) and draws its tracks (top orange, bottom blue), vias and ground plane over the parts, with toggles for each, and KiCad's verdict: every connection routed, no rule errors, board matches schematic. Routing is cached per design (`fabricate.route_board`, keyed by a hash of the board and the library tag, in `ARDIGROUND_ROUTE_CACHE` or the system temp folder), so **Make factory files** reuses it, and the same design is never routed twice. When the design changes, the view says the routing is out of date and hides it. `kicad/routed.py` reads tracks, vias and the pour's filled polygons back from the routed KiCad file.

Still missing from the builder: editing tracks by hand, snapping parts to each other or a grid finer than 0.25 mm, the bottom side, keep-out areas, moving several parts at once, and clearing old routes from the cache.

## Licences to check

- KiCad symbols and footprints: CC BY-SA 4.0 with a design-use exception, which covers generated designs. Already used by the catalogue.
- Reference designs: the Arduino Uno schematic is CC BY-SA. Check the terms of the RP2040 and ESP32-S3 hardware design guides and of each vendor datasheet before copying a circuit. Values taken from a datasheet's application circuit are facts and cited as such.
- KiCad runs as a separate program (`kicad-cli`), as arduino-cli does. Add it to `docs/INTEGRATIONS.md` (GPL-3.0).
- Freerouting (GPL-3.0), if in-app routing is added later.

## Open questions

- Where routing happens long-term: KiCad, an autorouter on the server, or an editor in the app.
- Whether the desktop app should open the exported project in a local KiCad and sync the routed board back, as it does for `.ardg` files.
- How to source part availability and prices (assembly house APIs and their terms).
