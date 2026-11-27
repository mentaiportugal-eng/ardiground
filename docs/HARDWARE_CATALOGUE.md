# Hardware catalogue

The catalogue is the only place Ardiground takes hardware facts from. Code lives in `backend/app/hardware/`, with the tables in `app/models/hardware.py`.

## Data model

| Table | Holds |
| --- | --- |
| `components` | One product: identity, normalised filter fields, verification status, generated search vector |
| `manufacturers`, `hardware_categories` | Rows, not code. Reviewers add them through the API |
| `component_specifications` | One value each, with unit and the source it came from |
| `component_sources` | Document URL, licence, retrieval date |
| `component_pins` | Pin function plus GPIO, direction, ADC, PWM, interrupt and restrictions. Null means the source doesn't say |
| `component_interfaces`, `component_assets`, `component_software` | Indexed interfaces, links to documents and CAD, toolchains |
| `hardware_import_runs`, `hardware_submissions` | Import history and community moderation |

`engineering_ready` is the line between reading about a product and using it. It requires verified pins. Only ready products reach the circuit editor, the AI and "Add to project".

Verification statuses: `verified_manufacturer`, `verified_datasheet`, `community`, `pending_review`, `incomplete`, `deprecated`.

## Sources

| Source | Licence | Gives | Status given |
| --- | --- | --- | --- |
| `arduino/docs-content` | CC BY-SA 4.0 | Arduino boards, shields, kits, Modulino nodes, with specs, sizes and document links | `verified_manufacturer` |
| PlatformIO platform repositories | Apache-2.0 | Name, vendor, processor, clock, memory, frameworks for other boards | `incomplete` |

| KiCad symbol library | CC BY-SA 4.0 with a design-use exception | Sensors, displays, relays, motor drivers, RF and interface parts, MCUs, regulators, connectors and discrete parts, with pin names and datasheet links | `incomplete` |
| KiCad footprints | CC BY-SA 4.0 with a design-use exception | Board outline, mounting holes and pad positions for a few boards | Stored on the board's record |

The libraries imported from KiCad are listed in `LIBRARIES` in `kicad_importer.py`. Add a line to import more. `MIN_FREE_BYTES` stops the import when the disk is nearly full, and re-running continues safely.

KiCad parts are mostly chips rather than modules, so they are reference records and can't be wired. A maker is named only when the library or the datasheet's own domain identifies it; otherwise it's "Unspecified".

Not ingested:

- **Store pages and catalogues.** Scraping them isn't permitted or isn't checked.
- **Adafruit's product API.** It responds, but its terms haven't been reviewed.
- **Product photos from imports.** Image rights need separate review, so imported products show an illustration.

Assets are stored as links. Files aren't copied.

CC BY-SA carries attribution and share-alike terms. Each product page names its source and licence, and the library footer credits both sources. Anyone distributing the catalogue as a dataset should get legal advice on what share-alike requires.

## Running imports

```
python scripts/import_hardware.py                       # the local embedded database
python -m app.hardware.ingestion.import_scheduler --force   # anywhere, using DATABASE_URL
```

Without `--force` the scheduler only runs sources older than seven days, so it can be called from cron.

Imports are idempotent. A record matches on its source key, then manufacturer + model + revision, and an unchanged content hash means no write. One bad record is rejected and logged without stopping the run. An import only replaces its own source's rows, so hand-checked pins and specifications survive, and restarting the seed keeps imported data.

To add a source, subclass `Importer`, yield `RawProduct` objects, and register it in `import_scheduler.IMPORTERS`. Check the licence first and record it on the importer.

## Search

Search runs in PostgreSQL with a generated `tsvector` (GIN index), B-tree indexes on filter columns, and server-side pagination. The browser never loads the catalogue. Facets are cached for 60 seconds.

Measured on 50,000 synthetic products in a local embedded database: search took 5–110 ms, facets 91 ms, and a very deep page (1000) 352 ms.

## Compatibility

`POST /hardware/compatibility` wraps the deterministic `validate_selection` rules. A verdict is `compatible`, `warning`, `incompatible` or `unknown`, always with an explanation. Missing data produces `unknown`, never a pass.

## AI tools

`app/hardware/ai_tools.py` holds the 13 tools, each a deterministic function with a parameter description, also exposed at `POST /hardware/tools/{name}`. A value the catalogue doesn't hold returns `unknown`.

Recommendations get their parts through `shortlist_parts`: a catalogue search capped per category, sent to the model in the prompt. The model picks from that list and the server validates the result. This is server-driven retrieval, not a model-run tool loop. Exposing the registry as Anthropic tool definitions is a later step.

## Community contributions

Anyone signed in can submit, with a required https source. Submissions change nothing until a user listed in `HARDWARE_REVIEWERS` approves them. An approved new product is listed as `community`, with no specifications and not wireable. Other approved kinds are recorded for a reviewer to apply by hand.

## 3D assets and board geometry

Each product has one `asset_status`:

| Status | Meaning |
| --- | --- |
| `official` | The manufacturer's own CAD files are linked |
| `verified_recreated` | Recreated from a footprint whose outline matches the published size |
| `approximate` | A footprint exists, but its outline doesn't confirm the published size |
| `not_available` | No 3D asset is recorded |

Board geometry is stored in `Component.mechanical`, on the same record as the pins and specifications. The enclosure layout reads it through `PartFacts`, and the 3D view draws the board from it. Only geometry whose outline matches the published size is drawn. A connector that overhangs the board is trimmed only where a real board edge sits at the published length.

A product can also have a realistic 3D model. `Component.model_url` is its GLB path under the web root, set from `MODELS` in `seed_electrical.py`. The product's library page shows it in a 3D viewer. The enclosure's 3D view loads the same file instead of drawing the board from `mechanical`, and falls back to `mechanical` if it can't be loaded. Model files, sources and accuracy notes are in `ardiground-assets/`.

## Batteries and power sources

`seed_batteries.py` holds the batteries (Energizer 522 9 V, an Adafruit 4 x AA holder, an Adafruit 1200 mAh LiPo, a Samsung INR18650-25R cell) and the Adafruit PowerBoost 1000C charger and boost module. A source's `+` or output pin is kind `power_out` and carries a `vout` spec: the range its voltage moves through while it is used (from fresh to the datasheet's cut-off). The validator compares it with the `vin` range of a board's VIN pin, a 5 V board pin (within 0.5 V), or a module's `supply_in` range. A source that starts inside the range but falls below it is a warning ("stops working before the battery is flat"); one that never reaches it, or goes above it, is an error.

A battery wired to a charger and boost module is a part-to-part wire. Auto-wiring chains a source to a module that has a `supply_in` range and a `power` pin, and puts the module's `power_out` on the board's 5 V pin. Any other source goes to VIN. Capacity curves, maximum currents and wire polarity that a document doesn't state are not recorded, and each part's notes say so.

## Known limits

- Most imported products have no pins, so they are reference-only.
- Board geometry covers few boards, and connector positions, component positions and heights aren't recorded yet.
- Official CAD files are linked but not loaded into the 3D view, which has no STEP importer.
- Board pin maps and connector names still live in code (`board_profiles.py`, `BOARD_CONNECTORS`), not on the record.
- Third-party sensors, displays and actuators are thin: there's no compliant structured source yet beyond Arduino Modulino and the hand-checked parts.
- Datasheet extraction isn't built.
- Only the built-in examples in `app/project/examples.py` are linked to products.
- Interrupt capability isn't recorded for any pin yet.
