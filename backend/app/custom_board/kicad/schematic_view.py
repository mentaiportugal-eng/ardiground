"""The schematic as the builder draws it: every symbol's drawing and pins, placed as the KiCad
schematic places them (schematic.layout), in mm on the sheet, y down.

A symbol's drawing and pins are relative to its origin, so the view can move it while dragging.
Resistors are drawn US-style (zigzag, KiCad's R_US), which has the same pins as Device:R.
"""

import math
from typing import Literal

from pydantic import BaseModel

from app.custom_board.kicad.netlist import expand
from app.custom_board.kicad.parts import symbol
from app.custom_board.kicad.schematic import (
    _drawings,
    extent,
    layout,
    pins_of,
    schematic_key,
    units_of,
)
from app.custom_board.kicad.sexpr import Expr, child, children, head, real
from app.schemas.project_spec import CustomBoard

Point = tuple[float, float]
US_STYLE = {"Device:R": "Device:R_US"}


class SchGraphic(BaseModel):
    kind: Literal["polyline", "rect", "circle", "arc"]
    points: list[Point]  # polyline: its points; rect: two corners; arc: start, middle, end
    radius: float | None = None  # circle, around points[0]
    # KiCad's fills: "outline" in the line colour (a diode's triangle), "background" pale.
    fill: Literal["none", "outline", "background"] = "none"


class SchPin(BaseModel):
    number: str
    name: str
    x: float  # where a wire connects
    y: float
    body_x: float  # where the pin meets the symbol's body
    body_y: float
    net: str | None = None


class SchSymbol(BaseModel):
    key: str
    ref: str
    value: str
    group: str
    group_label: str
    unit: int
    units: int
    x: float
    y: float
    chosen: bool  # moved by the person
    box: tuple[float, float, float, float]  # left, top, right, bottom around the origin
    graphics: list[SchGraphic]
    pins: list[SchPin]


class SchematicView(BaseModel):
    symbols: list[SchSymbol]
    # Nets named in the design (not inside a block), shown as node names.
    named_nets: list[str]
    ground_nets: list[str]
    power_nets: list[str]


def _pt(expr: list[Expr] | None) -> Point:
    """A symbol point, y flipped to the sheet's direction."""
    if expr is None:
        return (0.0, 0.0)
    return (round(real(expr[1]), 4), round(-real(expr[2]), 4))


def _graphics(lib_id: str, unit: int) -> list[SchGraphic]:
    drawn: list[SchGraphic] = []
    for number_of_unit, drawing in _drawings(lib_id):
        if number_of_unit not in (0, unit):
            continue
        for item in drawing:
            if not isinstance(item, list):
                continue
            fill = child(item, "fill")
            kind_of_fill = child(fill, "type") if fill is not None else None
            filled: Literal["none", "outline", "background"] = "none"
            if kind_of_fill is not None and str(kind_of_fill[1]) in ("outline", "background"):
                filled = "outline" if str(kind_of_fill[1]) == "outline" else "background"
            name = head(item)
            if name == "polyline":
                pts = child(item, "pts")
                points = [_pt(xy) for xy in children(pts, "xy")] if pts is not None else []
                drawn.append(SchGraphic(kind="polyline", points=points, fill=filled))
            elif name == "rectangle":
                drawn.append(
                    SchGraphic(
                        kind="rect",
                        points=[_pt(child(item, "start")), _pt(child(item, "end"))],
                        fill=filled,
                    )
                )
            elif name == "circle":
                r = child(item, "radius")
                drawn.append(
                    SchGraphic(
                        kind="circle",
                        points=[_pt(child(item, "center"))],
                        radius=real(r[1]) if r else 1.0,
                        fill=filled,
                    )
                )
            elif name == "arc":
                arc = [_pt(child(item, n)) for n in ("start", "mid", "end")]
                drawn.append(SchGraphic(kind="arc", points=arc, fill=filled))
    return drawn


def _pin_names(lib_id: str) -> dict[str, str]:
    names = {}
    for unit in children(symbol(lib_id), "symbol"):
        for pin in children(unit, "pin"):
            number, name = child(pin, "number"), child(pin, "name")
            if number is not None:
                names[str(number[1])] = str(name[1]) if name is not None else ""
    return names


def _lengths(lib_id: str) -> dict[str, float]:
    found = {}
    for unit in children(symbol(lib_id), "symbol"):
        for pin in children(unit, "pin"):
            number, length = child(pin, "number"), child(pin, "length")
            if number is not None:
                found[str(number[1])] = real(length[1]) if length is not None else 2.54
    return found


def schematic_view(board: CustomBoard) -> SchematicView:
    """Raises ExportError (from expand) when the board refers to something that doesn't exist."""
    netlist = expand(board)
    symbols = []
    for placed in layout(netlist, board.schematic):
        c, unit = placed.component, placed.unit
        drawn_as = US_STYLE.get(c.symbol, c.symbol)
        names, lengths = _pin_names(c.symbol), _lengths(c.symbol)
        pins = []
        for pin in pins_of(c.symbol, unit):
            length = lengths.get(pin.number, 2.54)
            a = math.radians(pin.angle)
            body = (pin.x + length * math.cos(a), pin.y + length * math.sin(a))
            pins.append(
                SchPin(
                    number=pin.number,
                    name=names.get(pin.number, ""),
                    x=round(pin.x, 4),
                    y=round(-pin.y, 4),
                    body_x=round(body[0], 4),
                    body_y=round(-body[1], 4),
                    net=c.pins.get(pin.number),
                )
            )
        key = schematic_key(c, unit)
        symbols.append(
            SchSymbol(
                key=key,
                ref=c.ref,
                value=c.value,
                group=c.group,
                group_label=c.group_label,
                unit=unit,
                units=len(units_of(c.symbol)),
                x=placed.x,
                y=placed.y,
                chosen=key in board.schematic,
                box=extent(c.symbol, unit),
                graphics=_graphics(drawn_as, unit),
                pins=pins,
            )
        )
    named = {n.name for n in board.nets}
    return SchematicView(
        symbols=symbols,
        named_nets=sorted(named & set(netlist.nets())),
        ground_nets=sorted(netlist.ground_nets),
        power_nets=sorted(netlist.power_nets),
    )
