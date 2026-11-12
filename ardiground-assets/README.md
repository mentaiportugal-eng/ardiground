# Ardiground 3D hardware models

Written for developers adding or regenerating a realistic model of a catalogue product.

Each folder under `hardware/` holds one model and everything needed to rebuild it. The web copy of the GLB lives in `frontend/angular-app/public/models/hardware/`, and the catalogue record points at it through `Component.model_url` (set from `MODELS` in `backend/app/services/hardware/seed_electrical.py`). Specifications and pins stay on the catalogue record. `hardware.json` only describes the model file: its sources, what was verified and what is estimated.

## Tools

| Tool | Version | Where |
| --- | --- | --- |
| Blender (portable) | 5.1.2 | `%LOCALAPPDATA%\ardiground-3d\blender-5.1.2-windows-x64` |
| Python venv with numpy, scipy, Pillow, OpenCV and scikit-image | CPython 3.12 | `%LOCALAPPDATA%\ardiground-3d\venv` |
| Claude Code skill `reference-modeling` | commit `cbdac4f` of colinurbs/claude-modeling-skills (MIT) | `~/.claude/skills/reference-modeling` |

Models are built headless from a Python script, so a build is repeatable. No paid service or API key is used. The skill's optional live-editing route needs the BlenderMCP add-on, which isn't installed.

`kevinbadi/blender-skills` was reviewed and not installed: its image-to-3D skills need a paid Meshy API key, and the repository has no licence.

## Models

| Folder | Board | In the app |
| --- | --- | --- |
| `arduino-uno-r3` | Arduino Uno Rev3, through-hole (A000066) | Yes, on the `arduino-uno-r3` record |
| `arduino-uno-r3-smd` | Arduino Uno R3 SMD edition (A000073) | Not linked yet; the matching record is `arduino-uno-rev3-smd` |
| `mauser-oled-096-7806` | 0.96" 128x64 I2C OLED sold by Mauser (096-7806). Simplified shapes measured from the seller's photo; no CAD is published | Yes, on the `mauser-096-7806-oled-128x64` record |
| `omron-b3f-1025` | Omron B3F-1025 tactile switch. Simplified shapes sized from Omron's datasheet drawing | Yes, on the `omron-b3f-1025` record |
| `hi-link-b0524s-1wr3` | Hi-Link B0524S-1WR3 isolated DC-DC converter. Simplified shapes sized from Hi-Link's package drawing | Yes, on the `hi-link-b0524s-1wr3` record |
| `mauser-017-0210-led-5mm-red` | 5 mm red LED sold by Mauser (017-0210). No maker or drawing is published, so it is the standard 5 mm lamp, every size estimated | Yes, on the `mauser-017-0210-led-5mm-red` record |
| `kingbright-wp7113srd-d` | Kingbright WP7113SRD/D 5 mm red LED. Simplified shapes sized from Kingbright's package drawing | Yes, on the `kingbright-wp7113srd-d` record |
| `mauser-096-6784-nodemcu-v3` | NodeMCU V3 (LoLin, ESP-12E, CH340) sold by Mauser. No drawing is published, so it is laid out from the seller's photo, sizes estimated | Yes, on the `mauser-096-6784-nodemcu-v3` record |
| `esp32-devkitc-v4-wroom-32e` | Espressif ESP32-DevKitC V4 with the WROOM-32E. Placed from Espressif's dimension drawing; heights estimated | Yes, on the `esp32-devkitc-v4-wroom-32e` record |

## Boards built from official CAD

`hardware/_tools/` builds 17 Arduino Nano and Modulino boards. `boards.py` lists each board's CAD source and printed labels.

| Geometry | Boards |
| --- | --- |
| Arduino's official STEP model | Nano ESP32, Nano Matter, and all 11 Modulino boards |
| Arduino's own part models, placed from the official Altium board file | Nano Motor Carrier |
| Simplified boxes at official part positions; no 3D model is published | Nano 33 BLE, Nano 33 IoT, Nano Every |

Board colours and printed labels are redrawn, not copied, from the store photos. Each `hardware.json` records its sources. The CAD archives are CC BY-SA 4.0 and are cached under `%LOCALAPPDATA%\\ardiground-3d\\cad-cache`, not stored here.

```
python fetch_cad.py
blender --background --factory-startup --python build_boards.py -- [slug ...]
```

Run from `hardware/_tools/` with the tools above; the Python environment also needs `cascadio` and `olefile`. The GLBs are copied to the web folder automatically. Add a board's path to `MODELS` in `seed_electrical.py` to show it in the library.

## Rebuild a model

From the model's folder, with the two tools above:

```
python make_textures.py
blender --background --factory-startup --python generate_model.py
python source/build_metadata.py
```

For a model used by the app, copy `model.glb` to the `web_path` named in its `hardware.json`, under `frontend/angular-app/public/`. The SMD folder also has `source/compare.py`, which compares renders with its reference photo; run it after the Blender step. Rendering all views takes about six minutes on CPU; add `-- --no-render` to the Blender command to skip them.
