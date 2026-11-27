"""The board as the builder draws it: outline, holes, and every part's place, pads and
silkscreen, from the same footprints and placement the PCB file uses (pcb.py).

Coordinates are millimetres from the board's top-left corner, y down. A part's pads and
silkscreen are in its own coordinates; turn them with `rotation`, counter-clockwise on
screen, as KiCad does (pcb.rotate).
"""

from typing import Literal

from pydantic import BaseModel

from app.custom_board.kicad.netlist import expand
from app.custom_board.kicad.parts import footprint
from app.custom_board.kicad.pcb import bounds, place_parts
from app.custom_board.kicad.sexpr import Expr, child, children, head, real
from app.custom_board.outline import hole_positions, outline_polygon
from app.schemas.project_spec import CustomBoard

Point = tuple[float, float]


class PadView(BaseModel):
    number: str
    shape: str  # rect, roundrect, circle, oval, trapezoid or custom
    x: float
    y: float
    width: float
    height: float
    angle: float
    drill: float | None = None  # through-hole pads
    net: str | None = None


class SilkView(BaseModel):
    kind: Literal["line", "rect", "circle", "arc", "poly"]
    points: list[Point]  # line, rect: two corners; circle: centre and a rim point; arc: three
    width: float


class PartView(BaseModel):
    key: str
    ref: str
    value: str
    group: str
    group_label: str
    x: float
    y: float
    rotation: int
    chosen: bool
    # The KiCad footprint (library:name), which tells the 3D view what kind of part this is.
    footprint: str
    # The courtyard around the part's origin, before turning: left, top, right, bottom.
    box: tuple[float, float, float, float]
    pads: list[PadView]
    silk: list[SilkView]


class HoleView(BaseModel):
    x: float
    y: float
    diameter: float


class BoardView(BaseModel):
    width: float
    height: float
    corner_radius: float
    shape: str
    # The outline as a polygon (a rectangle's rounded corners and a circle approximated).
    outline: list[Point]
    holes: list[HoleView]
    parts: list[PartView]
    power_nets: list[str]
    # Ground gets a plane on both sides when routed, so its connections aren't drawn.
    ground_nets: list[str]


def _point(expr: list[Expr] | None) -> Point:
    if expr is None:
        return (0.0, 0.0)
    return (real(expr[1]), real(expr[2]))


def _pads(lib_id: str, nets: dict[str, str]) -> list[PadView]:
    found = []
    for pad in children(footprint(lib_id), "pad"):
        at, size, drill = child(pad, "at"), child(pad, "size"), child(pad, "drill")
        if at is None or size is None:
            continue
        number = str(pad[1])
        hole = None
        if drill is not None:
            numbers = [real(e) for e in drill[1:] if not isinstance(e, list) and str(e) != "oval"]
            hole = numbers[0] if numbers else None
        found.append(
            PadView(
                number=number,
                shape=str(pad[3]),
                x=real(at[1]),
                y=real(at[2]),
                width=real(size[1]),
                height=real(size[2]),
                angle=real(at[3]) if len(at) > 3 else 0.0,
                drill=hole,
                net=nets.get(number),
            )
        )
    return found


def _silk(lib_id: str) -> list[SilkView]:
    drawn = []
    for item in footprint(lib_id):
        kind = head(item)
        if not isinstance(item, list) or kind not in (
            "fp_line",
            "fp_rect",
            "fp_circle",
            "fp_arc",
            "fp_poly",
        ):
            continue
        layer = child(item, "layer")
        if layer is None or layer[1] != "F.SilkS":
            continue
        stroke = child(item, "stroke")
        width_expr = child(stroke, "width") if stroke is not None else child(item, "width")
        width = real(width_expr[1]) if width_expr is not None else 0.12
        if kind == "fp_poly":
            pts = child(item, "pts")
            points = [_point(xy) for xy in children(pts, "xy")] if pts is not None else []
            drawn.append(SilkView(kind="poly", points=points, width=width))
        elif kind == "fp_arc":
            arc = [_point(child(item, n)) for n in ("start", "mid", "end")]
            drawn.append(SilkView(kind="arc", points=arc, width=width))
        elif kind == "fp_circle":
            ends = [_point(child(item, "center")), _point(child(item, "end"))]
            drawn.append(SilkView(kind="circle", points=ends, width=width))
        else:
            ends = [_point(child(item, "start")), _point(child(item, "end"))]
            drawn.append(
                SilkView(kind="line" if kind == "fp_line" else "rect", points=ends, width=width)
            )
    return drawn


def board_view(board: CustomBoard) -> BoardView:
    """Raises ExportError (from expand) when the board refers to something that doesn't exist."""
    netlist = expand(board)
    where = place_parts(netlist, board.outline, board.placement)
    diameter = board.outline.mounting_hole_mm or 0.0
    holes = [HoleView(x=x, y=y, diameter=diameter) for x, y in hole_positions(board.outline)]
    parts = []
    for c in netlist.components:
        spot = where[c.ref]
        parts.append(
            PartView(
                key=c.key,
                ref=c.ref,
                value=c.value,
                group=c.group,
                group_label=c.group_label,
                x=round(spot.x, 4),
                y=round(spot.y, 4),
                rotation=spot.rotation,
                chosen=spot.chosen,
                footprint=c.footprint,
                box=bounds(c.footprint),
                pads=_pads(c.footprint, c.pins),
                silk=_silk(c.footprint),
            )
        )
    return BoardView(
        width=board.outline.width_mm,
        height=board.outline.height_mm,
        corner_radius=board.outline.corner_radius_mm,
        shape=board.outline.shape,
        outline=[(round(x, 3), round(y, 3)) for x, y in outline_polygon(board.outline)],
        holes=holes,
        parts=parts,
        power_nets=sorted(netlist.power_nets),
        ground_nets=sorted(netlist.ground_nets),
    )
