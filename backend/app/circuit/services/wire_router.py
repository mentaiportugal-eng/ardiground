"""Decides where parts sit on the canvas. Exact wire paths are drawn in the browser,
because they have to follow parts as the user moves them.
"""

from collections.abc import Mapping

from app.circuit.footprints import Footprint, footprint_for
from app.schemas.project_spec import BOARD_INSTANCE_ID, CanvasPosition, ProjectSpec
from app.services.hardware.compatibility import PartFacts

_BOARD_X = 60.0
_BOARD_Y = 80.0
_CHANNEL = 190.0
_GAP_X = 74.0
_GAP_Y = 100.0
_ROW_WIDTH = 660.0
_ORDER = {"display": 0, "sensor": 1, "input": 2, "actuator": 3, "output": 3}


def _footprint(facts: PartFacts) -> Footprint:
    return footprint_for(facts.slug, facts.category, [p.name for p in facts.pins])


def place_units(spec: ProjectSpec, facts: Mapping[str, PartFacts]) -> dict[str, CanvasPosition]:
    """Board on the left, a channel for wiring, then parts in rows with like parts together."""
    if spec.board is None or spec.board.slug not in facts:
        return {}
    board = _footprint(facts[spec.board.slug])
    positions = {f"{BOARD_INSTANCE_ID}:0": CanvasPosition(x=_BOARD_X, y=_BOARD_Y)}
    start = _BOARD_X + board.width + _CHANNEL
    x, y, row_height = start, _BOARD_Y, 0.0
    ordered = sorted(spec.components, key=lambda c: _ORDER.get(facts[c.slug].category, 9))
    for component in ordered:
        print_ = _footprint(facts[component.slug])
        for unit in range(component.quantity):
            if x > start and x + print_.width > start + _ROW_WIDTH:
                x, y, row_height = start, y + row_height + _GAP_Y, 0.0
            positions[f"{component.instance_id}:{unit}"] = CanvasPosition(x=x, y=y)
            x += print_.width + _GAP_X
            row_height = max(row_height, print_.height)
    return positions
