"""The KiCad symbols and footprints copied into `parts/`, and how to read them.

Blocks use the parts their data names. Loose parts (connectors placed outside any block) are
limited to the sets below, so every export can embed its symbols and footprints.
"""

import json
from functools import cache
from pathlib import Path

from app.custom_board.kicad.sexpr import Expr, parse

PARTS = Path(__file__).with_name("parts")

LOOSE_SYMBOLS = frozenset(
    [f"Connector:Screw_Terminal_01x0{n}" for n in range(2, 5)]
    + [f"Connector_Generic:Conn_01x0{n}" for n in range(2, 7)]
)
LOOSE_FOOTPRINTS = frozenset(
    [
        f"TerminalBlock_Phoenix:TerminalBlock_Phoenix_MKDS-1,5-{n}_1x0{n}_P5.00mm_Horizontal"
        for n in range(2, 5)
    ]
    + [f"TerminalBlock:TerminalBlock_bornier-{n}_P5.08mm" for n in range(2, 5)]
    + [f"Connector_PinHeader_2.54mm:PinHeader_1x0{n}_P2.54mm_Vertical" for n in range(2, 7)]
)
# Hole diameter in mm to the library's mounting hole for that screw size.
MOUNTING_HOLES = {
    2.2: "MountingHole:MountingHole_2.2mm_M2",
    2.7: "MountingHole:MountingHole_2.7mm_M2.5",
    3.2: "MountingHole:MountingHole_3.2mm_M3",
    4.3: "MountingHole:MountingHole_4.3mm_M4",
}
EXTRA_SYMBOLS = frozenset(["power:PWR_FLAG"])


def _split(lib_id: str) -> tuple[str, str]:
    library, name = lib_id.split(":", 1)
    return library, name


def symbol_path(lib_id: str) -> Path:
    library, name = _split(lib_id)
    return PARTS / "symbols" / library / f"{name}.kicad_sym"


def footprint_path(lib_id: str) -> Path:
    library, name = _split(lib_id)
    return PARTS / "footprints" / f"{library}.pretty" / f"{name}.kicad_mod"


@cache
def symbol(lib_id: str) -> list[Expr]:
    """The symbol, already flattened, named by its bare name as in the library."""
    return parse(symbol_path(lib_id).read_text(encoding="utf-8"))


@cache
def footprint(lib_id: str) -> list[Expr]:
    return parse(footprint_path(lib_id).read_text(encoding="utf-8"))


def has_symbol(lib_id: str) -> bool:
    return symbol_path(lib_id).is_file()


def has_footprint(lib_id: str) -> bool:
    return footprint_path(lib_id).is_file()


def manifest() -> dict[str, object]:
    loaded: dict[str, object] = json.loads((PARTS / "manifest.json").read_text("utf-8"))
    return loaded
