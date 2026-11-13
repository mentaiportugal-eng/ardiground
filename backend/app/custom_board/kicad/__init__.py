"""KiCad project export for custom boards (docs/CUSTOM_BOARDS.md, milestone 4).

Files are written in KiCad 8's formats, which KiCad 8 and later open. The symbols and
footprints come from KiCad's libraries at one tag, copied into `parts/` by
`scripts/fetch_kicad_parts.py` so that export needs no network and no KiCad install.
"""

LIBRARY_TAG = "8.0.9"
SCHEMATIC_VERSION = "20231120"
BOARD_VERSION = "20240108"
GENERATOR = "ardiground"
GENERATOR_VERSION = "8.0"
