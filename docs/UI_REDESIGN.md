# UI redesign: what exists and what it depends on

Written for developers working on the Ardiground frontend.

## Design system

Tokens live in `frontend/angular-app/src/styles.scss`. The five brand colours are exact, and other surfaces are mixed from them.

- Flag Red is too dark to read as text on Deep Space Blue. Use it as a marker or fill, and use `--danger-ink` for words.
- Kalam is for headings and annotations only. Inter is for interface text, JetBrains Mono for code and values.
- Hand-drawn corners come from `--radius*`, rules from `--squiggle`, icons from `shared/icon.ts`.
- `shared/unavailable.ts` is the required state for any feature whose backend does not exist.

## Workspace structure

`features/project/workspace.ts` provides `ProjectStore` and `AssistantStore` to every tab. Each tab is a child route: Overview, `circuit`, `code`, `model`, `playground`, `documentation`.

`ProjectStore` holds the one working copy of the specification and owns autosave. Tabs change the project only through it. It also enforces reference rules: removing a part removes its wires, and changing the board keeps only wires whose pin exists on the new board.

## What each feature really does

| Feature | State | Depends on |
|---|---|---|
| Circuit editor | Working: SVG canvas, wires, undo, saved layout | Board pins in `seed_board_pins.py` |
| Circuit validation | Working and deterministic | `circuit/services/circuit_validator.py` |
| Code editor | Working: Monaco, files, copy, download | `node_modules/monaco-editor`, copied to `vendor/vs` at build |
| Generate code, improve code | Working only with an API key | Ask Ardiground proposals |
| Compile | Built, but never run against the real Arduino CLI | See CIRCUIT_FIRMWARE_PIPELINE.md |
| Serial monitor | Simulator only | A connected-board monitor isn't built |
| 3D editor | Working: parameters, feature list, face and edge tools, booleans | See 3D_MODEL_EDITOR.md |
| STL and 3MF export | Working: the same meshes shown in the viewer, checked first | |
| STEP | **Unavailable, not offered** | A CAD kernel on the server |
| Playground simulation | ATmega328 boards, after a real compile | avr8js in the browser |
| Ask Ardiground | Working only with an API key | `ai/services/project_assistant.py` |
| Revisions and restore | Working | `project_versions` |
| Export | Working: project JSON; Markdown from Documentation | |
| Share | Working: public link, read-only for others | Public visibility |
| Templates | Working: prefilled prompts | |
| Community | **Unavailable** | A public project directory |

`GET /api/v1/capabilities` reports compile, simulation and CAD availability. Flip a flag only when the integration ships.

## Board pin sources

| Board | Source | Note |
|---|---|---|
| UNO R3 | Arduino datasheet A000066 | I2C and SPI pins are labelled |
| Mega 2560 Rev3 | Arduino datasheet A000067 | I2C is labelled; SPI is not in the pin tables |
| Nano | Arduino datasheet A000005 | No bus labels; `+3V3` is described as "5V USB Power" in the table, recorded as printed |
| ESP32-DevKitC V4 | Espressif user guide | No default buses listed |
| Pico | Raspberry Pi datasheet | Pin allocation is a figure; only names and power pins are read from text |

When a document does not label a bus pin, the validator reports the use as `unknown`. It does not assume the Arduino default.

## Known limits

- Wires are point-to-point. The breadboard is a drawing guide, and wires do not pass through its rows.
- Enclosure auto-size is a packing estimate, not a mechanical layout. Port positions are not in the catalogue, so a USB opening must be added as a cutout.
- The ESP32-DevKitC's recorded size belongs to the module, so it is excluded from sizing and warned about.
- Assistant replies arrive when complete. They are not streamed.
- Everything involving a model has only been run against a scripted stand-in.
